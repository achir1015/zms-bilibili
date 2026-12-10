"""資料助秘bilibili影音下載 — 電腦版程式進入點。

桌面版：python main.py（開一個視窗；關閉視窗時資料庫、下載一起停止，下載進度會保留，下次接著下載）
網頁測試：python main.py --web 8810（只開本機伺服器，用瀏覽器開 http://127.0.0.1:8810/?k=dev）
"""
import json
import os
import sys
import threading

if not os.environ.get("SSL_CERT_FILE"):
    try:
        import certifi
        os.environ["SSL_CERT_FILE"] = certifi.where()
    except Exception:
        pass


def _log_to_file():
    """打包版沒有主控台：錯誤寫到資料夾裡的 app.log。"""
    if getattr(sys, "frozen", False):
        from bl.settings import data_dir
        p = os.path.join(data_dir(), "app.log")
        try:
            if os.path.getsize(p) > 5 * 1024 * 1024:
                os.replace(p, p + ".old")
        except OSError:
            pass
        f = open(p, "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = f


FILE_TYPES = {
    "any": ("所有檔案 (*.*)",),
    "video": ("影片 (*.mp4;*.mkv;*.m4a;*.flac)", "所有檔案 (*.*)"),
    "backup": ("資料庫備份 (*.sql.gz;*.sql)", "所有檔案 (*.*)"),
    "text": ("網址清單 (*.txt;*.csv)", "所有檔案 (*.*)"),
}

# B 站瀏覽視窗：每一頁右下角放一個「下載這個影片」按鈕（只在影片、番劇、課程、收藏夾、空間頁出現）
BROWSE_JS = r"""
(function(){
  if (window.__zmsBtn) return; window.__zmsBtn = true;
  function want(){ return /\/video\/|\/bangumi\/play\/|\/cheese\/play\/|favlist|\/lists\/|collectiondetail|seriesdetail|space\.bilibili\.com\/\d+|\/list\/ml/.test(location.href); }
  var b = document.createElement('button');
  b.textContent = '⬇ 用資料助秘下載';
  b.style.cssText = 'position:fixed;right:22px;bottom:22px;z-index:2147483647;padding:12px 18px;border:0;border-radius:24px;'+
    'background:#fb7299;color:#fff;font:bold 16px "Microsoft JhengHei",sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.3);cursor:pointer';
  b.onclick = function(){ b.textContent='✓ 已送到下載畫面'; window.pywebview.api.send(location.href); setTimeout(function(){ b.textContent='⬇ 用資料助秘下載'; }, 2500); };
  function upd(){ b.style.display = want() ? 'block' : 'none'; }
  document.documentElement.appendChild(b); upd(); setInterval(upd, 1000);
})();
"""


class BrowseApi:
    """B 站瀏覽視窗按下「下載」→ 把網址交給主視窗的解析畫面。"""

    def __init__(self, main_win):
        self._main = main_win

    def send(self, url):
        if str(url).startswith("https://") and ("bilibili.com" in url or "b23.tv" in url):
            self._main.evaluate_js("window.App && App.fromBrowser(%s)" % json.dumps(url))
            try:
                self._main.restore()
                self._main.show()
            except Exception:
                pass
        return True


class NativeApi:
    """電腦功能（選檔、選資料夾、在檔案總管顯示、開網頁、B 站瀏覽視窗）。由伺服器呼叫，不直接給網頁。"""

    def __init__(self):
        self._window = None
        self._browse = None

    def pick_files(self, kind="any", multiple=True):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=multiple,
                                            file_types=FILE_TYPES.get(kind, FILE_TYPES["any"]))
        return list(r or [])

    def pick_folder(self, start=""):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=start or "")
        return r[0] if r else ""

    def save_dialog(self, name="", start=""):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.SAVE, directory=start or "", save_filename=name or "")
        if isinstance(r, (list, tuple)):
            r = r[0] if r else ""
        return r or ""

    def reveal(self, path):
        import subprocess
        if os.name == "nt":
            if os.path.isfile(path):
                subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
            elif os.path.isdir(path):
                os.startfile(path)
        elif os.path.exists(path):
            subprocess.Popen(["open", "-R", path])
        return True

    def open_url(self, url):
        import webbrowser
        if str(url).startswith(("https://", "http://")):
            webbrowser.open(url)
        return True

    def set_fullscreen(self, on):
        w = self._window
        if bool(getattr(w, "fullscreen", False)) != bool(on):
            w.toggle_fullscreen()
        return True

    def browse(self, url="https://www.bilibili.com/"):
        """開 B 站瀏覽視窗（已開著就換網址）。"""
        import webview
        if not str(url).startswith("https://"):
            url = "https://www.bilibili.com/"
        w = self._browse
        if w is not None:
            try:
                w.load_url(url)
                w.restore()
                w.show()
                return True
            except Exception:
                self._browse = None
        w = webview.create_window("B 站瀏覽（資料助秘bilibili影音下載）", url, width=1280, height=860,
                                  js_api=BrowseApi(self._window), text_select=True)

        def inject():
            try:
                w.evaluate_js(BROWSE_JS)
            except Exception:
                pass

        def closed():
            self._browse = None
        w.events.loaded += inject
        w.events.closed += closed
        self._browse = w
        return True

    def bring_front(self):
        try:
            self._window.restore()
            self._window.show()
        except Exception:
            pass


def run_web(port):
    os.environ.setdefault("BL_KEY", "dev")
    from bl import server
    server.KEY = os.environ["BL_KEY"]
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(port)
    print("http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY), flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.stop_database()


def run_desktop():
    from bl import APP_NAME, single
    if not single.acquire(wait=10.0):
        single.activate_existing()
        sys.exit(0)
    _log_to_file()
    if os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ZMS.Bilibili")
        except Exception:
            pass
    import webview
    from bl import server
    from bl.settings import data_dir
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(None)
    url = "http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY)
    api = NativeApi()
    win = webview.create_window(APP_NAME, url, width=1400, height=880, min_size=(1000, 640),
                                background_color="#fdf2f6", text_select=True, maximized=True)
    api._window = win
    server.STATE["native"] = api
    server.STATE["quit"] = lambda: win.destroy()

    def on_closed():
        b = api._browse
        if b is not None:
            try:
                b.destroy()
            except Exception:
                pass
        srv.shutdown()
        server.stop_database()

    win.events.closed += on_closed
    webview.start(gui="edgechromium" if os.name == "nt" else None, private_mode=False,
                  storage_path=os.path.join(data_dir(), "webview"), debug=bool(os.environ.get("BL_DEBUG")))
    server.stop_database()
    os._exit(0)


if __name__ == "__main__":
    if "--web" in sys.argv:
        i = sys.argv.index("--web")
        run_web(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 else 8810)
    else:
        run_desktop()

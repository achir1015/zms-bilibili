"""下載引擎：任務佇列、分片同時下載、斷點續傳、暫停／繼續／取消、限速、ffmpeg 合併、字幕彈幕封面 NFO 章節。

流程（每個任務）：
  1. 取得串流網址（每次開始都重新取，B 站網址約 2 小時失效）並依偏好挑畫質、編碼、音質
  2. 影片、音訊各自分成幾片同時下載到 <檔名>.parts/（進度存在 state.json，暫停或關程式後可以接著下載）
  3. ffmpeg 不重新編碼直接合併成 MP4（無損音訊時改 MKV），章節嵌入影片
  4. 另外存字幕（SRT）、彈幕（XML／ASS）、封面、NFO，並加入「學習彙整」
"""
import datetime
import json
import os
import shutil
import subprocess
import threading
import time
import traceback

import requests

from . import bili, convert, demo_source
from .tools import ffmpeg, render_name, safe_name

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
CHUNK_MIN = 2 * 1024 * 1024


class Stop(Exception):
    """暫停或取消。"""


class RateLimiter:
    """全部任務共用的限速（token bucket）；0＝不限。"""

    def __init__(self):
        self.kbps = 0
        self.lock = threading.Lock()
        self.allow = 0.0
        self.t = time.time()

    def take(self, n):
        if not self.kbps:
            return
        while True:
            with self.lock:
                now = time.time()
                rate = self.kbps * 1024
                self.allow = min(rate, self.allow + (now - self.t) * rate)
                self.t = now
                if self.allow >= n:
                    self.allow -= n
                    return
                need = (n - self.allow) / rate
            time.sleep(min(0.5, need))


class Live:
    """執行中任務的即時狀態（畫面每秒來拿，不必每次查資料庫）。"""

    def __init__(self, tid):
        self.tid = tid
        self.stage = "準備中"
        self.done = 0
        self.total = 0
        self.speed = 0.0
        self._hist = []
        self.lock = threading.Lock()
        self.stop = None         # None／'pause'／'cancel'

    def add(self, n):
        with self.lock:
            self.done += n
            now = time.time()
            self._hist.append((now, n))
            while self._hist and now - self._hist[0][0] > 3:
                self._hist.pop(0)
            span = max(0.5, now - self._hist[0][0]) if self._hist else 1
            self.speed = sum(x[1] for x in self._hist) / span

    def pct(self):
        return round(self.done * 100.0 / self.total, 1) if self.total else 0.0


class Manager:
    def __init__(self):
        self.db_factory = None
        self.live = {}
        self.limiter = RateLimiter()
        self.threads = []
        self.quit = threading.Event()
        self.wake = threading.Event()
        self.lock = threading.Lock()
        self.concurrent = 2
        self.on_done = None

    # ---------------------------------------------------------------- 啟停
    def start(self, db_factory, concurrent=2, kbps=0):
        self.db_factory = db_factory
        self.concurrent = max(1, min(6, int(concurrent or 2)))
        self.limiter.kbps = int(kbps or 0)
        db = db_factory()
        # 上次關程式時還在下載的 → 回到排隊（會從斷點接著下載）
        db.exec("UPDATE bl_task SET status='queued' WHERE status IN ('running','merging')")
        db.close()
        for i in range(6):
            t = threading.Thread(target=self._worker, args=(i,), daemon=True)
            t.start()
            self.threads.append(t)

    def configure(self, concurrent=None, kbps=None):
        if concurrent is not None:
            self.concurrent = max(1, min(6, int(concurrent)))
        if kbps is not None:
            self.limiter.kbps = int(kbps or 0)
        self.wake.set()

    def stop_all(self):
        self.quit.set()
        for lv in list(self.live.values()):
            lv.stop = "pause"
        self.wake.set()

    def kick(self):
        self.wake.set()

    # ---------------------------------------------------------------- 控制
    def pause(self, tid):
        lv = self.live.get(tid)
        if lv:
            lv.stop = "pause"

    def cancel(self, tid):
        lv = self.live.get(tid)
        if lv:
            lv.stop = "cancel"
            return True
        return False

    # ---------------------------------------------------------------- 工作執行緒
    def _claim(self, db):
        with self.lock:
            if len(self.live) >= self.concurrent:
                return None
            r = db.row("SELECT id FROM bl_task WHERE status='queued' ORDER BY id LIMIT 1")
            if not r:
                return None
            db.exec("UPDATE bl_task SET status='running', started_at=IFNULL(started_at, NOW()), message='' WHERE id=%s",
                    (r["id"],))
            self.live[r["id"]] = Live(r["id"])
            return r["id"]

    def _worker(self, n):
        db = None
        while not self.quit.is_set():
            try:
                if db is None:
                    db = self.db_factory()
                tid = self._claim(db)
                if not tid:
                    self.wake.wait(1.5)
                    self.wake.clear()
                    continue
                try:
                    self._run(db, tid)
                finally:
                    self.live.pop(tid, None)
                    self.wake.set()
            except Exception:
                traceback.print_exc()
                try:
                    db and db.close()
                except Exception:
                    pass
                db = None
                time.sleep(2)

    def _run(self, db, tid):
        lv = self.live[tid]
        row = db.row("SELECT * FROM bl_task WHERE id=%s", (tid,))
        try:
            res = Job(self, db, row, lv).run()
            db.exec("UPDATE bl_task SET status='done', progress=100, ended_at=NOW(), out_path=%s, size=%s, quality=%s, "
                    "files=%s, message=%s WHERE id=%s",
                    (res["out"], res["size"], res["quality"], json.dumps(res["files"], ensure_ascii=False),
                     res.get("message", ""), tid))
            if self.on_done:
                try:
                    self.on_done(db, tid)
                except Exception:
                    traceback.print_exc()
        except Stop:
            if lv.stop == "cancel":
                _cleanup_parts(row, db)
                db.exec("UPDATE bl_task SET status='cancelled', ended_at=NOW(), message='已取消' WHERE id=%s", (tid,))
            elif self.quit.is_set():
                db.exec("UPDATE bl_task SET status='queued', progress=%s WHERE id=%s", (lv.pct(), tid))
            else:
                db.exec("UPDATE bl_task SET status='paused', progress=%s, message='已暫停，按「繼續」會接著下載' "
                        "WHERE id=%s", (lv.pct(), tid))
        except Exception as e:
            if not isinstance(e, (bili.BiliError, DownloadError)):
                traceback.print_exc()
            db.exec("UPDATE bl_task SET status='failed', ended_at=NOW(), progress=%s, message=%s WHERE id=%s",
                    (lv.pct(), str(e)[:1000], tid))


class DownloadError(Exception):
    pass


def _client_for(db, row):
    """任務指定的 B 站帳號（沒有就用建立者自己的；再沒有用全公司共用的；都沒有＝未登入）。"""
    from . import vault
    opts = json.loads(row.get("options") or "{}")
    acc = None
    if opts.get("account_id"):
        acc = db.row("SELECT cookie FROM bl_account WHERE id=%s", (opts["account_id"],))
    if not acc:
        acc = db.row("SELECT cookie FROM bl_account WHERE owner=%s AND status='ok' ORDER BY id DESC LIMIT 1", (row["uid"],)) \
            or db.row("SELECT cookie FROM bl_account WHERE owner='' AND status='ok' ORDER BY id DESC LIMIT 1")
    return bili.Client(vault.dec(acc["cookie"]) if acc and acc.get("cookie") else "")


def task_paths(row, opts, company_out):
    it = task_item(row)
    base = opts.get("out_dir") or company_out
    folder = os.path.join(base, render_name(opts.get("naming_dir") or "{up}/{title}", it))
    name = render_name(opts.get("naming_file") or "{title}{p_suffix}", it)
    name = os.path.basename(name)
    return folder, name


def task_item(row):
    return dict(kind=row["kind"], bvid=row["bvid"], aid=row["aid"], cid=row["cid"], ep_id=row["ep_id"],
                title=row["title"], part=row["part"], page=row["page"], up_name=row["up_name"], up_mid=row["up_mid"],
                pubdate=row["pubdate"].timestamp() if isinstance(row.get("pubdate"), datetime.datetime) else 0,
                duration=row["duration"], cover=row["cover"],
                multi=bool(json.loads(row.get("options") or "{}").get("multi")))


def _cleanup_parts(row, db):
    try:
        opts = json.loads(row.get("options") or "{}")
        folder, name = task_paths(row, opts, opts.get("_out_dir") or "")
        shutil.rmtree(os.path.join(folder, "." + name + ".parts"), ignore_errors=True)
    except Exception:
        pass


class Job:
    def __init__(self, mgr, db, row, lv):
        self.mgr, self.db, self.row, self.lv = mgr, db, row, lv
        self.opts = json.loads(row.get("options") or "{}")
        self.it = task_item(row)

    def check(self):
        if self.lv.stop:
            raise Stop()

    def stage(self, s):
        self.lv.stage = s

    def run(self):
        o = self.opts
        self.stage("取得串流網址")
        cl = _client_for(self.db, self.row)
        self.client = cl
        info = cl.playinfo(self.it, int(o.get("quality") or 80))
        folder, name = task_paths(self.row, o, o.get("_out_dir") or "")
        os.makedirs(folder, exist_ok=True)
        parts = os.path.join(folder, "." + name + ".parts")
        os.makedirs(parts, exist_ok=True)
        if os.name == "nt":
            try:
                import ctypes
                ctypes.windll.kernel32.SetFileAttributesW(parts, 0x02)       # 隱藏暫存資料夾
            except Exception:
                pass
        audio_only = bool(o.get("audio_only"))
        v, a = bili.pick_streams(info, int(o.get("quality") or 80), o.get("codec") or "avc", o.get("audio") or "best")
        quality = ""
        streams = []
        if info["videos"] or info["audios"]:
            if v and not audio_only:
                streams.append(("video", v, os.path.join(parts, "video.m4s")))
                quality = "%s %s" % (v["label"], v["codec"].upper())
            if a:
                streams.append(("audio", a, os.path.join(parts, "audio.m4s")))
                quality = (quality + " ＋ " if quality else "") + "音訊 " + a["label"]
            if audio_only and not a:
                raise DownloadError("這部影片沒有獨立的音訊可以下載")
        elif info["durl"]:
            for i, d in enumerate(info["durl"]):
                streams.append(("seg%d" % i, d, os.path.join(parts, "seg%03d.flv" % i)))
            quality = "舊格式 FLV"
        else:
            raise DownloadError("取不到可下載的串流（可能需要登入、購買或大會員）")
        # 合計大小（先問每個串流的大小，進度條才準確）
        self.stage("計算大小")
        sizes = []
        for _, s, path in streams:
            sizes.append(self._size(s))
            self.check()
        self.lv.total = sum(sizes)
        self.lv.done = 0
        self.db.exec("UPDATE bl_task SET size=%s, quality=%s WHERE id=%s", (self.lv.total, quality, self.row["id"]))
        for (kind, s, path), size in zip(streams, sizes):
            self.stage({"video": "下載影片", "audio": "下載音訊"}.get(kind, "下載影片片段"))
            self._download(s, path, size)
        # 合併
        self.check()
        self.stage("合併影音")
        self.db.exec("UPDATE bl_task SET status='merging' WHERE id=%s", (self.row["id"],))
        files = {}
        v2 = cl.player_v2(self.it)
        chapters = demo_source.chapters(self.it) if self.it["kind"] == "demo" else bili.Client.chapters(v2)
        ext = ".mp4"
        if audio_only:
            ext = ".flac" if (a and a["id"] == 30251) else ".m4a"
        elif a and a["id"] == 30251:
            ext = ".mkv"
        out = os.path.join(folder, name + ext)
        if os.path.exists(out) and not o.get("overwrite") and os.path.normcase(out) != os.path.normcase(self.row.get("out_path") or ""):
            out = _unique(out)          # 同名檔案已存在（別的影片）→ 加 (2)；重試同一個任務則覆蓋
        self._merge(streams, out, chapters if o.get("chapters", True) else [], audio_only)
        conv = bili.s2t if o.get("s2t", True) else None
        base = os.path.splitext(out)[0]
        # 字幕
        sub_text = ""
        if o.get("subtitle", True):
            self.stage("下載字幕")
            try:
                subs = cl.subtitles(self.it, v2)
            except Exception:
                subs = []
            for i, (lan, doc, body) in enumerate(subs):
                p = base + ".srt" if i == 0 else base + "." + safe_name(lan) + ".srt"
                with open(p, "w", encoding="utf-8-sig") as f:
                    f.write(convert.srt(body, conv))
                files.setdefault("subtitles", []).append(p)
                if i == 0:
                    sub_text = convert.plain_text(body, conv)
        # 彈幕
        dm = o.get("danmaku", "ass")
        if dm and dm != "none":
            self.stage("下載彈幕")
            try:
                xml = cl.danmaku_xml(self.it)
                if dm in ("xml", "both"):
                    p = base + ".danmaku.xml"
                    with open(p, "w", encoding="utf-8") as f:
                        f.write(xml)
                    files["danmaku_xml"] = p
                if dm in ("ass", "both"):
                    w, h = (v["width"], v["height"]) if v and v.get("width") else (1920, 1080)
                    p = base + ".danmaku.ass"
                    with open(p, "w", encoding="utf-8-sig") as f:
                        f.write(convert.danmaku_ass(xml, w or 1920, h or 1080, size=max(24, int((h or 1080) / 22)),
                                                    conv=conv))
                    files["danmaku_ass"] = p
            except Exception as e:
                files["danmaku_error"] = str(e)
        # 封面、NFO
        if o.get("cover", True) and self.it.get("cover"):
            self.stage("下載封面")
            try:
                url = self.it["cover"]
                url = "https:" + url if url.startswith("//") else url
                r = cl.s.get(url, timeout=30) if not url.startswith("http://127.0.0.1") else requests.get(url, timeout=30)
                if r.ok:
                    p = base + ".jpg"
                    with open(p, "wb") as f:
                        f.write(r.content)
                    files["cover"] = p
                    if o.get("nfo"):
                        shutil.copyfile(p, os.path.join(folder, "poster.jpg"))
            except Exception:
                pass
        if o.get("nfo"):
            p = base + ".nfo"
            with open(p, "w", encoding="utf-8") as f:
                f.write(convert.nfo(dict(title=(self.it["title"] + (" " + self.it["part"] if self.it.get("multi") else "")),
                                         original=self.it["title"], descr=o.get("descr", ""), up=self.it["up_name"],
                                         date=self.row["pubdate"].strftime("%Y-%m-%d") if self.row.get("pubdate") else "",
                                         duration=self.it["duration"], id=self.it["bvid"] or self.it["ep_id"],
                                         tags=o.get("tags") or [])))
            files["nfo"] = p
        shutil.rmtree(parts, ignore_errors=True)
        files["sub_text"] = sub_text[:200000]
        return dict(out=out, size=os.path.getsize(out), quality=quality, files=files,
                    message="完成：%s" % os.path.basename(out))

    # ---------------------------------------------------------------- 下載單一串流
    def _urls(self, s):
        return [u for u in [s.get("url")] + list(s.get("backup") or []) if u]

    def _get(self, url, **kw):
        headers = kw.pop("headers", {})
        if url.startswith("http://127.0.0.1"):
            return requests.get(url, headers=headers, timeout=30, **kw)
        return self.client.s.get(url, headers=headers, timeout=30, **kw)

    def _size(self, s):
        if s.get("size"):
            return int(s["size"])
        last = None
        for u in self._urls(s):
            try:
                r = self._get(u, headers={"Range": "bytes=0-0"}, stream=True)
                r.close()
                cr = r.headers.get("Content-Range", "")
                if "/" in cr:
                    return int(cr.rsplit("/", 1)[1])
                if r.ok and r.headers.get("Content-Length"):
                    return int(r.headers["Content-Length"])
                last = "HTTP %d" % r.status_code
            except requests.RequestException as e:
                last = str(e)
        raise DownloadError("無法取得檔案大小（%s）" % last)

    def _download(self, s, path, size):
        """分片同時下載；state.json 記每片完成多少，暫停後接著下載。"""
        state_p = path + ".state.json"
        n = max(1, min(16, int(self.opts.get("chunks") or 4)))
        if size < CHUNK_MIN * 2:
            n = 1
        st = None
        if os.path.isfile(state_p) and os.path.isfile(path):
            try:
                st = json.load(open(state_p, encoding="utf-8"))
                if st.get("size") != size:
                    st = None
            except ValueError:
                st = None
        if not st:
            step = size // n
            st = dict(size=size, chunks=[[i * step, (size - 1) if i == n - 1 else (i + 1) * step - 1, 0] for i in range(n)])
            with open(path, "wb") as f:
                f.truncate(size)
        if os.path.isfile(path) and os.path.getsize(path) != size:
            with open(path, "r+b") as f:
                f.truncate(size)
        self.lv.add(sum(c[2] for c in st["chunks"]))
        lock = threading.Lock()
        errors = []

        def save():
            with lock:
                tmp = state_p + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(st, f)
                os.replace(tmp, state_p)

        def worker(c):
            tries = 0
            urls = self._urls(s)
            while c[0] + c[2] <= c[1]:
                if self.lv.stop:
                    return
                start = c[0] + c[2]
                url = urls[tries % len(urls)]
                try:
                    with self._get(url, headers={"Range": "bytes=%d-%d" % (start, c[1])}, stream=True) as r:
                        if r.status_code not in (200, 206):
                            raise DownloadError("伺服器回應 HTTP %d" % r.status_code)
                        if r.status_code == 200 and start > 0:
                            raise DownloadError("伺服器不支援分段下載")
                        with open(path, "r+b") as f:
                            f.seek(start)
                            last = time.time()
                            for buf in r.iter_content(64 * 1024):
                                if self.lv.stop:
                                    break
                                if not buf:
                                    continue
                                remain = c[1] - (c[0] + c[2]) + 1
                                buf = buf[:remain]
                                self.mgr.limiter.take(len(buf))
                                f.write(buf)
                                c[2] += len(buf)
                                self.lv.add(len(buf))
                                if time.time() - last > 1.5:
                                    f.flush()
                                    save()
                                    last = time.time()
                                if c[0] + c[2] > c[1]:
                                    break
                    tries = 0
                except Exception as e:
                    tries += 1
                    if tries > 6:
                        errors.append(str(e))
                        return
                    time.sleep(min(10, tries * 1.5))

        ths = [threading.Thread(target=worker, args=(c,), daemon=True) for c in st["chunks"] if c[0] + c[2] <= c[1]]
        for t in ths:
            t.start()
        for t in ths:
            t.join()
        save()
        self.check()
        if errors:
            raise DownloadError("下載中斷：%s（按「重試」會從斷點接著下載）" % errors[0])
        if any(c[0] + c[2] <= c[1] for c in st["chunks"]):
            raise DownloadError("下載不完整，請按「重試」")

    # ---------------------------------------------------------------- 合併
    def _merge(self, streams, out, chapters, audio_only):
        ff = ffmpeg()
        tmp = out + ".merging" + os.path.splitext(out)[1]
        cmd = [ff, "-y", "-loglevel", "error"]
        paths = [p for _, _, p in streams]
        kinds = [k for k, _, _ in streams]
        if kinds and kinds[0].startswith("seg"):
            lst = out + ".list.txt"
            with open(lst, "w", encoding="utf-8") as f:
                for p in paths:
                    f.write("file '%s'\n" % p.replace("'", "'\\''"))
            cmd += ["-f", "concat", "-safe", "0", "-i", lst]
            maps = []
        else:
            for p in paths:
                cmd += ["-i", p]
            maps = []
            for i in range(len(paths)):
                maps += ["-map", "%d" % i]
        meta = None
        if chapters and not audio_only:
            meta = out + ".chapters.txt"
            with open(meta, "w", encoding="utf-8") as f:
                f.write(convert.chapters_meta(chapters, self.it.get("duration") or 0))
            cmd += ["-i", meta, "-map_metadata", str(len(paths)), "-map_chapters", str(len(paths))]
        cmd += maps + ["-c", "copy"]
        if out.endswith((".mp4", ".m4a")):
            cmd += ["-movflags", "+faststart"]
        cmd += ["-metadata", "title=%s" % (self.it["title"] + ((" " + self.it["part"]) if self.it.get("multi") else "")),
                "-metadata", "artist=%s" % self.it["up_name"], "-metadata", "comment=%s" % (self.row.get("source_url") or ""),
                tmp]
        r = subprocess.run(cmd, capture_output=True, text=True, creationflags=NO_WINDOW, encoding="utf-8", errors="replace")
        for p in (meta, out + ".list.txt"):
            if p and os.path.isfile(p):
                os.remove(p)
        if r.returncode != 0 or not os.path.isfile(tmp):
            if os.path.isfile(tmp):
                os.remove(tmp)
            raise DownloadError("合併影音失敗：%s" % (r.stderr or "")[-400:])
        os.replace(tmp, out)


def _unique(path):
    base, ext = os.path.splitext(path)
    i = 2
    while os.path.exists("%s (%d)%s" % (base, i, ext)):
        i += 1
    return "%s (%d)%s" % (base, i, ext)


MANAGER = Manager()

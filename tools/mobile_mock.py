"""開發測試用：模擬「手機 App 外殼」的 /__bili/… 功能（和 iPhone／iPad 的 LocalServer.swift 同樣的約定），
在電腦瀏覽器就能測手機版連真的 B 站：解析、下載、字幕、彈幕、學習彙整播放。
用法：python tools/mobile_mock.py [連接埠，預設 8820]  →  開 http://127.0.0.1:8820/
檔案存到 data/mobile_mock/（不會進 git）。"""
import json
import os
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import requests

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STORE = os.path.join(HERE, "data", "mobile_mock")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({"User-Agent": UA, "Referer": "https://www.bilibili.com/", "Origin": "https://www.bilibili.com"})
DL = {}
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json",
        ".png": "image/png", ".jpg": "image/jpeg", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".ico": "image/x-icon", ".srt": "text/plain; charset=utf-8",
        ".webmanifest": "application/manifest+json", ".ass": "text/plain; charset=utf-8", ".xml": "text/xml"}


def safe(rel):
    parts = [p for p in rel.replace("\\", "/").split("/") if p not in ("", ".", "..")]
    return os.path.join(STORE, *parts)


def download(id_, urls, rel):
    d = DL[id_]
    for u in urls:
        try:
            with S.get(u, stream=True, timeout=30) as r:
                if r.status_code != 200:
                    raise RuntimeError("HTTP %d" % r.status_code)
                d["total"] = int(r.headers.get("Content-Length") or 0)
                d["done"] = 0
                p = safe(rel)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "wb") as f:
                    for chunk in r.iter_content(256 * 1024):
                        if d["stop"]:
                            d["state"] = "stopped"
                            return
                        f.write(chunk)
                        d["done"] += len(chunk)
            d["state"] = "done"
            return
        except Exception as e:  # noqa: BLE001
            d["error"] = str(e)
    d["state"] = "failed"


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, code, data, ctype="application/json; charset=utf-8", extra=None):
        if not isinstance(data, (bytes, bytearray)):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}
        path = urllib.parse.unquote(u.path)
        if path == "/__bili/req":
            try:
                h = {"Referer": q["ref"]} if q.get("ref") else {}
                r = S.get(q["u"], headers=h, timeout=20)
                self.send(200, r.content, r.headers.get("Content-Type", "application/octet-stream"), {"X-Bili-Status": str(r.status_code), "X-Bili-Url": r.url})
            except Exception as e:  # noqa: BLE001
                self.send(200, str(e).encode(), "text/plain; charset=utf-8", {"X-Bili-Status": "0"})
            return
        if path == "/__bili/cookie":
            self.send(200, "; ".join("%s=%s" % (c.name, c.value) for c in S.cookies).encode(), "text/plain; charset=utf-8")
            return
        if path == "/__bili/dl":
            d = DL.get(q.get("id"), {"state": "failed", "error": "下載已中斷"})
            self.send(200, {k: v for k, v in d.items() if k != "stop"})
            return
        if path == "/__bili/file":
            return self.file(safe(q.get("p", "")))
        if path in ("", "/"):
            path = "/index.html"
        p = os.path.join(HERE, *[x for x in path.split("/") if x and x != ".."])
        if path == "/index.html":
            html = open(p, encoding="utf-8").read().replace("<script src=\"js/version.js\">", "<script>window.ZMSIOS={version:'mock'};</script><script src=\"js/version.js\">")
            return self.send(200, html.encode(), MIME[".html"])
        return self.file(p)

    def file(self, p):
        if not os.path.isfile(p):
            return self.send(404, b"", "text/plain")
        size = os.path.getsize(p)
        ctype = MIME.get(os.path.splitext(p)[1].lower(), "application/octet-stream")
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        code = 200
        if rng and rng.startswith("bytes="):
            a, _, b = rng[6:].split(",")[0].partition("-")
            start = int(a) if a else max(0, size - int(b))
            end = min(int(b), size - 1) if a and b else size - 1
            code = 206
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if code == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        with open(p, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                b = f.read(min(left, 1 << 20))
                if not b:
                    break
                try:
                    self.wfile.write(b)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    return
                left -= len(b)

    def do_POST(self):
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}
        path = u.path
        data = self.body()
        if path == "/__bili/cookie":
            S.cookies.clear()
            for part in data.decode("utf-8").split(";"):
                if "=" in part:
                    k, v = part.split("=", 1)
                    S.cookies.set(k.strip(), v.strip(), domain=".bilibili.com")
            return self.send(200, {"ok": True})
        if path == "/__bili/save":
            p = safe(q["p"])
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "wb").write(data)
            return self.send(200, {"path": q["p"]})
        if path == "/__bili/dl":
            b = json.loads(data)
            DL[b["id"]] = {"state": "running", "done": 0, "total": 0, "error": "", "stop": False}
            threading.Thread(target=download, args=(b["id"], b["urls"], b["path"]), daemon=True).start()
            return self.send(200, {"ok": True})
        if path == "/__bili/dlstop":
            if q.get("id") in DL:
                DL[q["id"]]["stop"] = True
            return self.send(200, {"ok": True})
        if path == "/__bili/del":
            p = safe(q.get("p", ""))
            if os.path.isfile(p):
                os.remove(p)
            return self.send(200, {"ok": True})
        if path == "/__bili/open":
            return self.send(200, {"ok": True})
        if path == "/__save":
            p = safe("匯出/" + q.get("name", "file"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "wb").write(data)
            return self.send(200, {"ok": True})
        self.send(404, {"error": "not found"})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8820
    os.makedirs(STORE, exist_ok=True)
    print("手機版模擬：http://127.0.0.1:%d/" % port, flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()

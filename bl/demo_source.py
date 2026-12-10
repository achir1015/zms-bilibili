"""虛擬範例來源（虛擬 B 站）：不用網路、不用帳號，也能完整練習「解析 → 選畫質 → 下載 → 合併 → 字幕彈幕 → 學習彙整」。

* 範例網址：demo:BVdemo01（3 P 課程）、demo:BVdemo02（單集影片）、demo:BVdemo03（有章節的講座）、demo:list（虛擬收藏夾）
* 影片與音訊是第一次使用時用 ffmpeg 在本機產生的測試畫面＋提示音（每段 12～20 秒），放在資料夾 demo_media/，
  由本機伺服器 /demo-media/ 提供（支援分段下載），所以下載、暫停、續傳、合併都和真的 B 站一樣。
"""
import os
import random
import subprocess
import threading

from .settings import data_dir

PORT = {"port": 0, "key": ""}          # 由 server.serve 設定
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_lock = threading.Lock()

UP = ("資料助秘教室", 10001)
CATALOG = {
    "BVdemo01": dict(title="Python 入門三分鐘（虛擬範例）", cover_color="0x1b3f8b", descr="虛擬範例課程：變數、迴圈、函式，各一小段。",
                     pages=[("第一課 變數與資料型態", 14, "testsrc2", 440),
                            ("第二課 迴圈", 12, "smptebars", 523),
                            ("第三課 函式", 16, "rgbtestsrc", 659)],
                     subs=[["大家好，歡迎來到 Python 入門。", "變數就像貼了標籤的盒子。", "數字、文字、清單都是常見的資料型態。"],
                           ["迴圈可以重複做同一件事。", "for 迴圈會一個一個拿出清單裡的東西。", "while 迴圈在條件成立時一直執行。"],
                           ["函式把常用的步驟包起來。", "用 def 定義函式，用括號呼叫它。", "函式可以回傳結果給呼叫的人。"]]),
    "BVdemo02": dict(title="台灣夜市小吃巡禮（虛擬範例）", cover_color="0xb45309", descr="虛擬範例影片：示範單集影片下載、彈幕轉字幕。",
                     pages=[("", 18, "mandelbrot", 392)],
                     subs=[["今天來逛夜市。", "第一站是蚵仔煎，外酥內嫩。", "接著來一杯珍珠奶茶。", "最後用大腸包小腸收尾。"]]),
    "BVdemo03": dict(title="Excel 樞紐分析講座（虛擬範例，含章節）", cover_color="0x15803d", descr="虛擬範例講座：示範章節標記嵌入影片。",
                     pages=[("", 20, "life", 587)],
                     subs=[["這堂課介紹樞紐分析表。", "先選取資料範圍。", "把欄位拖到列與值。", "最後加上篩選器就完成了。"]],
                     chapters=[(0, 5, "開場"), (5, 10, "選取資料"), (10, 15, "拖曳欄位"), (15, 20, "篩選器")]),
}
DANMAKU = ["前排", "講得好清楚", "收藏了", "原來如此", "學到了", "感謝分享", "第一次看懂", "畫質好好", "這段重要",
           "筆記筆記", "UP 主辛苦了", "已三連", "我也想去", "好餓", "看完就會了"]


def media_dir():
    d = os.path.join(data_dir(), "demo_media")
    os.makedirs(d, exist_ok=True)
    return d


def _ffmpeg():
    from .tools import ffmpeg
    return ffmpeg()


def ensure_media():
    """第一次使用時產生虛擬影片與音訊（每個分 P：720P 與 360P 影片各一、音訊一）。"""
    with _lock:
        d = media_dir()
        for bv, v in CATALOG.items():
            for i, (_, sec, src, freq) in enumerate(v["pages"], 1):
                for h, w in ((720, 1280), (360, 640)):
                    p = os.path.join(d, "%s_p%d_%d.mp4" % (bv, i, h))
                    if not os.path.isfile(p):
                        lavfi = "%s=size=%dx%d:rate=25" % (src, w, h) if src not in ("life", "mandelbrot") else \
                            "%s=size=%dx%d:rate=25,format=yuv420p" % (src, w, h)
                        _run([_ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", lavfi, "-t", str(sec),
                              "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-maxrate", "%dk" % (h * 2), "-bufsize", "%dk" % (h * 4),
                              "-pix_fmt", "yuv420p", "-an",
                              "-movflags", "+faststart", p + ".tmp.mp4"])
                        os.replace(p + ".tmp.mp4", p)
                a = os.path.join(d, "%s_p%d_audio.m4a" % (bv, i))
                if not os.path.isfile(a):
                    _run([_ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                          "sine=frequency=%d:sample_rate=44100:beep_factor=4" % freq, "-t", str(sec), "-c:a", "aac",
                          "-b:a", "96k", a + ".tmp.m4a"])
                    os.replace(a + ".tmp.m4a", a)
            c = os.path.join(d, "%s_cover.jpg" % bv)
            if not os.path.isfile(c):
                _cover(c, v)
        return d


def _font(size):
    from PIL import ImageFont
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for p in (os.path.join(here, "tools", "fonts", "NotoSansTC-VF.ttf"), r"C:\Windows\Fonts\msjhbd.ttc",
              r"C:\Windows\Fonts\msjh.ttc", "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc"):
        try:
            f = ImageFont.truetype(p, size)
            try:
                f.set_variation_by_name("Bold")
            except Exception:
                pass
            return f
        except Exception:
            continue
    return ImageFont.load_default()


def _cover(path, v):
    """虛擬範例封面：主色漸層＋大標題＋播放鍵（用 Pillow 畫，中文字才不會變方塊）。"""
    from PIL import Image, ImageDraw
    W, H = 1280, 720
    base = tuple(int(v["cover_color"][i:i + 2], 16) for i in (2, 4, 6))
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        t = y / H
        d.line([(0, y), (W, y)], fill=tuple(int(base[i] * (1 - t) + (251, 114, 153)[i] * t * 0.55 + base[i] * t * 0.45) for i in range(3)))
    d.rounded_rectangle([60, 60, W - 60, H - 60], radius=40, outline=(255, 255, 255), width=6)
    title = v["title"].replace("（虛擬範例）", "").replace("（虛擬範例，含章節）", "")
    size = 110 if len(title) <= 9 else 84
    d.text((W / 2, 250), title, font=_font(size), fill=(255, 255, 255), anchor="mm")
    cx, cy = W / 2, 470
    d.ellipse([cx - 80, cy - 80, cx + 80, cy + 80], fill=(255, 255, 255))
    d.polygon([(cx - 26, cy - 44), (cx - 26, cy + 44), (cx + 50, cy)], fill=base)
    d.rounded_rectangle([90, H - 150, 420, H - 90], radius=24, fill=(255, 255, 255))
    d.text((255, H - 120), "資料助秘 虛擬範例", font=_font(34), fill=base, anchor="mm")
    img.save(path, quality=88)


def _run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True, creationflags=NO_WINDOW, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError("產生虛擬範例影片失敗：" + (r.stderr or "")[-300:])


def _url(name):
    return "http://127.0.0.1:%d/demo-media/%s?k=%s" % (PORT["port"], name, PORT["key"])


def _items(bv):
    v = CATALOG[bv]
    multi = len(v["pages"]) > 1
    return [dict(kind="demo", bvid=bv, aid=0, cid=int(bv[-2:]) * 100 + i, ep_id=0, title=v["title"], part=p[0], page=i,
                 up_name=UP[0], up_mid=UP[1], pubdate=1764547200 + int(bv[-2:]) * 86400, duration=p[1],
                 cover=_url("%s_cover.jpg" % bv), selected=True, multi=multi, descr=v["descr"])
            for i, p in enumerate(v["pages"], 1)]


def resolve(ref):
    from .bili import BiliError
    ref = (ref or "").strip()
    if ref.lower() in ("list", "fav", "favlist"):
        items = []
        for bv in CATALOG:
            it = dict(_items(bv)[0], cid=0, page=0, part="", expand=True, pages=len(CATALOG[bv]["pages"]),
                      duration=sum(p[1] for p in CATALOG[bv]["pages"]))
            items.append(it)
        return dict(type="fav", title="虛擬收藏夾：學習清單", subtitle="虛擬範例　共 %d 部" % len(items),
                    cover="", items=items, has_more=False, page=1)
    bv = next((k for k in CATALOG if k.lower() == ref.lower()), None)
    if not bv:
        raise BiliError("找不到虛擬範例 %s（可用 demo:BVdemo01、demo:BVdemo02、demo:BVdemo03、demo:list）" % ref)
    v = CATALOG[bv]
    items = _items(bv)
    return dict(type="video", title=v["title"], subtitle="UP 主：%s　共 %d P（虛擬範例）" % (UP[0], len(items)),
                cover=items[0]["cover"], items=items, has_more=False, page=1, season=None, descr=v["descr"])


def expand(it):
    return _items(it["bvid"])


def playinfo(it):
    ensure_media()
    bv, p = it["bvid"], int(it.get("page") or 1)
    videos = []
    for qn, h, w in ((64, 720, 1280), (32, 360, 640)):
        name = "%s_p%d_%d.mp4" % (bv, p, h)
        videos.append(dict(id=qn, label={64: "720P 高清", 32: "480P 清晰"}[qn], codec="avc", width=w, height=h,
                           bandwidth=0, url=_url(name), backup=[]))
    audios = [dict(id=30232, label="132K", bandwidth=0, url=_url("%s_p%d_audio.m4a" % (bv, p)), backup=[])]
    return dict(videos=videos, audios=audios, accept=[dict(qn=64, label="720P 高清"), dict(qn=32, label="480P 清晰")],
                durl=[], timelength=CATALOG[bv]["pages"][p - 1][1])


def subtitles(it):
    v = CATALOG[it["bvid"]]
    p = int(it.get("page") or 1)
    lines = v["subs"][p - 1]
    total = v["pages"][p - 1][1]
    step = total / len(lines)
    body = [dict({"from": round(i * step, 2), "to": round((i + 1) * step - 0.2, 2), "content": t}) for i, t in enumerate(lines)]
    return [("zh-Hant", "中文（繁體）", body)]


def chapters(it):
    v = CATALOG[it["bvid"]]
    return [dict(start=a, end=b, title=t) for a, b, t in v.get("chapters") or []]


def danmaku(it):
    v = CATALOG[it["bvid"]]
    total = v["pages"][int(it.get("page") or 1) - 1][1]
    rnd = random.Random(it["cid"])
    rows = []
    for i in range(40):
        t = rnd.uniform(0, total - 1)
        mode = rnd.choice([1, 1, 1, 1, 5, 4])
        color = rnd.choice([16777215, 16777215, 16777215, 16711680, 65280, 16776960, 52479])
        rows.append('<d p="%.3f,%d,25,%d,1764547200,0,demo,%d">%s</d>' % (t, mode, color, i, rnd.choice(DANMAKU)))
    return '<?xml version="1.0" encoding="UTF-8"?><i><chatid>%d</chatid>%s</i>' % (it["cid"], "".join(rows))

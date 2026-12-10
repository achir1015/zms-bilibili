"""產生線上版／手機版用的虛擬範例：assets/demo/（每個分 P 一個含聲音的小 MP4、封面、catalog.json）。
電腦版用 bl/demo_source.py 現場產生（影片、音訊分開，練習合併）；手機與網頁沒有 FFmpeg，所以先做好放進來。
用法：python tools/make_demo_assets.py"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from bl import demo_source as D  # noqa: E402
from bl.tools import ffmpeg  # noqa: E402

OUT = os.path.join(HERE, "assets", "demo")
os.makedirs(OUT, exist_ok=True)
cat = {}
for bv, v in D.CATALOG.items():
    pages = []
    for i, (part, sec, src, freq) in enumerate(v["pages"], 1):
        name = "%s_p%d.mp4" % (bv, i)
        p = os.path.join(OUT, name)
        if not os.path.isfile(p):
            lavfi = ("cellauto=rule=110:size=640x360:rate=25,format=yuv420p" if src == "life" else
                     "%s=size=640x360:rate=25,format=yuv420p" % src)
            subprocess.run([ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", lavfi, "-f", "lavfi", "-i",
                            "sine=frequency=%d:sample_rate=44100:beep_factor=4" % freq, "-t", str(sec),
                            "-c:v", "libx264", "-preset", "veryfast", "-crf", "34", "-maxrate", "500k", "-bufsize", "1000k",
                            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "48k", "-shortest", "-movflags", "+faststart", p],
                           check=True)
        it = dict(bvid=bv, page=i, cid=D._items(bv)[i - 1]["cid"])
        pages.append(dict(part=part, duration=sec, file=name, subs=D.subtitles(it)[0][2], danmaku=D.danmaku(it)))
    c = os.path.join(OUT, "%s_cover.jpg" % bv)
    if not os.path.isfile(c):
        D._cover(c, v)
        from PIL import Image
        Image.open(c).resize((640, 360)).save(c, quality=82)
    cat[bv] = dict(title=v["title"], descr=v["descr"], up=D.UP[0], up_mid=D.UP[1], cover="%s_cover.jpg" % bv,
                   chapters=v.get("chapters") or [], pages=pages, aid=D._items(bv)[0]["aid"], pubdate=D._items(bv)[0]["pubdate"])
with open(os.path.join(OUT, "catalog.json"), "w", encoding="utf-8") as f:
    json.dump(cat, f, ensure_ascii=False)
print("完成", sum(os.path.getsize(os.path.join(OUT, x)) for x in os.listdir(OUT)) // 1024, "KB")

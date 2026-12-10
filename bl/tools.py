"""共用小工具：找 ffmpeg、安全檔名、命名規則、預設下載資料夾。"""
import datetime
import os
import re
import shutil
import sys

_ff = None


def ffmpeg():
    """安裝版附帶的 ffmpeg（imageio-ffmpeg 內建的靜態版）→ 系統 PATH。"""
    global _ff
    if _ff and os.path.isfile(_ff):
        return _ff
    try:
        import imageio_ffmpeg
        _ff = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        _ff = shutil.which("ffmpeg")
    if not _ff:
        raise RuntimeError("找不到 ffmpeg（合併影音需要），請重新安裝本程式")
    return _ff


_BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


def safe_name(s, limit=120):
    s = _BAD.sub("_", str(s or "")).strip().rstrip(". ")
    s = re.sub(r"\s+", " ", s)
    return (s[:limit].rstrip(". ") or "未命名")


def default_out_dir():
    home = os.path.expanduser("~")
    for d in (os.path.join(home, "Videos"), os.path.join(home, "OneDrive", "Videos"), os.path.join(home, "Movies")):
        if os.path.isdir(d):
            return os.path.join(d, "資料助秘bilibili下載")
    return os.path.join(home, "資料助秘bilibili下載")


FIELDS = [
    ("title", "影片標題"), ("part", "分 P／集數標題"), ("p", "第幾 P"), ("p_suffix", "多 P 時自動加「 - P2 分P標題」"),
    ("bvid", "BV 號"), ("up", "UP 主暱稱"), ("up_mid", "UP 主編號"), ("date", "發布日期 2026-01-31"),
    ("year", "發布年份"), ("quality", "畫質"), ("kind", "類型（影片／番劇／課程）"),
]


def render_name(tpl, it, quality=""):
    """把命名規則（如 {up}/{title}）換成實際文字；每一層資料夾名稱都會去掉不合法字元。"""
    pub = it.get("pubdate") or 0
    try:
        d = datetime.datetime.fromtimestamp(int(pub)) if pub and not isinstance(pub, datetime.datetime) else pub
    except (ValueError, OSError, TypeError):
        d = None
    page = int(it.get("page") or 1)
    multi = bool(it.get("multi"))
    part = it.get("part") or ""
    vals = dict(title=it.get("title", ""), part=part, p="P%d" % page, bvid=it.get("bvid", ""), up=it.get("up_name", ""),
                up_mid=str(it.get("up_mid", "")), date=d.strftime("%Y-%m-%d") if d else "",
                year=d.strftime("%Y") if d else "", quality=quality,
                kind={"bangumi": "番劇", "cheese": "課程", "demo": "虛擬範例"}.get(it.get("kind"), "影片"),
                p_suffix=(" - P%d %s" % (page, part)).rstrip() if multi else "")
    out = re.sub(r"\{(\w+)\}", lambda m: str(vals.get(m.group(1), m.group(0))), tpl or "{title}")
    parts = [safe_name(x) for x in re.split(r"[\\/]+", out) if x.strip()]
    return os.path.join(*parts) if parts else "未命名"


def frozen():
    return bool(getattr(sys, "frozen", False))

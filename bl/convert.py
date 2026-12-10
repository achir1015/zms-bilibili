"""格式轉換：CC 字幕 → SRT、彈幕 XML → ASS 字幕、NFO（Emby／Jellyfin 媒體庫）、章節（ffmpeg 中繼資料）。"""
import html
import re
import xml.etree.ElementTree as ET


def _ts(sec, comma=True):
    ms = int(round(float(sec) * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return "%02d:%02d:%02d%s%03d" % (h, m, s, "," if comma else ".", ms)


def srt(body, conv=None):
    out = []
    for i, x in enumerate(body, 1):
        text = str(x.get("content", "")).strip()
        if conv:
            text = conv(text)
        out.append("%d\n%s --> %s\n%s\n" % (i, _ts(x.get("from", 0)), _ts(x.get("to", 0)), text))
    return "\n".join(out)


def plain_text(body, conv=None):
    t = "\n".join(str(x.get("content", "")).strip() for x in body)
    return conv(t) if conv else t


def danmaku_list(xml_text):
    """[(時間秒, 模式, 字級, 顏色, 文字)]，依時間排序。"""
    xml_text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", xml_text or "")
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    out = []
    for d in root.iter("d"):
        p = (d.get("p") or "").split(",")
        if len(p) < 4 or not d.text:
            continue
        try:
            out.append((float(p[0]), int(p[1]), int(p[2]), int(p[3]), d.text))
        except ValueError:
            continue
    out.sort(key=lambda x: x[0])
    return out


def danmaku_ass(xml_text, width=1920, height=1080, font="Microsoft JhengHei", size=48, duration=10.0, fixed=5.0,
                alpha=0.25, area=0.75, conv=None):
    """彈幕轉成 ASS 字幕：捲動彈幕分行由右往左；頂部／底部彈幕置中停留。
    area＝彈幕最多佔畫面高度的比例；alpha＝透明度（0 不透明～1 全透明）。"""
    items = danmaku_list(xml_text)
    a = "%02X" % int(max(0, min(1, alpha)) * 255)
    head = ("[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n"
            "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
            "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
            "MarginL, MarginR, MarginV, Encoding\n"
            "Style: DM,%s,%d,&H%sFFFFFF,&H%sFFFFFF,&H%s000000,&H%s000000,1,0,0,0,100,100,0,0,1,2,0,7,0,0,0,1\n\n"
            "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
            % (width, height, font, size, a, a, a, a))
    line_h = size + 6
    rows = max(1, int(height * area / line_h))
    scroll_free = [0.0] * rows      # 每一行最早可以放下一條的時間
    top_free = [0.0] * rows
    bot_free = [0.0] * rows
    ev = []
    for t, mode, fs, color, text in items:
        text = (conv(text) if conv else text).replace("\n", " ").replace("{", "｛").replace("}", "｝")
        w = len(text) * size
        col = "{\\c&H%02X%02X%02X&}" % (color & 255, (color >> 8) & 255, (color >> 16) & 255) if color != 0xFFFFFF else ""
        if mode in (1, 2, 3, 6):
            speed = (width + w) / duration
            row = next((r for r in range(rows) if scroll_free[r] <= t), None)
            if row is None:
                continue                         # 太擠就略過，避免整片蓋住畫面
            scroll_free[row] = t + (w + 20) / speed
            y = row * line_h
            ev.append((t, t + duration, "{\\move(%d,%d,%d,%d)}%s%s" % (width, y, -w, y, col, text)))
        elif mode in (4, 5):
            free = top_free if mode == 5 else bot_free
            row = next((r for r in range(rows) if free[r] <= t), None)
            if row is None:
                continue
            free[row] = t + fixed
            y = row * line_h if mode == 5 else height - (row + 1) * line_h
            ev.append((t, t + fixed, "{\\an8\\pos(%d,%d)}%s%s" % (width // 2, y, col, text)))
    body = "".join("Dialogue: 0,%s,%s,DM,,0,0,0,,%s\n" % (_ts(s, False)[1:-1], _ts(e, False)[1:-1], txt)
                   for s, e, txt in ev)
    return head + body


def nfo(meta):
    """Emby／Jellyfin 的 movie.nfo（影片標題、簡介、UP 主、發布日期、標籤）。"""
    def e(k):
        return html.escape(str(meta.get(k) or ""))
    tags = "".join("  <tag>%s</tag>\n" % html.escape(t) for t in meta.get("tags") or [])
    return ("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<movie>\n"
            "  <title>%s</title>\n  <originaltitle>%s</originaltitle>\n  <plot>%s</plot>\n  <studio>bilibili</studio>\n"
            "  <director>%s</director>\n  <premiered>%s</premiered>\n  <year>%s</year>\n  <runtime>%s</runtime>\n"
            "  <uniqueid type=\"bilibili\" default=\"true\">%s</uniqueid>\n  <thumb aspect=\"poster\">poster.jpg</thumb>\n%s"
            "</movie>\n" % (e("title"), e("original"), e("descr"), e("up"), e("date"), e("date")[:4],
                            int((meta.get("duration") or 0) / 60), e("id"), tags))


def chapters_meta(chapters, total):
    """ffmpeg FFMETADATA1 章節檔內容。"""
    out = [";FFMETADATA1"]
    for i, c in enumerate(chapters):
        start = int(c["start"] * 1000)
        end = int((c.get("end") or (chapters[i + 1]["start"] if i + 1 < len(chapters) else total)) * 1000)
        if end <= start:
            continue
        title = str(c["title"]).replace("=", "\\=").replace(";", "\\;").replace("#", "\\#").replace("\n", " ")
        out += ["[CHAPTER]", "TIMEBASE=1/1000", "START=%d" % start, "END=%d" % end, "title=" + title]
    return "\n".join(out) + "\n"

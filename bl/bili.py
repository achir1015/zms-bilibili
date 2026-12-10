"""bilibili 網站介面（只用公開網頁介面，和瀏覽器看影片時取得的資料相同）。

* 解析網址：BV／av、分 P、合集、番劇（ep／ss／md）、課程（cheese）、UP 主投稿、收藏夾、系列、稍後再看、b23.tv 短網址
* 取得串流：DASH 影片（AVC／HEVC／AV1、8K／杜比視界／HDR／4K…）＋音訊（64K～192K、杜比全景聲、無損）
* 字幕（CC）、彈幕（XML）、章節（看點）
* 登入：QR Code 掃碼或貼上 Cookie；登入後可下載自己帳號有權觀看的畫質（大會員畫質需本身是大會員）

不做：破解 DRM、繞過付費。付費／地區限制的內容沒有權限時，會清楚告訴使用者原因。
"""
import hashlib
import re
import threading
import time
import urllib.parse

import requests

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0.0.0 Safari/537.36")
API = "https://api.bilibili.com"

QUALITY = {127: "8K 超高清", 126: "杜比視界", 125: "HDR 真彩", 120: "4K 超清", 116: "1080P 60幀", 112: "1080P 高碼率",
           100: "智慧修復", 80: "1080P 高清", 74: "720P 60幀", 64: "720P 高清", 32: "480P 清晰", 16: "360P 流暢",
           6: "240P 極速"}
AUDIO = {30216: "64K", 30232: "132K", 30280: "192K", 30250: "杜比全景聲", 30251: "Hi-Res 無損"}
CODEC = {7: "avc", 12: "hevc", 13: "av1"}
CODEC_NAME = {"avc": "AVC（H.264，相容性最好）", "hevc": "HEVC（H.265，檔案較小）", "av1": "AV1（最省空間，舊電腦較吃力）"}

_MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39,
          12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57,
          62, 11, 36, 20, 34, 44, 52]
_DM = {"dm_img_list": "[]", "dm_img_str": "V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ",
       "dm_cover_img_str": "QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MgNjMwICgweDAwMDAzRTlCKSBEaXJlY3QzRDExIHZzXzVf"
                           "MCBwc181XzApLCBvciBzaW1pbGFy"}


class BiliError(Exception):
    """可以直接給使用者看的錯誤。"""


_CODE_MSG = {
    -101: "需要登入 B 站帳號（請到「我的 B 站」掃碼登入）",
    -352: "B 站暫時擋下這個請求（風控），請稍後再試，或登入帳號後再試",
    -403: "沒有權限觀看（可能需要登入、購買或大會員）",
    -404: "找不到這個影片（可能已刪除或網址錯誤）",
    -412: "請求太頻繁，B 站暫時拒絕，請過幾分鐘再試",
    62002: "這個影片目前不可見（已下架或僅限部分人觀看）",
    62004: "影片審核中，暫時無法觀看",
    62012: "這是僅 UP 主自己可見的影片",
    6002003: "此地區無法觀看（版權地區限制）",
    -10403: "此地區或帳號無法觀看（版權限制或需要大會員）",
    87007: "這是充電專屬影片，需要先為 UP 主充電",
    87008: "這是充電專屬影片，需要先為 UP 主充電",
}

_s2t = None


def s2t(text):
    """簡體轉繁體（台灣用語）。沒有 OpenCC 時原樣回傳。"""
    global _s2t
    if not text:
        return text
    if _s2t is None:
        try:
            import opencc
            _s2t = opencc.OpenCC("s2twp").convert
        except Exception:
            _s2t = False
    return _s2t(text) if _s2t else text


def cookie_dict(text):
    out = {}
    for part in (text or "").replace("\n", ";").split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            k, v = k.strip(), v.strip()
            if k:
                out[k] = v
    return out


def cookie_text(d):
    return "; ".join("%s=%s" % (k, v) for k, v in d.items())


class Client:
    _wbi = {"key": "", "t": 0}
    _lock = threading.Lock()

    def __init__(self, cookie=""):
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": UA, "Referer": "https://www.bilibili.com/",
                               "Origin": "https://www.bilibili.com"})
        for k, v in cookie_dict(cookie).items():
            self.s.cookies.set(k, v, domain=".bilibili.com")
        self._ready = False

    # ---------------------------------------------------------------- 基本請求
    def _prepare(self):
        """B 站要有 buvid3 Cookie 才肯回應（沒有會 412）：先開一次首頁取得。"""
        if self._ready:
            return
        self._ready = True
        if "buvid3" not in self.s.cookies:
            try:
                self.s.get("https://www.bilibili.com/", timeout=15)
            except requests.RequestException:
                pass
        if "buvid4" not in self.s.cookies:
            try:
                d = self.s.get(API + "/x/frontend/finger/spi", timeout=15).json()["data"]
                self.s.cookies.set("buvid4", d["b_4"], domain=".bilibili.com")
                if "buvid3" not in self.s.cookies:
                    self.s.cookies.set("buvid3", d["b_3"], domain=".bilibili.com")
            except Exception:
                pass

    def get(self, url, params=None, wbi=False, key="data", raw=False):
        self._prepare()
        if wbi:
            params = self.sign(params or {})
        try:
            r = self.s.get(url if url.startswith("http") else API + url, params=params, timeout=20)
        except requests.RequestException as e:
            raise BiliError("連不上 B 站：%s" % e)
        if raw:
            return r
        if r.status_code == 412:
            raise BiliError(_CODE_MSG[-412])
        try:
            j = r.json()
        except ValueError:
            raise BiliError("B 站回應格式不正確（HTTP %d）" % r.status_code)
        code = j.get("code", 0)
        if code != 0:
            msg = _CODE_MSG.get(code) or j.get("message") or "未知錯誤"
            raise BiliError("%s（代碼 %s）" % (s2t(msg), code))
        return j.get(key) if key else j

    def sign(self, params):
        mk = self._mixin_key()
        p = dict(params, wts=int(time.time()))
        p = {k: "".join(c for c in str(v) if c not in "!'()*") for k, v in sorted(p.items())}
        q = urllib.parse.urlencode(p)
        p["w_rid"] = hashlib.md5((q + mk).encode()).hexdigest()
        return p

    def _mixin_key(self):
        with Client._lock:
            if Client._wbi["key"] and time.time() - Client._wbi["t"] < 3600:
                return Client._wbi["key"]
        self._prepare()
        j = self.s.get(API + "/x/web-interface/nav", timeout=20).json()
        w = (j.get("data") or {}).get("wbi_img") or {}
        ik = w.get("img_url", "").rsplit("/", 1)[-1].split(".")[0]
        sk = w.get("sub_url", "").rsplit("/", 1)[-1].split(".")[0]
        key = "".join((ik + sk)[i] for i in _MIXIN if i < len(ik + sk))[:32]
        with Client._lock:
            Client._wbi.update(key=key, t=time.time())
        return key

    def cookies_text(self):
        return cookie_text({c.name: c.value for c in self.s.cookies})

    # ---------------------------------------------------------------- 帳號
    def nav(self):
        """目前登入的帳號（沒登入回傳 None）。"""
        self._prepare()
        j = self.s.get(API + "/x/web-interface/nav", timeout=20).json()
        d = j.get("data") or {}
        if not d.get("isLogin"):
            return None
        vip = d.get("vip") or {}
        return dict(mid=d.get("mid"), uname=d.get("uname"), face=d.get("face"),
                    vip=(vip.get("label") or {}).get("text") or ("大會員" if vip.get("status") else "一般會員"),
                    level=(d.get("level_info") or {}).get("current_level", 0))

    def qr_generate(self):
        self._prepare()
        d = self.get("https://passport.bilibili.com/x/passport-login/web/qrcode/generate")
        return d["url"], d["qrcode_key"]

    def qr_poll(self, key):
        """回傳 (狀態, 說明, cookie)。狀態：wait 等待掃描、scanned 已掃描待確認、expired 過期、ok 成功"""
        d = self.get("https://passport.bilibili.com/x/passport-login/web/qrcode/poll", {"qrcode_key": key})
        c = d.get("code")
        if c == 0:
            return "ok", "登入成功", self.cookies_text()
        if c == 86090:
            return "scanned", "已掃描，請在手機上按「確認登入」", ""
        if c == 86038:
            return "expired", "QR Code 已過期，請重新產生", ""
        return "wait", "請用手機 B 站 App 掃描 QR Code", ""

    # ---------------------------------------------------------------- 網址解析
    def follow_short(self, url):
        try:
            r = self.s.get(url, timeout=15, allow_redirects=True)
            return r.url
        except requests.RequestException as e:
            raise BiliError("短網址打不開：%s" % e)

    def parse(self, text):
        """把一段文字（網址、BV 號…）轉成「要解析的目標」：dict(type, id, ...)。"""
        t = (text or "").strip()
        if not t:
            raise BiliError("請貼上 B 站網址或 BV 號")
        if re.match(r"^(demo:|BVdemo)", t, re.I):
            return dict(type="demo", id=t.split(":", 1)[-1])
        m = re.search(r"https?://(b23\.tv|bili2233\.cn)/\S+", t)
        if m:
            t = self.follow_short(m.group(0))
        p = None
        m = re.search(r"[?&]p=(\d+)", t)
        if m:
            p = int(m.group(1))
        m = re.search(r"/cheese/play/(ep|ss)(\d+)", t)
        if m:
            return dict(type="cheese", key=m.group(1), id=int(m.group(2)))
        m = re.search(r"/bangumi/media/md(\d+)", t) or re.match(r"^md(\d+)$", t, re.I)
        if m:
            sid = self.get("/pgc/review/user", {"media_id": m.group(1)}, key="result")["media"]["season_id"]
            return dict(type="bangumi", key="ss", id=int(sid))
        m = re.search(r"\b(ep|ss)(\d{2,})", t, re.I)
        if m and ("bangumi" in t or re.match(r"^(ep|ss)\d+$", t, re.I)):
            return dict(type="bangumi", key=m.group(1).lower(), id=int(m.group(2)))
        m = re.search(r"space\.bilibili\.com/(\d+)/(?:channel/collectiondetail\?sid=|lists/)(\d+)(?:\?type=(\w+))?", t)
        if m:
            kind = "series" if (m.group(3) == "series") else "season"
            return dict(type=kind, mid=int(m.group(1)), id=int(m.group(2)))
        m = re.search(r"space\.bilibili\.com/(\d+)/channel/seriesdetail\?sid=(\d+)", t)
        if m:
            return dict(type="series", mid=int(m.group(1)), id=int(m.group(2)))
        m = re.search(r"space\.bilibili\.com/\d+/favlist\?fid=(\d+)", t) or re.search(r"/list/ml(\d+)", t) \
            or re.search(r"[?&]fid=(\d+)", t) or re.match(r"^(?:ml|fid)(\d+)$", t, re.I)
        if m:
            return dict(type="fav", id=int(m.group(1)))
        if "watchlater" in t or t in ("稍後再看", "稍后再看"):
            return dict(type="toview", id=0)
        if t in ("history", "觀看紀錄", "历史记录") or "/account/history" in t:
            return dict(type="history", id=0)
        m = re.search(r"space\.bilibili\.com/(\d+)", t) or re.match(r"^(?:uid|UID)[:：]?\s*(\d+)$", t)
        if m:
            return dict(type="space", id=int(m.group(1)))
        m = re.search(r"(BV[0-9A-Za-z]{10})", t)
        if m:
            return dict(type="video", bvid=m.group(1), p=p)
        m = re.search(r"\bav(\d+)", t, re.I)
        if m:
            return dict(type="video", aid=int(m.group(1)), p=p)
        raise BiliError("看不懂這個網址：請貼上影片、番劇、課程、UP 主空間、收藏夾或合集的網址，或直接輸入 BV 號")

    def resolve(self, text, page=1):
        """解析成清單：dict(type, title, subtitle, cover, items[], has_more, page, season)"""
        ref = self.parse(text)
        typ = ref["type"]
        if typ == "demo":
            from . import demo_source
            return demo_source.resolve(ref["id"])
        if typ == "video":
            return self._video(ref)
        if typ == "bangumi":
            return self._bangumi(ref)
        if typ == "cheese":
            return self._cheese(ref)
        if typ == "fav":
            return self.favorite(ref["id"], page)
        if typ == "toview":
            return self.toview()
        if typ == "history":
            return self.history()
        if typ == "space":
            return self.space(ref["id"], page)
        if typ == "season":
            return self.season(ref["mid"], ref["id"], page)
        if typ == "series":
            return self.series(ref["mid"], ref["id"], page)
        raise BiliError("不支援的類型")

    # ---------------------------------------------------------------- 一般影片（含分 P、合集）
    def view(self, bvid=None, aid=None):
        return self.get("/x/web-interface/view", {"bvid": bvid} if bvid else {"aid": aid})

    def _video(self, ref):
        v = self.view(ref.get("bvid"), ref.get("aid"))
        up = v.get("owner") or {}
        items = []
        for pg in v.get("pages") or []:
            items.append(dict(kind="video", bvid=v["bvid"], aid=v["aid"], cid=pg["cid"], ep_id=0, title=v["title"],
                              part=pg.get("part") or "", page=pg["page"], up_name=up.get("name", ""),
                              up_mid=up.get("mid", 0), pubdate=v.get("pubdate", 0), duration=pg.get("duration", 0),
                              cover=v.get("pic", ""), selected=(not ref.get("p") or ref["p"] == pg["page"]),
                              multi=len(v.get("pages") or []) > 1, descr=v.get("desc", "")))
        season = None
        us = v.get("ugc_season")
        if us:
            n = sum(len(s.get("episodes") or []) for s in us.get("sections") or [])
            season = dict(id=us.get("id"), title=us.get("title"), count=n, mid=up.get("mid", 0))
        return dict(type="video", title=v["title"], subtitle="UP 主：%s　共 %d P" % (up.get("name", ""), len(items)),
                    cover=v.get("pic", ""), items=items, has_more=False, page=1, season=season,
                    stat=v.get("stat") or {}, descr=v.get("desc", ""))

    def ugc_season_items(self, bvid):
        """影片所屬的整個合集（從影片資料裡展開，不用另外呼叫）。"""
        v = self.view(bvid)
        us = v.get("ugc_season") or {}
        up = v.get("owner") or {}
        items = []
        for sec in us.get("sections") or []:
            for ep in sec.get("episodes") or []:
                arc = ep.get("arc") or {}
                pages = ep.get("pages") or [ep.get("page") or {}]
                for pg in pages:
                    items.append(dict(kind="video", bvid=ep.get("bvid"), aid=ep.get("aid"), cid=pg.get("cid") or ep.get("cid"),
                                      ep_id=0, title=ep.get("title") or arc.get("title", ""), part=pg.get("part", ""),
                                      page=pg.get("page", 1), up_name=up.get("name", ""), up_mid=up.get("mid", 0),
                                      pubdate=arc.get("pubdate", 0), duration=pg.get("duration") or arc.get("duration", 0),
                                      cover=arc.get("pic", ""), selected=True, multi=len(pages) > 1,
                                      section=sec.get("title", "")))
        return dict(type="season", title=us.get("title", "合集"), subtitle="合集　共 %d 部" % len(items),
                    cover=us.get("cover", ""), items=items, has_more=False, page=1)

    # ---------------------------------------------------------------- 番劇、電影、電視劇
    def _bangumi(self, ref):
        params = {"ep_id": ref["id"]} if ref["key"] == "ep" else {"season_id": ref["id"]}
        r = self.get("/pgc/view/web/season", params, key="result")
        items = []
        eps = list(r.get("episodes") or [])
        extra = []
        for sec in r.get("section") or []:
            for e in sec.get("episodes") or []:
                extra.append((sec.get("title", ""), e))
        for i, e in enumerate(eps):
            items.append(self._ep_item(r, e, i + 1, "正片"))
        for sec_title, e in extra:
            items.append(self._ep_item(r, e, 0, sec_title or "其他"))
        want = ref["id"] if ref["key"] == "ep" else None
        for it in items:
            it["selected"] = (it["ep_id"] == want) if want else it["section"] == "正片"
        return dict(type="bangumi", title=r.get("title", ""), subtitle="%s　正片 %d 集" % (r.get("type_name") or "番劇", len(eps)),
                    cover=r.get("cover", ""), items=items, has_more=False, page=1, descr=r.get("evaluate", ""))

    @staticmethod
    def _ep_item(r, e, idx, section):
        part = " ".join(x for x in (str(e.get("title") or ""), e.get("long_title") or "") if x)
        return dict(kind="bangumi", bvid=e.get("bvid", ""), aid=e.get("aid", 0), cid=e.get("cid", 0),
                    ep_id=e.get("ep_id") or e.get("id", 0), title=r.get("title", ""), part=part or e.get("share_copy", ""),
                    page=idx or 0, up_name=(r.get("up_info") or {}).get("uname", ""), up_mid=(r.get("up_info") or {}).get("mid", 0),
                    pubdate=e.get("pub_time", 0), duration=int((e.get("duration") or 0) / 1000), cover=e.get("cover", ""),
                    badge=e.get("badge", ""), section=section, multi=True, selected=False)

    # ---------------------------------------------------------------- 課程
    def _cheese(self, ref):
        params = {"ep_id": ref["id"]} if ref["key"] == "ep" else {"season_id": ref["id"]}
        d = self.get("/pugv/view/web/season", params)
        up = d.get("up_info") or {}
        items = []
        for i, e in enumerate(d.get("episodes") or []):
            items.append(dict(kind="cheese", bvid="", aid=e.get("aid", 0), cid=e.get("cid", 0), ep_id=e.get("id", 0),
                              title=d.get("title", ""), part=e.get("title", ""), page=e.get("index") or i + 1,
                              up_name=up.get("uname", ""), up_mid=up.get("mid", 0), pubdate=e.get("release_date", 0),
                              duration=e.get("duration", 0), cover=e.get("cover", ""), multi=True,
                              badge="" if e.get("status") == 1 else "需購買", selected=e.get("status") == 1,
                              section="課程"))
        return dict(type="cheese", title=d.get("title", ""), subtitle="課程　共 %d 堂" % len(items), cover=d.get("cover", ""),
                    items=items, has_more=False, page=1, descr=d.get("subtitle", ""))

    # ---------------------------------------------------------------- 清單類（只列影片，加入下載時再展開分 P）
    @staticmethod
    def _arc(bvid, aid, title, cover, duration, up_name, up_mid, pubdate, pages=1):
        return dict(kind="video", bvid=bvid, aid=aid or 0, cid=0, ep_id=0, title=title, part="", page=0,
                    up_name=up_name or "", up_mid=up_mid or 0, pubdate=pubdate or 0, duration=duration or 0,
                    cover=cover or "", selected=True, multi=False, pages=pages, expand=True)

    def favorite(self, media_id, page=1):
        d = self.get("/x/v3/fav/resource/list", {"media_id": media_id, "ps": 20, "pn": page, "platform": "web"})
        info = d.get("info") or {}
        items = []
        for m in d.get("medias") or []:
            if m.get("type") != 2 or m.get("title") == "已失效视频":
                continue
            up = m.get("upper") or {}
            items.append(self._arc(m.get("bvid") or m.get("bv_id"), m.get("id"), m.get("title"), m.get("cover"),
                                   m.get("duration"), up.get("name"), up.get("mid"), m.get("pubtime"), m.get("page", 1)))
        return dict(type="fav", title=info.get("title", "收藏夾"), subtitle="收藏夾　共 %s 部" % info.get("media_count", "?"),
                    cover=info.get("cover", ""), items=items, has_more=bool(d.get("has_more")), page=page)

    def fav_folders(self, mid):
        d = self.get("/x/v3/fav/folder/created/list-all", {"up_mid": mid}) or {}
        return [dict(id=f["id"], title=f["title"], count=f.get("media_count", 0)) for f in d.get("list") or []]

    def toview(self):
        d = self.get("/x/v2/history/toview")
        items = [self._arc(x.get("bvid"), x.get("aid"), x.get("title"), x.get("pic"), x.get("duration"),
                           (x.get("owner") or {}).get("name"), (x.get("owner") or {}).get("mid"), x.get("pubdate"),
                           x.get("videos", 1)) for x in d.get("list") or []]
        return dict(type="toview", title="稍後再看", subtitle="共 %d 部" % len(items), cover="", items=items,
                    has_more=False, page=1)

    def history(self):
        d = self.get("/x/web-interface/history/cursor", {"ps": 30, "type": "archive"})
        items = []
        for x in d.get("list") or []:
            hst = x.get("history") or {}
            if hst.get("business") != "archive":
                continue
            items.append(self._arc(hst.get("bvid"), hst.get("oid"), x.get("title"), x.get("cover"), x.get("duration"),
                                   x.get("author_name"), x.get("author_mid"), x.get("view_at"), x.get("videos", 1)))
        return dict(type="history", title="觀看紀錄（最近 30 筆）", subtitle="共 %d 部" % len(items), cover="",
                    items=items, has_more=False, page=1)

    def follow_bangumi(self, mid):
        d = self.get("/x/space/bangumi/follow/list", {"type": 1, "vmid": mid, "pn": 1, "ps": 30})
        return [dict(season_id=x.get("season_id"), title=x.get("title"), cover=x.get("cover"),
                     progress=x.get("progress", ""), url="https://www.bilibili.com/bangumi/play/ss%s" % x.get("season_id"))
                for x in d.get("list") or []]

    def space(self, mid, page=1):
        """UP 主投稿：先用正式介面，被風控擋下（-352）時改用關鍵字搜尋介面（不需簽章、限制較少）。"""
        items, total, name = [], 0, ""
        try:
            d = self.get("/x/space/wbi/arc/search", dict(_DM, mid=mid, ps=30, pn=page, order="pubdate"), wbi=True)
            for x in ((d.get("list") or {}).get("vlist") or []):
                name = name or x.get("author", "")
                items.append(self._arc(x.get("bvid"), x.get("aid"), x.get("title"), x.get("pic"),
                                       _dur(x.get("length")), x.get("author"), mid, x.get("created")))
            total = (d.get("page") or {}).get("count", 0)
        except BiliError:
            d = self.get("/x/series/recArchivesByKeywords", {"mid": mid, "keywords": "", "ps": 30, "pn": page})
            for x in d.get("archives") or []:
                items.append(self._arc(x.get("bvid"), x.get("aid"), x.get("title"), x.get("pic"), x.get("duration"),
                                       "", mid, x.get("pubdate")))
            total = (d.get("page") or {}).get("total", 0)
        if not name:
            try:
                name = self.get("/x/web-interface/card", {"mid": mid})["card"]["name"]
            except Exception:
                name = "UID %s" % mid
        for it in items:
            it["up_name"] = it["up_name"] or name
        return dict(type="space", title="%s 的投稿" % name, subtitle="共 %s 部（每頁 30 部）" % total, cover="",
                    items=items, has_more=page * 30 < int(total or 0), page=page)

    def season(self, mid, sid, page=1):
        d = self.get("/x/polymer/web-space/seasons_archives_list",
                     {"mid": mid, "season_id": sid, "page_num": page, "page_size": 30, "sort_reverse": "false"})
        meta = d.get("meta") or {}
        items = [self._arc(x.get("bvid"), x.get("aid"), x.get("title"), x.get("pic"), x.get("duration"), "", mid,
                           x.get("pubdate")) for x in d.get("archives") or []]
        total = (d.get("page") or {}).get("total", 0)
        return dict(type="season", title=meta.get("name", "合集"), subtitle="合集　共 %s 部" % total,
                    cover=meta.get("cover", ""), items=items, has_more=page * 30 < int(total or 0), page=page)

    def series(self, mid, sid, page=1):
        d = self.get("/x/series/archives", {"mid": mid, "series_id": sid, "pn": page, "ps": 30, "sort": "asc"})
        items = [self._arc(x.get("bvid"), x.get("aid"), x.get("title"), x.get("pic"), x.get("duration"), "", mid,
                           x.get("pubdate")) for x in d.get("archives") or []]
        total = (d.get("page") or {}).get("total", 0)
        return dict(type="series", title="系列影片", subtitle="共 %s 部" % total, cover="", items=items,
                    has_more=page * 30 < int(total or 0), page=page)

    def expand(self, it):
        """清單上的一部影片 → 每個分 P 一筆（加入下載時呼叫）。"""
        v = self._video(dict(bvid=it.get("bvid"), aid=it.get("aid")))
        return v["items"]

    # ---------------------------------------------------------------- 串流
    def playinfo(self, it, qn=127):
        """取得可下載的串流：dict(videos[], audios[], accept[], durl[])，url 約 2 小時內有效。"""
        kind = it.get("kind")
        if kind == "demo":
            from . import demo_source
            return demo_source.playinfo(it)
        base = dict(qn=qn, fnval=4048, fourk=1, fnver=0)
        if kind == "bangumi":
            d = self.get("/pgc/player/web/playurl", dict(base, ep_id=it["ep_id"], cid=it["cid"]), key="result")
            if d.get("is_drm") or (d.get("video_info") or {}).get("is_drm"):
                raise BiliError("這一集有數位版權保護（DRM），本工具不支援下載")
        elif kind == "cheese":
            d = self.get("/pugv/player/web/playurl", dict(base, avid=it["aid"], cid=it["cid"], ep_id=it["ep_id"], fnval=16))
        else:
            d = self.get("/x/player/wbi/playurl", dict(base, bvid=it["bvid"], cid=it["cid"]), wbi=True)
        return _parse_play(d)

    # ---------------------------------------------------------------- 字幕、彈幕、章節
    def player_v2(self, it):
        if it.get("kind") == "demo" or not it.get("cid"):
            return {}
        p = {"cid": it["cid"]}
        if it.get("bvid"):
            p["bvid"] = it["bvid"]
        else:
            p["aid"] = it.get("aid")
        if it.get("ep_id"):
            p["ep_id"] = it["ep_id"]
        try:
            return self.get("/x/player/wbi/v2", p, wbi=True) or {}
        except BiliError:
            return {}

    def subtitles(self, it, v2=None):
        """[(語言代碼, 語言名稱, [ {from, to, content} ])]"""
        if it.get("kind") == "demo":
            from . import demo_source
            return demo_source.subtitles(it)
        v2 = v2 if v2 is not None else self.player_v2(it)
        out = []
        for s in ((v2.get("subtitle") or {}).get("subtitles") or []):
            url = s.get("subtitle_url") or ""
            if not url:
                continue
            if url.startswith("//"):
                url = "https:" + url
            try:
                body = self.s.get(url, timeout=20).json().get("body") or []
            except Exception:
                continue
            out.append((s.get("lan", "und"), s.get("lan_doc", ""), body))
        return out

    @staticmethod
    def chapters(v2):
        return [dict(start=c.get("from", 0), end=c.get("to", 0), title=c.get("content", ""))
                for c in (v2.get("view_points") or []) if c.get("type") in (2, None) or True]

    def danmaku_xml(self, it):
        if it.get("kind") == "demo":
            from . import demo_source
            return demo_source.danmaku(it)
        # comment.bilibili.com 比較不會被風控（list.so 常常回 412）；兩個都試
        for url, params in (("https://comment.bilibili.com/%d.xml" % int(it["cid"]), None), ("/x/v1/dm/list.so", {"oid": it["cid"]})):
            try:
                r = self.get(url, params, raw=True)
            except BiliError:
                continue
            r.encoding = "utf-8"
            if r.status_code == 200 and ("<i>" in r.text or "<d p=" in r.text):
                return r.text
        raise BiliError("彈幕暫時下載不到（B 站限制），影片不受影響")


def _dur(s):
    """'12:34' 或 '1:02:03' → 秒"""
    try:
        n = 0
        for part in str(s).split(":"):
            n = n * 60 + int(part)
        return n
    except ValueError:
        return 0


def _parse_play(d):
    accept = [dict(qn=q, label=QUALITY.get(q, str(q))) for q in d.get("accept_quality") or []]
    out = dict(videos=[], audios=[], accept=accept, durl=[], timelength=int((d.get("timelength") or 0) / 1000))
    dash = d.get("dash") or (d.get("video_info") or {}).get("dash")
    if dash:
        for v in dash.get("video") or []:
            codec = CODEC.get(v.get("codecid")) or ("hevc" if "hev" in v.get("codecs", "") else
                                                     "av1" if "av01" in v.get("codecs", "") else "avc")
            out["videos"].append(dict(id=v["id"], label=QUALITY.get(v["id"], str(v["id"])), codec=codec,
                                      width=v.get("width", 0), height=v.get("height", 0), bandwidth=v.get("bandwidth", 0),
                                      url=v.get("baseUrl") or v.get("base_url"),
                                      backup=v.get("backupUrl") or v.get("backup_url") or []))
        auds = list(dash.get("audio") or [])
        if (dash.get("dolby") or {}).get("audio"):
            auds += [dict(a, id=30250) for a in dash["dolby"]["audio"]]
        if (dash.get("flac") or {}).get("audio"):
            auds.append(dict(dash["flac"]["audio"], id=30251))
        for a in auds:
            out["audios"].append(dict(id=a["id"], label=AUDIO.get(a["id"], str(a["id"])), bandwidth=a.get("bandwidth", 0),
                                      url=a.get("baseUrl") or a.get("base_url"),
                                      backup=a.get("backupUrl") or a.get("backup_url") or []))
    for x in d.get("durl") or []:
        out["durl"].append(dict(url=x.get("url"), backup=x.get("backup_url") or [], size=x.get("size", 0)))
    return out


def pick_streams(info, qn=80, codec="avc", audio="best"):
    """依偏好挑選：畫質 ≤ 指定的最高一檔；同畫質依 avc→hevc→av1 偏好；沒有該編碼就用別的。"""
    v = None
    vids = info["videos"]
    if vids:
        ok = [x for x in vids if x["id"] <= int(qn)] or sorted(vids, key=lambda x: x["id"])[:1]
        top = max(x["id"] for x in ok)
        same = [x for x in ok if x["id"] == top]
        order = [codec] + [c for c in ("avc", "hevc", "av1") if c != codec]
        same.sort(key=lambda x: order.index(x["codec"]) if x["codec"] in order else 9)
        v = same[0]
    a = None
    auds = info["audios"]
    if auds:
        if audio not in ("best", "", None):
            a = next((x for x in auds if str(x["id"]) == str(audio)), None)
        if not a:
            rank = {30251: 5, 30250: 4, 30280: 3, 30232: 2, 30216: 1}
            normal = [x for x in auds if x["id"] not in (30250, 30251)] if audio == "best_normal" else auds
            a = max(normal or auds, key=lambda x: (rank.get(x["id"], 0), x["bandwidth"]))
    return v, a

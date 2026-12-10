"""本機網頁伺服器：程式畫面（和線上版同一份網頁）＋ JSON API。

只聽 127.0.0.1；每次開程式產生一組金鑰（KEY），API 要帶（網址 ?k= 或標頭 X-Key），
避免電腦上其他網頁偷連。登入後另有工作階段代號（X-Session）。
"""
import datetime
import json
import mimetypes
import os
import secrets
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import APP_NAME, APP_VERSION, CREDIT, maintenance
from . import bili, demo_source
from .core import Base, BizError
from .downloader import MANAGER
from .seed import FUNCS, ROLES
from .settings import data_dir, program_dir, resource_dir

KEY = os.environ.get("BL_KEY") or secrets.token_urlsafe(18)
STATE = {"db": None, "st": None, "ready": False, "error": "", "native": None, "qr": {}}
SESSIONS = {}
SITE = os.path.join(resource_dir(), "site")
if not os.path.isdir(SITE):
    SITE = program_dir()
SITE_ALLOW = ("index.html", "manifest.webmanifest", "favicon.ico", "version.json", "css/", "js/", "vendor/", "icons/",
              "assets/")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/wasm", ".wasm")


class ApiError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def _sess(h, q):
    sid = h.headers.get("X-Session") or q.get("s", "")
    a = SESSIONS.get(sid)
    if not a or not a.user:
        raise ApiError("請先登入", 401)
    return a


def _need_ready():
    if not STATE["ready"]:
        raise ApiError(STATE["error"] or "資料庫啟動中，請稍候…", 503)


def _user_info(a):
    return dict(uid=a.uid, name=a.user["name"], role=a.user["role"], dept=a.user["dept"], is_admin=bool(a.user["is_admin"]),
                perms={f[0]: a.level(f[0]) for f in FUNCS})


def _new_session(a):
    sid = secrets.token_urlsafe(18)
    a.pwcache = {}
    SESSIONS[sid] = a
    st = STATE["st"]
    if st:
        st.last_user = a.uid
        st.save()
    return sid




# ==================================================================== 登入與帳號
def api_state(h, q, body):
    a = SESSIONS.get(h.headers.get("X-Session") or "")
    out = dict(ready=STATE["ready"], error=STATE["error"], app=APP_NAME, version=APP_VERSION, credit=CREDIT,
               native=bool(STATE["native"]), funcs=[dict(id=f[0], name=f[1], desc=f[2]) for f in FUNCS],
               roles=ROLES, last_user=STATE["st"].last_user if STATE["st"] else "")
    if STATE["ready"]:
        b = Base(STATE["db"])
        out["has_users"] = b.has_users()
        out["company"] = dict(name=b.company().get("name", ""))
        out["remember_user"] = _remember_read()[0]
    if a and a.user:
        out["user"] = _user_info(a)
    return out


def _remember_file():
    return os.path.join(data_dir(), "remember.json")


def _remember_read():
    try:
        with open(_remember_file(), encoding="utf-8") as f:
            o = json.load(f)
        return o.get("uid", ""), o.get("token", "")
    except Exception:
        return "", ""


def api_setup(h, q, body):
    _need_ready()
    Base(STATE["db"]).create_first_admin(body.get("uid"), body.get("name"), body.get("pw"))
    return api_login(h, q, body)


def api_login(h, q, body):
    _need_ready()
    a = Base(STATE["db"])
    a.login(body.get("uid"), body.get("pw"))
    if body.get("remember"):
        with open(_remember_file(), "w", encoding="utf-8") as f:
            json.dump(dict(uid=a.uid, token=a.remember_token()), f)
    return dict(session=_new_session(a), user=_user_info(a))


def api_login_auto(h, q, body):
    """「這台電腦記住我」：右鍵選單叫出程式時免再輸入密碼。"""
    _need_ready()
    uid, tok = _remember_read()
    if not uid:
        raise BizError("沒有記住的帳號")
    a = Base(STATE["db"])
    try:
        a.login_token(uid, tok)
    except BizError:
        try:
            os.remove(_remember_file())
        except OSError:
            pass
        raise
    return dict(session=_new_session(a), user=_user_info(a))


def api_logout(h, q, body):
    a = SESSIONS.pop(h.headers.get("X-Session") or "", None)
    if a:
        if body.get("forget"):
            a.forget_token()
            try:
                os.remove(_remember_file())
            except OSError:
                pass
        a.logout()
    return {}


def api_password(h, q, body):
    _sess(h, q).change_password(body.get("old"), body.get("new"))
    return {}


def api_users(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.users()
    for r in rows:
        r["last_login"] = r["last_login"].strftime("%Y-%m-%d %H:%M") if r["last_login"] else ""
    return rows


def api_user_save(h, q, body):
    _sess(h, q).save_user(body.get("uid"), body.get("name"), body.get("role", ""), body.get("is_admin"),
                          body.get("active", 1), body.get("perms") or {}, pw=body.get("pw") or None,
                          is_new=body.get("is_new"), dept=body.get("dept", ""))
    return {}


def api_user_delete(h, q, body):
    _sess(h, q).delete_user(body.get("uid"))
    return {}


def api_audit(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.audit(400)
    for r in rows:
        r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
    return rows



def api_company(h, q, body):
    a = _sess(h, q)
    if body:
        a.save_company(body.get("name"), body.get("out_dir"), body.get("options"))
        o = a.options()
        MANAGER.configure(o.get("concurrent"), o.get("speed_limit_kb"))
    c = a.company()
    from .tools import FIELDS
    return dict(name=c.get("name", ""), out_dir=c.get("out_dir", ""), default_out=a.out_dir(), options=a.options(),
                fields=FIELDS)


def api_pref(h, q, body):
    return _sess(h, q).pref(body or None)


def api_stats(h, q, body):
    a = _sess(h, q)
    return dict(a.stats(), speed=sum(lv.speed for lv in list(MANAGER.live.values())))


def api_naming_preview(h, q, body):
    from .tools import render_name
    it = dict(kind="video", bvid="BV1xx411c7mD", title="範例影片標題", part="第一集 開場", page=2, up_name="範例UP主",
              up_mid=12345, pubdate=1767196800, multi=True)
    d = render_name(body.get("dir") or "{up}/{title}", it)
    f = os.path.basename(render_name(body.get("file") or "{title}{p_suffix}", it))
    return dict(path=os.path.join(d, f + ".mp4"))


# ==================================================================== 解析
def api_parse(h, q, body):
    a = _sess(h, q)
    a.need("DL", 1)
    cl, acc = a.client(body.get("account_id") or None)
    r = cl.resolve(body.get("text") or "", int(body.get("page") or 1))
    r["account"] = dict(id=acc["id"], uname=acc["uname"], vip=acc["vip"]) if acc else None
    if body.get("probe") and r["items"] and r["items"][0].get("cid"):
        # 先試第一個項目，告訴使用者「目前帳號能下載到的最高畫質」
        try:
            info = cl.playinfo(r["items"][0], 127)
            r["accept"] = info["accept"]
            r["codecs"] = sorted({v["codec"] for v in info["videos"]})
            r["audios"] = [dict(id=x["id"], label=x["label"]) for x in info["audios"]]
        except bili.BiliError as e:
            r["probe_error"] = str(e)
    a.log("parse", (body.get("text") or "")[:80], r.get("title", ""))
    return r


def api_season_items(h, q, body):
    a = _sess(h, q)
    a.need("DL", 1)
    cl, _ = a.client(body.get("account_id") or None)
    return cl.ugc_season_items(body.get("bvid"))


def api_task_add(h, q, body):
    a = _sess(h, q)
    r = a.task_add(body.get("items"), body.get("options") or {}, body.get("source_url") or "", body.get("account_id") or 0)
    if body.get("remember"):
        a.pref({"last_options": body.get("options") or {}})
    MANAGER.kick()
    return r


def api_tasks(h, q, body):
    a = _sess(h, q)
    rows = a.tasks(q.get("status") or body.get("status") or "")
    for r in rows:
        if "/demo-media/" in (r.get("cover") or ""):          # 虛擬範例封面：不綁定當時的連接埠
            r["cover"] = r["cover"][r["cover"].index("/demo-media/"):]
        lv = MANAGER.live.get(r["id"])
        if lv:
            r["progress"] = lv.pct()
            r["speed"] = lv.speed
            r["stage"] = lv.stage
            r["done_bytes"] = lv.done
            r["size"] = lv.total or r["size"]
    return dict(rows=rows, speed=sum(lv.speed for lv in list(MANAGER.live.values())),
                running=len(MANAGER.live), concurrent=MANAGER.concurrent, limit=MANAGER.limiter.kbps)


def api_task_action(h, q, body):
    """pause 暫停、resume 繼續、retry 重試、cancel 取消、delete 刪除紀錄（delete_files 連檔案一起刪）、top 優先"""
    a = _sess(h, q)
    act = body.get("action")
    n = 0
    for r in a.task_rows(body.get("ids")):
        tid = r["id"]
        if act == "pause":
            if tid in MANAGER.live:
                MANAGER.pause(tid)
            elif r["status"] == "queued":
                a.db.exec("UPDATE bl_task SET status='paused' WHERE id=%s", (tid,))
        elif act in ("resume", "retry"):
            if r["status"] in ("paused", "failed", "cancelled") or (act == "retry" and r["status"] == "done"):
                a.db.exec("UPDATE bl_task SET status='queued', message='', ended_at=NULL%s WHERE id=%s"
                          % (", progress=0" if r["status"] in ("done", "cancelled") else "", tid), ())
        elif act == "cancel":
            if not MANAGER.cancel(tid) and r["status"] in ("queued", "paused", "failed"):
                from .downloader import _cleanup_parts
                _cleanup_parts(r, a.db)
                a.db.exec("UPDATE bl_task SET status='cancelled', message='已取消' WHERE id=%s", (tid,))
        elif act == "delete":
            if tid in MANAGER.live:
                MANAGER.cancel(tid)
                continue
            if body.get("delete_files") and r["out_path"] and os.path.isfile(r["out_path"]):
                try:
                    os.remove(r["out_path"])
                except OSError:
                    pass
            if r["status"] != "done":
                from .downloader import _cleanup_parts
                _cleanup_parts(r, a.db)
            a.db.exec("DELETE FROM bl_task WHERE id=%s", (tid,))
        n += 1
    a.log("task_" + str(act), "", "%d 筆" % n)
    MANAGER.kick()
    return dict(n=n)


def api_tasks_clear(h, q, body):
    return dict(n=_sess(h, q).tasks_clear(body.get("which") or "done"))


def api_speed(h, q, body):
    """任務中心直接調整同時下載數、限速（存成公司設定）。"""
    a = _sess(h, q)
    a.need("DL", 1)
    opts = {}
    if "concurrent" in body:
        opts["concurrent"] = max(1, min(6, int(body["concurrent"])))
    if "speed_limit_kb" in body:
        opts["speed_limit_kb"] = max(0, int(body["speed_limit_kb"]))
    if a.can("SYS", 2):
        a.save_company(options=opts)
    MANAGER.configure(opts.get("concurrent"), opts.get("speed_limit_kb"))
    return {}


# ==================================================================== B 站帳號
def api_accounts(h, q, body):
    a = _sess(h, q)
    a.need("ACC", 1)
    return a.accounts()


def api_qr_new(h, q, body):
    import base64
    import io
    import qrcode
    a = _sess(h, q)
    a.need("ACC", 1)
    cl = bili.Client("")
    url, key = cl.qr_generate()
    STATE["qr"][key] = dict(client=cl, t=time.time(), uid=a.uid, shared=bool(body.get("shared")))
    img = qrcode.make(url, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return dict(key=key, img="data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))


def api_qr_poll(h, q, body):
    a = _sess(h, q)
    x = STATE["qr"].get(body.get("key") or "")
    if not x or x["uid"] != a.uid:
        return dict(status="expired", msg="QR Code 已過期，請重新產生")
    st, msg, cookie = x["client"].qr_poll(body["key"])
    if st == "ok":
        STATE["qr"].pop(body["key"], None)
        acc = a.account_save(cookie, x["shared"])
        return dict(status="ok", msg="登入成功：%s（%s）" % (acc["uname"], acc["vip"]), account=acc)
    if st == "expired":
        STATE["qr"].pop(body["key"], None)
    return dict(status=st, msg=msg)


def api_account_cookie(h, q, body):
    a = _sess(h, q)
    return a.account_save(body.get("cookie") or "", bool(body.get("shared")))


def api_account_delete(h, q, body):
    _sess(h, q).account_delete(body.get("id"))
    return {}


def api_account_check(h, q, body):
    me = _sess(h, q).account_check(body.get("id"))
    return dict(ok=bool(me), me=me)


def api_my_lists(h, q, body):
    """登入帳號的收藏夾清單、追番追劇。"""
    a = _sess(h, q)
    a.need("ACC", 1)
    cl, acc = a.client(body.get("account_id") or None)
    if not acc:
        raise BizError("請先登入 B 站帳號")
    out = dict(account=dict(id=acc["id"], uname=acc["uname"], mid=acc["mid"], vip=acc["vip"], face=acc["face"]))
    try:
        out["favs"] = cl.fav_folders(acc["mid"])
    except bili.BiliError as e:
        out["favs"], out["favs_error"] = [], str(e)
    try:
        out["follows"] = cl.follow_bangumi(acc["mid"])
    except bili.BiliError as e:
        out["follows"], out["follows_error"] = [], str(e)
    return out


def api_my_list(h, q, body):
    """稍後再看、觀看紀錄。"""
    a = _sess(h, q)
    a.need("ACC", 1)
    cl, acc = a.client(body.get("account_id") or None)
    if not acc:
        raise BizError("請先登入 B 站帳號")
    return cl.toview() if body.get("kind") == "toview" else cl.history()


# ==================================================================== 學習彙整
def api_library(h, q, body):
    a = _sess(h, q)
    return a.library(body.get("q") or "", body.get("topic"), body.get("tag") or "", body.get("in_subtitle", True))


def api_lib_get(h, q, body):
    return _sess(h, q).lib_get(body.get("id"))


def api_lib_save(h, q, body):
    a = _sess(h, q)
    ids = body.get("ids") or [body.get("id")]
    vals = {k: body[k] for k in ("tags", "note", "stars", "watched", "topic_id") if k in body}
    for i in ids:
        a.lib_save(i, **vals)
    return {}


def api_lib_delete(h, q, body):
    return dict(n=_sess(h, q).lib_delete(body.get("ids"), bool(body.get("delete_files"))))


# ==================================================================== 搬移到其他平台（以單元＝彙整主題為單位）
def _mv_files(r):
    """一部影片要搬的檔案：影片、封面、字幕、彈幕（只列存在的）。"""
    base = os.path.splitext(r["file_path"] or "")[0]
    out = []
    for w, p in (("video", r["file_path"]), ("cover", r["cover_path"]), ("srt", r["subtitle_path"]), ("ass", base + ".danmaku.ass")):
        if p and os.path.isfile(p):
            out.append(dict(w=w, name=os.path.basename(p), size=os.path.getsize(p)))
    return out


def api_mv_units(h, q, body):
    """可以搬的單元：每個主題（含未分類）的影片數與大小。"""
    a = _sess(h, q)
    a.need("LIB", 1)
    rows = a.db.rows("SELECT topic_id, COUNT(*) n, COALESCE(SUM(size),0) bytes FROM bl_library GROUP BY topic_id")
    names = {t["id"]: t["name"] for t in a.db.rows("SELECT id, name FROM bl_topic")}
    out = []
    for r in rows:
        tid = int(r["topic_id"] or 0)
        out.append(dict(id=tid, name=names.get(tid) or "未分類", n=int(r["n"]), bytes=int(r["bytes"])))
    return sorted(out, key=lambda x: (x["id"] == 0, x["name"]))


def api_mv_items(h, q, body):
    """選好的單元裡每部影片的資料與檔案清單（傳給接收端）。"""
    a = _sess(h, q)
    a.need("LIB", 1)
    ids = [int(x) for x in body.get("topics") or []]
    if not ids:
        return []
    names = {t["id"]: t["name"] for t in a.db.rows("SELECT id, name FROM bl_topic")}
    rows = a.db.rows("SELECT * FROM bl_library WHERE topic_id IN (%s) ORDER BY topic_id, id" % ",".join(["%s"] * len(ids)), tuple(ids))
    out = []
    for r in rows:
        files = _mv_files(r)
        if not any(f["w"] == "video" for f in files):
            continue                    # 影片檔已經不在（被搬走或刪掉）就略過
        meta = {k: r[k] for k in ("kind", "bvid", "cid", "title", "part", "up_name", "duration", "quality", "descr", "tags",
                                  "note", "stars", "watched", "source_url")}
        meta["pubdate"] = r["pubdate"].strftime("%Y-%m-%d") if r["pubdate"] else ""
        meta["unit"] = names.get(int(r["topic_id"] or 0)) or ""
        out.append(dict(id=r["id"], meta=meta, files=files))
    return out


def _mv_dir(a, token):
    t = "".join(c for c in str(token or "") if c.isalnum())[:40]
    if not t:
        raise BizError("搬移代號不正確")
    d = os.path.join(a.out_dir(), ".搬移暫存", t)
    os.makedirs(d, exist_ok=True)
    return d


def _srt_text(p):
    import re
    out = []
    try:
        txt = open(p, encoding="utf-8-sig", errors="replace").read()
    except OSError:
        return ""
    for blk in re.split(r"\n\s*\n", txt.replace("\r", "").strip()):
        ls = blk.strip().splitlines()
        i = next((k for k, x in enumerate(ls) if "-->" in x), -1)
        if i >= 0:
            out.append(" ".join(ls[i + 1:]).strip())
    return "\n".join(x for x in out if x)


def api_mv_commit(h, q, body):
    """接收端：暫存的檔案收齊了 → 放進下載資料夾的「單元名稱」資料夾，加進學習彙整。"""
    a = _sess(h, q)
    a.need("LIB", 2)
    tmp = _mv_dir(a, body.get("token"))
    meta = body.get("meta") or {}
    sizes = body.get("sizes") or {}
    for w, n in sizes.items():
        p = os.path.join(tmp, w)
        if not os.path.isfile(p) or os.path.getsize(p) != int(n):
            raise BizError("檔案沒有收齊（%s），請重新搬移" % w)
    if "video" not in sizes:
        raise BizError("沒有收到影片檔")
    unit = (meta.get("unit") or "").strip()[:60]
    dest = os.path.join(a.out_dir(), _safe_name(unit, "搬移過來") if unit else "搬移過來")
    os.makedirs(dest, exist_ok=True)
    names = body.get("names") or {}
    stem = os.path.splitext(_safe_name(names.get("video"), "影片.mp4"))[0]
    vext = os.path.splitext(names.get("video") or "")[1] or ".mp4"
    cand, i = stem, 2
    while os.path.exists(os.path.join(dest, cand + vext)):
        cand = "%s (%d)" % (stem, i)
        i += 1
    import shutil
    paths = {}
    for w in sizes:
        ext = {"video": vext, "srt": ".srt", "ass": ".danmaku.ass"}.get(w) or (os.path.splitext(names.get(w) or "")[1] or ".jpg")
        paths[w] = os.path.join(dest, cand + ext)
        shutil.move(os.path.join(tmp, w), paths[w])
    shutil.rmtree(tmp, ignore_errors=True)
    try:
        os.rmdir(os.path.dirname(tmp))        # 暫存資料夾空了就移掉
    except OSError:
        pass
    tid = 0
    if unit:
        tid = a.db.value("SELECT id FROM bl_topic WHERE name=%s ORDER BY id LIMIT 1", (unit,)) or 0
        if not tid:
            tid = a.topic_save(None, unit, "從其他平台搬移過來", True)
    pub = meta.get("pubdate") or None
    lid = a.db.exec("INSERT INTO bl_library (task_id, uid, topic_id, kind, bvid, cid, title, part, up_name, pubdate, duration, quality, "
              "file_path, size, cover_path, subtitle_path, subtitle_text, descr, tags, note, stars, watched, source_url) VALUES "
              "(0,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
              (a.uid, int(tid), str(meta.get("kind") or "video")[:12], str(meta.get("bvid") or "")[:20], int(meta.get("cid") or 0),
               str(meta.get("title") or cand)[:300], str(meta.get("part") or "")[:300], str(meta.get("up_name") or "")[:80],
               pub, int(meta.get("duration") or 0), str(meta.get("quality") or "")[:40], paths["video"], int(sizes["video"]),
               paths.get("cover", ""), paths.get("srt", ""), _srt_text(paths["srt"]) if "srt" in paths else "",
               str(meta.get("descr") or "")[:5000], str(meta.get("tags") or "")[:300], meta.get("note") or "",
               int(meta.get("stars") or 0), 1 if meta.get("watched") else 0, str(meta.get("source_url") or "")[:500]))
    a.log("mv_in", meta.get("title") or "", "單元 %s" % (unit or "未分類"))
    return dict(id=lid, path=paths["video"])


def api_mv_abort(h, q, body):
    a = _sess(h, q)
    import shutil
    shutil.rmtree(_mv_dir(a, body.get("token")), ignore_errors=True)
    return {}


def api_mv_moved(h, q, body):
    """傳送端：對方確認收齊 → 刪除這台的檔案與學習彙整紀錄，空出空間。"""
    a = _sess(h, q)
    a.need("LIB", 2)
    r = a.db.row("SELECT * FROM bl_library WHERE id=%s", (body.get("id"),))
    if not r:
        return dict(freed=0)
    freed = sum(f["size"] for f in _mv_files(r))
    a.lib_delete([r["id"]], True)
    a.log("mv_out", r["title"], "搬到 %s" % str(body.get("to") or "")[:60])
    return dict(freed=freed)


def api_lib_tags(h, q, body):
    return _sess(h, q).lib_tags()


def api_topics(h, q, body):
    return _sess(h, q).topics()


def api_topic_save(h, q, body):
    return dict(id=_sess(h, q).topic_save(body.get("id"), body.get("name"), body.get("descr") or "",
                                          body.get("shared", True)))


def api_topic_delete(h, q, body):
    _sess(h, q).topic_delete(body.get("id"))
    return {}


def api_lib_export(h, q, body):
    a = _sess(h, q)
    text = a.lib_export(body.get("topic"), body.get("q") or "")
    name = "學習彙整-%s.md" % datetime.datetime.now().strftime("%Y%m%d-%H%M")
    path = os.path.join(a.export_dir(), name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    a.log("lib_export", name)
    if STATE["native"]:
        STATE["native"].reveal(path)
    return dict(path=path, text=text)


def api_sub_text(h, q, body):
    """學習彙整：讀字幕全文（逐句、含時間），畫面上可以點句子從那裡播放。"""
    a = _sess(h, q)
    r = a.lib_get(body.get("id"))
    p = r.get("subtitle_path") or ""
    lines = []
    if p and os.path.isfile(p):
        import re
        txt = open(p, encoding="utf-8-sig", errors="replace").read()
        for blk in re.split(r"\n\s*\n", txt.strip()):
            ls = blk.strip().splitlines()
            if len(ls) >= 3 and "-->" in ls[1]:
                t = ls[1].split("-->")[0].strip().replace(",", ".")
                hh, mm, ss = t.split(":")
                lines.append(dict(t=int(hh) * 3600 + int(mm) * 60 + float(ss), text=" ".join(ls[2:])))
    return lines


def api_open_file(h, q, body):
    """用電腦預設的播放器開啟影片（或其他下載檔案）。"""
    a = _sess(h, q)
    p = body.get("path") or ""
    if not os.path.isfile(p):
        raise BizError("找不到檔案（可能已搬移或刪除）：%s" % p)
    if os.name == "nt":
        os.startfile(p)
    else:
        import subprocess
        subprocess.Popen(["open", p])
    a.log("open_file", os.path.basename(p))
    return {}


def _safe_name(name, default):
    name = os.path.basename(str(name or "").strip()) or default
    for ch in '<>:"/\\|?*':
        name = name.replace(ch, "_")
    return name[:120]


def api_save_file(h, q, body):
    a = _sess(h, q)
    name = _safe_name(body.get("name"), "匯出.csv")
    path = os.path.join(a.export_dir(), name)
    base, ext = os.path.splitext(path)
    i = 2
    while os.path.exists(path):
        path = "%s (%d)%s" % (base, i, ext)
        i += 1
    if body.get("b64"):
        import base64
        with open(path, "wb") as f:
            f.write(base64.b64decode(body["b64"]))
    else:
        with open(path, "w", encoding="utf-8-sig" if name.lower().endswith(".csv") else "utf-8", newline="") as f:
            f.write(body.get("text") or "")
    a.log("save_file", os.path.basename(path))
    if body.get("reveal", True) and STATE["native"]:
        STATE["native"].reveal(path)
    return dict(path=path)


def api_backup(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    folder = body.get("folder") or a.export_dir()
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
    path = os.path.join(folder, "bilibili下載備份-%s.sql.gz" % stamp)
    maintenance.backup(STATE["st"], path)
    a.log("backup", "", path)
    if STATE["native"]:
        STATE["native"].reveal(path)
    return dict(paths=[path])


def api_restore(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    p = body.get("path") or ""
    if not os.path.isfile(p):
        raise BizError("找不到備份檔")
    maintenance.restore(STATE["st"], p)
    a.log("restore", STATE["st"].database, p)
    return dict(target="bilibili影音下載資料庫")


def api_shortcut(h, q, body):
    try:
        maintenance.create_desktop_shortcut()
    except RuntimeError as e:
        raise BizError(str(e))
    return {}


def api_demo_make(h, q, body):
    from . import demo
    a = _sess(h, q)
    a.need("SYS")
    return demo.make(a)


def api_demo_clear(h, q, body):
    from . import demo
    a = _sess(h, q)
    a.need("SYS")
    return demo.clear(a)


GET_OK = {"state", "users", "audit", "company", "pref", "stats", "tasks", "accounts", "library", "lib_tags", "topics",
          "update_check", "mv_units"}


def api_native(h, q, body):
    what = body.get("what")
    if what not in ("open_url", "fullscreen"):
        _sess(h, q)
    nat = STATE["native"]
    if not nat:
        raise BizError("這個功能只有電腦版才有")
    if what == "pick_file":
        return nat.pick_files(body.get("kind") or "any", bool(body.get("multiple", True)))
    if what == "pick_folder":
        return nat.pick_folder(body.get("start") or "")
    if what == "save_dialog":
        return nat.save_dialog(body.get("name") or "", body.get("start") or "")
    if what == "reveal":
        return nat.reveal(body.get("path") or "")
    if what == "open_path":
        p = body.get("path") or ""
        if not os.path.exists(p) and p:
            try:
                os.makedirs(p, exist_ok=True)       # 下載資料夾還沒下載過，先建立
            except OSError:
                pass
        if os.path.isdir(p):
            if os.name == "nt":
                os.startfile(p)
            else:
                import subprocess
                subprocess.Popen(["open", p])
            return True
        return nat.reveal(p)
    if what == "open_url":
        return nat.open_url(body.get("url") or "")
    if what == "browse":
        return nat.browse(body.get("url") or "https://www.bilibili.com/")
    if what == "fullscreen":
        return nat.set_fullscreen(bool(body.get("on")))
    raise BizError("沒有這個功能")



# ==================================================================== 系統
def api_update_check(h, q, body):
    import urllib.error
    try:
        info = maintenance.check_update()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return dict(latest=True, info=None, current=APP_VERSION,
                        note="目前還沒有發佈到網路上的新版本，您使用的就是最新版。")
        raise ApiError("無法連到更新伺服器：%s" % e)
    except Exception as e:
        raise ApiError("無法連到更新伺服器：%s" % e)
    return dict(latest=info is None, info=info, current=APP_VERSION)


def api_update_install(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    info = maintenance.check_update()
    if not info or not info.get("name"):
        raise ApiError("找不到可以自動安裝的新版本，請到發佈頁下載")
    path = maintenance.download(info["url"])
    MANAGER.stop_all()
    maintenance.launch_installer(path)
    threading.Timer(1.5, lambda: STATE.get("quit") and STATE["quit"]()).start()
    return dict(ok=True)




# ==================================================================== HTTP
ROUTES = {n[4:]: f for n, f in globals().items() if n.startswith("api_") and callable(f)}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ZMSBilibili"

    def log_message(self, *a):
        pass

    def _q(self):
        u = urllib.parse.urlsplit(self.path)
        return u.path, {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}

    def _send(self, code, data, ctype="application/json; charset=utf-8"):
        if not isinstance(data, (bytes, bytearray)):
            data = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def _key_ok(self, q):
        return (self.headers.get("X-Key") or q.get("k")) == KEY

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path, q = self._q()
        if path.startswith("/api/"):
            return self._api(path[5:], q, None)
        if path.startswith("/demo-media/"):
            return self._demo_media(path, q)
        if path.startswith("/lib-media/"):
            return self._lib_media(path, q)
        return self._static(path)

    def _lib_media(self, path, q):
        """學習彙整的播放器：/lib-media/<編號>?w=video|cover|vtt（只給已收進彙整的檔案）。"""
        if not self._key_ok(q) or not STATE["ready"]:
            return self._send(403, b"forbidden", "text/plain")
        try:
            lid = int(path.rsplit("/", 1)[1])
        except ValueError:
            return self._send(404, b"not found", "text/plain")
        from .database import DB
        db = DB(STATE["st"])
        try:
            r = db.row("SELECT file_path, cover_path, subtitle_path FROM bl_library WHERE id=%s", (lid,))
        finally:
            db.close()
        if not r:
            return self._send(404, b"not found", "text/plain")
        w = q.get("w") or "video"
        if w == "vtt":
            p = r["subtitle_path"] or ""
            if not os.path.isfile(p):
                return self._send(404, b"not found", "text/plain")
            txt = open(p, encoding="utf-8-sig", errors="replace").read()
            import re
            vtt = "WEBVTT\n\n" + re.sub(r"(\d\d:\d\d:\d\d),(\d\d\d)", r"\1.\2", txt)
            return self._send(200, vtt.encode("utf-8"), "text/vtt; charset=utf-8")
        if w == "srt":
            return self._send_file(r["subtitle_path"])
        if w == "ass":
            return self._send_file(os.path.splitext(r["file_path"] or "")[0] + ".danmaku.ass")
        return self._send_file(r["cover_path"] if w == "cover" else r["file_path"])

    def _demo_media(self, path, q):
        """虛擬範例的影片與音訊（支援 Range 分段下載，和真的 B 站一樣）。"""
        if not self._key_ok(q):
            return self._send(403, b"forbidden", "text/plain")
        name = os.path.basename(urllib.parse.unquote(path))
        return self._send_file(os.path.join(demo_source.media_dir(), name))

    def _send_file(self, fp):
        if not fp or not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        size = os.path.getsize(fp)
        start, end = 0, size - 1
        rng = self.headers.get("Range", "")
        if rng.startswith("bytes="):
            a, _, b = rng[6:].partition("-")
            start = int(a or 0)
            end = min(size - 1, int(b)) if b else size - 1
        self.send_response(206 if rng else 200)
        self.send_header("Content-Type", mimetypes.guess_type(fp)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        if rng:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(fp, "rb") as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    buf = f.read(min(65536, left))
                    if not buf:
                        break
                    self.wfile.write(buf)
                    left -= len(buf)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def do_POST(self):
        path, q = self._q()
        if path == "/mv-up":
            return self._mv_up(q)
        if not path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        return self._api(path[5:], q, raw, post=True)

    def _mv_up(self, q):
        """搬移接收端：一段一段寫進暫存檔（off 必須等於目前大小，斷掉可以知道從哪裡接）。"""
        if not self._key_ok(q):
            return self._send(403, {"ok": False, "error": "金鑰不正確"})
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        try:
            a = _sess(self, q)
            a.need("LIB", 2)
            w = q.get("w") or ""
            if w not in ("video", "cover", "srt", "ass"):
                raise BizError("不認得的檔案種類")
            p = os.path.join(_mv_dir(a, q.get("t")), w)
            off = int(q.get("off") or 0)
            cur = os.path.getsize(p) if os.path.isfile(p) else 0
            if off == 0 and cur:
                os.remove(p)
                cur = 0
            if off != cur:
                raise BizError("資料順序不對（%d≠%d）" % (off, cur))
            with open(p, "ab") as f:
                f.write(raw)
            if STATE["db"]:
                STATE["db"].close()
            return self._send(200, {"ok": True, "data": dict(size=cur + len(raw))})
        except ApiError as e:
            return self._send(e.code, {"ok": False, "error": str(e)})
        except BizError as e:
            return self._send(400, {"ok": False, "error": str(e)})

    def _api(self, name, q, raw, post=False):
        if not self._key_ok(q):
            return self._send(403, {"ok": False, "error": "金鑰不正確"})
        f = ROUTES.get(name)
        if not f or (not post and name not in GET_OK):
            return self._send(404, {"ok": False, "error": "沒有這個功能：" + name})
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
            res = f(self, q, body)
            if STATE["db"]:
                STATE["db"].close()
            return self._send(200, {"ok": True, "data": res})
        except ApiError as e:
            return self._send(e.code, {"ok": False, "error": str(e)})
        except (BizError, bili.BiliError) as e:
            return self._send(400, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"ok": False, "error": "程式錯誤：%s" % e})

    def _static(self, path):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        if not (rel in SITE_ALLOW or any(rel.startswith(p) for p in SITE_ALLOW if p.endswith("/"))):
            return self._send(404, b"not found", "text/plain")
        fp = os.path.normpath(os.path.join(SITE, rel))
        if not fp.startswith(os.path.normpath(SITE)) or not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(fp, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def handle_error(self, request, client_address):
        import sys
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return                      # 下載端提早關閉連線（例如只問檔案大小）是正常的
        super().handle_error(request, client_address)


DESKTOP_PORT = 47911     # 固定連接埠：網址不變，視窗內的設定（教學看過、上次選的畫質）才會保留


def serve(port=0):
    srv = _serve(port)
    demo_source.PORT.update(port=srv.server_address[1], key=KEY)
    return srv


def _serve(port=0):
    if port is None:
        try:
            srv = Server(("127.0.0.1", DESKTOP_PORT), Handler)
        except OSError:
            srv = Server(("127.0.0.1", 0), Handler)       # 被別的程式佔走 → 隨機
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv
    srv = Server(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def start_database(st=None):
    """啟動內建資料庫並建表、啟動下載引擎（在背景執行緒呼叫）。"""
    from .core import library_from_task
    from .database import DB
    from .dbserver import LocalDatabaseServer
    from .settings import Settings
    try:
        st = st or Settings.load()
        STATE["st"] = st
        if st.mode == "embedded":
            srv = LocalDatabaseServer(st)
            STATE["dbserver"] = srv
            srv.start()
            st.save()
        db = DB(st)
        db.prepare()
        db.close()
        o = Base(db).options()
        MANAGER.on_done = library_from_task
        MANAGER.start(lambda: DB(st), o.get("concurrent") or 2, o.get("speed_limit_kb") or 0)
        STATE["db"], STATE["ready"] = db, True
    except Exception as e:
        traceback.print_exc()
        STATE["error"] = "資料庫啟動失敗：%s" % e


def stop_database():
    MANAGER.stop_all()
    time.sleep(0.8)              # 讓下載中的任務把斷點存好
    srv = STATE.get("dbserver")
    if srv:
        srv.stop()

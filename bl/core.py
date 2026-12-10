"""服務層：登入與權限、使用者、操作紀錄、公司設定、B 站帳號、下載任務、學習彙整。

所有規則都在服務層檢查（畫面只負責顯示），下載引擎也共用同一套。
"""
import datetime
import json

from . import passwords, vault
from .seed import FUNC_NAMES, FUNCS, LEVEL_NAMES, ROLES


class BizError(Exception):
    """可以直接顯示給使用者看的錯誤。"""


class Base:
    def __init__(self, db):
        self.db = db
        self.user = None
        self.perms = {}

    # ================================================================ 登入、權限、紀錄
    @property
    def uid(self):
        return self.user["uid"] if self.user else ""

    def has_users(self) -> bool:
        return bool(self.db.value("SELECT COUNT(*) FROM sys_user"))

    def login(self, uid, pw):
        u = self.db.row("SELECT * FROM sys_user WHERE uid=%s", ((uid or "").strip(),))
        if not u or not passwords.verify(pw, u["pw_hash"]):
            self.db.exec("INSERT INTO sys_audit_log (uid, action, detail) VALUES (%s, 'login_fail', '')", (uid or "",))
            raise BizError("帳號或密碼錯誤")
        if not u["active"]:
            raise BizError("此帳號已停用，請洽系統管理員")
        self.user = u
        self.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s",
                                                                 (u["uid"],))}
        self.db.exec("UPDATE sys_user SET last_login=NOW() WHERE uid=%s", (u["uid"],))
        self.log("login", u["uid"])
        return u

    def logout(self):
        if self.user:
            self.log("logout", self.uid)
        self.user, self.perms = None, {}

    def level(self, func) -> int:
        if not self.user:
            return 0
        if self.user["is_admin"]:
            return 2
        return int(self.perms.get(func, 0))

    def can(self, func, lvl=1) -> bool:
        return self.level(func) >= lvl

    def need(self, func, lvl=2):
        if not self.can(func, lvl):
            raise BizError("您沒有「%s」的%s權限" % (FUNC_NAMES.get(func, func), LEVEL_NAMES.get(lvl, "")))

    def log(self, action, target="", detail=""):
        try:
            self.db.exec("INSERT INTO sys_audit_log (uid, action, target, detail) VALUES (%s, %s, %s, %s)",
                         (self.uid, action, str(target)[:80], str(detail)[:1000]))
        except Exception:
            pass

    # ================================================================ 使用者
    def users(self):
        rows = self.db.rows("SELECT uid, name, role, dept, is_admin, active, demo, last_login FROM sys_user ORDER BY demo, uid")
        perms = self.db.rows("SELECT uid, func, lvl FROM sys_user_perm")
        for u in rows:
            u["perms"] = {p["func"]: p["lvl"] for p in perms if p["uid"] == u["uid"]}
        return rows

    def user_options(self):
        return [(r["uid"], r["name"]) for r in
                self.db.rows("SELECT uid, name FROM sys_user WHERE active=1 ORDER BY uid")]

    def create_first_admin(self, uid, name, pw):
        if self.has_users():
            raise BizError("系統已有使用者")
        self._check_new_password(pw)
        self._insert_user(uid, name, pw, "系統管理員", True)

    def save_user(self, uid, name, role, is_admin, active, perms, pw=None, is_new=False, dept=""):
        self.need("SYS")
        uid = (uid or "").strip()
        if not uid or not (name or "").strip():
            raise BizError("帳號與姓名必填")
        if is_new:
            if self.db.value("SELECT 1 FROM sys_user WHERE uid=%s", (uid,)):
                raise BizError("帳號 %s 已存在" % uid)
            self._check_new_password(pw)
            self._insert_user(uid, name, pw, role, is_admin, perms, dept)
        else:
            if uid == self.uid and (not is_admin or not active) and self.user["is_admin"]:
                raise BizError("不能取消自己的管理員身分或停用自己")
            if (not is_admin or not active) and not self.db.value(
                    "SELECT COUNT(*) FROM sys_user WHERE is_admin=1 AND active=1 AND uid<>%s", (uid,)):
                raise BizError("至少要保留一位啟用中的系統管理員")
            self.db.exec("UPDATE sys_user SET name=%s, role=%s, dept=%s, is_admin=%s, active=%s WHERE uid=%s",
                         (name.strip(), role, dept or "", int(bool(is_admin)), int(bool(active)), uid))
            self._write_perms(uid, perms)
            if pw:
                self._check_new_password(pw)
                self.db.exec("UPDATE sys_user SET pw_hash=%s WHERE uid=%s", (passwords.make(pw), uid))
        self.log("user_save", uid, json.dumps({"role": role, "admin": bool(is_admin), "perms": perms},
                                               ensure_ascii=False))

    def _insert_user(self, uid, name, pw, role, is_admin, perms=None, dept=""):
        uid = (uid or "").strip()
        if not uid:
            raise BizError("請輸入帳號")
        self.db.exec("INSERT INTO sys_user (uid, name, pw_hash, role, dept, is_admin) VALUES (%s, %s, %s, %s, %s, %s)",
                     (uid, (name or uid).strip(), passwords.make(pw), role, dept or "", int(bool(is_admin))))
        self._write_perms(uid, perms if perms is not None else ROLES.get(role, {}))

    def _write_perms(self, uid, perms):
        self.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (uid,))
        self.db.exec_many("INSERT INTO sys_user_perm (uid, func, lvl) VALUES (%s, %s, %s)",
                          [(uid, f, int((perms or {}).get(f, 0))) for f, _, _ in FUNCS])

    @staticmethod
    def _check_new_password(pw):
        if len(pw or "") < 6:
            raise BizError("密碼至少 6 個字")

    def change_password(self, old, new):
        if not passwords.verify(old, self.db.value("SELECT pw_hash FROM sys_user WHERE uid=%s", (self.uid,))):
            raise BizError("舊密碼不正確")
        self._check_new_password(new)
        self.db.exec("UPDATE sys_user SET pw_hash=%s WHERE uid=%s", (passwords.make(new), self.uid))
        self.log("password", self.uid)

    def delete_user(self, uid):
        self.need("SYS")
        if uid == self.uid:
            raise BizError("不能刪除自己")
        if self.db.value("SELECT 1 FROM sys_audit_log WHERE uid=%s AND action NOT IN ('login','logout','login_fail') "
                         "LIMIT 1", (uid,)):
            raise BizError("此帳號已有操作紀錄，請改為「停用」以保留稽核軌跡")
        self.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (uid,))
        self.db.exec("DELETE FROM sys_user WHERE uid=%s", (uid,))
        self.log("user_delete", uid)

    def audit(self, limit=500, uid="", target=""):
        where, args = [], []
        if uid:
            where.append("uid=%s")
            args.append(uid)
        if target:
            where.append("target LIKE %s")
            args.append("%" + target + "%")
        sql = "SELECT * FROM sys_audit_log%s ORDER BY id DESC LIMIT %%s" % (
            (" WHERE " + " AND ".join(where)) if where else "")
        return self.db.rows(sql, tuple(args) + (limit,))



    # ================================================================ 公司設定、個人偏好
    def company(self):
        return self.db.row("SELECT * FROM sys_company WHERE id=1") or {}

    def options(self):
        from .seed import DEFAULT_OPTIONS
        c = self.company()
        try:
            o = json.loads(c.get("options") or "{}")
        except ValueError:
            o = {}
        return dict(DEFAULT_OPTIONS, **o)

    def save_company(self, name=None, out_dir=None, options=None):
        self.need("SYS")
        vals = {}
        if name is not None:
            vals["name"] = (name or "").strip()[:120]
        if out_dir is not None:
            vals["out_dir"] = (out_dir or "").strip()[:400]
        if options is not None:
            o = self.options()
            o.update({k: v for k, v in options.items() if k in o})
            vals["options"] = json.dumps(o, ensure_ascii=False)
        if vals:
            self.db.exec("UPDATE sys_company SET %s WHERE id=1" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()))
        self.log("company", "", json.dumps({k: v for k, v in vals.items()}, ensure_ascii=False)[:900])

    def out_dir(self):
        """下載資料夾：公司設定 → 預設「影片\\資料助秘bilibili下載」。"""
        import os
        from .tools import default_out_dir
        d = (self.company().get("out_dir") or "").strip() or default_out_dir()
        os.makedirs(d, exist_ok=True)
        return d

    def export_dir(self):
        """匯出報表、備份的資料夾：文件\\資料助秘bilibili下載。"""
        import os
        docs = os.path.join(os.path.expanduser("~"), "Documents")
        od = os.path.join(os.path.expanduser("~"), "OneDrive", "Documents")
        if os.path.isdir(od) and not os.path.isdir(docs):
            docs = od
        d = os.path.join(docs, "資料助秘bilibili下載")
        os.makedirs(d, exist_ok=True)
        return d

    def pref(self, patch=None):
        r = self.db.row("SELECT data FROM bl_pref WHERE uid=%s", (self.uid,))
        cur = json.loads(r["data"]) if r and r["data"] else {}
        if patch:
            cur.update(patch)
            self.db.exec("REPLACE INTO bl_pref (uid, data) VALUES (%s, %s)", (self.uid, json.dumps(cur, ensure_ascii=False)))
        return cur

    # ================================================================ 這台電腦記住我
    def remember_token(self):
        import hashlib
        import secrets
        tok = secrets.token_urlsafe(24)
        self.db.exec("UPDATE sys_user SET remember=%s WHERE uid=%s", (hashlib.sha256(tok.encode()).hexdigest(), self.uid))
        return tok

    def login_token(self, uid, tok):
        import hashlib
        u = self.db.row("SELECT * FROM sys_user WHERE uid=%s", (uid or "",))
        if not u or not tok or not u["active"] or u["remember"] != hashlib.sha256(tok.encode()).hexdigest():
            raise BizError("自動登入已失效，請重新登入")
        self.user = u
        self.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s",
                                                                 (u["uid"],))}
        self.db.exec("UPDATE sys_user SET last_login=NOW() WHERE uid=%s", (u["uid"],))
        self.log("login_auto", u["uid"])
        return u

    def forget_token(self):
        self.db.exec("UPDATE sys_user SET remember='' WHERE uid=%s", (self.uid,))

    # ================================================================ B 站帳號
    def accounts(self):
        """看得到的帳號：自己的＋全公司共用的（不回傳 Cookie）。"""
        rows = self.db.rows("SELECT id, owner, mid, uname, face, vip, status, last_check, created_at, demo FROM bl_account "
                            "WHERE owner=%s OR owner='' ORDER BY owner DESC, id DESC", (self.uid,))
        for r in rows:
            r["shared"] = r["owner"] == ""
            r["mine"] = r["owner"] == self.uid
            for k in ("last_check", "created_at"):
                r[k] = r[k].strftime("%Y-%m-%d %H:%M") if r[k] else ""
        return rows

    def account_save(self, cookie, shared=False):
        """用 Cookie 登入（掃碼成功或手動貼上）：先向 B 站確認有效，再加密存起來。"""
        from .bili import Client
        self.need("ACC", 2 if shared else 1)
        if not (cookie or "").strip() or "SESSDATA" not in cookie:
            raise BizError("Cookie 裡沒有 SESSDATA，請確認是登入 B 站後複製的完整 Cookie")
        cl = Client(cookie)
        me = cl.nav()
        if not me:
            raise BizError("這組 Cookie 已失效或不正確，B 站顯示未登入")
        owner = "" if shared else self.uid
        old = self.db.row("SELECT id FROM bl_account WHERE owner=%s AND mid=%s", (owner, me["mid"]))
        vals = (me["uname"], me["face"] or "", me["vip"], vault.enc(cl.cookies_text()))
        if old:
            self.db.exec("UPDATE bl_account SET uname=%s, face=%s, vip=%s, cookie=%s, status='ok', last_check=NOW() "
                         "WHERE id=%s", vals + (old["id"],))
            aid = old["id"]
        else:
            aid = self.db.exec("INSERT INTO bl_account (uname, face, vip, cookie, owner, mid, last_check) "
                               "VALUES (%s, %s, %s, %s, %s, %s, NOW())", vals + (owner, me["mid"]))
        self.log("bili_login", me["uname"], "共用" if shared else "個人")
        return dict(id=aid, **me)

    def _account_row(self, aid, write=False):
        r = self.db.row("SELECT * FROM bl_account WHERE id=%s", (aid,))
        if not r or r["owner"] not in ("", self.uid):
            raise BizError("找不到這個 B 站帳號")
        if write and r["owner"] == "" and not self.can("ACC", 2):
            raise BizError("全公司共用的帳號需要「B 站帳號」維護權限")
        return r

    def account_delete(self, aid):
        r = self._account_row(aid, True)
        self.db.exec("DELETE FROM bl_account WHERE id=%s", (aid,))
        self.log("bili_logout", r["uname"])

    def account_check(self, aid):
        from .bili import Client
        r = self._account_row(aid)
        me = Client(vault.dec(r["cookie"]) or "").nav()
        self.db.exec("UPDATE bl_account SET status=%s, last_check=NOW() WHERE id=%s", ("ok" if me else "expired", aid))
        if me:
            self.db.exec("UPDATE bl_account SET uname=%s, vip=%s WHERE id=%s", (me["uname"], me["vip"], aid))
        return me

    def default_account(self):
        r = self.db.row("SELECT id FROM bl_account WHERE owner=%s AND status='ok' ORDER BY id DESC LIMIT 1", (self.uid,)) \
            or self.db.row("SELECT id FROM bl_account WHERE owner='' AND status='ok' ORDER BY id DESC LIMIT 1")
        return r["id"] if r else 0

    def client(self, aid=None):
        """這位使用者要用的 B 站連線（指定帳號 → 自己的 → 共用 → 未登入）。"""
        from .bili import Client
        aid = aid or self.default_account()
        if aid:
            r = self._account_row(aid)
            return Client(vault.dec(r["cookie"]) or ""), r
        return Client(""), None

    # ================================================================ 下載任務
    def task_add(self, items, options=None, source_url="", account_id=0):
        """加入下載：清單上的影片（cid＝0）先展開成每個分 P。回傳新增的筆數。"""
        import secrets
        self.need("DL", 1)
        items = [x for x in items or [] if x]
        if not items:
            raise BizError("請先勾選要下載的影片")
        if len(items) > 1000:
            raise BizError("一次最多加入 1000 部，請分批加入")
        o = self.options()
        opts = {k: o[k] for k in ("naming_dir", "naming_file", "chunks", "quality", "codec", "audio", "subtitle",
                                  "danmaku", "cover", "nfo", "chapters", "audio_only", "add_library")}
        opts.update({k: v for k, v in (options or {}).items() if k in opts or k in ("s2t", "out_dir", "overwrite", "topic_id", "tags")})
        opts["_out_dir"] = self.out_dir()
        if account_id:
            self._account_row(account_id)
            opts["account_id"] = account_id
        cl = None
        rows = []
        for it in items:
            if it.get("expand") or not it.get("cid"):
                if it.get("kind") == "demo":
                    from . import demo_source
                    rows += demo_source.expand(it)
                    continue
                if cl is None:
                    cl = self.client(account_id or None)[0]
                try:
                    rows += cl.expand(it)
                except Exception as e:
                    rows.append(dict(it, _error=str(e)))
            else:
                rows.append(it)
        batch = secrets.token_hex(6)
        n = 0
        for it in rows:
            ot = dict(opts, multi=bool(it.get("multi")), descr=(it.get("descr") or "")[:2000])
            pub = it.get("pubdate") or 0
            pubdt = datetime.datetime.fromtimestamp(int(pub)) if pub else None
            status, msg = ("failed", it["_error"]) if it.get("_error") else ("queued", "")
            self.db.exec("INSERT INTO bl_task (uid, batch, kind, source_url, bvid, aid, cid, ep_id, title, part, page, "
                         "up_name, up_mid, pubdate, duration, cover, options, status, message, demo) VALUES "
                         "(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                         (self.uid, batch, it.get("kind") or "video", (source_url or "")[:500], it.get("bvid") or "",
                          int(it.get("aid") or 0), int(it.get("cid") or 0), int(it.get("ep_id") or 0),
                          (it.get("title") or "")[:300], (it.get("part") or "")[:300], int(it.get("page") or 1),
                          (it.get("up_name") or "")[:80], int(it.get("up_mid") or 0), pubdt, int(it.get("duration") or 0),
                          (it.get("cover") or "")[:400], json.dumps(ot, ensure_ascii=False), status, msg,
                          int(it.get("kind") == "demo")))
            n += 1
        self.log("task_add", (items[0].get("title") or "")[:80], "%d 個檔案" % n)
        return dict(added=n, batch=batch)

    def _task_scope(self):
        if self.can("DL", 2):
            return "1=1", ()
        return "uid=%s", (self.uid,)

    def tasks(self, status="", limit=500):
        w, a = self._task_scope()
        where, args = [w], list(a)
        if status == "active":
            where.append("status IN ('queued','running','merging','paused')")
        elif status == "done":
            where.append("status='done'")
        elif status == "failed":
            where.append("status IN ('failed','cancelled')")
        rows = self.db.rows("SELECT id, uid, batch, kind, bvid, title, part, page, up_name, duration, status, progress, "
                            "size, quality, out_path, message, created_at, ended_at, cover, demo FROM bl_task WHERE %s "
                            "ORDER BY FIELD(status,'running','merging','queued','paused','failed','cancelled','done'), id DESC "
                            "LIMIT %%s" % " AND ".join(where), tuple(args) + (limit,))
        for r in rows:
            r["progress"] = float(r["progress"])
            r["created_at"] = r["created_at"].strftime("%m-%d %H:%M")
            r["ended_at"] = r["ended_at"].strftime("%m-%d %H:%M") if r["ended_at"] else ""
        return rows

    def task_rows(self, ids):
        w, a = self._task_scope()
        ids = [int(i) for i in ids or []]
        if not ids:
            return []
        return self.db.rows("SELECT * FROM bl_task WHERE %s AND id IN (%s)" % (w, ",".join(map(str, ids))), a)

    def tasks_clear(self, which="done"):
        w, a = self._task_scope()
        cond = "status='done'" if which == "done" else "status IN ('failed','cancelled')"
        return self.db.exec("DELETE FROM bl_task WHERE %s AND %s" % (w, cond), a)

    # ================================================================ 學習彙整
    def topics(self):
        rows = self.db.rows("SELECT t.*, (SELECT COUNT(*) FROM bl_library l WHERE l.topic_id=t.id) n FROM bl_topic t "
                            "WHERE shared=1 OR uid=%s ORDER BY name", (self.uid,))
        for r in rows:
            r["created_at"] = r["created_at"].strftime("%Y-%m-%d")
        return rows

    def topic_save(self, tid, name, descr="", shared=True):
        self.need("LIB", 2)
        name = (name or "").strip()[:80]
        if not name:
            raise BizError("請輸入主題名稱")
        if tid:
            self.db.exec("UPDATE bl_topic SET name=%s, descr=%s, shared=%s WHERE id=%s", (name, descr, int(bool(shared)), tid))
        else:
            tid = self.db.exec("INSERT INTO bl_topic (uid, name, descr, shared) VALUES (%s, %s, %s, %s)",
                               (self.uid, name, descr, int(bool(shared))))
        self.log("topic_save", name)
        return tid

    def topic_delete(self, tid):
        self.need("LIB", 2)
        self.db.exec("UPDATE bl_library SET topic_id=0 WHERE topic_id=%s", (tid,))
        self.db.exec("DELETE FROM bl_topic WHERE id=%s", (tid,))

    def library(self, q="", topic=None, tag="", in_subtitle=True, limit=500):
        self.need("LIB", 1)
        where, args = ["1=1"], []
        if topic not in (None, "", "all"):
            where.append("topic_id=%s")
            args.append(int(topic))
        if tag:
            where.append("FIND_IN_SET(%s, REPLACE(tags, '，', ','))")
            args.append(tag)
        if q:
            cols = ["title", "part", "up_name", "tags", "note", "descr"] + (["subtitle_text"] if in_subtitle else [])
            where.append("(" + " OR ".join("%s LIKE %%s" % c for c in cols) + ")")
            args += ["%" + q + "%"] * len(cols)
        rows = self.db.rows("SELECT id, task_id, uid, topic_id, kind, bvid, title, part, up_name, pubdate, duration, quality, "
                            "file_path, size, cover_path, subtitle_path, tags, note, stars, watched, source_url, created_at, "
                            "demo, subtitle_text FROM bl_library WHERE %s ORDER BY id DESC LIMIT %%s" % " AND ".join(where),
                            tuple(args) + (limit,))
        import os
        for r in rows:
            txt = r.pop("subtitle_text") or ""
            r["has_sub"] = bool(txt)
            r["snippet"] = _snippet(txt, q) if q else ""
            r["pubdate"] = r["pubdate"].strftime("%Y-%m-%d") if r["pubdate"] else ""
            r["created_at"] = r["created_at"].strftime("%Y-%m-%d")
            r["exists"] = os.path.isfile(r["file_path"] or "")
        return rows

    def lib_get(self, lid):
        self.need("LIB", 1)
        r = self.db.row("SELECT * FROM bl_library WHERE id=%s", (lid,))
        if not r:
            raise BizError("找不到這部影片")
        for k in ("pubdate", "created_at"):
            r[k] = r[k].strftime("%Y-%m-%d") if r[k] else ""
        return r

    def lib_save(self, lid, **vals):
        self.need("LIB", 1)
        allow = {"tags": 300, "note": None, "stars": None, "watched": None, "topic_id": None}
        sets, args = [], []
        for k, v in vals.items():
            if k not in allow or v is None:
                continue
            if k == "topic_id" and not self.can("LIB", 1):
                continue
            if isinstance(v, str) and allow[k]:
                v = v[:allow[k]]
            sets.append("%s=%%s" % k)
            args.append(v)
        if sets:
            self.db.exec("UPDATE bl_library SET %s WHERE id=%%s" % ", ".join(sets), tuple(args) + (lid,))

    def lib_delete(self, ids, delete_files=False):
        import os
        self.need("LIB", 2)
        n = 0
        for lid in ids or []:
            r = self.db.row("SELECT * FROM bl_library WHERE id=%s", (lid,))
            if not r:
                continue
            if delete_files:
                base = os.path.splitext(r["file_path"] or "")[0]
                for p in [r["file_path"], r["cover_path"], r["subtitle_path"], base + ".danmaku.ass", base + ".danmaku.xml",
                          base + ".nfo"]:
                    try:
                        if p and os.path.isfile(p):
                            os.remove(p)
                    except OSError:
                        pass
            self.db.exec("DELETE FROM bl_library WHERE id=%s", (lid,))
            n += 1
        self.log("lib_delete", "", "%d 部%s" % (n, "（含檔案）" if delete_files else ""))
        return n

    def lib_tags(self):
        tags = {}
        for r in self.db.rows("SELECT tags FROM bl_library WHERE tags<>''"):
            for t in r["tags"].replace("，", ",").split(","):
                t = t.strip()
                if t:
                    tags[t] = tags.get(t, 0) + 1
        return sorted(tags.items(), key=lambda x: -x[1])

    def lib_export(self, topic=None, q=""):
        """把彙整內容（標題、UP 主、網址、標籤、筆記、字幕重點）整理成 Markdown 文字。"""
        rows = self.library(q, topic, "", bool(q))
        title = "學習彙整"
        if topic not in (None, "", "all"):
            t = self.db.row("SELECT name, descr FROM bl_topic WHERE id=%s", (int(topic),))
            if t:
                title = "學習彙整：" + t["name"]
        out = ["# " + title, "", "匯出時間：%s　共 %d 部" % (datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), len(rows)), ""]
        for i, r in enumerate(rows, 1):
            name = r["title"] + ((" — " + r["part"]) if r["part"] else "")
            out.append("## %d. %s" % (i, name))
            out.append("- UP 主：%s　發布：%s　長度：%d 分 %d 秒　評分：%s" % (
                r["up_name"], r["pubdate"], r["duration"] // 60, r["duration"] % 60, "★" * int(r["stars"] or 0) or "—"))
            if r["source_url"]:
                out.append("- 來源：%s" % r["source_url"])
            if r["tags"]:
                out.append("- 標籤：%s" % r["tags"])
            out.append("- 檔案：%s" % r["file_path"])
            if r["note"]:
                out += ["", "**筆記**", "", r["note"].strip()]
            if r["snippet"]:
                out += ["", "> " + r["snippet"]]
            out.append("")
        return "\n".join(out)

    # ================================================================ 統計
    def stats(self):
        q = lambda sql, *a: self.db.value(sql, a) or 0  # noqa: E731
        return dict(tasks=q("SELECT COUNT(*) FROM bl_task"),
                    active=q("SELECT COUNT(*) FROM bl_task WHERE status IN ('queued','running','merging','paused')"),
                    done=q("SELECT COUNT(*) FROM bl_task WHERE status='done'"),
                    failed=q("SELECT COUNT(*) FROM bl_task WHERE status='failed'"),
                    library=q("SELECT COUNT(*) FROM bl_library"), topics=q("SELECT COUNT(*) FROM bl_topic"),
                    bytes=int(q("SELECT COALESCE(SUM(size),0) FROM bl_library")),
                    accounts=q("SELECT COUNT(*) FROM bl_account WHERE (owner=%s OR owner='') AND status='ok'", self.uid))


def _snippet(text, q, width=40):
    if not q or not text:
        return ""
    i = text.find(q)
    if i < 0:
        return ""
    a, b = max(0, i - width), min(len(text), i + len(q) + width)
    return ("…" if a else "") + text[a:b].replace("\n", " ") + ("…" if b < len(text) else "")


def library_from_task(db, tid):
    """下載完成 → 加入學習彙整（下載引擎呼叫）。"""
    r = db.row("SELECT * FROM bl_task WHERE id=%s", (tid,))
    if not r or r["status"] != "done":
        return
    opts = json.loads(r["options"] or "{}")
    if not opts.get("add_library", True):
        return
    files = json.loads(r["files"] or "{}")
    subs = files.get("subtitles") or []
    if db.value("SELECT id FROM bl_library WHERE task_id=%s", (tid,)):
        return
    from .bili import s2t
    title, part = r["title"], r["part"]
    if opts.get("s2t", True):
        title, part = s2t(title), s2t(part)
    url = r["source_url"] or ("https://www.bilibili.com/video/%s?p=%d" % (r["bvid"], r["page"]) if r["bvid"] and r["kind"] == "video" else "")
    # 同一部（同一個 cid）重新下載：更新原本那筆（保留筆記、標籤、主題、星等），不重複加入
    old = db.value("SELECT id FROM bl_library WHERE uid=%s AND cid=%s AND cid<>0 AND bvid=%s ORDER BY id DESC LIMIT 1",
                   (r["uid"], r["cid"] or 0, r["bvid"] or ""))
    if old:
        db.exec("UPDATE bl_library SET task_id=%s, file_path=%s, size=%s, quality=%s, cover_path=%s, subtitle_path=%s, "
                "subtitle_text=%s WHERE id=%s", (tid, r["out_path"], r["size"], r["quality"], files.get("cover", ""),
                                                 subs[0] if subs else "", files.get("sub_text", ""), old))
        return
    db.exec("INSERT INTO bl_library (task_id, uid, topic_id, kind, bvid, cid, title, part, up_name, pubdate, duration, quality, "
            "file_path, size, cover_path, subtitle_path, subtitle_text, descr, source_url, demo, tags) VALUES "
            "(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (tid, r["uid"], int(opts.get("topic_id") or 0), r["kind"], r["bvid"], r["cid"], title, part, r["up_name"],
             r["pubdate"], r["duration"], r["quality"], r["out_path"], r["size"], files.get("cover", ""),
             subs[0] if subs else "", files.get("sub_text", ""), (opts.get("descr") or "")[:5000], url, r["demo"],
             ",".join(opts.get("tags") or [])[:300] if isinstance(opts.get("tags"), list) else str(opts.get("tags") or "")[:300]))

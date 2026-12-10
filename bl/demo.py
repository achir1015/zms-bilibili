"""虛擬範例：一鍵建立練習用的帳號、彙整主題與下載任務（來源是本機產生的「虛擬 B 站」，不用網路）。

* 範例帳號：demo_user／demo123（一般使用者）、demo_student／demo123（學員，只能看學習彙整）
* 彙整主題：程式學習、生活旅遊、Office 技巧
* 下載任務：3 部虛擬影片（共 5 個檔案），會真的經過下載、合併、字幕、彈幕、封面，完成後出現在學習彙整
* 一鍵清除：刪掉所有 demo 標記的資料與範例帳號，以及下載到「虛擬範例」資料夾的檔案
"""
import os
import shutil

from . import demo_source, passwords
from .seed import ROLES

USERS = [("demo_user", "範例同仁", "一般使用者"), ("demo_student", "範例學員", "學員（只看彙整）")]
TOPICS = [("程式學習", "Python、Excel 等教學影片"), ("生活旅遊", "旅遊、美食影片"), ("Office 技巧", "辦公室軟體教學")]
PLAN = [("BVdemo01", "程式學習", "Python,入門"), ("BVdemo02", "生活旅遊", "夜市,美食"), ("BVdemo03", "Office 技巧", "Excel,樞紐分析")]


def make(a):
    demo_source.ensure_media()
    for uid, name, role in USERS:
        if not a.db.value("SELECT 1 FROM sys_user WHERE uid=%s", (uid,)):
            a.db.exec("INSERT INTO sys_user (uid, name, pw_hash, role, demo) VALUES (%s, %s, %s, %s, 1)",
                      (uid, name, passwords.make("demo123"), role))
            a.db.exec_many("INSERT INTO sys_user_perm (uid, func, lvl) VALUES (%s, %s, %s)",
                           [(uid, f, lv) for f, lv in ROLES[role].items()])
    tids = {}
    for name, descr in TOPICS:
        r = a.db.row("SELECT id FROM bl_topic WHERE name=%s", (name,))
        tids[name] = r["id"] if r else a.db.exec(
            "INSERT INTO bl_topic (uid, name, descr, shared, demo) VALUES (%s, %s, %s, 1, 1)", (a.uid, name, descr))
    added = 0
    if not a.db.value("SELECT COUNT(*) FROM bl_task WHERE demo=1 AND status<>'cancelled'"):
        for bv, topic, tags in PLAN:
            res = demo_source.resolve(bv)
            r = a.task_add(res["items"], dict(topic_id=tids[topic], tags=tags.split(","), danmaku="both", nfo=True),
                           "demo:" + bv)
            added += r["added"]
            a.db.exec("UPDATE bl_task SET demo=1 WHERE batch=%s", (r["batch"],))
    from .downloader import MANAGER
    MANAGER.kick()
    a.log("demo_make", "", "任務 %d 個" % added)
    return dict(users=[u[0] for u in USERS], password="demo123", tasks=added, topics=len(TOPICS),
                urls=["demo:BVdemo01", "demo:BVdemo02", "demo:BVdemo03", "demo:list"])


def clear(a):
    import json
    from .downloader import MANAGER
    n_files = 0
    folders = set()
    for r in a.db.rows("SELECT id, out_path, options, status FROM bl_task WHERE demo=1"):
        MANAGER.cancel(r["id"])
        if r["out_path"]:
            folders.add(os.path.dirname(r["out_path"]))
    for r in a.db.rows("SELECT file_path FROM bl_library WHERE demo=1"):
        if r["file_path"]:
            folders.add(os.path.dirname(r["file_path"]))
    for d in folders:
        # 只刪除「資料助秘教室」（虛擬範例的 UP 主）底下的資料夾，避免誤刪使用者的檔案
        if "資料助秘教室" in d and os.path.isdir(d):
            n_files += len(os.listdir(d))
            shutil.rmtree(d, ignore_errors=True)
            parent = os.path.dirname(d)
            if os.path.basename(parent) == "資料助秘教室" and os.path.isdir(parent) and not os.listdir(parent):
                os.rmdir(parent)
    n = 0
    n += a.db.exec("DELETE FROM bl_library WHERE demo=1")
    n += a.db.exec("DELETE FROM bl_task WHERE demo=1")
    n += a.db.exec("DELETE FROM bl_topic WHERE demo=1")
    n += a.db.exec("DELETE FROM bl_account WHERE demo=1")
    for uid, _, _ in USERS:
        a.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (uid,))
        n += a.db.exec("DELETE FROM sys_user WHERE uid=%s AND demo=1", (uid,))
    a.log("demo_clear", "", json.dumps(dict(rows=n, files=n_files)))
    return dict(rows=n, files=n_files)

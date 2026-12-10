"""資料表定義（唯一來源）：建表 SQL 與欄位中文說明。

資料庫 zms_bilibili：使用者、權限、操作紀錄、公司設定、B 站登入帳號、下載任務、學習彙整（已下載影片庫）、彙整主題、個人偏好。
"""

# (表名, 中文名稱, [(欄位, SQL 型別與屬性, 中文說明)], 其他限制)
TABLES = [
    ("sys_meta", "系統參數", [
        ("k", "VARCHAR(40) NOT NULL PRIMARY KEY", "參數代號"),
        ("v", "TEXT", "參數值")], []),
    ("sys_company", "公司設定（單一公司）", [
        ("id", "INT NOT NULL PRIMARY KEY", "固定 1"),
        ("name", "VARCHAR(120) NOT NULL DEFAULT ''", "公司名稱"),
        ("out_dir", "VARCHAR(400) NOT NULL DEFAULT ''", "下載資料夾（空白＝影片\\資料助秘bilibili下載）"),
        ("options", "TEXT", "全公司設定（JSON：命名規則、同時下載數、分片數、限速…）")], []),
    ("sys_user", "使用者", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("name", "VARCHAR(60) NOT NULL", "姓名"),
        ("pw_hash", "VARCHAR(200) NOT NULL", "密碼雜湊（PBKDF2）"),
        ("role", "VARCHAR(30) NOT NULL DEFAULT ''", "角色範本"),
        ("dept", "VARCHAR(30) NOT NULL DEFAULT ''", "部門"),
        ("is_admin", "TINYINT NOT NULL DEFAULT 0", "系統管理員"),
        ("active", "TINYINT NOT NULL DEFAULT 1", "啟用"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例帳號（可一鍵清除）"),
        ("remember", "VARCHAR(80) NOT NULL DEFAULT ''", "「這台電腦記住我」的權杖雜湊"),
        ("last_login", "DATETIME NULL", "最近登入"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")], []),
    ("sys_user_perm", "使用者權限", [
        ("uid", "VARCHAR(30) NOT NULL", "帳號"),
        ("func", "VARCHAR(10) NOT NULL", "功能代號"),
        ("lvl", "TINYINT NOT NULL DEFAULT 0", "等級 0 無、1 使用、2 維護")], ["PRIMARY KEY (uid, func)"]),
    ("sys_audit_log", "操作紀錄", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "時間"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "使用者"),
        ("action", "VARCHAR(30) NOT NULL", "動作"),
        ("target", "VARCHAR(200) NOT NULL DEFAULT ''", "對象"),
        ("detail", "TEXT", "內容")], ["KEY ix_at (at)"]),
    ("bl_account", "B 站登入帳號（Cookie 加密保存）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("owner", "VARCHAR(30) NOT NULL DEFAULT ''", "擁有者帳號（空白＝全公司共用）"),
        ("mid", "BIGINT NOT NULL DEFAULT 0", "B 站用戶編號"),
        ("uname", "VARCHAR(80) NOT NULL DEFAULT ''", "B 站暱稱"),
        ("face", "VARCHAR(300) NOT NULL DEFAULT ''", "頭像網址"),
        ("vip", "VARCHAR(40) NOT NULL DEFAULT ''", "大會員狀態"),
        ("cookie", "TEXT", "Cookie（加密）"),
        ("status", "VARCHAR(12) NOT NULL DEFAULT 'ok'", "ok 有效、expired 已失效"),
        ("last_check", "DATETIME NULL", "最近檢查"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "登入時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_owner (owner)"]),
    ("bl_task", "下載任務", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "建立者"),
        ("batch", "VARCHAR(40) NOT NULL DEFAULT ''", "同一次加入的批次代號"),
        ("kind", "VARCHAR(12) NOT NULL DEFAULT 'video'", "video 一般影片、bangumi 番劇／電影／電視劇、cheese 課程、demo 虛擬範例"),
        ("source_url", "VARCHAR(500) NOT NULL DEFAULT ''", "來源網址"),
        ("bvid", "VARCHAR(20) NOT NULL DEFAULT ''", "BV 號"),
        ("aid", "BIGINT NOT NULL DEFAULT 0", "av 號"),
        ("cid", "BIGINT NOT NULL DEFAULT 0", "分 P 編號"),
        ("ep_id", "BIGINT NOT NULL DEFAULT 0", "番劇／課程集數編號"),
        ("title", "VARCHAR(300) NOT NULL DEFAULT ''", "影片標題"),
        ("part", "VARCHAR(300) NOT NULL DEFAULT ''", "分 P／集數標題"),
        ("page", "INT NOT NULL DEFAULT 1", "第幾 P／第幾集"),
        ("up_name", "VARCHAR(80) NOT NULL DEFAULT ''", "UP 主"),
        ("up_mid", "BIGINT NOT NULL DEFAULT 0", "UP 主編號"),
        ("pubdate", "DATETIME NULL", "發布時間"),
        ("duration", "INT NOT NULL DEFAULT 0", "長度（秒）"),
        ("cover", "VARCHAR(400) NOT NULL DEFAULT ''", "封面網址"),
        ("options", "TEXT", "下載設定（JSON：畫質、編碼、音質、字幕、彈幕、封面、NFO、章節）"),
        ("status", "VARCHAR(12) NOT NULL DEFAULT 'queued'", "queued 排隊、running 下載中、merging 合併中、paused 暫停、done 完成、failed 失敗、cancelled 已取消"),
        ("progress", "DECIMAL(6,2) NOT NULL DEFAULT 0", "進度 %"),
        ("size", "BIGINT NOT NULL DEFAULT 0", "總大小（位元組）"),
        ("quality", "VARCHAR(40) NOT NULL DEFAULT ''", "實際下載的畫質"),
        ("out_path", "VARCHAR(600) NOT NULL DEFAULT ''", "輸出檔案"),
        ("message", "TEXT", "結果說明或失敗原因"),
        ("files", "TEXT", "另外產生的檔案（JSON：字幕、彈幕、封面、NFO）"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "加入時間"),
        ("started_at", "DATETIME NULL", "開始"),
        ("ended_at", "DATETIME NULL", "結束"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_uid (uid, id)", "KEY ix_status (status)"]),
    ("bl_topic", "學習彙整主題", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "建立者"),
        ("name", "VARCHAR(80) NOT NULL", "主題名稱"),
        ("descr", "TEXT", "說明"),
        ("shared", "TINYINT NOT NULL DEFAULT 1", "全公司都看得到"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], []),
    ("bl_library", "學習彙整（已下載的影片）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("task_id", "BIGINT NOT NULL DEFAULT 0", "來自哪個下載任務"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "下載者"),
        ("topic_id", "BIGINT NOT NULL DEFAULT 0", "彙整主題"),
        ("kind", "VARCHAR(12) NOT NULL DEFAULT 'video'", "類型"),
        ("bvid", "VARCHAR(20) NOT NULL DEFAULT ''", "BV 號"),
        ("cid", "BIGINT NOT NULL DEFAULT 0", "分 P 編號"),
        ("title", "VARCHAR(300) NOT NULL DEFAULT ''", "影片標題"),
        ("part", "VARCHAR(300) NOT NULL DEFAULT ''", "分 P 標題"),
        ("up_name", "VARCHAR(80) NOT NULL DEFAULT ''", "UP 主"),
        ("pubdate", "DATETIME NULL", "發布時間"),
        ("duration", "INT NOT NULL DEFAULT 0", "長度（秒）"),
        ("quality", "VARCHAR(40) NOT NULL DEFAULT ''", "畫質"),
        ("file_path", "VARCHAR(600) NOT NULL DEFAULT ''", "影片檔"),
        ("size", "BIGINT NOT NULL DEFAULT 0", "檔案大小"),
        ("cover_path", "VARCHAR(600) NOT NULL DEFAULT ''", "封面檔"),
        ("subtitle_path", "VARCHAR(600) NOT NULL DEFAULT ''", "字幕檔"),
        ("subtitle_text", "MEDIUMTEXT", "字幕全文（全文搜尋用）"),
        ("descr", "TEXT", "影片簡介"),
        ("tags", "VARCHAR(300) NOT NULL DEFAULT ''", "標籤（逗號分隔）"),
        ("note", "MEDIUMTEXT", "學習筆記"),
        ("stars", "TINYINT NOT NULL DEFAULT 0", "評分 0～5"),
        ("watched", "TINYINT NOT NULL DEFAULT 0", "已看完"),
        ("source_url", "VARCHAR(500) NOT NULL DEFAULT ''", "來源網址"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "加入時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_topic (topic_id)", "KEY ix_bvid (bvid)"]),
    ("bl_pref", "個人偏好（預設畫質、上次選項、教學是否看過等）", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("data", "TEXT", "設定（JSON）")], []),
]


def ddl():
    out = []
    for name, title, cols, extra in TABLES:
        body = ["  `%s` %s COMMENT '%s'" % (c, t, d.replace("'", "''")) for c, t, d in cols]
        body += ["  " + x for x in extra]
        out.append("CREATE TABLE IF NOT EXISTS `%s` (\n%s\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 "
                   "COLLATE=utf8mb4_unicode_ci COMMENT='%s'" % (name, ",\n".join(body), title.replace("'", "''")))
    return out

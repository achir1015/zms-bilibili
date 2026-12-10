"""權限功能、角色範本、公司預設值。"""

# 權限功能：(代號, 名稱, 說明)；等級 0 無、1 使用、2 維護
FUNCS = [
    ("DL", "解析與下載", "等級 1 可以解析網址、加入下載、管理自己的任務；等級 2 可以管理所有人的任務"),
    ("ACC", "B 站帳號", "等級 1 可以登入自己的 B 站帳號、瀏覽收藏夾等；等級 2 可以設定全公司共用的帳號"),
    ("LIB", "學習彙整", "等級 1 可以瀏覽、搜尋字幕、寫自己的筆記；等級 2 可以管理彙整主題、刪除影片"),
    ("SYS", "系統管理", "使用者與權限、公司設定、虛擬範例、備份還原、版本更新、操作紀錄"),
]
FUNC_NAMES = {f[0]: f[1] for f in FUNCS}
LEVEL_NAMES = {0: "無", 1: "使用", 2: "維護"}


def _r(**kw):
    return {f[0]: kw.get(f[0], 0) for f in FUNCS}


ROLES = {
    "系統管理員": {f[0]: 2 for f in FUNCS},
    "主管": _r(DL=2, ACC=2, LIB=2),
    "一般使用者": _r(DL=1, ACC=1, LIB=1),
    "學員（只看彙整）": _r(LIB=1),
}

# 全公司預設設定（存在 sys_company.options）
DEFAULT_OPTIONS = {
    "naming_dir": "{up}/{title}",               # 資料夾規則
    "naming_file": "{title}{p_suffix}",          # 檔名規則（{p_suffix}＝多 P 時加「 - P2 分P標題」）
    "concurrent": 2,                            # 同時下載幾部
    "chunks": 4,                                # 每個檔案分幾片同時下載
    "speed_limit_kb": 0,                        # 總限速 KB/s（0＝不限）
    "quality": 80,                              # 預設畫質（80＝1080P）
    "codec": "avc",                             # 預設影片編碼 avc／hevc／av1（avc 相容性最好）
    "audio": "best",                            # 音質 best／30280（192K）／30232（132K）／30216（64K）
    "subtitle": True,                           # 下載 CC 字幕（srt）
    "danmaku": "ass",                           # 彈幕：none／xml／ass／both
    "cover": True,                              # 下載原始封面
    "nfo": False,                               # 產生 NFO（Emby／Jellyfin 媒體庫）
    "chapters": True,                           # 章節嵌入影片
    "audio_only": False,                        # 只下載音訊（m4a）
    "add_library": True,                        # 下載完成自動加入「學習彙整」
}


def seed_all(db, first=False):
    """每次開啟都會補上缺的參考資料（INSERT IGNORE，不覆蓋使用者修改過的內容）。"""
    import json
    db.exec("INSERT IGNORE INTO sys_company (id, name, options) VALUES (1, '', %s)",
            (json.dumps(DEFAULT_OPTIONS, ensure_ascii=False),))

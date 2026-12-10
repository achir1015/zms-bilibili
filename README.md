# 資料助秘bilibili影音下載

把 bilibili（B 站）的影片、播放清單、課程下載下來，作為學習與彙整資訊的來源。全繁體中文。

- **可以下載**：一般影片（含分 P、合集、充電影片）、番劇／電影／電視劇、課程、UP 主投稿、收藏夾、合集與系列、稍後再看、觀看紀錄、追番；b23.tv 短網址。
- **登入**：手機 B 站 App 掃 QR Code，或貼上 Cookie；登入資料加密存在本機，可以設定全公司共用帳號。
- **畫質與編碼**：AVC／HEVC／AV1，最高 8K、杜比視界、HDR（依帳號權限）；音訊最高杜比全景聲、Hi-Res 無損。
- **附加檔案**：CC 字幕轉 SRT（自動簡轉繁）、彈幕 XML 轉 ASS 字幕、封面、NFO 刮削資料、章節嵌入影片。
- **任務中心**：多執行緒分段下載、斷點續傳、暫停／繼續／重試／取消、批次操作、同時下載數與總限速。
- **學習彙整**：依主題整理、標籤、筆記、星等、看過標記；搜尋標題、UP 主、筆記與**字幕全文**；程式內播放並點字幕跳到該時間；匯出 Markdown 學習清單。
- **B 站瀏覽視窗**：內建視窗逛 B 站，按「用資料助秘下載」直接送回程式解析。
- **命名規則**：`{up}/{title}`、`{title}{p_suffix}` 等欄位自由組合，即時預覽。
- **其他**：MariaDB 帳號權限（單一公司；系統管理員、主管、一般使用者、學員）、一鍵虛擬範例（不用網路的「虛擬 B 站」練習影片）、真人語音動態教學、程式內更新、桌面捷徑、備份與還原。

開發：吳玉柱 先生 與 Claude AI Opus 5.5

功能設計參考 [lanyeeee/bilibili-video-downloader](https://github.com/lanyeeee/bilibili-video-downloader)（MIT），以 Python 重新撰寫。

## 使用須知

本工具供個人學習、研究、資料彙整使用。請只下載您有權觀看的內容，尊重創作者著作權：下載的影片請勿重新上傳、散布或用於商業用途。付費、大會員、充電專屬內容需要您自己的帳號本身有觀看權限；本工具不破解 DRM 加密內容。

## 開發

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python main.py                    # 電腦版視窗
.venv\Scripts\python tools\dev_server.py 8810   # 只開伺服器，瀏覽器開 http://127.0.0.1:8810/?k=dev
.venv\Scripts\python tools\build_windows.py     # 產生 Windows 安裝檔
```

資料庫使用內建 MariaDB（連接埠 3818 起，資料庫 `zms_bilibili`；`packaging/mariadb` 從其他資料助秘系統複製）。影音合併用 imageio-ffmpeg 內附的 FFmpeg。教學語音：`python tools/make_voice.py`（IndexTTS 依真人聲音樣本產生，需要自己的 Hugging Face 權杖放在 `data/hf_token.txt`）。

## 授權

程式碼：MIT。FFmpeg（LGPL）、OpenCC（Apache-2.0）、MariaDB（GPL-2.0，以獨立程式執行）、Noto Sans TC（OFL）。

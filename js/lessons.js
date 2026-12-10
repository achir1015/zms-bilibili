/* 語音動態教學的內容（tools/make_voice.py 也會讀這個檔，產生每一句的真人語音 MP3）。
 * sel：聚光框指出的地方；do：講這一句之前先做的動作
 *   go:頁面[:參數]、sub:子分頁、click:選擇器、parse:網址（到解析畫面自動解析） */
window.BL_LESSONS = [
  { id: 'start', title: '認識畫面', desc: '分頁、貼網址、常用功能', steps: [
    { sel: '.brand', do: 'go:home', say: '歡迎使用資料助秘 bilibili 影音下載！我是小柯，接下來用語音一步一步帶你認識這套系統。' },
    { sel: '#tabs', do: '', say: '最上面是分頁：首頁、解析下載、任務中心、我的 B 站、學習彙整和系統。' },
    { sel: '#homePaste', do: '', say: '最簡單的用法：把 B 站影片的網址貼到這個框框，按解析。在任何地方直接按 Control V 貼上也可以。' },
    { sel: '#btnBrowse', do: '', say: '也可以按右上角的 B 站瀏覽，在內建視窗逛 B 站，看到想要的影片，按右下角粉紅色的「用資料助秘下載」，就會送回來。' },
    { sel: '.quick-grid', do: '', say: '下面是常用功能的捷徑：任務中心、我的 B 站、學習彙整、批次貼上和下載設定。' },
  ] },
  { id: 'parse', title: '解析與下載', desc: '選分 P、畫質、字幕、彈幕', steps: [
    { sel: '#parseCard', do: 'parse:demo:BVdemo01', say: '我們用虛擬範例來示範。貼上網址按解析，就會列出影片資訊和所有分 P。' },
    { sel: '#parseItems', do: '', say: '一部影片有好幾 P，或是整個合集、收藏夾，都會列在這裡。勾選要下載的項目，也可以全選或反向選取。' },
    { sel: '#parseOpts', do: '', say: '下面選畫質和編碼。沒有登入最高四百八十 P，登入後一千零八十 P，大會員才有四 K 和杜比。選的畫質沒有時，會自動用最接近的。' },
    { sel: '#parseOpts', do: '', say: '字幕會轉成 SRT，而且自動轉成繁體中文；彈幕可以轉成 ASS 字幕，用播放器看的時候就會在畫面上飄過。還可以選學習主題和標籤。' },
    { sel: '#parseAdd', do: '', say: '確定以後按加入下載，就會排進任務中心開始下載。' },
  ] },
  { id: 'tasks', only: 'desktop', title: '任務中心', desc: '進度、暫停續傳、重試、限速', steps: [
    { sel: '#main .card', do: 'go:tasks', say: '這是任務中心，可以看到每一個下載的進度、速度和畫質。' },
    { sel: '#taskTop', do: '', say: '右上角可以設定同時下載幾部，還有限速，下載時才不會把公司網路占滿。' },
    { sel: '#taskBulk', do: '', say: '勾選任務以後，可以暫停、繼續、重試或取消。暫停的任務繼續時，會從斷掉的地方接著下載，不用重頭來。' },
    { sel: '#taskList', do: '', say: '下載完成就按播放，或打開所在的資料夾。影片、字幕、彈幕、封面會放在同一個資料夾。' },
  ] },
  { id: 'mybili', only: 'desktop', title: '登入 B 站與我的清單', desc: 'QR Code 登入、收藏夾、稍後再看', steps: [
    { sel: '#accCard', do: 'go:mybili', say: '到我的 B 站，按掃 QR Code 登入，用手機的嗶哩嗶哩 App 掃一下，就能下載更高的畫質。' },
    { sel: '#accCard', do: '', say: '登入資料會加密存在這台電腦，不會傳到其他地方。系統管理員也可以登入一個全公司共用的帳號。' },
    { sel: '#main', do: '', say: '登入以後，下面會出現你的收藏夾、稍後再看、觀看紀錄和追番，點一下就能整個清單一起下載。' },
  ] },
  { id: 'library', title: '學習彙整', desc: '主題、搜尋字幕、筆記、匯出', steps: [
    { sel: '#libTopics', do: 'go:library', say: '下載完成的影片會自動收進學習彙整。左邊是主題，可以自己新增，例如程式學習、英文、烹飪。' },
    { sel: '#libBar', do: '', say: '上面可以搜尋標題、UP 主、標籤和筆記；勾選也搜尋字幕全文，就能找出講到某個關鍵字的影片。' },
    { sel: '#libCards', do: '', say: '點影片就能在程式裡播放。旁邊有字幕清單，點一句就跳到那個時間，還可以寫學習筆記、打星等、標記看過了。' },
    { sel: '#libExport', do: '', say: '最後可以把整個主題匯出成 Markdown 學習清單，方便整理成報告或分享給同事。' },
  ] },
  { id: 'admin', only: 'desktop', title: '下載設定與虛擬範例', desc: '資料夾、命名規則、範例、權限', steps: [
    { sel: '#main .card', do: 'go:admin:download', say: '在系統的下載設定，可以改下載資料夾和命名規則，例如依照 UP 主分資料夾。下面會即時預覽檔名。' },
    { sel: '#main .card', do: 'sub:demo', say: '虛擬範例可以一鍵建立練習用的影片、帳號和學習主題，不用網路，就能練習下載、暫停、續傳和整理。' },
    { sel: '#main .card', do: 'sub:users', say: '使用者與權限可以設定每個人能不能下載、能不能管理 B 站帳號；學員帳號只能看學習彙整。' },
    { sel: '#main .card', do: 'sub:about', say: '關於與更新可以檢查新版本、建立桌面捷徑。教學到這裡結束，祝你學習愉快！' },
  ] },
  { id: 'web', only: 'web', title: '線上版說明', desc: '為什麼要用電腦版下載', steps: [
    { sel: '#main', do: 'go:home', say: '因為 B 站不允許網頁直接讀取影片，下載功能要使用電腦版。請按下載 Windows 版，安裝後就能使用全部功能。' },
  ] },
];

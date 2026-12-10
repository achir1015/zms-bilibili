/* 首頁：貼上網址就解析、開 B 站瀏覽視窗、常用功能、統計、使用須知。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;
  const F = global.F;

  const EXAMPLES = [
    ['影片／分 P', 'https://www.bilibili.com/video/BV…'], ['番劇／電影', 'https://www.bilibili.com/bangumi/play/ep…'],
    ['課程', 'https://www.bilibili.com/cheese/play/ep…'], ['UP 主投稿', 'https://space.bilibili.com/UID'],
    ['收藏夾', 'https://space.bilibili.com/UID/favlist?fid=…'], ['合集／系列', 'https://space.bilibili.com/UID/lists/…'],
    ['短網址', 'https://b23.tv/…'],
  ];

  const Page = {
    async render(main) {
      if (!P.desktop) return this.web(main);
      const inp = h('input', { id: 'homeUrl', placeholder: '貼上 B 站網址、BV 號、b23.tv 短網址…（也可以在任何地方直接按 Ctrl＋V）' });
      const go = () => { if (inp.value.trim()) global.App.go('parse', { text: inp.value.trim(), auto: true }); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const box = h('div', { class: 'paste', id: 'homePaste' },
        h('h2', {}, '📺 貼上網址，一鍵下載 B 站影片'),
        h('p', { class: 'hint' }, '支援一般影片（含分 P、合集、充電影片）、番劇、電影、電視劇、課程、UP 主投稿、收藏夾、稍後再看。會自動下載字幕、彈幕、封面，並收進「學習彙整」方便日後搜尋與複習。'),
        h('div', { class: 'inline' }, inp, h('button', { class: 'pink big', onclick: go }, '🔍 解析')),
        h('div', { class: 'row-flex', style: { marginTop: '10px' } },
          h('button', { class: 'blue', id: 'homeBrowse', onclick: () => global.App.browse() }, '🌐 開啟 B 站瀏覽視窗'),
          h('span', { class: 'hint small' }, '在 B 站上看到想要的影片，按右下角粉紅色「用資料助秘下載」就會送回來。'),
          h('button', { class: 'small', onclick: () => global.App.go('parse', { text: 'demo:BVdemo01', auto: true }) }, '🧪 先用虛擬範例試試')),
        h('details', { style: { marginTop: '8px' } }, h('summary', { class: 'small muted' }, '可以貼哪些網址？'),
          h('table', { class: 'grid small', style: { marginTop: '6px' } }, EXAMPLES.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', { class: 'mono small' }, b))))));
      box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
      box.addEventListener('dragleave', () => box.classList.remove('over'));
      box.addEventListener('drop', (e) => {
        e.preventDefault(); box.classList.remove('over');
        const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text');
        if (t) global.App.go('parse', { text: t.trim(), auto: true });
      });
      main.append(box);
      const q = (ic, t, d, fn, id) => h('button', { class: 'qbtn', id, onclick: fn }, h('span', { class: 'ic' }, ic), h('span', {}, h('b', {}, t), h('small', {}, d)));
      main.append(h('div', { class: 'card', style: { marginTop: '14px' } }, h('h2', {}, '常用功能'), h('div', { class: 'quick-grid' },
        q('📥', '任務中心', '下載進度、暫停、繼續、重試、限速', () => global.App.go('tasks'), 'qTasks'),
        q('👤', '我的 B 站', '掃 QR Code 登入，下載收藏夾、稍後再看、追番', () => global.App.go('mybili'), 'qMy'),
        q('📚', '學習彙整', '依主題整理、搜尋字幕內容、寫筆記、匯出', () => global.App.go('library'), 'qLib'),
        q('📋', '批次貼上', '一次貼很多行網址，全部一起解析', () => global.App.go('parse', { batch: true }), 'qBatch'),
        q('⚙️', '下載設定', '下載資料夾、命名規則、同時下載數、預設畫質', () => global.App.go('admin', 'download'), 'qSet'),
        q('🔊', '語音教學', '小柯用真人語音一步一步示範', () => global.Guide.menu(), 'qGuide'))));
      const kp = h('div', { class: 'kpis', id: 'homeKpis' });
      main.append(h('div', { class: 'card' }, h('h2', {}, '統計'), kp));
      try {
        const s = await P.get('stats');
        const k = (v, t) => h('div', { class: 'kpi' }, h('b', {}, v), h('small', {}, t));
        kp.append(k(s.active, '進行中的任務'), k(s.done, '已完成'), k(s.failed, '失敗'), k(s.library, '學習彙整影片'), k(s.topics, '彙整主題'), k(F.size(s.bytes), '已下載容量'), k(s.accounts ? '✅ 已登入' : '未登入', 'B 站帳號'));
      } catch (e) { kp.append(h('p', { class: 'muted' }, e.message)); }
      main.append(notice());
    },

    web(main) {
      main.append(h('div', { class: 'hero' }, h('div', {},
        h('h1', {}, '資料助秘bilibili影音下載'),
        h('p', {}, '把 B 站的影片、播放清單、課程下載下來，作為學習與彙整資訊的來源：自動下載字幕、彈幕、封面，依主題整理、搜尋字幕內容、寫學習筆記。'),
        h('p', { class: 'hint' }, 'B 站不允許網頁直接讀取影片（瀏覽器的跨網站限制），所以下載功能需要使用電腦版。線上版與手機版陸續推出。'),
        h('div', { class: 'acts' }, h('button', { class: 'pink big', onclick: () => P.openUrl('https://github.com/achir1015/zms-bilibili/releases/latest') }, '⬇ 下載 Windows 版'),
          h('button', { onclick: () => global.Guide.menu() }, '🔊 語音教學')))));
      main.append(notice());
    },
  };

  function notice() {
    return h('div', { class: 'notice', id: 'homeNotice' }, h('b', {}, '使用須知　'),
      '本工具供個人學習、研究、資料彙整使用。請只下載您有權觀看的內容，並尊重創作者的著作權：下載的影片請勿重新上傳、散布或用於商業用途。',
      '付費、大會員、充電專屬內容需要您自己的帳號本身有觀看權限；本工具不破解任何數位版權保護（DRM）。');
  }

  global.App.register('home', Page);
})(window);

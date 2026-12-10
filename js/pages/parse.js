/* 解析下載：貼網址 → 解析出影片清單（分 P、合集、番劇集數、收藏夾…）→ 勾選 → 選畫質、編碼、音質、字幕、彈幕 → 加入下載。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;
  const F = global.F;

  const QUALITY = [[127, '8K 超高清'], [126, '杜比視界'], [125, 'HDR 真彩'], [120, '4K 超清'], [116, '1080P 60幀'], [112, '1080P 高碼率'],
    [100, '智慧修復'], [80, '1080P 高清'], [74, '720P 60幀'], [64, '720P 高清'], [32, '480P 清晰'], [16, '360P 流暢']];
  const AUDIO = [['best', '最好的（有無損／杜比就用）'], ['best_normal', '最好的一般音訊（192K）'], ['30280', '192K'], ['30232', '132K'], ['30216', '64K']];
  const CODEC = [['avc', 'AVC／H.264（相容性最好）'], ['hevc', 'HEVC／H.265（檔案較小）'], ['av1', 'AV1（最省空間）']];
  const DANMAKU = [['ass', 'ASS 字幕（播放器可直接顯示）'], ['both', 'ASS＋原始 XML'], ['xml', '原始 XML'], ['none', '不下載']];

  const Page = {
    async render(main, arg) {
      arg = arg || {};
      this.main = main;
      this.res = null;
      this.items = [];
      const [accounts, company, pref, topics] = await Promise.all([
        P.can('ACC', 1) ? P.get('accounts').catch(() => []) : [], P.get('company').catch(() => ({ options: {} })),
        P.get('pref').catch(() => ({})), P.can('LIB', 1) ? P.get('topics').catch(() => []) : []]);
      this.company = company;
      this.topics = topics;
      this.opts = Object.assign({ s2t: true, topic_id: 0, tags: '' }, company.options || {}, pref.last_options || {});
      this.accounts = accounts.filter((a) => a.status === 'ok');
      this.acc = h('select', { id: 'parseAcc', title: '用哪個 B 站帳號解析與下載（登入後才能下載高畫質、大會員、已購買的內容）' },
        h('option', { value: 0 }, this.accounts.length ? '自動（優先用我的帳號）' : '未登入（最高 480P～1080P）'),
        this.accounts.map((a) => h('option', { value: a.id }, (a.shared ? '🏢 共用：' : '👤 ') + a.uname + '（' + a.vip + '）')));
      this.input = h('input', { id: 'parseUrl', value: arg.text || '', placeholder: '貼上 B 站網址、BV 號、b23.tv 短網址，或 demo:BVdemo01 試用虛擬範例' });
      this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.parse(); });
      this.batch = h('textarea', { id: 'parseBatch', rows: 6, placeholder: '一行一個網址，例如：\nhttps://www.bilibili.com/video/BV…\nhttps://b23.tv/…', class: arg.batch ? '' : 'hide', style: { width: '100%', marginTop: '8px' } });
      const all = h('button', { class: 'pink small' + (arg.batch ? '' : ' hide'), onclick: () => this.parse() }, '🔍 全部解析');
      const bt = h('button', { class: 'small', onclick: () => { this.batch.classList.toggle('hide'); all.classList.toggle('hide'); this.input.parentElement.classList.toggle('hide'); bt.textContent = this.batch.classList.contains('hide') ? '📋 一次貼很多網址' : '↩ 單一網址'; } }, arg.batch ? '↩ 單一網址' : '📋 一次貼很多網址');
      const line = h('div', { class: 'inline' + (arg.batch ? ' hide' : '') }, this.input, h('button', { class: 'pink', id: 'parseGo', onclick: () => this.parse() }, '🔍 解析'));
      main.append(h('div', { class: 'card', id: 'parseCard' }, h('h2', {}, '🔍 解析下載'), line, this.batch,
        h('div', { class: 'row-flex', style: { marginTop: '8px' } },
          bt, all,
          P.desktop ? h('button', { class: 'small blue', onclick: () => global.App.browse() }, '🌐 在 B 站瀏覽找影片') : null,
          h('span', { class: 'grow' }),
          P.desktop && P.can('ACC', 1) ? h('label', { class: 'small row-flex' }, 'B 站帳號 ', this.acc) : null,
          P.online && P.can('ACC', 1) && !this.accounts.length ? h('button', { class: 'small', onclick: () => global.App.go('mybili') }, '登入 B 站') : null)));
      this.out = h('div', { id: 'parseOut' });
      main.append(this.out);
      if (arg.text && arg.auto) this.parse();
      else this.out.append(h('div', { class: 'card hint' }, P.desktop ? '貼上網址後按「解析」。也可以按上方「🌐 在 B 站瀏覽找影片」，在 B 站上直接按「用資料助秘下載」。' : P.online ? '貼上網址後按「解析」。在 B 站 App 按「分享 → 複製連結」就能取得網址。' : '線上版可以用虛擬範例練習：demo:BVdemo01、demo:BVdemo02、demo:BVdemo03、demo:list。',
        !P.online ? h('div', { class: 'acts' }, ['demo:BVdemo01', 'demo:BVdemo02', 'demo:list'].map((t) => h('button', { class: 'small', onclick: () => { this.input.value = t; this.parse(); } }, t))) : null));
    },

    async parse() {
      const batchMode = !this.batch.classList.contains('hide');
      const texts = batchMode ? this.batch.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [this.input.value.trim()].filter(Boolean);
      if (!texts.length) { UI.toast('請先貼上網址', 'err'); return; }
      this.out.innerHTML = '';
      const wait = h('div', { class: 'card' }, h('div', { class: 'row-flex' }, h('div', { class: 'spin' }), h('span', {}, '解析中…')));
      this.out.append(wait);
      const results = [];
      const errors = [];
      for (const t of texts) {
        try {
          wait.querySelector('span').textContent = '解析中… ' + (texts.length > 1 ? (results.length + errors.length + 1) + '／' + texts.length : '');
          results.push(Object.assign(await P.api('parse', { text: t, probe: true, account_id: +this.acc.value || 0 }), { source: t }));
        } catch (e) { errors.push([t, e.message]); }
      }
      wait.remove();
      if (errors.length) this.out.append(h('div', { class: 'card err' }, errors.map(([t, m]) => h('div', {}, '❌ ', h('span', { class: 'mono small' }, t), '：', m))));
      if (!results.length) return;
      this.res = results.length === 1 ? results[0] : {
        type: 'batch', title: '批次解析：' + results.length + ' 個網址', subtitle: '共 ' + results.reduce((n, r) => n + r.items.length, 0) + ' 個項目',
        cover: (results[0] || {}).cover, items: [], accept: results[0].accept, codecs: results[0].codecs, audios: results[0].audios, source: texts.join('\n') };
      if (results.length > 1) results.forEach((r) => r.items.forEach((it) => this.res.items.push(Object.assign(it, { group: r.title }))));
      this.items = this.res.items;
      this.showResult();
    },

    showResult() {
      const r = this.res;
      this.out.innerHTML = '';
      const typeName = { video: '影片', bangumi: '番劇／影視', cheese: '課程', fav: '收藏夾', space: 'UP 主投稿', season: '合集', series: '系列', toview: '稍後再看', history: '觀看紀錄', batch: '批次' }[r.type] || '';
      const best = (r.accept || [])[0];
      const head = h('div', { class: 'res-head' },
        r.cover ? h('img', { class: 'cv', src: r.cover, referrerpolicy: 'no-referrer', alt: '' }) : null,
        h('div', { class: 'grow' },
          h('h2', {}, r.title),
          h('div', { class: 'meta' }, h('span', { class: 'pill vio' }, typeName), ' ', r.subtitle,
            r.stat ? '　▶ ' + num(r.stat.view) + '　💬 ' + num(r.stat.danmaku) : ''),
          best ? h('div', { class: 'meta' }, '目前' + (r.account ? '帳號「' + r.account.uname + '」' : '（未登入）') + '最高可下載：', h('b', {}, best.label),
            !r.account ? h('span', { class: 'small' }, '　登入 B 站可以下載更高畫質') : null) : null,
          r.probe_error ? h('div', { class: 'meta err-msg' }, '⚠ ' + r.probe_error) : null,
          r.descr ? h('div', { class: 'descr' }, r.descr) : null,
          h('div', { class: 'acts' },
            r.season ? h('button', { class: 'small', onclick: () => this.loadSeason() }, '📚 載入整個合集「' + r.season.title + '」（' + r.season.count + ' 部）') : null,
            r.has_more ? h('button', { class: 'small', id: 'parseMore', onclick: () => this.more() }, '⬇ 載入下一頁') : null)));
      this.grid = h('div', { class: 'items', id: 'parseItems' });
      const sections = [...new Set(this.items.map((x) => x.section || x.group).filter(Boolean))];
      const tools = h('div', { class: 'row-flex' },
        h('button', { class: 'small', onclick: () => this.selAll(true) }, '全選'), h('button', { class: 'small', onclick: () => this.selAll(false) }, '全不選'),
        h('button', { class: 'small', onclick: () => { this.items.forEach((x) => { x.selected = !x.selected; }); this.drawItems(); } }, '反向選取'),
        sections.length > 1 ? h('select', { class: 'small', onchange: (e) => { const v = e.target.value; if (!v) return; this.items.forEach((x) => { x.selected = (x.section || x.group) === v; }); this.drawItems(); } },
          h('option', { value: '' }, '只選某一類…'), sections.map((s) => h('option', { value: s }, s))) : null,
        h('span', { class: 'grow' }), h('span', { class: 'small muted', id: 'parseCount' }));
      this.out.append(h('div', { class: 'card' }, head, h('h3', {}, '選擇要下載的項目'), tools, this.grid));
      this.drawItems();
      this.out.append(this.optionsCard());
    },

    drawItems() {
      this.grid.innerHTML = '';
      this.items.forEach((it, i) => {
        const el = h('div', { class: 'item' + (it.selected ? ' on' : '') , title: it.title + (it.part ? '\n' + it.part : '') },
          h('input', { type: 'checkbox', checked: !!it.selected, onclick: (e) => e.stopPropagation(), onchange: (e) => { it.selected = e.target.checked; el.classList.toggle('on', it.selected); this.count(); } }),
          it.page || this.items.length > 1 ? h('span', { class: 'no' }, it.page ? (it.kind === 'bangumi' || it.kind === 'cheese' ? it.page : 'P' + it.page) : i + 1) : null,
          it.cover && (it.expand || it.kind === 'bangumi' || it.kind === 'cheese') ? h('img', { src: it.cover, referrerpolicy: 'no-referrer', alt: '', loading: 'lazy' }) : null,
          h('div', { class: 't' }, h('b', {}, it.part || it.title),
            h('small', {}, [it.part ? it.title : it.up_name, it.duration ? F.dur(it.duration) : '', it.pages > 1 ? it.pages + ' P' : '', it.badge || '', it.section && it.section !== '正片' ? it.section : ''].filter(Boolean).join('　'))));
        el.onclick = () => { it.selected = !it.selected; el.classList.toggle('on', it.selected); el.querySelector('input').checked = it.selected; this.count(); };
        this.grid.append(el);
      });
      this.count();
    },
    count() {
      const n = this.items.filter((x) => x.selected).length;
      const c = document.getElementById('parseCount'); if (c) c.textContent = '已選 ' + n + '／' + this.items.length;
      const b = document.getElementById('parseAdd'); if (b) { b.textContent = '⬇ 加入下載（' + n + '）'; b.disabled = !n; }
    },
    selAll(on) { this.items.forEach((x) => { x.selected = on; }); this.drawItems(); },

    async loadSeason() {
      try {
        const bv = (this.items[0] || {}).bvid;
        const r = await P.api('season_items', { bvid: bv, account_id: +this.acc.value || 0 });
        this.res = Object.assign({}, this.res, r, { accept: this.res.accept, codecs: this.res.codecs, audios: this.res.audios, account: this.res.account, season: null, source: this.res.source });
        this.items = r.items;
        this.showResult();
      } catch (e) { UI.toast(e.message, 'err'); }
    },
    async more() {
      try {
        const r = await P.api('parse', { text: this.res.source, page: (this.res.page || 1) + 1, account_id: +this.acc.value || 0 });
        this.items = this.items.concat(r.items);
        this.res.items = this.items; this.res.page = r.page; this.res.has_more = r.has_more;
        this.showResult();
      } catch (e) { UI.toast(e.message, 'err'); }
    },

    optionsCard() {
      const o = this.opts;
      const sel = (id, list, v) => h('select', { id }, list.map(([k, t]) => h('option', { value: k, selected: String(k) === String(v) }, t)));
      const acc = new Set((this.res.accept || []).map((x) => x.qn));
      const q = sel('optQuality', QUALITY.filter(([k]) => P.desktop || k <= 80).map(([k, t]) => [k, t + (acc.size && !acc.has(k) ? '（目前帳號無法）' : '')]), o.quality || 80);
      const codec = sel('optCodec', CODEC, o.codec || 'avc');
      const audio = sel('optAudio', AUDIO, o.audio || 'best');
      const dm = sel('optDanmaku', DANMAKU, o.danmaku || 'ass');
      const chk = (id, v, t, tip) => { const c = h('input', { type: 'checkbox', id, checked: v !== false && !!v }); return [c, h('label', { class: 'chk', title: tip || '' }, c, t)]; };
      const [aOnly, aOnlyL] = chk('optAudioOnly', o.audio_only, '只下載音訊（聽課、Podcast）');
      const [sub, subL] = chk('optSub', o.subtitle, 'CC 字幕（SRT）', '影片有 CC 字幕或 AI 字幕時下載；AI 字幕通常要登入');
      const [cover, coverL] = chk('optCover', o.cover, '原始封面');
      const [nfo, nfoL] = chk('optNfo', o.nfo, 'NFO 刮削資料（Emby／Jellyfin）');
      const [chap, chapL] = chk('optChap', o.chapters, '章節嵌入影片（有看點的影片）');
      const [s2t, s2tL] = chk('optS2t', o.s2t, '字幕、彈幕、標題轉成繁體中文');
      const [lib, libL] = chk('optLib', o.add_library, '下載完加入學習彙整');
      const topic = h('select', { id: 'optTopic' }, h('option', { value: 0 }, '（不指定）'), this.topics.map((t) => h('option', { value: t.id, selected: +o.topic_id === t.id }, t.name)));
      const tags = h('input', { id: 'optTags', value: Array.isArray(o.tags) ? o.tags.join(',') : (o.tags || ''), placeholder: '例如：Python,入門（逗號分隔）' });
      const remember = h('input', { type: 'checkbox', checked: true });
      const go = h('button', { class: 'pink big', id: 'parseAdd', onclick: async () => {
        const items = this.items.filter((x) => x.selected);
        if (!items.length) { UI.toast('請先勾選要下載的項目', 'err'); return; }
        const opts = { quality: +q.value, codec: codec.value, audio: audio.value, danmaku: dm.value, audio_only: aOnly.checked, subtitle: sub.checked,
          cover: cover.checked, nfo: nfo.checked, chapters: chap.checked, s2t: s2t.checked, add_library: lib.checked, topic_id: +topic.value || 0,
          tags: tags.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean) };
        go.disabled = true;
        try {
          const r = await P.api('task_add', { items, options: opts, source_url: this.res.type === 'batch' ? '' : this.res.source, account_id: +this.acc.value || 0, remember: remember.checked });
          UI.toast('已加入 ' + r.added + ' 個下載任務', 'ok');
          global.App.go('tasks');
        } catch (e) { UI.toast(e.message, 'err'); go.disabled = false; }
      } }, '⬇ 加入下載');
      const card = h('div', { class: 'card', id: 'parseOpts' }, h('h2', {}, '下載設定'),
        h('div', { class: 'opt-grid' },
          h('label', {}, P.desktop ? '畫質（沒有這個畫質會自動用次高的）' : '畫質（手機版最高 1080P）', q), P.desktop ? h('label', {}, '影片編碼', codec) : null, P.desktop ? h('label', {}, '音質', audio) : null, h('label', {}, '彈幕', dm)),
        h('div', { class: 'opt-grid', style: { marginTop: '10px' } }, P.desktop ? aOnlyL : null, subL, coverL, P.desktop ? chapL : null, P.desktop ? nfoL : null, s2tL, libL),
        P.can('LIB', 1) ? h('div', { class: 'opt-grid', style: { marginTop: '10px' } }, h('label', {}, '學習彙整主題', topic), h('label', {}, '標籤', tags)) : null,
        h('p', { class: 'hint small' }, '存到：', h('code', {}, this.company.default_out || ''), '　命名規則可在「系統 → 下載設定」修改。'),
        h('div', { class: 'sticky-bar' }, go, h('label', { class: 'small' }, remember, ' 記住這次的設定'), h('span', { class: 'grow' }),
          h('button', { onclick: () => global.App.go('tasks') }, '📥 看任務中心')));
      setTimeout(() => this.count(), 0);
      return card;
    },
  };

  function num(n) { n = Number(n || 0); return n >= 1e8 ? (n / 1e8).toFixed(1) + ' 億' : n >= 1e4 ? (n / 1e4).toFixed(1) + ' 萬' : String(n); }

  global.App.register('parse', Page);
})(window);

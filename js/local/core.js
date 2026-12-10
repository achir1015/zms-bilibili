/**
 * 本機核心（線上版、iPhone／iPad、Android）：和電腦版 /api/… 同樣的功能名稱與回傳格式，畫面程式不用改。
 * - 資料（任務、學習彙整、主題、設定）存在這台裝置的 IndexedDB。
 * - 連 B 站：瀏覽器不允許網頁直接讀 B 站（跨網站限制），所以只有手機 App 能連：
 *   App 在同一個網址底下提供 /__bili/…（由 App 原生程式代為連線、保存 Cookie、下載檔案、提供影片播放）。
 * - 下載：手機沒有 FFmpeg → 使用 B 站提供的「影音合一 MP4」（最高 1080P），不需要合併。
 * - 線上版（純網頁）：可以練習虛擬範例、匯入自己下載的影片與字幕做學習彙整；真正的下載請用電腦版或手機 App。
 */
(function (g) {
  'use strict';
  const P = g.Platform;

  // ================================================================ 小工具
  const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const conv = (s) => (g.s2t ? g.s2t(s) : s);
  const BAD = /[\\/:*?"<>|\x00-\x1f]/g;
  const safe = (s, n = 80) => (String(s || '').replace(BAD, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, n).replace(/[. ]+$/, '') || '未命名');
  class BizError extends Error {}

  // ================================================================ MD5（WBI 簽章用）
  function md5(str) {
    function rh(n) { let s = ''; for (let j = 0; j <= 3; j++) s += ((n >> (j * 8 + 4)) & 15).toString(16) + ((n >> (j * 8)) & 15).toString(16); return s; }
    function ad(x, y) { const l = (x & 0xffff) + (y & 0xffff); return (((x >> 16) + (y >> 16) + (l >> 16)) << 16) | (l & 0xffff); }
    function rl(n, c) { return (n << c) | (n >>> (32 - c)); }
    function cm(q, a, b, x, s, t) { return ad(rl(ad(ad(a, q), ad(x, t)), s), b); }
    function ff(a, b, c, d, x, s, t) { return cm((b & c) | (~b & d), a, b, x, s, t); }
    function gg(a, b, c, d, x, s, t) { return cm((b & d) | (c & ~d), a, b, x, s, t); }
    function hh(a, b, c, d, x, s, t) { return cm(b ^ c ^ d, a, b, x, s, t); }
    function ii(a, b, c, d, x, s, t) { return cm(c ^ (b | ~d), a, b, x, s, t); }
    const u = unescape(encodeURIComponent(str));
    const n = ((u.length + 8) >> 6) + 1;
    const x = new Array(n * 16).fill(0);
    for (let i = 0; i < u.length; i++) x[i >> 2] |= u.charCodeAt(i) << ((i % 4) * 8);
    x[u.length >> 2] |= 0x80 << ((u.length % 4) * 8);
    x[n * 16 - 2] = u.length * 8;
    let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
    for (let i = 0; i < x.length; i += 16) {
      const [oa, ob, oc, od] = [a, b, c, d];
      a = ff(a, b, c, d, x[i], 7, -680876936); d = ff(d, a, b, c, x[i + 1], 12, -389564586); c = ff(c, d, a, b, x[i + 2], 17, 606105819); b = ff(b, c, d, a, x[i + 3], 22, -1044525330);
      a = ff(a, b, c, d, x[i + 4], 7, -176418897); d = ff(d, a, b, c, x[i + 5], 12, 1200080426); c = ff(c, d, a, b, x[i + 6], 17, -1473231341); b = ff(b, c, d, a, x[i + 7], 22, -45705983);
      a = ff(a, b, c, d, x[i + 8], 7, 1770035416); d = ff(d, a, b, c, x[i + 9], 12, -1958414417); c = ff(c, d, a, b, x[i + 10], 17, -42063); b = ff(b, c, d, a, x[i + 11], 22, -1990404162);
      a = ff(a, b, c, d, x[i + 12], 7, 1804603682); d = ff(d, a, b, c, x[i + 13], 12, -40341101); c = ff(c, d, a, b, x[i + 14], 17, -1502002290); b = ff(b, c, d, a, x[i + 15], 22, 1236535329);
      a = gg(a, b, c, d, x[i + 1], 5, -165796510); d = gg(d, a, b, c, x[i + 6], 9, -1069501632); c = gg(c, d, a, b, x[i + 11], 14, 643717713); b = gg(b, c, d, a, x[i], 20, -373897302);
      a = gg(a, b, c, d, x[i + 5], 5, -701558691); d = gg(d, a, b, c, x[i + 10], 9, 38016083); c = gg(c, d, a, b, x[i + 15], 14, -660478335); b = gg(b, c, d, a, x[i + 4], 20, -405537848);
      a = gg(a, b, c, d, x[i + 9], 5, 568446438); d = gg(d, a, b, c, x[i + 14], 9, -1019803690); c = gg(c, d, a, b, x[i + 3], 14, -187363961); b = gg(b, c, d, a, x[i + 8], 20, 1163531501);
      a = gg(a, b, c, d, x[i + 13], 5, -1444681467); d = gg(d, a, b, c, x[i + 2], 9, -51403784); c = gg(c, d, a, b, x[i + 7], 14, 1735328473); b = gg(b, c, d, a, x[i + 12], 20, -1926607734);
      a = hh(a, b, c, d, x[i + 5], 4, -378558); d = hh(d, a, b, c, x[i + 8], 11, -2022574463); c = hh(c, d, a, b, x[i + 11], 16, 1839030562); b = hh(b, c, d, a, x[i + 14], 23, -35309556);
      a = hh(a, b, c, d, x[i + 1], 4, -1530992060); d = hh(d, a, b, c, x[i + 4], 11, 1272893353); c = hh(c, d, a, b, x[i + 7], 16, -155497632); b = hh(b, c, d, a, x[i + 10], 23, -1094730640);
      a = hh(a, b, c, d, x[i + 13], 4, 681279174); d = hh(d, a, b, c, x[i], 11, -358537222); c = hh(c, d, a, b, x[i + 3], 16, -722521979); b = hh(b, c, d, a, x[i + 6], 23, 76029189);
      a = hh(a, b, c, d, x[i + 9], 4, -640364487); d = hh(d, a, b, c, x[i + 12], 11, -421815835); c = hh(c, d, a, b, x[i + 15], 16, 530742520); b = hh(b, c, d, a, x[i + 2], 23, -995338651);
      a = ii(a, b, c, d, x[i], 6, -198630844); d = ii(d, a, b, c, x[i + 7], 10, 1126891415); c = ii(c, d, a, b, x[i + 14], 15, -1416354905); b = ii(b, c, d, a, x[i + 5], 21, -57434055);
      a = ii(a, b, c, d, x[i + 12], 6, 1700485571); d = ii(d, a, b, c, x[i + 3], 10, -1894986606); c = ii(c, d, a, b, x[i + 10], 15, -1051523); b = ii(b, c, d, a, x[i + 1], 21, -2054922799);
      a = ii(a, b, c, d, x[i + 8], 6, 1873313359); d = ii(d, a, b, c, x[i + 15], 10, -30611744); c = ii(c, d, a, b, x[i + 6], 15, -1560198380); b = ii(b, c, d, a, x[i + 13], 21, 1309151649);
      a = ii(a, b, c, d, x[i + 4], 6, -145523070); d = ii(d, a, b, c, x[i + 11], 10, -1120210379); c = ii(c, d, a, b, x[i + 2], 15, 718787259); b = ii(b, c, d, a, x[i + 9], 21, -343485551);
      a = ad(a, oa); b = ad(b, ob); c = ad(c, oc); d = ad(d, od);
    }
    return rh(a) + rh(b) + rh(c) + rh(d);
  }

  // ================================================================ IndexedDB
  const DB = {
    _db: null,
    open() {
      if (this._db) return Promise.resolve(this._db);
      return new Promise((res, rej) => {
        const r = indexedDB.open('zms_bilibili', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          for (const s of ['tasks', 'lib', 'topics', 'accounts']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id', autoIncrement: true });
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
          if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'k' });
        };
        r.onsuccess = () => { this._db = r.result; res(this._db); };
        r.onerror = () => rej(new Error('這台裝置不能使用本機資料庫（IndexedDB），可能是無痕模式'));
      });
    },
    async tx(store, mode, fn) {
      const d = await this.open();
      return new Promise((res, rej) => {
        const t = d.transaction(store, mode);
        const s = t.objectStore(store);
        let out;
        const r = fn(s);
        if (r) r.onsuccess = () => { out = r.result; };
        t.oncomplete = () => res(out);
        t.onerror = () => rej(t.error);
      });
    },
    all(store) { return this.tx(store, 'readonly', (s) => s.getAll()); },
    get(store, id) { return this.tx(store, 'readonly', (s) => s.get(id)); },
    put(store, obj) { return this.tx(store, 'readwrite', (s) => s.put(obj)); },
    del(store, id) { return this.tx(store, 'readwrite', (s) => s.delete(id)); },
    async kv(k, v) {
      if (v === undefined) { const r = await this.get('kv', k); return r ? r.v : undefined; }
      return this.put('kv', { k, v });
    },
  };

  // ================================================================ App 原生連線（/__bili/…）
  const Net = {
    get ok() { return P.mobileApp; },
    async req(url, params, opts = {}) {
      if (!this.ok) throw new BizError('線上版（網頁）不能直接連 B 站（瀏覽器的跨網站限制）。要下載真的 B 站影片，請安裝手機 App 或電腦版；線上版可以先用虛擬範例練習。');
      let u = url.startsWith('http') ? url : 'https://api.bilibili.com' + url;
      if (params) u += (u.includes('?') ? '&' : '?') + new URLSearchParams(params).toString();
      let r;
      try { r = await fetch('/__bili/req?u=' + encodeURIComponent(u) + (opts.ref ? '&ref=' + encodeURIComponent(opts.ref) : '')); } catch (e) { throw new BizError('連不上 B 站，請檢查網路'); }
      const status = +(r.headers.get('X-Bili-Status') || r.status);
      if (status === 0) throw new BizError('連不上 B 站，請檢查網路：' + (await r.text()).slice(0, 120));
      return { status, url: r.headers.get('X-Bili-Url') || u, r };
    },
    async json(url, params, key = 'data') {
      const { status, r } = await this.req(url, params);
      if (status === 412) throw new BizError(CODE_MSG[-412]);
      let j;
      try { j = await r.json(); } catch (e) { throw new BizError('B 站回應格式不正確（HTTP ' + status + '）'); }
      if (key === null) return j;              // 整個回應（例如 nav 未登入是 -101，但仍有簽章金鑰）
      if (j.code && j.code !== 0) throw new BizError(conv(CODE_MSG[j.code] || j.message || '未知錯誤') + '（代碼 ' + j.code + '）');
      return key ? j[key] : j;
    },
    // 寫入類動作：Android 走 JavaScript 橋（WebView 攔截不到 POST 內容）；iPhone／iPad 走 App 內伺服器
    _a() { return P.android ? g.ZMSAndroid : null; },
    _j(s) { const o = JSON.parse(s || '{}'); if (o.status !== 'ok') throw new BizError(o.message || '手機 App 回報錯誤'); return o; },
    async cookies() {
      if (!this.ok) return '';
      if (this._a()) return this._a().getCookies() || '';
      try { return await (await fetch('/__bili/cookie')).text(); } catch (e) { return ''; }
    },
    async setCookies(text) {
      if (this._a()) return this._j(this._a().setCookies(text || ''));
      await fetch('/__bili/cookie', { method: 'POST', body: text || '' });
    },
    async save(rel, blob) {
      const A = this._a();
      if (A) {
        const b = this._j(A.fileBegin(rel, blob.type || 'application/octet-stream'));
        const CH = 3 * 256 * 1024;
        for (let off = 0; off < blob.size; off += CH) {
          const u8 = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
          let bin = '';
          for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
          this._j(A.fileChunk(b.id, btoa(bin)));
        }
        return this._j(A.fileEnd(b.id)).path;
      }
      const r = await fetch('/__bili/save?p=' + encodeURIComponent(rel), { method: 'POST', body: blob });
      if (!r.ok) throw new BizError('存檔失敗：' + (await r.text()));
      return (await r.json()).path;
    },
    async dl(id, urls, rel) {
      if (this._a()) return this._j(this._a().dlStart(String(id), JSON.stringify(urls), rel));
      const r = await fetch('/__bili/dl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: String(id), urls, path: rel }) });
      if (!r.ok) throw new BizError('無法開始下載：' + (await r.text()));
    },
    async dlState(id) {
      if (this._a()) return JSON.parse(this._a().dlState(String(id)));
      return (await fetch('/__bili/dl?id=' + id)).json();
    },
    async dlStop(id) { if (this._a()) this._a().dlStop(String(id)); else await fetch('/__bili/dlstop?id=' + id, { method: 'POST' }); },
    async del(rel) { if (this._a()) this._a().fileDelete(rel); else await fetch('/__bili/del?p=' + encodeURIComponent(rel), { method: 'POST' }); },
    fileUrl(rel) { return '/__bili/file?p=' + encodeURIComponent(rel); },
    async open(rel) { if (this._a()) this._j(this._a().fileOpen(rel)); else await fetch('/__bili/open?p=' + encodeURIComponent(rel), { method: 'POST' }); },
  };

  const CODE_MSG = {
    '-101': '需要登入 B 站帳號（請到「我的 B 站」登入）', '-352': 'B 站暫時擋下這個請求（風控），請稍後再試，或登入帳號後再試',
    '-403': '沒有權限觀看（可能需要登入、購買或大會員）', '-404': '找不到這個影片（可能已刪除或網址錯誤）', '-412': '請求太頻繁，B 站暫時拒絕，請過幾分鐘再試',
    62002: '這個影片目前不可見（已下架或僅限部分人觀看）', 62004: '影片審核中，暫時無法觀看', 62012: '這是僅 UP 主自己可見的影片',
    6002003: '此地區無法觀看（版權地區限制）', '-10403': '此地區或帳號無法觀看（版權限制或需要大會員）', 87007: '這是充電專屬影片，需要先為 UP 主充電', 87008: '這是充電專屬影片，需要先為 UP 主充電',
  };
  const QUALITY = { 127: '8K 超高清', 126: '杜比視界', 125: 'HDR 真彩', 120: '4K 超清', 116: '1080P 60幀', 112: '1080P 高碼率', 80: '1080P 高清', 74: '720P 60幀', 64: '720P 高清', 32: '480P 清晰', 16: '360P 流暢', 6: '240P 極速' };
  const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];

  // ================================================================ B 站（和電腦版 bl/bili.py 同樣的解析）
  const Bili = {
    _ready: false, _wbi: { key: '', t: 0 },
    async prepare() {
      if (this._ready) return;
      this._ready = true;
      const ck = await Net.cookies();
      if (!/buvid3=/.test(ck)) { try { await Net.req('https://www.bilibili.com/'); } catch (e) { /* 略過 */ } }
      if (!/buvid4=/.test(await Net.cookies())) { try { await Net.json('/x/frontend/finger/spi'); } catch (e) { /* 略過 */ } }
    },
    async get(url, params, key = 'data') { await this.prepare(); return Net.json(url, params, key); },
    async sign(params) {
      const mk = await this.mixin();
      const p = Object.assign({}, params, { wts: Math.floor(Date.now() / 1000) });
      const keys = Object.keys(p).sort();
      const q = keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ''))).join('&').replace(/%20/g, '+');
      p.w_rid = md5(q + mk);
      return p;
    },
    async mixin() {
      if (this._wbi.key && Date.now() - this._wbi.t < 3600e3) return this._wbi.key;
      await this.prepare();
      const j = await Net.json('/x/web-interface/nav', null, null);
      const w = (j.data || {}).wbi_img || {};
      const f = (u) => (u || '').split('/').pop().split('.')[0];
      const s = f(w.img_url) + f(w.sub_url);
      this._wbi = { key: MIXIN.filter((i) => i < s.length).map((i) => s[i]).join('').slice(0, 32), t: Date.now() };
      return this._wbi.key;
    },
    async getW(url, params) { return this.get(url, await this.sign(params)); },
    async nav() {
      await this.prepare();
      const j = await Net.json('/x/web-interface/nav', null, null);
      const d = j.data || {};
      if (!d.isLogin) return null;
      const vip = d.vip || {};
      return { mid: d.mid, uname: d.uname, face: d.face, vip: (vip.label || {}).text || (vip.status ? '大會員' : '一般會員') };
    },

    async parse(text) {
      let t = String(text || '').trim();
      if (!t) throw new BizError('請貼上 B 站網址或 BV 號');
      if (/^(demo:|BVdemo)/i.test(t)) return { type: 'demo', id: t.split(':').pop() };
      let m = t.match(/https?:\/\/(b23\.tv|bili2233\.cn)\/\S+/);
      if (m) t = (await Net.req(m[0])).url;
      const pm = t.match(/[?&]p=(\d+)/);
      const p = pm ? +pm[1] : null;
      if ((m = t.match(/\/cheese\/play\/(ep|ss)(\d+)/))) return { type: 'cheese', key: m[1], id: +m[2] };
      if ((m = t.match(/\/bangumi\/media\/md(\d+)/) || t.match(/^md(\d+)$/i))) {
        const r = await this.get('/pgc/review/user', { media_id: m[1] }, 'result');
        return { type: 'bangumi', key: 'ss', id: r.media.season_id };
      }
      if ((m = t.match(/\b(ep|ss)(\d{2,})/i)) && (t.includes('bangumi') || /^(ep|ss)\d+$/i.test(t))) return { type: 'bangumi', key: m[1].toLowerCase(), id: +m[2] };
      if ((m = t.match(/space\.bilibili\.com\/(\d+)\/(?:channel\/collectiondetail\?sid=|lists\/)(\d+)(?:\?type=(\w+))?/))) return { type: m[3] === 'series' ? 'series' : 'season', mid: +m[1], id: +m[2] };
      if ((m = t.match(/space\.bilibili\.com\/(\d+)\/channel\/seriesdetail\?sid=(\d+)/))) return { type: 'series', mid: +m[1], id: +m[2] };
      if ((m = t.match(/space\.bilibili\.com\/\d+\/favlist\?fid=(\d+)/) || t.match(/\/list\/ml(\d+)/) || t.match(/[?&]fid=(\d+)/) || t.match(/^(?:ml|fid)(\d+)$/i))) return { type: 'fav', id: +m[1] };
      if (t.includes('watchlater') || t === '稍後再看' || t === '稍后再看') return { type: 'toview' };
      if (['history', '觀看紀錄', '历史记录'].includes(t) || t.includes('/account/history')) return { type: 'history' };
      if ((m = t.match(/space\.bilibili\.com\/(\d+)/) || t.match(/^(?:uid|UID)[:：]?\s*(\d+)$/))) return { type: 'space', id: +m[1] };
      if ((m = t.match(/(BV[0-9A-Za-z]{10})/))) return { type: 'video', bvid: m[1], p };
      if ((m = t.match(/\bav(\d+)/i))) return { type: 'video', aid: +m[1], p };
      throw new BizError('看不懂這個網址：請貼上影片、番劇、課程、UP 主空間、收藏夾或合集的網址，或直接輸入 BV 號');
    },
    async resolve(text, page = 1) {
      const ref = await this.parse(text);
      switch (ref.type) {
        case 'demo': return Demo.resolve(ref.id);
        case 'video': return this.video(ref);
        case 'bangumi': return this.bangumi(ref);
        case 'cheese': return this.cheese(ref);
        case 'fav': return this.favorite(ref.id, page);
        case 'toview': return this.toview();
        case 'history': return this.history();
        case 'space': return this.space(ref.id, page);
        case 'season': return this.season(ref.mid, ref.id, page);
        case 'series': return this.series(ref.mid, ref.id, page);
        default: throw new BizError('不支援的類型');
      }
    },
    view(bvid, aid) { return this.get('/x/web-interface/view', bvid ? { bvid } : { aid }); },
    async video(ref) {
      const v = await this.view(ref.bvid, ref.aid);
      const up = v.owner || {};
      const pages = v.pages || [];
      const items = pages.map((pg) => ({ kind: 'video', bvid: v.bvid, aid: v.aid, cid: pg.cid, ep_id: 0, title: v.title, part: pg.part || '', page: pg.page,
        up_name: up.name || '', up_mid: up.mid || 0, pubdate: v.pubdate || 0, duration: pg.duration || 0, cover: v.pic || '',
        selected: !ref.p || ref.p === pg.page, multi: pages.length > 1, descr: v.desc || '' }));
      let season = null;
      const us = v.ugc_season;
      if (us) season = { id: us.id, title: us.title, count: (us.sections || []).reduce((n, s) => n + (s.episodes || []).length, 0), mid: up.mid || 0 };
      return { type: 'video', title: v.title, subtitle: 'UP 主：' + (up.name || '') + '　共 ' + items.length + ' P', cover: v.pic || '', items, has_more: false, page: 1, season, stat: v.stat || {}, descr: v.desc || '' };
    },
    async seasonItems(bvid) {
      const v = await this.view(bvid);
      const us = v.ugc_season || {};
      const up = v.owner || {};
      const items = [];
      for (const sec of us.sections || []) {
        for (const ep of sec.episodes || []) {
          const arc = ep.arc || {};
          const pages = ep.pages || [ep.page || {}];
          for (const pg of pages) {
            items.push({ kind: 'video', bvid: ep.bvid, aid: ep.aid, cid: pg.cid || ep.cid, ep_id: 0, title: ep.title || arc.title || '', part: pg.part || '', page: pg.page || 1,
              up_name: up.name || '', up_mid: up.mid || 0, pubdate: arc.pubdate || 0, duration: pg.duration || arc.duration || 0, cover: arc.pic || '', selected: true, multi: pages.length > 1, section: sec.title || '' });
          }
        }
      }
      return { type: 'season', title: us.title || '合集', subtitle: '合集　共 ' + items.length + ' 部', cover: us.cover || '', items, has_more: false, page: 1 };
    },
    async bangumi(ref) {
      const r = await this.get('/pgc/view/web/season', ref.key === 'ep' ? { ep_id: ref.id } : { season_id: ref.id }, 'result');
      const epItem = (e, idx, section) => ({ kind: 'bangumi', bvid: e.bvid || '', aid: e.aid || 0, cid: e.cid || 0, ep_id: e.ep_id || e.id || 0, title: r.title || '',
        part: [e.title, e.long_title].filter(Boolean).join(' ') || e.share_copy || '', page: idx || 0, up_name: (r.up_info || {}).uname || '', up_mid: (r.up_info || {}).mid || 0,
        pubdate: e.pub_time || 0, duration: Math.floor((e.duration || 0) / 1000), cover: e.cover || '', badge: e.badge || '', section, multi: true, selected: false });
      const eps = r.episodes || [];
      const items = eps.map((e, i) => epItem(e, i + 1, '正片'));
      for (const sec of r.section || []) for (const e of sec.episodes || []) items.push(epItem(e, 0, sec.title || '其他'));
      const want = ref.key === 'ep' ? ref.id : null;
      items.forEach((it) => { it.selected = want ? it.ep_id === want : it.section === '正片'; });
      return { type: 'bangumi', title: r.title || '', subtitle: (r.type_name || '番劇') + '　正片 ' + eps.length + ' 集', cover: r.cover || '', items, has_more: false, page: 1, descr: r.evaluate || '' };
    },
    async cheese(ref) {
      const d = await this.get('/pugv/view/web/season', ref.key === 'ep' ? { ep_id: ref.id } : { season_id: ref.id });
      const up = d.up_info || {};
      const items = (d.episodes || []).map((e, i) => ({ kind: 'cheese', bvid: '', aid: e.aid || 0, cid: e.cid || 0, ep_id: e.id || 0, title: d.title || '', part: e.title || '',
        page: e.index || i + 1, up_name: up.uname || '', up_mid: up.mid || 0, pubdate: e.release_date || 0, duration: e.duration || 0, cover: e.cover || '', multi: true,
        badge: e.status === 1 ? '' : '需購買', selected: e.status === 1, section: '課程' }));
      return { type: 'cheese', title: d.title || '', subtitle: '課程　共 ' + items.length + ' 堂', cover: d.cover || '', items, has_more: false, page: 1, descr: d.subtitle || '' };
    },
    arc(bvid, aid, title, cover, duration, upName, upMid, pubdate, pages) {
      return { kind: 'video', bvid, aid: aid || 0, cid: 0, ep_id: 0, title: title || '', part: '', page: 0, up_name: upName || '', up_mid: upMid || 0, pubdate: pubdate || 0,
        duration: duration || 0, cover: cover || '', selected: true, multi: false, pages: pages || 1, expand: true };
    },
    async favorite(id, page = 1) {
      const d = await this.get('/x/v3/fav/resource/list', { media_id: id, ps: 20, pn: page, platform: 'web' });
      const info = d.info || {};
      const items = (d.medias || []).filter((m) => m.type === 2 && m.title !== '已失效视频')
        .map((m) => this.arc(m.bvid || m.bv_id, m.id, m.title, m.cover, m.duration, (m.upper || {}).name, (m.upper || {}).mid, m.pubtime, m.page));
      return { type: 'fav', title: info.title || '收藏夾', subtitle: '收藏夾　共 ' + (info.media_count || '?') + ' 部', cover: info.cover || '', items, has_more: !!d.has_more, page };
    },
    async favFolders(mid) { const d = (await this.get('/x/v3/fav/folder/created/list-all', { up_mid: mid })) || {}; return (d.list || []).map((f) => ({ id: f.id, title: f.title, count: f.media_count || 0 })); },
    async toview() {
      const d = await this.get('/x/v2/history/toview');
      const items = (d.list || []).map((x) => this.arc(x.bvid, x.aid, x.title, x.pic, x.duration, (x.owner || {}).name, (x.owner || {}).mid, x.pubdate, x.videos));
      return { type: 'toview', title: '稍後再看', subtitle: '共 ' + items.length + ' 部', cover: '', items, has_more: false, page: 1 };
    },
    async history() {
      const d = await this.get('/x/web-interface/history/cursor', { ps: 30, type: 'archive' });
      const items = (d.list || []).filter((x) => (x.history || {}).business === 'archive')
        .map((x) => this.arc(x.history.bvid, x.history.oid, x.title, x.cover, x.duration, x.author_name, x.author_mid, x.view_at, x.videos));
      return { type: 'history', title: '觀看紀錄（最近 30 筆）', subtitle: '共 ' + items.length + ' 部', cover: '', items, has_more: false, page: 1 };
    },
    async follows(mid) {
      const d = await this.get('/x/space/bangumi/follow/list', { type: 1, vmid: mid, pn: 1, ps: 30 });
      return (d.list || []).map((x) => ({ season_id: x.season_id, title: x.title, cover: x.cover, progress: x.progress || '', url: 'https://www.bilibili.com/bangumi/play/ss' + x.season_id }));
    },
    async space(mid, page = 1) {
      let items = [], total = 0, name = '';
      try {
        const d = await this.getW('/x/space/wbi/arc/search', { mid, ps: 30, pn: page, order: 'pubdate', dm_img_list: '[]', dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ', dm_cover_img_str: 'QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MgNjMwICgweDAwMDAzRTlCKSBEaXJlY3QzRDExIHZzXzVfMCBwc181XzApLCBvciBzaW1pbGFy' });
        for (const x of ((d.list || {}).vlist || [])) { name = name || x.author || ''; items.push(this.arc(x.bvid, x.aid, x.title, x.pic, dur(x.length), x.author, mid, x.created)); }
        total = (d.page || {}).count || 0;
      } catch (e) {
        const d = await this.get('/x/series/recArchivesByKeywords', { mid, keywords: '', ps: 30, pn: page });
        items = (d.archives || []).map((x) => this.arc(x.bvid, x.aid, x.title, x.pic, x.duration, '', mid, x.pubdate));
        total = (d.page || {}).total || 0;
      }
      if (!name) { try { name = (await this.get('/x/web-interface/card', { mid })).card.name; } catch (e) { name = 'UID ' + mid; } }
      items.forEach((it) => { it.up_name = it.up_name || name; });
      return { type: 'space', title: name + ' 的投稿', subtitle: '共 ' + total + ' 部（每頁 30 部）', cover: '', items, has_more: page * 30 < +total, page };
    },
    async season(mid, sid, page = 1) {
      const d = await this.get('/x/polymer/web-space/seasons_archives_list', { mid, season_id: sid, page_num: page, page_size: 30, sort_reverse: 'false' });
      const meta = d.meta || {};
      const items = (d.archives || []).map((x) => this.arc(x.bvid, x.aid, x.title, x.pic, x.duration, '', mid, x.pubdate));
      const total = (d.page || {}).total || 0;
      return { type: 'season', title: meta.name || '合集', subtitle: '合集　共 ' + total + ' 部', cover: meta.cover || '', items, has_more: page * 30 < +total, page };
    },
    async series(mid, sid, page = 1) {
      const d = await this.get('/x/series/archives', { mid, series_id: sid, pn: page, ps: 30, sort: 'asc' });
      const items = (d.archives || []).map((x) => this.arc(x.bvid, x.aid, x.title, x.pic, x.duration, '', mid, x.pubdate));
      const total = (d.page || {}).total || 0;
      return { type: 'series', title: '系列影片', subtitle: '共 ' + total + ' 部', cover: '', items, has_more: page * 30 < +total, page };
    },
    async expand(it) { return (await this.video({ bvid: it.bvid, aid: it.aid })).items; },

    /** 影音合一 MP4（手機不用合併）：一般影片 platform=html5 最高 1080P；番劇、課程用 durl */
    async play(it, qn) {
      let d;
      if (it.kind === 'bangumi') {
        d = await this.get('/pgc/player/web/playurl', { ep_id: it.ep_id, cid: it.cid, qn, fnval: 1, fnver: 0, fourk: 0 }, 'result');
        if (d.is_drm) throw new BizError('這一集有數位版權保護（DRM），本工具不支援下載');
      } else if (it.kind === 'cheese') {
        d = await this.get('/pugv/player/web/playurl', { avid: it.aid, cid: it.cid, ep_id: it.ep_id, qn, fnval: 1, fnver: 0, fourk: 0 });
      } else {
        d = await this.getW('/x/player/wbi/playurl', { bvid: it.bvid, cid: it.cid, qn, fnval: 1, fnver: 0, fourk: 0, platform: 'html5', high_quality: 1 });
      }
      const durl = d.durl || [];
      if (!durl.length) throw new BizError('B 站沒有提供這個影片的 MP4 檔，請改用電腦版下載');
      if (durl.length > 1) throw new BizError('這個影片被分成 ' + durl.length + ' 段，手機版無法合併，請改用電腦版下載');
      return { quality: QUALITY[d.quality] || String(d.quality || ''), qn: d.quality, size: durl[0].size || 0, urls: [durl[0].url].concat(durl[0].backup_url || []),
        accept: (d.accept_quality || []).map((q) => ({ qn: q, label: QUALITY[q] || String(q) })).filter((x) => x.qn <= 80) };
    },
    async playerV2(it) {
      if (!it.cid) return {};
      const p = { cid: it.cid };
      if (it.bvid) p.bvid = it.bvid; else p.aid = it.aid;
      if (it.ep_id) p.ep_id = it.ep_id;
      try { return (await this.getW('/x/player/wbi/v2', p)) || {}; } catch (e) { return {}; }
    },
    async subtitles(it) {
      const v2 = await this.playerV2(it);
      for (const s of ((v2.subtitle || {}).subtitles || [])) {
        let url = s.subtitle_url || '';
        if (!url) continue;
        if (url.startsWith('//')) url = 'https:' + url;
        try { const { r } = await Net.req(url); const j = await r.json(); if ((j.body || []).length) return j.body; } catch (e) { /* 換下一個 */ }
      }
      return [];
    },
    async danmaku(it) {
      for (const u of ['https://comment.bilibili.com/' + it.cid + '.xml', 'https://api.bilibili.com/x/v1/dm/list.so?oid=' + it.cid]) {
        try { const { status, r } = await Net.req(u); if (status === 200) { const t = await r.text(); if (t.includes('<i>') || t.includes('<d p=')) return t; } } catch (e) { /* 換下一個 */ }
      }
      throw new BizError('彈幕暫時下載不到（B 站限制），影片不受影響');
    },
  };
  function dur(s) { let n = 0; for (const p of String(s || '0').split(':')) n = n * 60 + (+p || 0); return n; }

  // ================================================================ 虛擬範例（assets/demo）
  const Demo = {
    async cat() { if (!this._c) this._c = await (await fetch('assets/demo/catalog.json')).json(); return this._c; },
    items(bv, v) {
      return v.pages.map((p, i) => ({ kind: 'demo', bvid: bv, aid: v.aid || 0, cid: +bv.slice(-2) * 100 + i + 1, ep_id: 0, title: v.title, part: p.part, page: i + 1, up_name: v.up, up_mid: v.up_mid,
        pubdate: v.pubdate, duration: p.duration, cover: 'assets/demo/' + v.cover, selected: true, multi: v.pages.length > 1, descr: v.descr }));
    },
    async resolve(ref) {
      const c = await this.cat();
      ref = String(ref || '').trim();
      if (['list', 'fav', 'favlist'].includes(ref.toLowerCase())) {
        const items = Object.keys(c).map((bv) => Object.assign(this.items(bv, c[bv])[0], { cid: 0, page: 0, part: '', expand: true, pages: c[bv].pages.length, duration: c[bv].pages.reduce((n, p) => n + p.duration, 0) }));
        return { type: 'fav', title: '虛擬收藏夾：學習清單', subtitle: '虛擬範例　共 ' + items.length + ' 部', cover: '', items, has_more: false, page: 1 };
      }
      const bv = Object.keys(c).find((k) => k.toLowerCase() === ref.toLowerCase());
      if (!bv) throw new BizError('找不到虛擬範例 ' + ref + '（可用 demo:BVdemo01、demo:BVdemo02、demo:BVdemo03、demo:list）');
      const items = this.items(bv, c[bv]);
      return { type: 'video', title: c[bv].title, subtitle: 'UP 主：' + c[bv].up + '　共 ' + items.length + ' P（虛擬範例）', cover: items[0].cover, items, has_more: false, page: 1, season: null, descr: c[bv].descr,
        accept: [{ qn: 32, label: '480P 清晰' }] };
    },
    async page(it) { const c = await this.cat(); return c[it.bvid].pages[(it.page || 1) - 1]; },
  };

  // ================================================================ 格式轉換（字幕、彈幕）
  const ts = (sec, comma = true) => {
    let ms = Math.round(+sec * 1000);
    const h = Math.floor(ms / 3600000); ms -= h * 3600000;
    const m = Math.floor(ms / 60000); ms -= m * 60000;
    const s = Math.floor(ms / 1000); ms -= s * 1000;
    const z = (n, w = 2) => String(n).padStart(w, '0');
    return z(h) + ':' + z(m) + ':' + z(s) + (comma ? ',' : '.') + z(ms, 3);
  };
  const toSrt = (body, c) => body.map((x, i) => (i + 1) + '\n' + ts(x.from) + ' --> ' + ts(x.to) + '\n' + (c ? conv(String(x.content).trim()) : String(x.content).trim()) + '\n').join('\n');
  function danmakuAss(xml, c) {
    const W = 1920, H = 1080, size = 48, duration = 10, fixed = 5;
    const items = [];
    const re = /<d p="([^"]+)">([^<]*)<\/d>/g;
    let m;
    while ((m = re.exec(xml || ''))) {
      const p = m[1].split(',');
      if (p.length < 4) continue;
      const txt = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
      items.push([+p[0], +p[1], +p[2], +p[3], txt]);
    }
    items.sort((a, b) => a[0] - b[0]);
    const lineH = size + 6, rows = Math.max(1, Math.floor(H * 0.75 / lineH));
    const sf = new Array(rows).fill(0), tf = new Array(rows).fill(0), bf = new Array(rows).fill(0);
    const hx = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    const out = [];
    for (const [t, mode, , color, raw] of items) {
      const text = (c ? conv(raw) : raw).replace(/\n/g, ' ').replace(/\{/g, '｛').replace(/\}/g, '｝');
      const w = text.length * size;
      const col = color !== 0xFFFFFF ? '{\\c&H' + hx(color & 255) + hx((color >> 8) & 255) + hx((color >> 16) & 255) + '&}' : '';
      if ([1, 2, 3, 6].includes(mode)) {
        const speed = (W + w) / duration;
        const row = sf.findIndex((x) => x <= t);
        if (row < 0) continue;
        sf[row] = t + (w + 20) / speed;
        const y = row * lineH;
        out.push([t, t + duration, '{\\move(' + W + ',' + y + ',' + (-w) + ',' + y + ')}' + col + text]);
      } else if (mode === 4 || mode === 5) {
        const free = mode === 5 ? tf : bf;
        const row = free.findIndex((x) => x <= t);
        if (row < 0) continue;
        free[row] = t + fixed;
        const y = mode === 5 ? row * lineH : H - (row + 1) * lineH;
        out.push([t, t + fixed, '{\\an8\\pos(' + (W / 2) + ',' + y + ')}' + col + text]);
      }
    }
    const a = '40';
    return '[Script Info]\nScriptType: v4.00+\nPlayResX: ' + W + '\nPlayResY: ' + H + '\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n' +
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n' +
      'Style: DM,PingFang TC,' + size + ',&H' + a + 'FFFFFF,&H' + a + 'FFFFFF,&H' + a + '000000,&H' + a + '000000,1,0,0,0,100,100,0,0,1,2,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' +
      out.map(([s, e, t]) => 'Dialogue: 0,' + ts(s, false).slice(1, -1) + ',' + ts(e, false).slice(1, -1) + ',DM,,0,0,0,,' + t + '\n').join('');
  }

  // ================================================================ 設定
  const DEFAULT_OPTIONS = { naming_dir: '{up}/{title}', naming_file: '{title}{p_suffix}', concurrent: 2, chunks: 4, speed_limit_kb: 0, quality: 80, codec: 'avc', audio: 'best',
    subtitle: true, danmaku: 'ass', cover: true, nfo: false, chapters: true, audio_only: false, add_library: true, s2t: true };
  const FIELDS = [['title', '影片標題'], ['part', '分 P／集數標題'], ['p', '第幾 P'], ['p_suffix', '多 P 時自動加「 - P2 分P標題」'], ['bvid', 'BV 號'], ['up', 'UP 主暱稱'],
    ['up_mid', 'UP 主編號'], ['date', '發布日期 2026-01-31'], ['year', '發布年份'], ['quality', '畫質'], ['kind', '類型（影片／番劇／課程）']];
  async function options() { return Object.assign({}, DEFAULT_OPTIONS, (await DB.kv('options')) || {}); }
  function renderName(tpl, it, quality) {
    const d = it.pubdate ? new Date(it.pubdate * 1000) : null;
    const page = +it.page || 1;
    const vals = { title: it.title || '', part: it.part || '', p: 'P' + page, bvid: it.bvid || '', up: it.up_name || '', up_mid: String(it.up_mid || ''),
      date: d ? d.toISOString().slice(0, 10) : '', year: d ? String(d.getFullYear()) : '', quality: quality || '',
      kind: { bangumi: '番劇', cheese: '課程', demo: '虛擬範例' }[it.kind] || '影片', p_suffix: it.multi ? (' - P' + page + ' ' + (it.part || '')).trimEnd() : '' };
    const s = String(tpl || '{title}').replace(/\{(\w+)\}/g, (m0, k) => (k in vals ? vals[k] : m0));
    const parts = s.split(/[\\/]+/).filter((x) => x.trim()).map((x) => safe(x));
    return parts.length ? parts.join('/') : '未命名';
  }
  const rootLabel = () => (P.ios ? '「檔案」App → 我的 iPhone（iPad）→ 資料助秘B站下載' : P.android ? '手機的「下載／資料助秘bilibili下載」資料夾' : '這個瀏覽器（IndexedDB）');

  // ================================================================ 下載引擎
  const Engine = {
    live: {},             // id → { done, total, speed, stage }
    stopFlags: {},
    timer: null,
    start() { if (!this.timer) this.timer = setInterval(() => this.tick(), 1000); },
    async tick() {
      if (this.busy) return;
      this.busy = true;
      try {
        const o = await options();
        const tasks = await DB.all('tasks');
        const running = Object.keys(this.live).length;
        const want = Math.max(1, +o.concurrent || 2) - running;
        if (want > 0) {
          for (const t of tasks.filter((x) => x.status === 'queued').sort((a, b) => a.id - b.id).slice(0, want)) {
            t.status = 'running'; t.started_at = now(); t.message = '';
            await DB.put('tasks', t);
            this.live[t.id] = { done: 0, total: t.size || 0, speed: 0, stage: '準備中' };
            this.run(t).catch(() => 0);
          }
        }
      } finally { this.busy = false; }
    },
    async run(t) {
      const lv = this.live[t.id];
      const o = Object.assign(await options(), t.options || {});
      const it = t.item;
      try {
        const folder = renderName(o.naming_dir, it);
        const base = renderName(o.naming_file, it).split('/').pop();
        const rel = folder + '/' + base + '.mp4';
        let quality = '', size = 0;
        if (it.kind === 'demo') {
          const pg = await Demo.page(it);
          lv.stage = '下載影片';
          const blob = await (await fetch('assets/demo/' + pg.file)).blob();
          lv.total = blob.size; size = blob.size;
          for (let i = 1; i <= 5; i++) { if (this.stopFlags[t.id]) throw new Error('stop'); await sleep(250); lv.done = Math.round(blob.size * i / 5); lv.speed = blob.size; }
          quality = '480P 清晰';
          await this.store(t, 'video', rel, blob);
        } else {
          lv.stage = '取得影片網址';
          const info = await Bili.play(it, +o.quality || 80);
          quality = info.quality; lv.total = info.size;
          lv.stage = '下載影片';
          await Net.dl(t.id, info.urls, rel);
          let last = 0, lastT = Date.now();
          for (;;) {
            await sleep(800);
            const s = await Net.dlState(t.id);
            lv.done = s.done || 0; lv.total = s.total || lv.total;
            const dt = (Date.now() - lastT) / 1000;
            lv.speed = dt > 0 ? Math.max(0, (lv.done - last) / dt) : 0; last = lv.done; lastT = Date.now();
            if (s.state === 'done') { size = s.total || lv.done; break; }
            if (s.state === 'failed') throw new BizError(s.error || '下載失敗');
            if (s.state === 'stopped' || this.stopFlags[t.id]) throw new Error('stop');
          }
        }
        const files = { video: rel };
        const c = o.s2t !== false;
        let subBody = [];
        if (o.subtitle) {
          lv.stage = '字幕';
          subBody = it.kind === 'demo' ? (await Demo.page(it)).subs : await Bili.subtitles(it).catch(() => []);
          if (subBody.length) { files.srt = rel.replace(/\.mp4$/, '.srt'); await this.store(t, 'srt', files.srt, new Blob([toSrt(subBody, c)], { type: 'text/plain' })); }
        }
        if (o.danmaku && o.danmaku !== 'none') {
          lv.stage = '彈幕';
          try {
            const xml = it.kind === 'demo' ? (await Demo.page(it)).danmaku : await Bili.danmaku(it);
            if (o.danmaku !== 'xml') { files.ass = rel.replace(/\.mp4$/, '.danmaku.ass'); await this.store(t, 'ass', files.ass, new Blob([danmakuAss(xml, c)], { type: 'text/plain' })); }
            if (o.danmaku === 'xml' || o.danmaku === 'both') await this.store(t, 'xml', rel.replace(/\.mp4$/, '.danmaku.xml'), new Blob([xml], { type: 'text/xml' }));
          } catch (e) { /* 彈幕失敗不影響影片 */ }
        }
        if (o.cover !== false && it.cover) {
          lv.stage = '封面';
          try {
            const blob = it.kind === 'demo' ? await (await fetch(it.cover)).blob() : await (await Net.req(it.cover)).r.blob();
            files.cover = rel.replace(/\.mp4$/, '.jpg');
            await this.store(t, 'cover', files.cover, blob);
          } catch (e) { /* 略過 */ }
        }
        Object.assign(t, { status: 'done', progress: 100, size, quality, out_path: rel, files, ended_at: now(), message: '完成：' + base + '.mp4' });
        await DB.put('tasks', t);
        if (o.add_library !== false) await Lib.fromTask(t, subBody, c);
      } catch (e) {
        const stopped = e.message === 'stop' || this.stopFlags[t.id];
        const cur = (await DB.get('tasks', t.id)) || t;
        if (stopped) { if (!['cancelled', 'paused'].includes(cur.status)) cur.status = 'paused'; }
        else { cur.status = 'failed'; cur.message = e.message; }
        cur.progress = lv.total ? Math.floor(lv.done * 100 / lv.total) : 0;
        if (cur.status === 'cancelled') cur.progress = 0;
        await DB.put('tasks', cur);
      } finally { delete this.live[t.id]; delete this.stopFlags[t.id]; }
    },
    /** 存檔：App → 原生資料夾；網頁 → IndexedDB */
    async store(t, kind, rel, blob) {
      if (Net.ok) return Net.save(rel, blob);
      await DB.put('blobs', { k: rel, blob });
      return rel;
    },
    async stop(id) {
      this.stopFlags[id] = true;
      if (Net.ok) await Net.dlStop(id).catch(() => 0);
    },
  };

  async function removeFile(rel) {
    if (!rel) return;
    if (Net.ok) await Net.del(rel).catch(() => 0);
    else await DB.del('blobs', rel).catch(() => 0);
  }
  const blobUrls = {};
  async function mediaUrl(rel) {
    if (!rel) return '';
    if (Net.ok) return Net.fileUrl(rel);
    if (blobUrls[rel]) return blobUrls[rel];
    const r = await DB.get('blobs', rel);
    if (!r) return '';
    blobUrls[rel] = URL.createObjectURL(r.blob);
    return blobUrls[rel];
  }
  async function exists(rel) {
    if (!rel) return false;
    if (Net.ok) return true;
    return !!(await DB.get('blobs', rel));
  }

  function parseSrt(txt) {
    const lines = [];
    for (const blk of String(txt || '').replace(/\r/g, '').split(/\n\n+/)) {
      const m = blk.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->/);
      if (!m) continue;
      const ls = blk.split('\n');
      const text = ls.slice(ls.findIndex((l) => l.includes('-->')) + 1).join(' ').trim();
      if (text) lines.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000, text: conv(text) });
    }
    return lines;
  }

  // ================================================================ 學習彙整
  const Lib = {
    async fromTask(t, subBody, c) {
      const it = t.item;
      const lines = (subBody || []).map((x) => ({ t: +x.from, text: c ? conv(String(x.content).trim()) : String(x.content).trim() }));
      const rows = await DB.all('lib');
      const old = rows.find((r) => r.cid && r.cid === it.cid && r.bvid === it.bvid);
      const base = { task_id: t.id, kind: it.kind, bvid: it.bvid || '', cid: it.cid || 0, title: c ? conv(it.title) : it.title, part: !it.multi ? '' : c ? conv(it.part || '') : (it.part || ''),
        up_name: it.up_name || '', pubdate: it.pubdate || 0, duration: it.duration || 0, quality: t.quality || '', file_path: t.out_path, size: t.size || 0,
        cover_path: (t.files || {}).cover || '', subtitle_path: (t.files || {}).srt || '', sub_lines: lines, subtitle_text: lines.map((x) => x.text).join('\n'),
        descr: it.descr || '', source_url: it.kind === 'video' ? 'https://www.bilibili.com/video/' + it.bvid + '?p=' + (it.page || 1) : (t.source_url || ''), demo: it.kind === 'demo' ? 1 : 0 };
      if (old) { Object.assign(old, base); await DB.put('lib', old); return; }
      const o = t.options || {};
      await DB.put('lib', Object.assign(base, { topic_id: +o.topic_id || 0, tags: (Array.isArray(o.tags) ? o.tags.join(',') : String(o.tags || '')).slice(0, 300),
        note: '', stars: 0, watched: 0, created_at: now() }));
    },
  };
  const fmtDate = (ts0) => (ts0 ? new Date(ts0 * 1000).toISOString().slice(0, 10) : '');

  // ================================================================ 帳號（App：一個 B 站帳號，Cookie 存在 App 裡）
  async function account() {
    const rows = await DB.all('accounts');
    return rows[0] || null;
  }
  async function refreshAccount() {
    const me = await Bili.nav().catch(() => null);
    const rows = await DB.all('accounts');
    for (const r of rows) await DB.del('accounts', r.id);
    if (me) await DB.put('accounts', Object.assign({ id: 1, shared: 0, mine: 1, status: 'ok', demo: 0, created_at: now(), last_check: now() }, me));
    return me;
  }

  // ================================================================ 功能（名稱與電腦版 /api/… 相同）
  const API = {
    async stats() {
      const [tasks, lib, topics, acc] = await Promise.all([DB.all('tasks'), DB.all('lib'), DB.all('topics'), account()]);
      return { active: tasks.filter((t) => ['queued', 'running', 'merging'].includes(t.status)).length, done: tasks.filter((t) => t.status === 'done').length,
        failed: tasks.filter((t) => t.status === 'failed').length, library: lib.length, topics: topics.length, bytes: tasks.filter((t) => t.status === 'done').reduce((n, t) => n + (t.size || 0), 0),
        accounts: acc ? 1 : 0, speed: Object.values(Engine.live).reduce((n, l) => n + (l.speed || 0), 0) };
    },
    async company(b) {
      if (b && b.options) await DB.kv('options', Object.assign(await options(), b.options));
      if (b && b.name != null) await DB.kv('company', b.name);
      return { name: (await DB.kv('company')) || '', out_dir: '', default_out: rootLabel(), options: await options(), fields: FIELDS };
    },
    async pref(b) {
      const p = (await DB.kv('pref')) || {};
      if (b && Object.keys(b).length) { Object.assign(p, b); await DB.kv('pref', p); }
      return p;
    },
    async naming_preview(b) {
      const it = { kind: 'video', bvid: 'BV1xx411c7mD', title: '範例影片標題', part: '第一集 開場', page: 2, up_name: '範例UP主', up_mid: 12345, pubdate: 1767196800, multi: true };
      return { path: renderName(b.dir || '{up}/{title}', it) + '/' + renderName(b.file || '{title}{p_suffix}', it).split('/').pop() + '.mp4' };
    },
    async parse(b) {
      const r = await Bili.resolve(b.text || '', +b.page || 1);
      const acc = await account();
      r.account = acc ? { id: acc.id, uname: acc.uname, vip: acc.vip } : null;
      if (b.probe && r.items.length && r.items[0].cid && r.items[0].kind !== 'demo' && !r.accept) {
        try { const info = await Bili.play(r.items[0], 80); r.accept = info.accept.length ? info.accept : [{ qn: info.qn, label: info.quality }]; r.codecs = ['avc']; }
        catch (e) { r.probe_error = e.message; }
      }
      return r;
    },
    async season_items(b) { return Bili.seasonItems(b.bvid); },
    async task_add(b) {
      const opts = b.options || {};
      let added = 0;
      for (const it0 of b.items || []) {
        const list = it0.expand && it0.kind !== 'demo' ? await Bili.expand(it0) : it0.expand ? (await Demo.resolve(it0.bvid)).items : [it0];
        for (const it of list) {
          await DB.put('tasks', { item: it, options: opts, source_url: b.source_url || '', status: 'queued', progress: 0, size: 0, title: it.title, part: it.multi ? (it.part || '') : '', up_name: it.up_name || '',
            cover: it.cover || '', bvid: it.bvid || '', demo: it.kind === 'demo' ? 1 : 0, quality: '', message: '', created_at: now() });
          added++;
        }
      }
      if (b.remember) await API.pref({ last_options: opts });
      Engine.start();
      return { added };
    },
    async tasks(b) {
      const o = await options();
      const st = (b && b.status) || '';
      let rows = (await DB.all('tasks')).sort((a, b2) => b2.id - a.id);
      if (st === 'active') rows = rows.filter((r) => ['queued', 'running', 'merging', 'paused'].includes(r.status));
      else if (st === 'done') rows = rows.filter((r) => r.status === 'done');
      else if (st === 'failed') rows = rows.filter((r) => ['failed', 'cancelled'].includes(r.status));
      rows = rows.map((r) => {
        const lv = Engine.live[r.id];
        const x = Object.assign({}, r);
        delete x.item;
        if (lv) Object.assign(x, { progress: lv.total ? Math.min(99, Math.floor(lv.done * 100 / lv.total)) : 0, speed: lv.speed, stage: lv.stage, done_bytes: lv.done, size: lv.total || r.size });
        return x;
      });
      return { rows, speed: Object.values(Engine.live).reduce((n, l) => n + (l.speed || 0), 0), running: Object.keys(Engine.live).length, concurrent: +o.concurrent || 2, limit: 0 };
    },
    async task_action(b) {
      let n = 0;
      for (const id of b.ids || []) {
        const t = await DB.get('tasks', id);
        if (!t) continue;
        n++;
        if (b.action === 'pause') { if (Engine.live[id]) { t.status = 'paused'; await DB.put('tasks', t); await Engine.stop(id); } else if (t.status === 'queued') { t.status = 'paused'; await DB.put('tasks', t); } }
        else if (b.action === 'resume' || b.action === 'retry') { if (!Engine.live[id] && t.status !== 'done') { t.status = 'queued'; t.message = ''; await DB.put('tasks', t); } }
        else if (b.action === 'cancel') { t.status = 'cancelled'; t.progress = 0; await DB.put('tasks', t); if (Engine.live[id]) await Engine.stop(id); }
        else if (b.action === 'delete') {
          if (Engine.live[id]) await Engine.stop(id);
          if (b.delete_files && t.files) for (const f of Object.values(t.files)) await removeFile(f);
          await DB.del('tasks', id);
        }
      }
      Engine.start();
      return { n };
    },
    async tasks_clear(b) {
      const which = b.which || 'done';
      let n = 0;
      for (const t of await DB.all('tasks')) if ((which === 'done' && t.status === 'done') || (which === 'failed' && ['failed', 'cancelled'].includes(t.status))) { await DB.del('tasks', t.id); n++; }
      return { n };
    },
    async speed(b) { if (b.concurrent) await API.company({ options: { concurrent: Math.max(1, Math.min(4, +b.concurrent)) } }); return {}; },

    async accounts() { const a = await account(); return a ? [a] : []; },
    async account_check() { const me = await refreshAccount(); return { ok: !!me, me }; },
    async account_delete() { await Net.setCookies(''); Bili._ready = false; Bili._wbi.t = 0; for (const r of await DB.all('accounts')) await DB.del('accounts', r.id); return {}; },
    async account_cookie(b) {
      const add = String(b.cookie || '').trim();
      if (!/SESSDATA=/.test(add)) throw new BizError('Cookie 裡要有 SESSDATA');
      const cur = await Net.cookies();
      await Net.setCookies([cur, add].filter(Boolean).join('; '));
      Bili._wbi.t = 0;
      const me = await refreshAccount();
      if (!me) throw new BizError('這組 Cookie 沒有登入（可能已過期）');
      return me;
    },
    async login_web() {                      // App：開 B 站官方登入網頁，關掉後檢查是否登入成功
      if (P.android && g.ZMSAndroid.biliLogin) g.ZMSAndroid.biliLogin();
      else if (P.ios) await g.webkit.messageHandlers.zms.postMessage({ cmd: 'bili_login', args: [] });
      else throw new BizError('線上版不能登入 B 站，請用手機 App 或電腦版');
      return {};
    },
    async my_lists() {
      const me = await refreshAccount();
      if (!me) throw new BizError('登入已失效，請重新登入');
      const out = { account: me, favs: [], follows: [] };
      try { out.favs = await Bili.favFolders(me.mid); } catch (e) { out.favs_error = e.message; }
      try { out.follows = await Bili.follows(me.mid); } catch (e) { out.follows_error = e.message; }
      return out;
    },

    async library(b) {
      let rows = await DB.all('lib');
      const q = String(b.q || '').trim().toLowerCase();
      if (b.topic !== undefined && b.topic !== 'all') rows = rows.filter((r) => String(r.topic_id || 0) === String(b.topic));
      if (b.tag) rows = rows.filter((r) => (r.tags || '').split(/[,，]/).map((x) => x.trim()).includes(b.tag));
      const out = [];
      for (const r of rows.sort((a, c) => c.id - a.id)) {
        let snippet = '';
        if (q) {
          const hay = [r.title, r.part, r.up_name, r.tags, r.note].join(' ').toLowerCase();
          const inSub = b.in_subtitle && (r.subtitle_text || '').toLowerCase().includes(q);
          if (!hay.includes(q) && !inSub) continue;
          if (inSub) { const i = r.subtitle_text.toLowerCase().indexOf(q); snippet = r.subtitle_text.slice(Math.max(0, i - 30), i + 60).replace(/\n/g, ' '); }
        }
        out.push({ id: r.id, title: r.title, part: r.part, up_name: r.up_name, pubdate: fmtDate(r.pubdate), duration: r.duration, stars: r.stars, watched: r.watched, tags: r.tags,
          has_sub: !!r.subtitle_path, demo: r.demo, exists: await exists(r.file_path), snippet, topic_id: r.topic_id, cover_url: (await mediaUrl(r.cover_path)) || 'icons/icon-192.png' });
      }
      return out;
    },
    async lib_get(b) {
      const r = await DB.get('lib', +b.id);
      if (!r) throw new BizError('找不到這筆資料');
      const x = Object.assign({}, r, { pubdate: fmtDate(r.pubdate), video_url: await mediaUrl(r.file_path) });
      if (r.sub_lines && r.sub_lines.length) {
        const vtt = 'WEBVTT\n\n' + r.sub_lines.map((l, i) => ts(l.t, false) + ' --> ' + ts(i + 1 < r.sub_lines.length ? r.sub_lines[i + 1].t : l.t + 4, false) + '\n' + l.text + '\n').join('\n');
        x.vtt_url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      }
      delete x.sub_lines; delete x.subtitle_text;
      return x;
    },
    async sub_text(b) { const r = await DB.get('lib', +b.id); return (r && r.sub_lines) || []; },
    async lib_save(b) {
      const r = await DB.get('lib', +b.id);
      if (!r) throw new BizError('找不到這筆資料');
      Object.assign(r, { note: b.note || '', tags: String(b.tags || '').slice(0, 300), topic_id: +b.topic_id || 0, stars: +b.stars || 0, watched: b.watched ? 1 : 0 });
      await DB.put('lib', r);
      return {};
    },
    async lib_delete(b) {
      for (const id of b.ids || []) {
        const r = await DB.get('lib', +id);
        if (!r) continue;
        if (b.delete_files) for (const f of [r.file_path, r.cover_path, r.subtitle_path, (r.file_path || '').replace(/\.mp4$/, '.danmaku.ass')]) await removeFile(f);
        await DB.del('lib', +id);
      }
      return {};
    },
    async lib_tags() {
      const m = {};
      for (const r of await DB.all('lib')) for (const t of String(r.tags || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean)) m[t] = (m[t] || 0) + 1;
      return Object.entries(m).sort((a, b) => b[1] - a[1]);
    },
    async topics() {
      const lib = await DB.all('lib');
      return (await DB.all('topics')).map((t) => Object.assign({}, t, { n: lib.filter((r) => r.topic_id === t.id).length }));
    },
    async topic_save(b) {
      if (!String(b.name || '').trim()) throw new BizError('請輸入主題名稱');
      const t = b.id ? await DB.get('topics', +b.id) : {};
      Object.assign(t, { name: String(b.name).trim().slice(0, 60), descr: b.descr || '', shared: 1 });
      const id = await DB.put('topics', t);
      return { id: t.id || id };
    },
    async topic_delete(b) {
      for (const r of await DB.all('lib')) if (r.topic_id === +b.id) { r.topic_id = 0; await DB.put('lib', r); }
      await DB.del('topics', +b.id);
      return {};
    },
    async lib_export(b) {
      const rows = await API.library({ topic: b.topic, q: b.q, in_subtitle: true });
      const topics = await API.topics();
      const name = (topics.find((t) => String(t.id) === String(b.topic)) || {}).name || '全部影片';
      let md = '# 學習清單：' + name + '\n\n匯出時間：' + now() + '\n\n';
      for (const s of rows) {
        const r = await DB.get('lib', s.id);
        md += '## ' + r.title + (r.part ? '　' + r.part : '') + '\n\n- UP 主：' + r.up_name + '\n- 長度：' + Math.round(r.duration / 60) + ' 分鐘\n' + (r.source_url ? '- 原網址：' + r.source_url + '\n' : '') +
          (r.tags ? '- 標籤：' + r.tags + '\n' : '') + (r.stars ? '- 評分：' + '★'.repeat(r.stars) + '\n' : '') + (r.note ? '\n### 筆記\n\n' + r.note + '\n' : '') + '\n';
      }
      const path = await P.saveText(md, '學習清單_' + safe(name) + '.md', 'text/markdown');
      return { path };
    },
    async open_file(b) {
      if (Net.ok) { await Net.open(b.path); return {}; }
      const u = await mediaUrl(b.path);
      if (u) g.open(u, '_blank');
      return {};
    },

    /** 線上版：匯入自己的影片與字幕（files: File[]） */
    async lib_import(b) {
      const files = Array.from(b.files || []);
      const vids = files.filter((f) => /\.(mp4|m4v|webm|mov|m4a|mp3)$/i.test(f.name));
      if (!vids.length) throw new BizError('請選擇影片檔（MP4、WebM、MOV）；可以連同同名的 SRT 字幕一起選');
      let n = 0;
      for (const v of vids) {
        const stem = v.name.replace(/\.[^.]+$/, '');
        const srt = files.find((f) => /\.srt$/i.test(f.name) && f.name.replace(/\.[^.]+$/, '') === stem);
        const rel = '匯入/' + safe(v.name);
        if (Net.ok) await Net.save(rel, v); else await DB.put('blobs', { k: rel, blob: v });
        let lines = [];
        if (srt) {
          const txt = await srt.text();
          for (const blk of txt.replace(/\r/g, '').split(/\n\n+/)) {
            const m = blk.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->/);
            if (!m) continue;
            const text = blk.split('\n').slice(blk.split('\n').findIndex((l) => l.includes('-->')) + 1).join(' ').trim();
            if (text) lines.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000, text: conv(text) });
          }
        }
        const durSec = await new Promise((res) => { const el = document.createElement('video'); el.preload = 'metadata'; el.onloadedmetadata = () => res(Math.round(el.duration || 0)); el.onerror = () => res(0); el.src = URL.createObjectURL(v); });
        await DB.put('lib', { task_id: 0, kind: 'import', bvid: '', cid: 0, title: stem, part: '', up_name: '自己匯入', pubdate: Math.floor(v.lastModified / 1000), duration: durSec, quality: '',
          file_path: rel, size: v.size, cover_path: '', subtitle_path: srt ? srt.name : '', sub_lines: lines, subtitle_text: lines.map((x) => x.text).join('\n'), descr: '', source_url: '',
          demo: 0, topic_id: +b.topic_id || 0, tags: '', note: '', stars: 0, watched: 0, created_at: now() });
        n++;
      }
      return { n };
    },

    // ---------------------------------------------------------- 搬移到其他平台（以單元＝彙整主題為單位）
    async mv_units() {
      const [lib, topics] = await Promise.all([DB.all('lib'), DB.all('topics')]);
      const m = {};
      for (const r of lib) { const k = +r.topic_id || 0; (m[k] = m[k] || { n: 0, bytes: 0 }); m[k].n++; m[k].bytes += r.size || 0; }
      return Object.keys(m).map((k) => ({ id: +k, name: +k ? ((topics.find((t) => t.id === +k) || {}).name || '未分類') : '未分類', n: m[k].n, bytes: m[k].bytes }))
        .sort((a, b) => (a.id === 0) - (b.id === 0) || a.name.localeCompare(b.name));
    },
    async mv_items(b) {
      const ids = (b.topics || []).map(Number);
      const topics = await DB.all('topics');
      const out = [];
      for (const r of (await DB.all('lib')).filter((x) => ids.includes(+x.topic_id || 0)).sort((a, c) => a.id - c.id)) {
        if (!r.file_path || !(await exists(r.file_path))) continue;
        const nm = (p) => String(p || '').split('/').pop();
        const files = [{ w: 'video', name: nm(r.file_path), size: r.size || 0 }];
        if (r.cover_path) files.push({ w: 'cover', name: nm(r.cover_path), size: 0, opt: 1 });
        if (r.sub_lines && r.sub_lines.length) files.push({ w: 'srt', name: nm(r.file_path).replace(/\.[^.]+$/, '') + '.srt', size: 0, opt: 1 });
        if (/\.mp4$/i.test(r.file_path)) files.push({ w: 'ass', name: nm(r.file_path).replace(/\.mp4$/i, '.danmaku.ass'), size: 0, opt: 1 });
        const meta = { kind: r.kind, bvid: r.bvid || '', cid: r.cid || 0, title: r.title, part: r.part || '', up_name: r.up_name || '', duration: r.duration || 0, quality: r.quality || '',
          descr: r.descr || '', tags: r.tags || '', note: r.note || '', stars: r.stars || 0, watched: r.watched || 0, source_url: r.source_url || '', pubdate: fmtDate(r.pubdate),
          unit: +r.topic_id ? ((topics.find((t) => t.id === +r.topic_id) || {}).name || '') : '' };
        out.push({ id: r.id, meta, files });
      }
      return out;
    },
    /** 讀出要傳的檔案（Blob）；沒有這個檔案回 null */
    async mv_blob(b) {
      const r = await DB.get('lib', +b.id);
      if (!r) return null;
      if (b.w === 'srt') {
        const L = r.sub_lines || [];
        if (!L.length) return null;
        return new Blob([L.map((l, i) => (i + 1) + '\n' + ts(l.t) + ' --> ' + ts(i + 1 < L.length ? L[i + 1].t : l.t + 4) + '\n' + l.text + '\n').join('\n')], { type: 'text/plain' });
      }
      const rel = b.w === 'video' ? r.file_path : b.w === 'cover' ? r.cover_path : b.w === 'ass' ? (r.file_path || '').replace(/\.mp4$/i, '.danmaku.ass') : '';
      if (!rel) return null;
      if (!Net.ok) { const x = await DB.get('blobs', rel); return x ? x.blob : null; }
      const res = await fetch(Net.fileUrl(rel)).catch(() => null);
      if (!res || !res.ok) return null;
      return res.blob();
    },
    /** 接收端：收齊的檔案存進這台（App 的下載資料夾／瀏覽器），加進學習彙整與同名單元 */
    async mv_commit(b) {
      const meta = b.meta || {}, blobs = b.blobs || {};
      if (!blobs.video) throw new BizError('沒有收到影片檔');
      const unit = String(meta.unit || '').trim().slice(0, 60);
      let tid = 0;
      if (unit) {
        const t = (await DB.all('topics')).find((x) => x.name === unit);
        tid = t ? t.id : await DB.put('topics', { name: unit, descr: '從其他平台搬移過來', shared: 1 });
      }
      const dir = (unit ? safe(unit, 60) : '搬移過來') + '/';
      const vname = safe(String((b.names || {}).video || meta.title || '影片').replace(/\.[^.]+$/, ''), 100);
      const vext = ((String((b.names || {}).video || '').match(/\.[^.]+$/) || ['.mp4'])[0]).toLowerCase();
      let stem = vname, i = 2;
      const all = await DB.all('lib');
      while (all.some((r) => r.file_path === dir + stem + vext)) stem = vname + ' (' + (i++) + ')';
      const rel = { video: dir + stem + vext };
      if (blobs.cover) rel.cover = dir + stem + ((String((b.names || {}).cover || '').match(/\.[^.]+$/) || ['.jpg'])[0]);
      if (blobs.srt) rel.srt = dir + stem + '.srt';
      if (blobs.ass) rel.ass = dir + stem + '.danmaku.ass';
      for (const w of Object.keys(rel)) {
        if (Net.ok) await Net.save(rel[w], blobs[w]); else await DB.put('blobs', { k: rel[w], blob: blobs[w] });
      }
      let lines = [];
      if (blobs.srt) lines = parseSrt(await blobs.srt.text());
      const pd = meta.pubdate ? Math.floor(Date.parse(meta.pubdate + 'T00:00:00') / 1000) || 0 : 0;
      const id = await DB.put('lib', { task_id: 0, kind: meta.kind || 'video', bvid: meta.bvid || '', cid: +meta.cid || 0, title: meta.title || stem, part: meta.part || '', up_name: meta.up_name || '',
        pubdate: pd, duration: +meta.duration || 0, quality: meta.quality || '', file_path: rel.video, size: blobs.video.size, cover_path: rel.cover || '', subtitle_path: rel.srt || '',
        sub_lines: lines, subtitle_text: lines.map((x) => x.text).join('\n'), descr: meta.descr || '', source_url: meta.source_url || '', demo: 0, topic_id: tid,
        tags: String(meta.tags || '').slice(0, 300), note: meta.note || '', stars: +meta.stars || 0, watched: meta.watched ? 1 : 0, created_at: now() });
      return { id };
    },
    /** 傳送端：對方確認收齊 → 刪除這台的檔案與紀錄 */
    async mv_moved(b) {
      const r = await DB.get('lib', +b.id);
      if (!r) return { freed: 0 };
      const freed = b.bytes || r.size || 0;
      await API.lib_delete({ ids: [r.id], delete_files: true });
      return { freed };
    },

    async demo_make() {
      const names = [['程式學習', '程式設計入門課程'], ['生活旅遊', '旅遊、美食、生活'], ['Office 技巧', 'Excel、Word 實用技巧']];
      const exist = await DB.all('topics');
      const ids = {};
      for (const [n, d] of names) { const t = exist.find((x) => x.name === n); ids[n] = t ? t.id : await DB.put('topics', { name: n, descr: d, shared: 1, demo: 1 }); }
      const map = { BVdemo01: ['程式學習', ['Python', '入門']], BVdemo02: ['生活旅遊', ['夜市', '美食']], BVdemo03: ['Office 技巧', ['Excel', '樞紐分析']] };
      let tasks = 0;
      for (const bv of Object.keys(map)) {
        const r = await Demo.resolve(bv);
        const [topic, tags] = map[bv];
        tasks += (await API.task_add({ items: r.items, options: { quality: 32, danmaku: 'ass', subtitle: true, cover: true, topic_id: ids[topic], tags, add_library: true, s2t: true }, source_url: 'demo:' + bv })).added;
      }
      return { users: [], password: '', tasks, topics: names.length, urls: ['demo:BVdemo01', 'demo:BVdemo02', 'demo:BVdemo03', 'demo:list'] };
    },
    async demo_clear() {
      let rows = 0, files = 0;
      for (const t of await DB.all('tasks')) if (t.demo) { if (t.files) for (const f of Object.values(t.files)) { await removeFile(f); files++; } await DB.del('tasks', t.id); rows++; }
      for (const r of await DB.all('lib')) if (r.demo) { await DB.del('lib', r.id); rows++; }
      for (const t of await DB.all('topics')) if (t.demo) { await DB.del('topics', t.id); rows++; }
      return { rows, files };
    },
    async backup() {
      const data = { app: 'zms-bilibili', version: g.BL_VERSION, at: now(), tasks: await DB.all('tasks'), lib: await DB.all('lib'), topics: await DB.all('topics'), options: await options(), pref: await API.pref() };
      const path = await P.saveText(JSON.stringify(data), '資料助秘bilibili備份_' + now().slice(0, 10) + '.json', 'application/json');
      return { paths: [path] };
    },
    async restore(b) {
      const d = JSON.parse(await b.file.text());
      if (d.app !== 'zms-bilibili') throw new BizError('這不是資料助秘bilibili的備份檔');
      for (const s of ['tasks', 'lib', 'topics']) { for (const r of await DB.all(s)) await DB.del(s, r.id); for (const r of d[s] || []) await DB.put(s, r); }
      await DB.kv('options', d.options || {}); await DB.kv('pref', d.pref || {});
      return {};
    },
  };

  g.LocalCore = {
    async call(name, body) {
      const fn = API[name];
      if (!fn) throw new Error('這個功能只有電腦版才有');
      try { return await fn(body || {}); } catch (e) { throw e instanceof Error ? e : new Error(String(e)); }
    },
    mediaUrl, Net, Bili, Engine, renderName, toSrt, danmakuAss, md5,
    start() {
      Engine.start();
      // App 重新開啟時：上次下載到一半的任務改回「排隊中」繼續
      DB.all('tasks').then(async (rows) => { for (const t of rows) if (t.status === 'running' || t.status === 'merging') { t.status = 'queued'; await DB.put('tasks', t); } }).catch(() => 0);
    },
  };
})(window);

/* 搬移到其他平台：把「學習彙整」裡一個或多個單元（彙整主題）的影片，連同封面、字幕、彈幕、筆記，
 * 搬到另一台裝置上的本系統（Windows、Mac、線上版、iPhone／iPad、Android 都可以互搬）。
 *
 * - 傳送端（搬出）：勾選單元 → 選「搬移」（傳完刪除這台的檔案，空出空間）或「複製」（保留）→ 顯示識別碼等待。
 *   識別碼可以是「隨機六碼」，或自己設定的「固定碼」（至少 6 個字，存在這台裝置）。
 * - 接收端（搬入）：輸入識別碼 → 通過認證才看得到、收得到 → 檔案存到這台系統自己的下載位置，並建立同名單元。
 * - 認證：配對代號由識別碼的 SHA-256 產生；連上後傳送端出一個亂數題目（nonce），
 *   接收端要回 SHA-256(識別碼｜nonce) 才算通過；碼不對就拒絕、連續錯 5 次停止等待。
 * - 安全刪除：接收端每部影片存好後回報每個檔案收到的位元組數，和傳送端送出的完全相同，傳送端才刪除。
 * - 連線用 WebRTC（PeerJS）：配對伺服器只負責牽線，影片直接在兩台之間傳，不經過雲端。
 */
(function (global) {
  'use strict';
  const UI = global.UI;
  const { h } = UI;
  const P = global.Platform;
  const F = global.F;
  const PREFIX = 'zmsbili-mv-';
  const CH = 60 * 1024;                 // 每段大小（Safari 的 WebRTC 單筆上限比較小）
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const FIXED_KEY = 'bl.mvFixedCode';
  const W_NAME = { video: '影片', cover: '封面', srt: '字幕', ass: '彈幕' };

  const norm = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');
  async function sha(s) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  }
  const peerId = async (code) => PREFIX + (await sha('zmsbili|' + norm(code))).slice(0, 24);
  const proofOf = (code, nonce) => sha(norm(code) + '|' + nonce);
  function randCode(n = 6) {
    const a = new Uint32Array(n);
    crypto.getRandomValues(a);
    return Array.from(a, (v) => CODE_CHARS[v % CODE_CHARS.length]).join('');
  }
  function platform() {
    if (P.ios) return /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)) ? 'iPad' : 'iPhone';
    if (P.android) return 'Android';
    if (!P.desktop) return '線上版';
    return /Mac/.test(navigator.platform || navigator.userAgent) ? 'Mac' : 'Windows';
  }
  const ICON = { Windows: '🖥', Mac: '💻', iPhone: '📱', iPad: '📱', Android: '📱', 線上版: '🌐' };
  const myName = () => ({ Windows: 'Windows 電腦', Mac: 'Mac 電腦', iPhone: 'iPhone', iPad: 'iPad', Android: 'Android 手機', 線上版: '線上版（瀏覽器）' }[platform()]) +
    (P.user && P.user.name ? '（' + P.user.name + '）' : '');
  const errText = (e) => {
    const t = e && e.type;
    if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') return '連不上配對伺服器，請確認這台裝置有連上網路';
    if (t === 'browser-incompatible') return '這台裝置不支援直接傳送（WebRTC）';
    if (t === 'unavailable-id') return '這組識別碼已經有另一台在使用，請換一組';
    return (e && e.message) || String(e);
  };

  function openPeer(id) {
    return new Promise((resolve, reject) => {
      const Peer = global.Peer || (global.peerjs && global.peerjs.Peer);
      if (!Peer) return reject(new Error('搬移元件載入失敗，請重新開啟程式'));
      if (!global.RTCPeerConnection) return reject(new Error('這台裝置不支援直接傳送（WebRTC）'));
      const peer = id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
      let ok = false;
      const t = setTimeout(() => { if (!ok) { peer.destroy(); reject(new Error('連不上配對伺服器，請確認這台裝置有連上網路')); } }, 20000);
      peer.on('open', () => { ok = true; clearTimeout(t); resolve(peer); });
      peer.on('error', (e) => { if (!ok) { clearTimeout(t); peer.destroy(); reject(new Error(errText(e))); } });
      peer.on('disconnected', () => { if (ok && !peer.destroyed) setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch (e) { /* */ } }, 1500); });
    });
  }

  // ================================================================ 讀檔（傳送端）
  async function readBlob(id, w) {
    if (P.desktop) {
      const r = await fetch('/lib-media/' + id + '?w=' + w + '&k=' + encodeURIComponent(P.key));
      return r.ok ? r.blob() : null;
    }
    return P.api('mv_blob', { id, w });
  }

  // ================================================================ 傳送端：服務一個已認證的連線
  function serve(conn, ctx) {
    const send = (o) => conn.send(JSON.stringify(o));
    const sent = {};                    // 每部影片每個檔案實際送出的位元組數（刪除前核對）
    let who = '對方', authed = false, nonce = '', chain = Promise.resolve();

    async function stream(rid, payload, json, label) {
      const blob = payload instanceof Blob ? payload : new Blob([JSON.stringify(payload)], { type: 'application/json' });
      send({ t: 'res', rid, size: blob.size, json: !!json });
      const dc = conn.dataChannel;
      if (dc) dc.bufferedAmountLowThreshold = 1 << 20;
      const row = label ? ctx.ui.sending(who, label, blob.size) : null;
      const BIG = 1 << 20;
      let shown = 0;
      for (let off = 0; off < blob.size; off += BIG) {
        const buf = await blob.slice(off, off + BIG).arrayBuffer();
        for (let o = 0; o < buf.byteLength; o += CH) {
          if (!conn.open) throw new Error('連線中斷');
          while (dc && dc.bufferedAmount > 8 * (1 << 20)) await new Promise((r) => { dc.onbufferedamountlow = r; setTimeout(r, 250); });
          conn.send(buf.slice(o, o + CH));
        }
        if (row && performance.now() - shown > 150) { row.set(Math.min(blob.size, off + BIG)); shown = performance.now(); }
      }
      send({ t: 'end', rid });
      if (row) row.done();
    }

    async function handle(m) {
      const rid = m.rid;
      try {
        if (m.op === 'list') {
          return stream(rid, { name: myName(), platform: platform(), mode: ctx.mode, units: ctx.units, items: ctx.items }, true);
        }
        if (m.op === 'file') {
          const it = ctx.items.find((x) => x.id === m.id);
          if (!it || !it.files.some((f) => f.w === m.w)) return send({ t: 'err', rid, msg: 'missing' });
          const b = await readBlob(m.id, m.w);
          if (!b) return send({ t: 'err', rid, msg: 'missing' });
          (sent[m.id] = sent[m.id] || {})[m.w] = b.size;
          return stream(rid, b, false, it.meta.title + '：' + (W_NAME[m.w] || m.w));
        }
        if (m.op === 'got') {
          const mine = sent[m.id] || {};
          const got = m.sizes || {};
          const same = Object.keys(mine).length > 0 && Object.keys(mine).every((w) => +got[w] === mine[w]) && mine.video > 0;
          const it = ctx.items.find((x) => x.id === m.id);
          let res = { deleted: false, freed: 0 };
          if (same && ctx.mode === 'move') {
            const bytes = Object.values(mine).reduce((a, b) => a + b, 0);
            const r = await P.api('mv_moved', { id: m.id, to: who, bytes });
            res = { deleted: true, freed: r.freed || bytes };
            ctx.freed += res.freed;
            ctx.ui.log('🗑 已從這台刪除「' + (it ? it.meta.title : m.id) + '」（空出 ' + F.size(res.freed) + '）');
          } else if (!same) {
            ctx.ui.log('⚠ 「' + (it ? it.meta.title : m.id) + '」對方收到的大小不符，這台保留不刪');
          }
          ctx.done++;
          ctx.onProgress();
          return stream(rid, res, true);
        }
        if (m.op === 'done') {
          ctx.ui.log('✅ 「' + who + '」接收完成：' + (m.n || 0) + ' 部' + (ctx.mode === 'move' ? '，這台共空出 ' + F.size(ctx.freed) : ''));
          ctx.onFinish && ctx.onFinish();
          return stream(rid, { ok: true }, true);
        }
        send({ t: 'err', rid, msg: '不認得的要求' });
      } catch (e) {
        try { send({ t: 'err', rid, msg: e.message || String(e) }); } catch (e2) { /* */ }
      }
    }

    conn.on('data', async (d) => {
      if (typeof d !== 'string') return;
      let m; try { m = JSON.parse(d); } catch (e) { return; }
      if (!authed) {
        if (m.t !== 'auth') return;
        const ok = m.proof && m.proof === (await proofOf(ctx.code, nonce));
        if (!ok) {
          ctx.fails++;
          ctx.ui.log('⛔ 有裝置用錯誤的識別碼要求搬移，已拒絕（第 ' + ctx.fails + ' 次）');
          send({ t: 'deny', msg: '識別碼不正確' });
          setTimeout(() => conn.close(), 300);
          if (ctx.fails >= 5) ctx.stopTooMany();
          return;
        }
        if (ctx.busy && ctx.busy !== conn) { send({ t: 'deny', msg: '已經有另一台在接收，請稍後再試' }); setTimeout(() => conn.close(), 300); return; }
        authed = true; ctx.busy = conn;
        who = String(m.name || '對方').slice(0, 40);
        ctx.ui.log('🔐 「' + who + '」' + (ICON[m.platform] || '') + ' 通過識別碼認證，開始搬移');
        send({ t: 'ok' });
        return;
      }
      if (m.t === 'req') chain = chain.then(() => handle(m));
    });
    conn.on('close', () => { if (ctx.busy === conn) ctx.busy = null; if (authed) ctx.ui.log('👋 「' + who + '」離開了'); });
    conn.on('open', async () => {
      nonce = randCode(16);
      send({ t: 'chal', nonce, name: myName(), platform: platform() });
    });
  }

  // ================================================================ 接收端
  function client(conn) {
    let cur = null, rid = 0, q = Promise.resolve();
    conn.on('data', (d) => {
      if (!cur) return;
      if (typeof d === 'string') {
        let m; try { m = JSON.parse(d); } catch (e) { return; }
        if (m.rid !== cur.rid) return;
        if (m.t === 'res') { cur.size = m.size; cur.json = m.json; cur.parts = []; cur.got = 0; if (cur.onStart) cur.onStart(m.size); }
        else if (m.t === 'err') { const c = cur; cur = null; c.reject(Object.assign(new Error(m.msg || '對方發生錯誤'), { remote: m.msg })); }
        else if (m.t === 'end') {
          const c = cur; cur = null;
          if (c.onChunk) return c.resolve(c.got);
          const blob = new Blob(c.parts, { type: '' });
          if (c.json) blob.text().then((t) => c.resolve(JSON.parse(t)), c.reject); else c.resolve(blob);
        }
      } else if (cur.parts) {
        const n = d.byteLength != null ? d.byteLength : d.size;
        cur.got += n;
        if (cur.onChunk) cur.onChunk(d); else cur.parts.push(d);
        const t = performance.now();
        if (cur.onProgress && (t - (cur.shown || 0) > 120 || cur.got >= cur.size)) { cur.shown = t; cur.onProgress(cur.got, cur.size); }
      }
    });
    conn.on('close', () => { if (cur) { const c = cur; cur = null; c.reject(new Error('連線中斷了')); } });
    const req = (op, args, opt) => (q = q.catch(() => 0).then(() => new Promise((resolve, reject) => {
      if (!conn.open) return reject(new Error('連線中斷了'));
      cur = Object.assign({ rid: ++rid, resolve, reject }, opt || {});
      conn.send(JSON.stringify(Object.assign({ t: 'req', rid: cur.rid, op }, args || {})));
    })));
    return { req, conn };
  }

  /** 連到識別碼對應的傳送端，並通過認證 */
  async function connect(peer, code) {
    const id = await peerId(code);
    return new Promise((resolve, reject) => {
      let done = false;
      const fin = (e, v) => { if (done) return; done = true; clearTimeout(t); peer.off('error', onErr); e ? reject(e) : resolve(v); };
      const t = setTimeout(() => fin(new Error('找不到使用這組識別碼的裝置（逾時）。請確認對方已按「開始等待」、碼沒有打錯、兩台都有連上網路。')), 25000);
      const onErr = (e) => { if (e && e.type === 'peer-unavailable') fin(new Error('找不到使用這組識別碼的裝置。請確認對方已按「開始等待」、碼沒有打錯。')); };
      peer.on('error', onErr);
      const conn = peer.connect(id, { reliable: true, serialization: 'raw' });
      let info = null;
      const first = async (d) => {
        if (typeof d !== 'string') return;
        let m; try { m = JSON.parse(d); } catch (e) { return; }
        if (m.t === 'chal') {
          info = { name: m.name, platform: m.platform };
          conn.send(JSON.stringify({ t: 'auth', proof: await proofOf(code, m.nonce), name: myName(), platform: platform() }));
        } else if (m.t === 'deny') { conn.off('data', first); fin(new Error('對方拒絕：' + (m.msg || '識別碼不正確'))); }
        else if (m.t === 'ok') { conn.off('data', first); fin(null, Object.assign({ c: client(conn) }, info)); }
      };
      conn.on('data', first);
      conn.on('error', (e) => fin(new Error(errText(e))));
    });
  }

  /** 接收一個檔案：電腦版邊收邊寫到暫存檔；手機／線上版收成 Blob */
  async function recvFile(c, id, w, token, onProgress) {
    if (!P.desktop) {
      const b = await c.req('file', { id, w }, { onProgress });
      return { blob: b, size: b.size };
    }
    let off = 0, buf = [], bufN = 0, chain = Promise.resolve(), failed = null;
    const flush = () => {
      if (!bufN) return;
      const body = new Blob(buf), at = off;
      off += bufN; buf = []; bufN = 0;
      chain = chain.then(async () => {
        if (failed) return;
        const r = await fetch('/mv-up?k=' + encodeURIComponent(P.key) + '&t=' + token + '&w=' + w + '&off=' + at, { method: 'POST', body, headers: { 'X-Session': P.sid } });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !j.ok) failed = new Error((j && j.error) || '寫入檔案失敗');
      });
    };
    await c.req('file', { id, w }, {
      onProgress,
      onStart: () => { off = 0; },
      onChunk: (d) => { buf.push(d); bufN += d.byteLength != null ? d.byteLength : d.size; if (bufN >= 4 << 20) flush(); },
    });
    flush();
    await chain;
    if (failed) throw failed;
    return { size: off };
  }

  // ================================================================ 畫面
  function bar() {
    const fill = h('div');
    const el = h('div', { class: 'mv-bar' }, fill);
    return { el, set: (f) => { fill.style.width = Math.max(0, Math.min(100, f * 100)).toFixed(1) + '%'; } };
  }

  // 搬移時讓螢幕保持開著（手機螢幕關掉，連線就會中斷）
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      else if (!on && wake) { await wake.release(); wake = null; }
    } catch (e) { /* 不支援就算了 */ }
  }

  const Move = {};
  Move.dialog = function (onChanged) {
    let peer = null, changed = false, closeFn = null;
    const body = h('div', { class: 'mv' });
    const stop = () => { keepAwake(false); if (peer && !peer.destroyed) { try { peer.destroy(); } catch (e) { /* */ } } peer = null; };
    const show = (...kids) => { body.innerHTML = ''; body.append(...kids); };

    function home() {
      stop();
      show(
        h('p', { class: 'hint' }, '以「單元」（彙整主題）為單位，把影片連同封面、字幕、彈幕、筆記搬到另一台裝置上的本系統：Windows、Mac、線上版、iPhone／iPad、Android 都可以互搬。兩台都要連上網路；影片直接在兩台之間傳，不經過雲端。'),
        h('div', { class: 'mv-choose' },
          h('button', { class: 'mv-big', id: 'mvOut', onclick: outPanel }, h('b', {}, '📤 搬出（從這台送出）'), h('small', {}, '勾選單元 → 顯示識別碼，等另一台來接收；搬完可以刪除這台的檔案，空出空間')),
          h('button', { class: 'mv-big', id: 'mvIn', onclick: inPanel }, h('b', {}, '📥 搬入（收到這台）'), h('small', {}, '輸入對方畫面上的識別碼，通過認證後收下影片，存到這台系統的下載位置'))));
    }

    // ---------------- 傳送端
    async function outPanel() {
      if (!P.can('LIB', 1)) return UI.toast('您沒有「學習彙整」的權限', 'err');
      let units = [];
      try { units = await P.get('mv_units'); } catch (e) { return UI.toast(e.message, 'err'); }
      if (!units.length) return UI.toast('學習彙整裡還沒有影片可以搬', 'err');
      const cbs = units.map((u) => Object.assign(h('input', { type: 'checkbox', value: u.id }), { _u: u }));
      const sum = h('div', { class: 'small muted' });
      const sync = () => { const s = cbs.filter((c) => c.checked).map((c) => c._u); sum.textContent = s.length ? '已選 ' + s.length + ' 個單元，共 ' + s.reduce((a, u) => a + u.n, 0) + ' 部、約 ' + F.size(s.reduce((a, u) => a + u.bytes, 0)) : '請勾選要搬的單元'; };
      cbs.forEach((c) => c.addEventListener('change', sync)); sync();
      const modeMove = h('input', { type: 'radio', name: 'mvMode', checked: P.can('LIB', 2), disabled: !P.can('LIB', 2) });
      const modeCopy = h('input', { type: 'radio', name: 'mvMode', checked: !P.can('LIB', 2) });
      const useFixed = h('input', { type: 'checkbox' });
      const fixed = h('input', { id: 'mvFixed', value: localStorage.getItem(FIXED_KEY) || '', placeholder: '至少 6 個字，例如：WU2026', maxlength: 20, disabled: true, style: { width: '200px' } });
      useFixed.addEventListener('change', () => { fixed.disabled = !useFixed.checked; if (useFixed.checked) fixed.focus(); });
      const rnd = h('input', { type: 'radio', name: 'mvCode', checked: true, onchange: () => { useFixed.checked = false; fixed.disabled = true; } });
      useFixed.addEventListener('change', () => { rnd.checked = !useFixed.checked; });
      show(
        h('h3', {}, '📤 搬出：勾選要搬的單元'),
        h('div', { class: 'mv-units' }, units.map((u, i) => h('label', { class: 'mv-unit' }, cbs[i], h('span', { class: 'grow' }, '📁 ' + u.name), h('span', { class: 'small muted' }, u.n + ' 部　' + F.size(u.bytes))))),
        sum,
        h('h3', {}, '搬完之後'),
        h('label', { class: 'chk' }, modeMove, ' 搬移：對方確認收齊後，刪除這台的檔案（空出空間）'),
        h('label', { class: 'chk' }, modeCopy, ' 複製：這台保留一份'),
        h('h3', {}, '識別碼（對方要輸入這組碼，通過認證才能搬）'),
        h('label', { class: 'chk' }, rnd, ' 隨機六碼（每次不同，最安全）'),
        h('div', { class: 'row-flex' }, h('label', { class: 'chk' }, useFixed, ' 固定碼（自己設定，常搬的兩台不用每次對碼）'), fixed),
        h('div', { class: 'mv-acts' }, h('button', { onclick: home }, '← 返回'), h('button', { class: 'primary', id: 'mvStart', onclick: async () => {
          const topics = cbs.filter((c) => c.checked).map((c) => +c.value);
          if (!topics.length) return UI.toast('請勾選要搬的單元', 'err');
          let code;
          if (useFixed.checked) {
            code = norm(fixed.value);
            if (code.length < 6) return UI.toast('固定碼至少要 6 個字', 'err');
            localStorage.setItem(FIXED_KEY, code);
          } else code = randCode(6);
          await waitPanel(topics, code, modeMove.checked ? 'move' : 'copy', useFixed.checked);
        } }, '開始等待')));
    }

    async function waitPanel(topics, code, mode, isFixed) {
      const status = h('div', { class: 'mv-status' }, '準備中…');
      const logBox = h('div', { class: 'mv-log' });
      const total = bar();
      const ui = {
        log: (t) => logBox.prepend(h('div', { class: 'mv-row' }, h('span', { class: 'muted small' }, new Date().toLocaleTimeString('zh-TW', { hour12: false }) + '　'), t)),
        sending: (who, label, size) => {
          const b = bar(); const pct = h('span', { class: 'small' }, '0%');
          const row = h('div', { class: 'mv-row' }, h('div', {}, '📤 ' + label + '　→ ' + who), h('div', { class: 'row-flex' }, b.el, pct));
          logBox.prepend(row);
          return { set: (got) => { b.set(got / (size || 1)); pct.textContent = Math.floor((got / (size || 1)) * 100) + '%'; }, done: () => { b.set(1); pct.textContent = '✅ ' + F.size(size); } };
        },
      };
      show(h('h3', {}, '📤 等待對方來接收'),
        h('div', { class: 'mv-code-wrap' }, h('small', {}, isFixed ? '固定碼' : '隨機六碼'), h('div', { class: 'mv-code', id: 'mvCodeShow' }, code)),
        h('p', { class: 'hint', style: { textAlign: 'center' } }, '在另一台打開「學習彙整 → 🚚 搬移到其他平台 → 📥 搬入」，輸入這組碼。', h('br'),
          mode === 'move' ? '對方每收齊一部，這台就會刪除那一部的檔案。' : '這是複製，這台的檔案會保留。', h('br'), '搬完之前請不要關掉這個視窗，手機請保持螢幕開著。'),
        status, total.el, logBox, h('div', { class: 'mv-acts' }, h('button', { onclick: home }, '■ 停止')));
      let items;
      try { items = await P.api('mv_items', { topics }); } catch (e) { status.textContent = '✖ ' + e.message; return; }
      if (!items.length) { status.textContent = '✖ 選的單元裡沒有找得到檔案的影片'; return; }
      const units = [...new Set(items.map((i) => i.meta.unit || '未分類'))];
      const ctx = { code, mode, items, units, fails: 0, busy: null, freed: 0, done: 0, ui,
        onProgress: () => { total.set(ctx.done / items.length); status.textContent = '搬移中：' + ctx.done + '／' + items.length + ' 部' + (mode === 'move' ? '，已空出 ' + F.size(ctx.freed) : ''); },
        onFinish: () => { changed = true; status.textContent = '✔ 完成：' + ctx.done + '／' + items.length + ' 部' + (mode === 'move' ? '，這台空出 ' + F.size(ctx.freed) : ''); status.classList.add('ok'); },
        stopTooMany: () => { stop(); status.textContent = '⛔ 識別碼連續錯 5 次，已停止等待（請重新開始）'; status.classList.add('bad'); } };
      try { peer = await openPeer(await peerId(code)); } catch (e) { status.textContent = '✖ ' + e.message; status.classList.add('bad'); return; }
      peer.on('connection', (conn) => serve(conn, ctx));
      keepAwake(true);
      status.textContent = '✔ 等待中：' + items.length + ' 部（' + units.join('、') + '）';
    }

    // ---------------- 接收端
    function inPanel() {
      if (!P.can('LIB', 2)) return UI.toast('您的帳號沒有新增學習彙整的權限', 'err');
      const codeInp = h('input', { id: 'mvCodeIn', class: 'mv-code-inp', placeholder: '輸入識別碼', maxlength: 20, autocapitalize: 'characters', autocomplete: 'off' });
      const go = () => { const c = norm(codeInp.value); if (c.length < 6) return UI.toast('識別碼至少 6 個字', 'err'); findPanel(c); };
      codeInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      show(h('h3', {}, '📥 搬入：輸入識別碼'),
        h('p', { class: 'hint' }, '先在要搬出的那台按「📤 搬出」並開始等待，再把它畫面上的識別碼（隨機六碼或固定碼）輸入在這裡。'),
        codeInp, h('div', { class: 'mv-acts' }, h('button', { onclick: home }, '← 返回'), h('button', { class: 'primary', id: 'mvConnect', onclick: go }, '連線並認證')));
      setTimeout(() => codeInp.focus(), 50);
    }

    async function findPanel(code) {
      stop();
      const status = h('div', { class: 'mv-status' }, '🔍 正在連線、認證識別碼…');
      show(h('h3', {}, '📥 搬入'), status, h('div', { class: 'mv-acts' }, h('button', { onclick: inPanel }, '← 重新輸入')));
      let dev, list;
      try {
        peer = await openPeer(null);
        dev = await connect(peer, code);
        list = await dev.c.req('list');
      } catch (e) { status.textContent = '✖ ' + e.message; status.classList.add('bad'); stop(); return; }
      const bytes = list.items.reduce((a, it) => a + it.files.reduce((s, f) => s + (f.size || 0), 0), 0);
      const go = h('button', { class: 'primary', id: 'mvRecv' }, '開始搬入（' + list.items.length + ' 部）');
      show(h('h3', {}, (ICON[list.platform] || '💻') + ' 「' + list.name + '」要搬過來'),
        h('div', { class: 'mv-status ok' }, '🔐 識別碼認證通過'),
        h('div', { class: 'mv-units' }, list.units.map((u) => h('div', { class: 'mv-unit' }, h('span', { class: 'grow' }, '📁 ' + u), h('span', { class: 'small muted' }, list.items.filter((i) => (i.meta.unit || '未分類') === u).length + ' 部')))),
        h('p', {}, '共 ' + list.items.length + ' 部、約 ' + F.size(bytes) + '。' + (list.mode === 'move' ? '這是「搬移」：每部收齊後，對方那台會刪除那一部。' : '這是「複製」：對方那台會保留。')),
        h('p', { class: 'hint' }, '會存到這台系統的下載位置，並建立同名單元。'),
        h('div', { class: 'mv-acts' }, h('button', { onclick: () => { stop(); inPanel(); } }, '取消'), go));
      go.onclick = () => runPanel(dev, list);
    }

    async function runPanel(dev, list) {
      const all = bar(), one = bar();
      const allTxt = h('div', { class: 'mv-status' }, '');
      const oneTxt = h('div', { class: 'small' }, '');
      const rows = list.items.map((it) => { const st = h('span', { class: 'small' }, '⏳ 等待'); return { it, st, el: h('div', { class: 'mv-row row-flex' }, h('span', { class: 'grow' }, (it.meta.unit ? '📁 ' + it.meta.unit + '／' : '') + it.meta.title + (it.meta.part ? ' ' + it.meta.part : '')), st) }; });
      const doneBtn = h('button', { class: 'primary', id: 'mvDone', disabled: true, onclick: () => closeFn && closeFn() }, '完成');
      show(h('h3', {}, '📥 從「' + list.name + '」搬過來'), allTxt, all.el, oneTxt, one.el, h('div', { class: 'mv-log' }, rows.map((r) => r.el)), h('div', { class: 'mv-acts' }, doneBtn));
      let ok = 0, fail = 0, freed = 0;
      keepAwake(true);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], it = r.it;
        allTxt.textContent = '全部進度：第 ' + (i + 1) + '／' + rows.length + ' 部';
        all.set(i / rows.length);
        r.st.textContent = '⬇ 接收中…';
        const token = randCode(12);
        const tot = it.files.reduce((s, f) => s + (f.size || 0), 0) || 1;
        let base = 0;
        const t0 = Date.now();
        try {
          const sizes = {}, blobs = {}, names = {};
          for (const f of it.files) {
            let res;
            try {
              res = await recvFile(dev.c, it.id, f.w, token, (got) => {
                const fr = Math.min(1, (base + got) / tot);
                one.set(fr); all.set((i + fr) / rows.length);
                const sec = (Date.now() - t0) / 1000;
                oneTxt.textContent = it.meta.title + '：' + (W_NAME[f.w] || f.w) + '　' + F.size(base + got) + (sec > 1 ? '　' + F.size((base + got) / sec) + '/秒' : '');
              });
            } catch (e) {
              if (e.remote === 'missing' && f.w !== 'video') continue;     // 選用的檔案（封面、字幕、彈幕）沒有就略過
              throw e;
            }
            base += res.size;
            sizes[f.w] = res.size; names[f.w] = f.name;
            if (res.blob) blobs[f.w] = res.blob;
          }
          if (!sizes.video) throw new Error('沒有收到影片檔');
          if (P.desktop) await P.api('mv_commit', { token, meta: it.meta, sizes, names });
          else await P.api('mv_commit', { meta: it.meta, blobs, names });
          const g = await dev.c.req('got', { id: it.id, sizes });
          freed += g.freed || 0;
          ok++; changed = true;
          r.st.textContent = g.deleted ? '✅ 已搬入（對方已刪除）' : '✅ 已搬入';
        } catch (e) {
          fail++;
          r.st.textContent = '❌ ' + e.message;
          if (P.desktop) P.api('mv_abort', { token }).catch(() => 0);
          if (!dev.c.conn.open) { for (const x of rows.slice(i + 1)) x.st.textContent = '— 未搬（連線中斷）'; break; }
        }
      }
      all.set(1); one.set(1);
      allTxt.textContent = '完成：搬入 ' + ok + ' 部' + (fail ? '，' + fail + ' 部失敗' : '') + (freed ? '；對方空出 ' + F.size(freed) : '');
      allTxt.classList.add(fail ? 'bad' : 'ok');
      oneTxt.textContent = ok ? '搬入的影片已經在「學習彙整」的同名單元裡。' : '';
      try { await dev.c.req('done', { n: ok }); } catch (e) { /* */ }
      doneBtn.disabled = false;
      keepAwake(false);
      UI.toast('已搬入 ' + ok + ' 部' + (fail ? '（' + fail + ' 部失敗）' : ''), fail ? 'err' : 'ok');
    }

    home();
    UI.dialog({ title: '🚚 搬移到其他平台', width: '640px', body, modal: true, buttons: [],
      onOpen: (b, close) => { closeFn = close; },
      onClose: () => { stop(); if (changed && onChanged) onChanged(); } });
  };

  global.Move = Move;
})(window);

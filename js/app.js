/* 主程式：登入（電腦版）、上方分頁、頁面切換、B 站瀏覽視窗送來的網址、版本更新提示。 */
(function (global) {
  'use strict';
  const { $, h } = global.UI;
  const P = global.Platform;

  const App = { pages: {}, cur: null, curName: '' };
  const TABS = [
    ['home', '🏠 首頁', null], ['parse', '🔍 解析下載', 'DL'], ['tasks', '📥 任務中心', 'DL'], ['mybili', '👤 我的 B 站', 'ACC'],
    ['library', '📚 學習彙整', 'LIB'], ['admin', '⚙️ 系統', null],
  ];
  const REPO = 'achir1015/zms-bilibili';

  App.register = (name, page) => { App.pages[name] = page; };

  App.go = async function (name, arg) {
    if (App.cur && App.cur.leave) { try { App.cur.leave(); } catch (e) { /* 離開頁面時的清理錯誤不影響切換 */ } }
    const page = App.pages[name] || App.pages.home;
    App.cur = page; App.curName = name;
    document.body.dataset.page = name;
    global.UI.$$('#tabs button').forEach((b) => { b.classList.toggle('on', b.dataset.p === name); if (b.dataset.p === name) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
    const main = $('#main');
    main.innerHTML = '';
    main.scrollTop = 0;
    try { await page.render(main, arg); } catch (e) { console.error(e); main.append(h('div', { class: 'card err' }, '畫面載入失敗：' + e.message)); }
    if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
  };

  function buildTabs() {
    const nav = $('#tabs');
    nav.innerHTML = '';
    if (!nav._wheel) {
      nav._wheel = true;
      nav.addEventListener('wheel', (e) => { if (nav.scrollWidth > nav.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { nav.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    }
    for (const [p, label, func] of TABS) {
      if (func && !P.can(func, 1)) continue;
      if (!P.desktop && p === 'mybili' && !P.mobileApp) continue;
      nav.append(h('button', { 'data-p': p, onclick: () => App.go(p) }, label, p === 'tasks' ? h('span', { class: 'badge-n hide', id: 'jobBadge' }) : null));
    }
    const u = $('#btnUser');
    if (P.desktop && P.user) {
      u.textContent = '👤 ' + P.user.name;
      u.onclick = () => global.UI.menu(u, [
        { text: '修改密碼', run: changePw },
        { text: '登出', run: () => logout(false) },
        { text: '登出並取消「記住我」', run: () => logout(true) },
      ]);
    } else {
      u.textContent = P.mobileApp ? '📱 手機版' : '🌐 線上版';
      u.onclick = () => App.go('admin');
    }
    const b = $('#btnBrowse');
    if (b) { b.classList.toggle('hide', !P.desktop || !P.can('DL', 1)); b.onclick = () => App.browse(); }
  }

  /** 開 B 站瀏覽視窗（電腦版）：在 B 站上找到影片，按右下角「用資料助秘下載」就會送回來 */
  App.browse = (url) => P.api('native', { what: 'browse', url: url || 'https://www.bilibili.com/' }).catch((e) => global.UI.toast(e.message, 'err'));
  App.fromBrowser = (url) => { global.UI.toast('收到網址，正在解析…', 'ok'); App.go('parse', { text: url, auto: true }); };

  async function changePw() {
    const o = h('input', { type: 'password', placeholder: '舊密碼' }), n = h('input', { type: 'password', placeholder: '新密碼（至少 6 個字）' });
    global.UI.dialog({ title: '修改密碼', body: h('div', { class: 'form' }, o, n), buttons: [{ text: '取消' }, { text: '儲存', cls: 'primary', onclick: async () => {
      try { await P.api('password', { old: o.value, new: n.value }); global.UI.toast('密碼已更新', 'ok'); } catch (e) { global.UI.toast(e.message, 'err'); return false; }
    } }] });
  }
  async function logout(forget) {
    await P.api('logout', { forget }).catch(() => 0);
    P.setSession(''); P.user = null;
    sessionStorage.setItem('bl_noauto', '1');
    location.reload();
  }

  // ---------------------------------------------------------------- 電腦版：等資料庫、建立管理員、登入
  async function waitReady() {
    const msg = $('#splashMsg');
    for (let i = 0; i < 400; i++) {
      try {
        const st = await P.get('state');
        P.state = st;
        if (st.error) { msg.textContent = st.error; return null; }
        if (st.ready) return st;
        msg.textContent = i > 6 ? '第一次使用要建立資料庫，大約 20～30 秒，請稍候…' : '資料庫啟動中…';
      } catch (e) { msg.textContent = e.message; }
      await new Promise((r) => setTimeout(r, 600));
    }
    return null;
  }
  function loginDialog(st) {
    return new Promise((resolve) => {
      const setup = !st.has_users;
      const uid = h('input', { placeholder: '帳號', value: setup ? 'admin' : (st.last_user || '') });
      const name = h('input', { placeholder: '姓名' });
      const pw = h('input', { type: 'password', placeholder: setup ? '密碼（至少 6 個字）' : '密碼' });
      const rem = h('input', { type: 'checkbox', checked: true });
      const err = h('div', { class: 'err-msg' });
      const go = async () => {
        try {
          const r = await P.api(setup ? 'setup' : 'login', { uid: uid.value, name: name.value || uid.value, pw: pw.value, remember: rem.checked });
          P.setSession(r.session); P.user = r.user; sessionStorage.removeItem('bl_noauto'); close(); resolve(r.user);
        } catch (e) { err.textContent = e.message; }
      };
      pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const body = h('div', { class: 'form login' },
        h('div', { class: 'login-logo' }, h('img', { src: 'icons/icon-192.png', alt: '' }), h('div', {}, h('b', {}, '資料助秘bilibili影音下載'), h('small', {}, 'v' + global.BL_VERSION))),
        setup ? h('p', { class: 'hint' }, '第一次使用：請建立系統管理員帳號。之後可以在「系統」新增同事的帳號與權限，或一鍵建立「虛擬範例」練習。') : null,
        uid, setup ? name : null, pw,
        h('label', { class: 'small' }, rem, ' 這台電腦記住我（下次打開不用再輸入密碼）'), err,
        !setup ? h('p', { class: 'hint small' }, '想先試用？請管理員在「系統 → 虛擬範例」建立範例帳號（demo_user／demo123）。') : null);
      const close = global.UI.dialog({ title: setup ? '建立系統管理員' : '登入', body, modal: true, width: '440px', buttons: [{ text: setup ? '建立並登入' : '登入', cls: 'primary', onclick: () => { go(); return false; } }] });
      setTimeout(() => (setup || uid.value ? pw : uid).focus(), 60);
    });
  }

  global.__zmsBack = function () {
    if (global.Guide && global.Guide.running && global.Guide.running()) { global.Guide.stop(); return true; }
    const dl = document.querySelectorAll('.dlg-back');
    if (dl.length) { const x = dl[dl.length - 1].querySelector('.dlg-x'); if (x) { x.click(); return true; } return false; }
    if (App.curName && App.curName !== 'home') { App.go('home'); return true; }
    return false;
  };
  global.__zmsPause = function () { if (global.Guide) global.Guide.stop(); };

  App.start = async function () {
    document.title = '資料助秘bilibili影音下載';
    if (P.desktop) {
      const st = await waitReady();
      if (!st) return;
      if (st.user && P.sid) P.user = st.user;
      else {
        let ok = false;
        if (st.remember_user && !sessionStorage.getItem('bl_noauto')) {
          try { const r = await P.api('login_auto'); P.setSession(r.session); P.user = r.user; ok = true; } catch (e) { /* 改用輸入密碼 */ }
        }
        if (!ok) await loginDialog(st);
      }
      P.state = await P.get('state');
      P.onLoggedOut = () => { global.UI.toast('登入已過期，請重新登入', 'err'); setTimeout(() => location.reload(), 1500); };
    } else {
      global.LocalCore.start();
    }
    if (!P.desktop && 'serviceWorker' in navigator && !P.mobileApp && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => 0);
    }
    $('#splash').remove();
    buildTabs();
    const first = (location.hash.slice(1) || 'home').split('/')[0];
    await App.go(App.pages[first] ? first : 'home');
    window.addEventListener('hashchange', () => {          // 網址列直接改 #頁面、上一頁
      const n = (location.hash.slice(1) || 'home').split('/')[0];
      if (n !== App.curName && App.pages[n]) App.go(n);
    });
    setInterval(updateBadge, 2000);
    setTimeout(App.checkUpdate, 3000);
    setTimeout(() => global.Guide && global.Guide.autoStart(), 1200);
    // 直接貼上（Ctrl＋V）B 站網址：不在輸入框裡時，自動送到解析畫面
    document.addEventListener('paste', (e) => {
      const t = e.target;
      if (!P.online || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) return;
      const s = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (/bilibili\.com|b23\.tv|BV[0-9A-Za-z]{10}|^demo:/i.test(s)) { e.preventDefault(); App.go('parse', { text: s.trim(), auto: true }); }
    });
  };

  async function updateBadge() {
    const b = $('#jobBadge');
    if (!b || (P.desktop && !P.user)) return;
    try {
      const s = await P.get('stats');
      b.textContent = s.active;
      b.classList.toggle('hide', !s.active);
    } catch (e) { /* 略過 */ }
  }

  /** 版本更新：電腦版問程式核心（GitHub Releases）；線上版比對 version.json；手機 App 查 Release 檔案 */
  App.checkUpdate = async function (manual) {
    try {
      let info = null;
      if (P.desktop) {
        const r = await P.get('update_check');
        if (!r.latest && r.info) info = { version: r.info.version, notes: r.info.notes, install: P.can('SYS', 2) && !!r.info.name, page: r.info.page };
        else if (manual) global.UI.toast(r.note || '已經是最新版（' + r.current + '）', 'ok');
      } else if (P.mobileApp) {
        const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest').then((x) => x.json());
        const v = (r.tag_name || '').replace(/^v/, '');
        const want = P.ios ? 'ZMSBilibili-ios.ipa' : '-android.apk';
        if (v && newer(v, global.BL_VERSION) && (r.assets || []).some((a) => a.name.includes(want))) info = { version: v, notes: r.body || '', page: P.ios ? 'https://achir1015.github.io/zms-bilibili/ios/' : r.html_url };
        else if (manual) global.UI.toast('已經是最新版（' + global.BL_VERSION + '）', 'ok');
      } else {
        const r = await fetch('version.json', { cache: 'no-store' }).then((x) => x.json());
        if (newer(r.version, global.BL_VERSION)) info = { version: r.version, notes: '線上版重新整理就會更新', reload: true };
        else if (manual) global.UI.toast('已經是最新版（' + global.BL_VERSION + '）', 'ok');
      }
      if (info) showUpdate(info);
    } catch (e) { if (manual) global.UI.toast('無法檢查更新：' + e.message, 'err'); }
  };
  function newer(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return false;
  }
  function showUpdate(info) {
    const btns = [{ text: '稍後' }];
    if (info.reload) btns.push({ text: '立即更新', cls: 'primary', onclick: () => location.reload(true) });
    else if (info.install) btns.push({ text: '下載並安裝', cls: 'primary', onclick: async () => {
      global.UI.toast('下載中，完成後會自動關閉並安裝新版（下載中的任務下次會接著下載）…', 'ok');
      try { await P.api('update_install'); } catch (e) { global.UI.toast(e.message, 'err'); }
    } });
    else if (info.page) btns.push({ text: '前往下載', cls: 'primary', onclick: () => P.openUrl(info.page) });
    global.UI.dialog({ title: '🎉 有新版本 ' + info.version, body: h('div', {}, h('p', {}, '目前版本 ' + global.BL_VERSION + '，可以更新到 ' + info.version + '。'), h('pre', { class: 'notes' }, (info.notes || '').slice(0, 1500))), buttons: btns });
  }

  global.App = App;
})(window);

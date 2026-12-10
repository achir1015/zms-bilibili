/* 我的 B 站：QR Code 掃碼登入／貼 Cookie 登入；帳號清單；收藏夾、稍後再看、觀看紀錄、追番追劇一鍵送去解析下載。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;

  const Page = {
    async render(main) {
      this.main = main;
      const accs = await P.get('accounts').catch((e) => { UI.toast(e.message, 'err'); return []; });
      const list = h('div', { id: 'accList' });
      if (!P.desktop) return this.renderApp(main, accs, list);
      main.append(h('div', { class: 'card', id: 'accCard' }, h('h2', {}, '👤 B 站帳號'),
        h('p', { class: 'hint' }, '登入後可以下載您帳號有權觀看的畫質（例如 1080P 以上、大會員畫質、已購買的課程、已充電的影片），也能直接瀏覽自己的收藏夾。登入資料（Cookie）加密存在這台電腦，不會傳到 B 站以外的地方。'),
        h('div', { class: 'acts' },
          h('button', { class: 'pink', id: 'accQr', onclick: () => this.qr(false) }, '📱 掃 QR Code 登入'),
          P.can('ACC', 2) ? h('button', { onclick: () => this.qr(true) }, '🏢 登入全公司共用帳號') : null,
          h('button', { onclick: () => this.cookie() }, '🍪 貼上 Cookie 登入')),
        list));
      if (!accs.length) list.append(h('p', { class: 'muted' }, '目前沒有登入任何 B 站帳號（未登入也能下載，最高 480P～1080P）。'));
      for (const a of accs) {
        list.append(h('div', { class: 'acc' },
          h('img', { src: a.face || 'icons/icon-192.png', referrerpolicy: 'no-referrer', alt: '' }),
          h('div', { class: 't' }, h('b', {}, a.uname), ' ', a.shared ? h('span', { class: 'pill vio' }, '全公司共用') : h('span', { class: 'pill' }, '我的'), ' ',
            h('span', { class: 'pill ' + (a.status === 'ok' ? 'ok' : 'bad') }, a.status === 'ok' ? a.vip : '已失效，請重新登入'), a.demo ? h('span', { class: 'pill' }, '範例') : null,
            h('div', { class: 'small muted' }, 'UID ' + a.mid + '　登入於 ' + a.created_at + (a.last_check ? '　最近檢查 ' + a.last_check : ''))),
          h('button', { class: 'small', onclick: async () => { try { const r = await P.api('account_check', { id: a.id }); UI.toast(r.ok ? '登入仍然有效：' + r.me.uname + '（' + r.me.vip + '）' : '已失效，請重新登入', r.ok ? 'ok' : 'err'); this.rerender(); } catch (e) { UI.toast(e.message, 'err'); } } }, '檢查'),
          (a.mine || P.can('ACC', 2)) ? h('button', { class: 'small danger', onclick: async () => { if (!(await UI.confirm('移除帳號「' + a.uname + '」的登入資料？（不會登出您手機上的 B 站）', '移除'))) return; await P.api('account_delete', { id: a.id }); this.rerender(); } }, '移除') : null));
      }
      const ok = accs.filter((a) => a.status === 'ok');
      if (ok.length) await this.lists(ok);
    },
    rerender() { global.App.go('mybili'); },

    /** 手機 App：用 B 站官方登入網頁登入（簡訊或密碼），Cookie 存在 App 裡 */
    async renderApp(main, accs, list) {
      const a = accs[0];
      main.append(h('div', { class: 'card', id: 'accCard' }, h('h2', {}, '👤 B 站帳號'),
        h('p', { class: 'hint' }, '登入後可以下載 1080P、已購買的課程、已充電的影片，也能直接瀏覽自己的收藏夾。登入資料只存在這支手機的 App 裡。'),
        a ? h('div', { class: 'acc' }, h('img', { src: a.face || 'icons/icon-192.png', referrerpolicy: 'no-referrer', alt: '' }),
          h('div', { class: 't' }, h('b', {}, a.uname), ' ', h('span', { class: 'pill ok' }, a.vip), h('div', { class: 'small muted' }, 'UID ' + a.mid)),
          h('button', { class: 'small danger', onclick: async () => { if (!(await UI.confirm('登出這個 App 裡的 B 站帳號？（不會登出您 B 站 App 的帳號）', '登出'))) return; await P.api('account_delete'); this.rerender(); } }, '登出'))
          : h('p', { class: 'muted' }, '目前沒有登入（未登入也能下載，最高 480P～1080P）。'),
        h('div', { class: 'acts' },
          h('button', { class: 'pink', id: 'accQr', onclick: async () => {
            try { await P.api('login_web'); } catch (e) { UI.toast(e.message, 'err'); return; }
            UI.toast('登入完成後關閉登入畫面，會自動檢查', 'ok');
          } }, a ? '🔄 重新登入' : '🔑 登入 B 站'),
          h('button', { onclick: async () => { try { const r = await P.api('account_check'); UI.toast(r.ok ? '已登入：' + r.me.uname : '尚未登入', r.ok ? 'ok' : 'err'); this.rerender(); } catch (e) { UI.toast(e.message, 'err'); } } }, '檢查登入'),
          h('button', { onclick: () => this.cookie() }, '🍪 貼上 Cookie'))));
      if (!this._hook) { this._hook = true; global.__zmsLoginDone = () => { if (global.App.curName === 'mybili') P.api('account_check').then(() => this.rerender()).catch(() => this.rerender()); }; }
      if (a) await this.lists([a]);
    },

    async lists(accs) {
      const pick = h('select', { id: 'myAcc' }, accs.map((a) => h('option', { value: a.id }, a.uname)));
      const box = h('div', { id: 'myLists' });
      const card = h('div', { class: 'card', id: 'myCard' }, h('div', { class: 'row-flex' }, h('h2', { style: { margin: 0 } }, '📂 我的清單'), h('span', { class: 'grow' }), accs.length > 1 ? h('label', { class: 'small' }, '帳號 ', pick) : null), box);
      this.main.append(card);
      const load = async () => {
        box.innerHTML = '';
        box.append(h('div', { class: 'row-flex' }, h('div', { class: 'spin' }), '讀取中…'));
        try {
          const d = await P.api('my_lists', { account_id: +pick.value });
          box.innerHTML = '';
          const go = (text) => global.App.go('parse', { text, auto: true });
          const btn = (title, sub, text) => h('button', { onclick: () => go(text) }, h('b', {}, title), h('small', {}, sub));
          box.append(h('h3', {}, '快速清單'), h('div', { class: 'list-btns' },
            btn('🕒 稍後再看', '加到稍後再看的影片', '稍後再看'), btn('📜 觀看紀錄', '最近看過的 30 部', 'history'),
            btn('📺 我的投稿', 'UID ' + d.account.mid, 'https://space.bilibili.com/' + d.account.mid)));
          box.append(h('h3', {}, '⭐ 收藏夾（' + d.favs.length + '）'), d.favs_error ? h('p', { class: 'err-msg' }, d.favs_error) : null,
            h('div', { class: 'list-btns' }, d.favs.map((f) => btn(f.title, f.count + ' 部', 'ml' + f.id))));
          box.append(h('h3', {}, '🎬 追番追劇（' + d.follows.length + '）'), d.follows_error ? h('p', { class: 'muted small' }, d.follows_error) : null,
            h('div', { class: 'list-btns' }, d.follows.map((f) => btn(f.title, f.progress || '', f.url))));
          if (!d.follows.length && !d.follows_error) box.append(h('p', { class: 'muted small' }, '沒有追番追劇（或設成隱私）。'));
        } catch (e) { box.innerHTML = ''; box.append(h('p', { class: 'err-msg' }, e.message)); }
      };
      pick.onchange = load;
      await load();
    },

    async qr(shared) {
      let stop = false;
      const img = h('img', { alt: 'QR Code' });
      const msg = h('p', { class: 'hint', id: 'qrMsg' }, '產生 QR Code 中…');
      const close = UI.dialog({ title: shared ? '登入全公司共用的 B 站帳號' : '掃 QR Code 登入 B 站', width: '420px',
        body: h('div', { class: 'qrbox' }, img, msg, h('p', { class: 'small muted' }, '打開手機「嗶哩嗶哩」App → 右上角掃一掃 → 掃描上面的 QR Code → 在手機按「確認登入」。')),
        buttons: [{ text: '重新產生', onclick: () => { start(); return false; } }, { text: '關閉' }], onClose: () => { stop = true; } });
      const start = async () => {
        try {
          const r = await P.api('qr_new', { shared });
          img.src = r.img;
          msg.textContent = '請用手機 B 站 App 掃描（QR Code 約 3 分鐘內有效）';
          const key = r.key;
          this.qrKey = key;
          while (!stop && this.qrKey === key) {
            await new Promise((res) => setTimeout(res, 1500));
            if (stop || this.qrKey !== key) return;
            const p = await P.api('qr_poll', { key });
            msg.textContent = p.msg;
            if (p.status === 'ok') { UI.toast(p.msg, 'ok'); close(); this.rerender(); return; }
            if (p.status === 'expired') return;
          }
        } catch (e) { msg.textContent = e.message; }
      };
      start();
    },

    cookie() {
      const ta = h('textarea', { rows: 5, style: { width: '100%' }, placeholder: 'SESSDATA=…; bili_jct=…; DedeUserID=…' });
      const sh = h('input', { type: 'checkbox' });
      UI.dialog({ title: '貼上 Cookie 登入', width: '560px',
        body: h('div', { class: 'form' }, h('p', { class: 'hint small' }, '進階用法：在電腦瀏覽器登入 bilibili.com 後，按 F12 → Application（應用程式）→ Cookies，複製 SESSDATA、bili_jct、DedeUserID 等值，貼在下面。一般建議直接用「掃 QR Code 登入」比較簡單。'), ta,
          P.can('ACC', 2) ? h('label', { class: 'chk' }, sh, ' 設成全公司共用') : null),
        buttons: [{ text: '取消' }, { text: '登入', cls: 'primary', onclick: async () => {
          try { const r = await P.api('account_cookie', { cookie: ta.value, shared: sh.checked }); UI.toast('登入成功：' + r.uname + '（' + r.vip + '）', 'ok'); this.rerender(); } catch (e) { UI.toast(e.message, 'err'); return false; }
        } }] });
    },
  };

  global.App.register('mybili', Page);
})(window);

/* 系統：關於與更新、下載設定、虛擬範例、使用者與權限、公司與備份、操作紀錄。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;

  const Page = {
    async render(main, arg) {
      this.main = main;
      const tabs = [['about', '關於與更新']];
      if (P.can('DL', 1)) tabs.push(['download', '下載設定']);
      if (P.can('SYS', 2)) tabs.push(['demo', '虛擬範例']);
      if (!P.desktop) tabs.push(['company', '備份與還原']);
      if (P.desktop && P.can('SYS', 1)) tabs.push(['users', '使用者與權限'], ['company', '公司與備份'], ['audit', '操作紀錄']);
      this.bar = h('div', { class: 'subtabs' }, tabs.map(([k, t]) => h('button', { 'data-s': k, onclick: () => this.show(k) }, t)));
      this.body = h('div');
      main.append(this.bar, this.body);
      this.show(tabs.some((t) => t[0] === arg) ? arg : 'about');
    },
    show(k) {
      UI.$$('button', this.bar).forEach((b) => b.classList.toggle('on', b.dataset.s === k));
      this.body.innerHTML = '';
      this[k]();
    },
    card(title, ...kids) { const c = h('div', { class: 'card' }, h('h2', {}, title), ...kids); this.body.append(c); return c; },

    about() {
      this.card('資料助秘bilibili影音下載',
        h('div', { class: 'about' }, h('img', { src: 'icons/icon-192.png', alt: '' }), h('div', {},
          h('p', {}, '版本 ', h('b', {}, global.BL_VERSION), '　', P.desktop ? '電腦版（內建 MariaDB 資料庫）' : P.mobileApp ? '手機版' : '線上版'),
          h('p', {}, '開發：吳玉柱 先生 與 Claude AI Opus 5.5'),
          h('p', { class: 'muted small' }, '功能設計參考開源專案 lanyeeee/bilibili-video-downloader（MIT），以 Python 重新撰寫。影音合併使用 FFmpeg（LGPL）；簡繁轉換使用 OpenCC（Apache-2.0）。教學語音以 IndexTTS 依真人聲音樣本產生。'),
          h('p', { class: 'muted small' }, '本工具供個人學習、研究與資料彙整使用。請只下載您有權觀看的內容，尊重創作者著作權，不要重新上傳或散布；不支援破解 DRM 加密內容。'))),
        h('div', { class: 'acts' },
          h('button', { class: 'primary', onclick: () => global.App.checkUpdate(true) }, '🔄 檢查更新'),
          P.desktop ? h('button', { onclick: async () => { try { await P.api('shortcut'); UI.toast('已在桌面建立捷徑', 'ok'); } catch (e) { UI.toast(e.message, 'err'); } } }, '🖥 建立桌面捷徑') : null,
          h('button', { onclick: () => { Object.keys(localStorage).filter((k) => k.startsWith('bl.guideSeen')).forEach((k) => localStorage.removeItem(k)); if (global.Guide) global.Guide.menu(); } }, '🔊 播放語音教學'),
          !P.desktop ? h('button', { onclick: () => P.openUrl('https://github.com/achir1015/zms-bilibili/releases/latest') }, '⬇ 下載電腦版') : null));
    },

    async download() {
      const c = await P.get('company');
      const o = c.options;
      const ro = !P.can('SYS', 2);
      const out = h('input', { value: c.out_dir, placeholder: c.default_out, disabled: ro });
      const nd = h('input', { value: o.naming_dir, disabled: ro });
      const nf = h('input', { value: o.naming_file, disabled: ro });
      const pv = h('code', {});
      const preview = async () => { try { const r = await P.api('naming_preview', { dir: nd.value, file: nf.value }); pv.textContent = r.path; } catch (e) { pv.textContent = e.message; } };
      nd.oninput = preview; nf.oninput = preview;
      preview();
      const num = (v, min, max) => h('input', { type: 'number', min, max, value: v, style: { width: '100px' }, disabled: ro });
      const conc = num(o.concurrent, 1, 6), chunks = num(o.chunks, 1, 16), lim = num(o.speed_limit_kb, 0, 1000000);
      const sel = (list, v) => h('select', { disabled: ro }, list.map(([k, t]) => h('option', { value: k, selected: String(k) === String(v) }, t)));
      const q = sel([[127, '8K 超高清'], [126, '杜比視界'], [125, 'HDR 真彩'], [120, '4K 超清'], [116, '1080P 60 幀'], [112, '1080P 高碼率'], [80, '1080P'], [64, '720P'], [32, '480P'], [16, '360P']], o.quality);
      const codec = sel([['avc', 'AVC／H.264（相容性最好）'], ['hevc', 'HEVC／H.265（檔案較小）'], ['av1', 'AV1（最省空間）']], o.codec);
      const audio = sel([['best', '最好（含杜比／無損）'], ['192k', '192K'], ['132k', '132K'], ['64k', '64K']], o.audio);
      const dm = sel([['ass', '轉成 ASS 字幕'], ['both', 'ASS＋原始 XML'], ['xml', '原始 XML'], ['none', '不下載']], o.danmaku);
      const ck = (v) => h('input', { type: 'checkbox', checked: !!v, disabled: ro });
      const sub = ck(o.subtitle), cover = ck(o.cover), nfo = ck(o.nfo), chap = ck(o.chapters), lib = ck(o.add_library), ao = ck(o.audio_only);
      this.card(P.desktop ? '下載設定（全公司共用）' : '下載設定', ro ? h('p', { class: 'hint' }, '只有系統管理員可以修改；解析影片時仍可以每次自己選畫質與選項。') : null,
        h('div', { class: 'form stack' },
          !P.desktop ? h('p', { class: 'hint' }, '存到：' + c.default_out) : h('label', {}, '下載資料夾', h('div', { class: 'row-flex' }, out,
            ro ? null : h('button', { class: 'small', onclick: async () => { const d = await P.pickFolder(out.value || c.default_out); if (d) out.value = d; } }, '選擇…'),
            h('button', { class: 'small', onclick: () => P.api('native', { what: 'open_path', path: out.value || c.default_out }).catch((e) => UI.toast(e.message, 'err')) }, '打開'))),
          h('label', {}, '資料夾命名規則（用 / 分層）', nd),
          h('label', {}, '檔名命名規則', nf),
          h('div', { class: 'hint small' }, '預覽：', pv),
          h('details', {}, h('summary', { class: 'small' }, '可以用的欄位'),
            h('table', { class: 'grid small' }, c.fields.map(([k, t]) => h('tr', {}, h('td', { class: 'mono' }, '{' + k + '}'), h('td', {}, t))))),
          h('div', { class: 'opt-grid' },
            h('label', {}, '同時下載幾部', conc), P.desktop ? h('label', {}, '每個檔案分幾段同時下載', chunks) : null, P.desktop ? h('label', {}, '總限速 KB/s（0＝不限）', lim) : null,
            h('label', {}, '預設畫質', q), P.desktop ? h('label', {}, '預設編碼', codec) : null, P.desktop ? h('label', {}, '預設音質', audio) : null, h('label', {}, '彈幕', dm)),
          h('div', { class: 'opt-grid' },
            h('label', { class: 'chk' }, sub, 'CC 字幕（轉 SRT）'), h('label', { class: 'chk' }, cover, '封面'), P.desktop ? h('label', { class: 'chk' }, chap, '章節') : null,
            P.desktop ? h('label', { class: 'chk' }, nfo, 'NFO 刮削資料') : null, P.desktop ? h('label', { class: 'chk' }, ao, '只下載音訊') : null, h('label', { class: 'chk' }, lib, '完成後加入學習彙整'))),
        h('p', { class: 'hint small' }, '沒登入 B 站最高 480P；登入後 1080P；大會員才有 4K／8K／杜比／Hi-Res 無損。選的畫質沒有時，會自動用最接近的。'),
        ro ? null : h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: async () => {
          try {
            await P.api('company', { options: Object.assign({}, o, {
              naming_dir: nd.value.trim() || '{up}/{title}', naming_file: nf.value.trim() || '{title}{p_suffix}', concurrent: +conc.value || 2, chunks: +chunks.value || 4,
              speed_limit_kb: +lim.value || 0, quality: +q.value, codec: codec.value, audio: audio.value, danmaku: dm.value, subtitle: sub.checked, cover: cover.checked,
              nfo: nfo.checked, chapters: chap.checked, audio_only: ao.checked, add_library: lib.checked }), out_dir: out.value.trim() });
            UI.toast('已儲存', 'ok');
          } catch (e) { UI.toast(e.message, 'err'); }
        } }, '儲存')));
    },

    demo() {
      const out = h('div', { class: 'hint' });
      this.card('虛擬範例（練習與測試用，不需要網路）',
        h('p', {}, P.desktop ? '「虛擬 B 站」是在這台電腦產生的練習影片。解析、選畫質、下載、暫停、續傳、合併、字幕、彈幕、章節、學習彙整，都和真的 B 站一樣操作：' : '「虛擬 B 站」是內建的練習影片。解析、下載、暫停、繼續、字幕、彈幕、學習彙整，都和真的 B 站一樣操作：'),
        h('ul', {},
          h('li', {}, h('code', {}, 'demo:BVdemo01'), '　3 P 課程「Python 入門三分鐘」（練習分 P 下載）'),
          h('li', {}, h('code', {}, 'demo:BVdemo02'), '　單集影片「台灣夜市小吃巡禮」（練習彈幕轉字幕）'),
          h('li', {}, h('code', {}, 'demo:BVdemo03'), '　講座「Excel 樞紐分析」（含章節標記）'),
          h('li', {}, h('code', {}, 'demo:list'), '　虛擬收藏夾（練習整個清單一次下載）'),
          P.desktop ? h('li', {}, '範例帳號：demo_user（一般使用者）、demo_student（學員，只能看學習彙整），密碼都是 ', h('code', {}, 'demo123')) : null,
          h('li', {}, '範例學習主題：程式學習、生活旅遊、Office 技巧')),
        h('div', { class: 'acts' },
          h('button', { class: 'primary', onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true; out.textContent = '建立中（第一次要產生練習影片，大約 20 秒）…';
            try { const r = await P.api('demo_make'); out.textContent = '✅ 已建立' + (r.users.length ? '範例帳號 ' + r.users.join('、') + '（密碼 ' + r.password + '）、' : ' ') + r.topics + ' 個學習主題，並加入 ' + r.tasks + ' 個下載任務。到「任務中心」看下載過程，完成後到「學習彙整」觀看。'; global.App.updateBadge && global.App.updateBadge(); }
            catch (er) { out.textContent = ''; UI.toast(er.message, 'err'); }
            b.disabled = false;
          } }, '建立虛擬範例'),
          h('button', { onclick: () => global.App.go('parse', { text: 'demo:list', auto: true }) }, '🔍 解析虛擬收藏夾'),
          h('button', { onclick: async () => {
            if (!(await UI.confirm('清除虛擬範例的帳號、主題、任務、學習彙整紀錄，以及下載到「資料助秘教室」資料夾的練習影片？（真正的資料不會被刪）', '清除'))) return;
            try { const r = await P.api('demo_clear'); out.textContent = '已清除 ' + r.rows + ' 筆範例資料、' + r.files + ' 個練習檔案。'; } catch (e) { UI.toast(e.message, 'err'); }
          } }, '清除虛擬範例')),
        out);
    },

    async users() {
      const st = P.state || {};
      const list = h('div');
      this.card('使用者與權限', h('div', { class: 'acts' }, P.can('SYS', 2) ? h('button', { class: 'primary', onclick: () => this.editUser({ is_new: true, role: '一般使用者', perms: st.roles['一般使用者'], active: 1 }) }, '＋ 新增使用者') : null), list);
      const rows = await P.get('users');
      list.append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'grid' }, h('tr', {}, ['帳號', '姓名', '角色', '部門', '狀態', '最近登入', ''].map((t) => h('th', {}, t))),
        rows.map((u) => h('tr', { class: u.demo ? 'demo' : '' }, h('td', {}, u.uid), h('td', {}, u.name + (u.demo ? '（範例）' : '')), h('td', {}, u.is_admin ? '系統管理員' : u.role), h('td', {}, u.dept),
          h('td', {}, u.active ? '啟用' : '停用'), h('td', {}, u.last_login), h('td', {}, P.can('SYS', 2) ? h('button', { class: 'small', onclick: () => this.editUser(u) }, '修改') : null))))));
    },
    editUser(u) {
      const st = P.state;
      const uid = h('input', { value: u.uid || '', placeholder: '帳號', disabled: !u.is_new });
      const name = h('input', { value: u.name || '', placeholder: '姓名' });
      const dept = h('input', { value: u.dept || '', placeholder: '部門' });
      const pw = h('input', { type: 'password', placeholder: u.is_new ? '密碼（至少 6 個字）' : '新密碼（不改請留白）' });
      const role = h('select', {}, Object.keys(st.roles).map((r) => h('option', { selected: r === (u.is_admin ? '系統管理員' : u.role) }, r)));
      const active = h('input', { type: 'checkbox', checked: u.active !== 0 });
      const perms = Object.assign({}, u.perms || st.roles[role.value]);
      const grid = h('table', { class: 'grid small' });
      const drawPerms = () => {
        grid.innerHTML = '';
        grid.append(h('tr', {}, h('th', {}, '功能'), ['無', '使用', '維護'].map((t) => h('th', {}, t))), st.funcs.map((f) => h('tr', { title: f.desc }, h('td', {}, f.name, h('div', { class: 'muted small' }, f.desc)),
          [0, 1, 2].map((l) => h('td', {}, h('input', { type: 'radio', name: 'p_' + f.id, checked: Number(perms[f.id] || 0) === l, onchange: () => { perms[f.id] = l; } }))))));
      };
      role.onchange = () => { Object.assign(perms, st.roles[role.value]); drawPerms(); };
      drawPerms();
      UI.dialog({ title: u.is_new ? '新增使用者' : '修改使用者', width: '640px', body: h('div', { class: 'form' }, uid, name, dept, pw, h('label', {}, '角色範本 ', role), h('label', { class: 'chk' }, active, '啟用'), grid),
        buttons: [!u.is_new ? { text: '刪除', onclick: async () => { if (!(await UI.confirm('刪除帳號 ' + u.uid + '？', '刪除'))) return false; try { await P.api('user_delete', { uid: u.uid }); this.show('users'); } catch (e) { UI.toast(e.message, 'err'); return false; } } } : null,
          { text: '取消' }, { text: '儲存', cls: 'primary', onclick: async () => {
            try { await P.api('user_save', { uid: uid.value, name: name.value, dept: dept.value, pw: pw.value, role: role.value, is_admin: role.value === '系統管理員', active: active.checked ? 1 : 0, perms, is_new: !!u.is_new }); UI.toast('已儲存', 'ok'); this.show('users'); }
            catch (e) { UI.toast(e.message, 'err'); return false; }
          } }].filter(Boolean) });
    },

    async company() {
      if (!P.desktop) return this.localBackup();
      const c = await P.get('company');
      const name = h('input', { value: c.name, placeholder: '公司名稱' });
      this.card('公司設定', h('div', { class: 'form' }, h('label', {}, '公司名稱 ', name)),
        h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: async () => { try { await P.api('company', { name: name.value }); P.state.company = { name: name.value }; UI.toast('已儲存', 'ok'); } catch (e) { UI.toast(e.message, 'err'); } } }, '儲存')));
      this.card('備份與還原', h('p', {}, '備份會把帳號、權限、下載任務、學習彙整（筆記、標籤、主題、字幕全文）存成一個 .sql.gz 檔，放在「文件\\資料助秘bilibili下載」。影片檔本身請另外備份下載資料夾。B 站登入資料是加密的，換電腦後請重新掃碼登入。'),
        h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: async () => { try { const r = await P.api('backup'); UI.toast('已備份：' + r.paths[0], 'ok'); } catch (e) { UI.toast(e.message, 'err'); } } }, '💾 立即備份'),
          h('button', { onclick: async () => {
            const paths = await P.pickFiles('backup', false);
            if (!paths || !paths[0]) return;
            if (!(await UI.confirm('還原會用備份檔的內容取代目前的資料，確定嗎？', '還原'))) return;
            try { await P.api('restore', { path: paths[0] }); UI.toast('還原完成，請重新登入', 'ok'); setTimeout(() => location.reload(), 1500); } catch (e) { UI.toast(e.message, 'err'); }
          } }, '♻ 從備份還原')));
    },

    localBackup() {
      this.card('備份與還原', h('p', {}, '備份會把下載任務、學習彙整（筆記、標籤、主題、字幕全文）與設定存成一個 .json 檔。影片檔本身不在備份裡。換手機或清除瀏覽器資料前，請先備份。'),
        h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: async () => { try { const r = await P.api('backup'); UI.toast('已備份：' + r.paths[0], 'ok'); } catch (e) { UI.toast(e.message, 'err'); } } }, '💾 立即備份'),
          h('button', { onclick: () => {
            const inp = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
            inp.onchange = async () => {
              const f = inp.files[0]; inp.remove();
              if (!f || !(await UI.confirm('還原會用備份檔的內容取代目前的資料，確定嗎？', '還原'))) return;
              try { await P.api('restore', { file: f }); UI.toast('還原完成', 'ok'); setTimeout(() => location.reload(), 1200); } catch (e) { UI.toast(e.message, 'err'); }
            };
            document.body.append(inp); inp.click();
          } }, '♻ 從備份還原')));
    },

    async audit() {
      const rows = await P.get('audit');
      this.card('操作紀錄（最近 400 筆）', h('div', { class: 'tbl-wrap' }, h('table', { class: 'grid' }, h('tr', {}, ['時間', '帳號', '動作', '對象', '內容'].map((t) => h('th', {}, t))),
        rows.map((r) => h('tr', {}, h('td', {}, r.at), h('td', {}, r.uid), h('td', {}, r.action), h('td', {}, r.target), h('td', { class: 'small' }, (r.detail || '').slice(0, 120)))))));
    },
  };
  global.App.register('admin', Page);
})(window);

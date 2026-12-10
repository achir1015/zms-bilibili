/* 學習彙整：下載完成的影片依主題整理；搜尋標題、筆記、字幕全文；程式內播放（點字幕跳到那一句）；寫筆記、評分、標籤；匯出 Markdown。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;
  const F = global.F;

  const Page = {
    async render(main, arg) {
      this.main = main;
      this.topic = (arg && arg.topic) || 'all';
      this.q = '';
      this.tag = '';
      this.side = h('div', { class: 'card topics', id: 'libTopics' });
      this.qInput = h('input', { id: 'libSearch', placeholder: '搜尋標題、UP 主、標籤、筆記、字幕內容…', style: { flex: 1 } });
      this.qInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { this.q = this.qInput.value.trim(); this.load(); } });
      this.inSub = h('input', { type: 'checkbox', checked: true });
      this.tagSel = h('select', { id: 'libTag', onchange: () => { this.tag = this.tagSel.value; this.load(); } });
      this.grid = h('div', { class: 'cards', id: 'libCards' });
      this.info = h('span', { class: 'small muted' });
      main.append(h('div', { class: 'lib' }, this.side,
        h('div', {},
          h('div', { class: 'card', id: 'libBar' },
            h('div', { class: 'row-flex' }, this.qInput, h('button', { class: 'pink', onclick: () => { this.q = this.qInput.value.trim(); this.load(); } }, '🔍 搜尋'),
              h('label', { class: 'small' }, this.inSub, ' 也搜尋字幕全文'), h('label', { class: 'small' }, '標籤 ', this.tagSel)),
            h('div', { class: 'row-flex', style: { marginTop: '8px' } }, this.info, h('span', { class: 'grow' }),
              !P.desktop ? h('button', { class: 'small', id: 'libImport', onclick: () => this.importFiles() }, '📥 匯入自己的影片＋字幕') : null,
              h('button', { class: 'small pink', id: 'libMove', onclick: () => global.Move.dialog(() => { this.loadSide(); this.load(); }) }, '🚚 搬移到其他平台'),
              h('button', { class: 'small', id: 'libExport', onclick: () => this.export() }, '📝 匯出 Markdown 學習清單'))),
          this.grid)));
      await this.loadSide();
      await this.load();
    },

    async loadSide() {
      const [topics, tags] = await Promise.all([P.get('topics'), P.get('lib_tags')]);
      this.topics = topics;
      this.side.innerHTML = '';
      const b = (id, name, n) => h('button', { class: String(this.topic) === String(id) ? 'on' : '', onclick: () => { this.topic = id; this.loadSide(); this.load(); } }, h('span', {}, name), h('span', { class: 'muted small' }, n == null ? '' : n));
      this.side.append(h('h2', {}, '📚 彙整主題'), b('all', '全部影片'), b(0, '未分類'), topics.map((t) => b(t.id, t.name, t.n)));
      if (P.can('LIB', 2)) {
        this.side.append(h('div', { class: 'acts' }, h('button', { class: 'small', onclick: () => this.editTopic({}) }, '＋ 新主題'),
          topics.find((t) => String(t.id) === String(this.topic)) ? h('button', { class: 'small', onclick: () => this.editTopic(topics.find((t) => String(t.id) === String(this.topic))) }, '修改主題') : null));
      }
      const cur = topics.find((t) => String(t.id) === String(this.topic));
      if (cur && cur.descr) this.side.append(h('p', { class: 'hint small' }, cur.descr));
      this.tagSel.innerHTML = '';
      this.tagSel.append(h('option', { value: '' }, '全部'), tags.map(([t, n]) => h('option', { value: t, selected: t === this.tag }, t + '（' + n + '）')));
    },

    async load() {
      this.grid.innerHTML = '';
      let rows;
      try { rows = await P.api('library', { q: this.q, topic: this.topic, tag: this.tag, in_subtitle: this.inSub.checked }); } catch (e) { this.grid.append(h('p', { class: 'err-msg' }, e.message)); return; }
      this.rows = rows;
      this.info.textContent = '共 ' + rows.length + ' 部' + (this.q ? '（搜尋「' + this.q + '」）' : '');
      if (!rows.length) {
        this.grid.append(h('div', { class: 'card empty', style: { gridColumn: '1 / -1' } }, this.q ? '找不到符合的影片。' : '這裡還沒有影片。下載完成的影片會自動加進來；可以在「解析下載」選好主題再下載。'));
        return;
      }
      for (const r of rows) {
        const cover = r.cover_url ? r.cover_url : r.cover_path ? '/lib-media/' + r.id + '?w=cover&k=' + encodeURIComponent(P.key) : 'icons/icon-192.png';
        this.grid.append(h('div', { class: 'vcard', onclick: () => this.detail(r.id) },
          h('div', { class: 'cvw' }, h('img', { src: cover, alt: '', loading: 'lazy' }), h('span', { class: 'dur' }, F.dur(r.duration)),
            h('span', { class: 'w' }, r.watched ? h('span', { class: 'pill ok' }, '已看完') : null, r.demo ? h('span', { class: 'pill vio' }, '範例') : null, !r.exists ? h('span', { class: 'pill bad' }, '檔案不見了') : null)),
          h('div', { class: 'b' }, h('b', {}, r.part ? r.title + '　' + r.part : r.title),
            h('small', {}, [r.up_name, r.pubdate, r.stars ? '★'.repeat(r.stars) : '', r.has_sub ? '有字幕' : ''].filter(Boolean).join('　')),
            r.tags ? h('small', {}, r.tags.split(/[,，]/).map((t) => '#' + t.trim()).join(' ')) : null,
            r.snippet ? h('div', { class: 'snip', html: mark(r.snippet, this.q) }) : null)));
      }
    },

    async detail(id) {
      const r = await P.api('lib_get', { id });
      const k = encodeURIComponent(P.key);
      const video = h('video', { controls: true, playsinline: true, preload: 'metadata', src: P.desktop ? '/lib-media/' + id + '?w=video&k=' + k : (r.video_url || '') });
      if (r.subtitle_path && (P.desktop || r.vtt_url)) video.append(h('track', { kind: 'subtitles', srclang: 'zh', label: '字幕', default: true, src: P.desktop ? '/lib-media/' + id + '?w=vtt&k=' + k : r.vtt_url }));
      if (!P.desktop && !r.video_url) UI.toast('找不到影片檔（可能已被刪除，或是在另一台裝置下載的）', 'err');
      const subs = h('div', { class: 'sublist', id: 'libSubs' });
      if (r.subtitle_path) {
        P.api('sub_text', { id }).then((lines) => {
          if (!lines.length) { subs.append(h('div', { class: 'muted' }, '沒有字幕')); return; }
          lines.forEach((x) => subs.append(h('div', { style: { cursor: 'pointer' }, title: '從這一句開始播放', onclick: () => { video.currentTime = x.t; video.play(); } }, h('span', {}, F.dur(x.t)), x.text)));
        }).catch(() => 0);
      } else subs.append(h('div', { class: 'muted' }, '這部影片沒有字幕（B 站沒有 CC 字幕，或下載時沒有勾選）'));
      const note = h('textarea', { rows: 7, style: { width: '100%' }, placeholder: '學習筆記：重點、心得、待查資料…' }, r.note || '');
      const tags = h('input', { value: r.tags || '', placeholder: '標籤（逗號分隔）' });
      const topic = h('select', {}, h('option', { value: 0 }, '未分類'), (this.topics || []).map((t) => h('option', { value: t.id, selected: t.id === r.topic_id }, t.name)));
      let stars = r.stars || 0;
      const starBox = h('span');
      const drawStars = () => { starBox.innerHTML = ''; for (let i = 1; i <= 5; i++) starBox.append(h('button', { class: 'star' + (i <= stars ? ' on' : ''), onclick: () => { stars = stars === i ? 0 : i; drawStars(); } }, '★')); };
      drawStars();
      const watched = h('input', { type: 'checkbox', checked: !!r.watched });
      const canEdit = P.can('LIB', 1);
      UI.dialog({ title: r.part ? r.title + '　' + r.part : r.title, width: '1100px',
        body: h('div', { class: 'grid2' },
          h('div', { class: 'player' }, video,
            h('p', { class: 'small muted' }, [r.up_name, r.pubdate, F.dur(r.duration), r.quality, F.size(r.size)].filter(Boolean).join('　·　')),
            r.descr ? h('details', {}, h('summary', { class: 'small' }, '影片簡介'), h('p', { class: 'small', style: { whiteSpace: 'pre-line' } }, r.descr)) : null,
            h('div', { class: 'acts' },
              P.desktop || P.mobileApp ? h('button', { class: 'small', onclick: () => P.api('open_file', { path: r.file_path }).catch((e) => UI.toast(e.message, 'err')) }, P.desktop ? '🎬 用電腦的播放器開' : '📤 分享／用其他 App 開') : null,
              P.desktop ? h('button', { class: 'small', onclick: () => P.reveal(r.file_path) }, '📂 打開資料夾') : null,
              r.source_url && r.source_url.startsWith('http') ? h('button', { class: 'small', onclick: () => P.openUrl(r.source_url) }, '🔗 B 站原網頁') : null)),
          h('div', {},
            h('h3', { style: { marginTop: 0 } }, '📝 字幕（點一句就從那裡播放）'), subs,
            h('h3', {}, '我的筆記'), note,
            h('div', { class: 'opt-grid', style: { marginTop: '8px' } }, h('label', {}, '主題', topic), h('label', {}, '標籤', tags)),
            h('div', { class: 'row-flex', style: { marginTop: '8px' } }, '評分 ', starBox, h('label', { class: 'chk small' }, watched, ' 已看完')))),
        buttons: [
          P.can('LIB', 2) ? { text: '從彙整移除', cls: 'danger', onclick: async () => {
            const v = await new Promise((res) => { let x = null; UI.dialog({ title: '從學習彙整移除', body: h('p', { class: 'msg' }, '只從彙整移除，還是連影片、字幕、彈幕檔一起刪除？'), buttons: [{ text: '取消' }, { text: '只移除紀錄', onclick: () => { x = 'rec'; } }, { text: '連檔案一起刪', cls: 'danger', onclick: () => { x = 'all'; } }], onClose: () => res(x) }); });
            if (!v) return false;
            await P.api('lib_delete', { ids: [id], delete_files: v === 'all' });
            UI.toast('已移除', 'ok'); this.loadSide(); this.load();
          } } : null,
          { text: '關閉' },
          canEdit ? { text: '儲存', cls: 'primary', onclick: async () => {
            try { await P.api('lib_save', { id, note: note.value, tags: tags.value, topic_id: +topic.value, stars, watched: watched.checked ? 1 : 0 }); UI.toast('已儲存', 'ok'); this.loadSide(); this.load(); } catch (e) { UI.toast(e.message, 'err'); return false; }
          } } : null].filter(Boolean),
        onClose: () => { video.pause(); video.removeAttribute('src'); video.load(); } });
    },

    editTopic(t) {
      const name = h('input', { value: t.name || '', placeholder: '主題名稱，例如：Python 學習' });
      const descr = h('textarea', { rows: 3, placeholder: '說明（選填）' }, t.descr || '');
      const shared = h('input', { type: 'checkbox', checked: t.shared !== 0 });
      UI.dialog({ title: t.id ? '修改主題' : '新增主題', body: h('div', { class: 'form' }, name, descr, h('label', { class: 'chk' }, shared, ' 全公司都看得到')),
        buttons: [t.id ? { text: '刪除主題', cls: 'danger', onclick: async () => { if (!(await UI.confirm('刪除主題「' + t.name + '」？裡面的影片會變成未分類（不會刪除）。', '刪除'))) return false; await P.api('topic_delete', { id: t.id }); this.topic = 'all'; this.loadSide(); this.load(); } } : null,
          { text: '取消' }, { text: '儲存', cls: 'primary', onclick: async () => {
            try { const r = await P.api('topic_save', { id: t.id, name: name.value, descr: descr.value, shared: shared.checked }); this.topic = r.id; this.loadSide(); this.load(); } catch (e) { UI.toast(e.message, 'err'); return false; }
          } }].filter(Boolean) });
    },

    importFiles() {
      const inp = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,.srt,.mp4,.m4v,.webm,.mov,.mp3,.m4a', style: { display: 'none' } });
      inp.onchange = async () => {
        try {
          const topic = typeof this.topic === 'number' || /^\d+$/.test(String(this.topic)) ? +this.topic : 0;
          const r = await P.api('lib_import', { files: inp.files, topic_id: topic });
          UI.toast('已匯入 ' + r.n + ' 部影片', 'ok'); this.loadSide(); this.load();
        } catch (e) { UI.toast(e.message, 'err'); }
        inp.remove();
      };
      document.body.append(inp); inp.click();
    },

    async export() {
      try { const r = await P.api('lib_export', { topic: this.topic, q: this.q }); UI.toast('已匯出：' + r.path, 'ok'); } catch (e) { UI.toast(e.message, 'err'); }
    },
  };

  function mark(text, q) {
    const s = UI.esc(text);
    if (!q) return s;
    return s.split(UI.esc(q)).join('<mark>' + UI.esc(q) + '</mark>');
  }

  global.App.register('library', Page);
})(window);

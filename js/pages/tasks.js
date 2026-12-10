/* 任務中心：每秒更新進度與速度；暫停、繼續、重試、取消、刪除（可批次）；同時下載數與限速；打開檔案／資料夾。 */
(function (global) {
  'use strict';
  const { h } = global.UI;
  const P = global.Platform;
  const UI = global.UI;
  const F = global.F;

  const Page = {
    async render(main, arg) {
      this.main = main;
      this.filter = (arg && arg.filter) || 'all';
      this.sel = new Set();
      this.speedEl = h('b', {}, '0 B/s');
      this.runEl = h('span');
      this.conc = h('select', { id: 'taskConc', onchange: () => P.api('speed', { concurrent: +this.conc.value }).then(() => UI.toast('同時下載 ' + this.conc.value + ' 部', 'ok')) },
        (P.desktop ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4]).map((n) => h('option', { value: n }, n + ' 部')));
      this.limit = h('select', { id: 'taskLimit', onchange: () => P.api('speed', { speed_limit_kb: +this.limit.value }).then(() => UI.toast(+this.limit.value ? '已限速' : '不限速', 'ok')) },
        [[0, '不限速'], [512, '512 KB/s'], [1024, '1 MB/s'], [2048, '2 MB/s'], [5120, '5 MB/s'], [10240, '10 MB/s']].map(([v, t]) => h('option', { value: v }, t)));
      const tabs = h('div', { class: 'subtabs', id: 'taskTabs' }, [['all', '全部'], ['active', '進行中'], ['done', '已完成'], ['failed', '失敗／取消']].map(([k, t]) =>
        h('button', { 'data-s': k, class: k === this.filter ? 'on' : '', onclick: (e) => { this.filter = k; UI.$$('button', tabs).forEach((b) => b.classList.toggle('on', b === e.currentTarget)); this.sel.clear(); this.refresh(true); } }, t)));
      const bulk = (act, t, cls) => h('button', { class: 'small ' + (cls || ''), onclick: () => this.act([...this.sel], act) }, t);
      main.append(h('div', { class: 'card', id: 'taskTop' },
        h('div', { class: 'row-flex' }, h('h2', { style: { margin: 0 } }, '📥 任務中心'), h('span', { class: 'grow' }),
          h('div', { class: 'speedbox' }, '總速度 ', this.speedEl, this.runEl, h('label', { class: 'small' }, '同時下載 ', this.conc), P.desktop ? h('label', { class: 'small' }, '限速 ', this.limit) : null)),
        tabs,
        h('div', { class: 'row-flex', id: 'taskBulk' },
          h('label', { class: 'small' }, h('input', { type: 'checkbox', id: 'taskAll', onchange: (e) => { this.sel = new Set(e.target.checked ? this.rows.map((r) => r.id) : []); this.draw(); } }), ' 全選'),
          bulk('pause', '⏸ 暫停'), bulk('resume', '▶ 繼續'), bulk('retry', '🔁 重試'), bulk('cancel', '⏹ 取消'), bulk('delete', '🗑 刪除紀錄', 'danger'),
          h('span', { class: 'grow' }),
          h('button', { class: 'small', onclick: async () => { const r = await P.api('tasks_clear', { which: 'done' }); UI.toast('已清除 ' + r.n + ' 筆完成紀錄（檔案保留）', 'ok'); this.refresh(true); } }, '清除已完成'),
          h('button', { class: 'small', onclick: async () => { const r = await P.api('tasks_clear', { which: 'failed' }); UI.toast('已清除 ' + r.n + ' 筆', 'ok'); this.refresh(true); } }, '清除失敗')),
      ));
      this.list = h('div', { id: 'taskList' });
      main.append(this.list);
      this.timer = setInterval(() => this.refresh(), 1000);
      await this.refresh(true);
    },
    leave() { clearInterval(this.timer); },

    async refresh(full) {
      if (this.busy) return;
      this.busy = true;
      try {
        const d = await P.get('tasks', { status: this.filter === 'all' ? '' : this.filter });
        this.rows = d.rows;
        this.speedEl.textContent = F.size(d.speed) + '/s';
        this.runEl.textContent = '　下載中 ' + d.running + ' 部';
        if (document.activeElement !== this.conc) this.conc.value = String(d.concurrent);
        if (document.activeElement !== this.limit) { this.limit.value = String(d.limit); if (this.limit.value !== String(d.limit)) this.limit.append(h('option', { value: d.limit, selected: true }, d.limit + ' KB/s')); }
        const sig = d.rows.map((r) => r.id + r.status).join(',');
        if (full || sig !== this.sig) { this.sig = sig; this.draw(); } else this.update();
      } catch (e) { /* 程式關閉中 */ } finally { this.busy = false; }
    },

    draw() {
      this.list.innerHTML = '';
      if (!this.rows.length) {
        this.list.append(h('div', { class: 'card empty' }, '還沒有任務。到「解析下載」貼上網址，或到「系統 → 虛擬範例」建立練習用的任務。',
          h('div', { class: 'acts', style: { justifyContent: 'center' } }, h('button', { class: 'pink', onclick: () => global.App.go('parse') }, '🔍 去解析下載'))));
        return;
      }
      this.els = {};
      for (const r of this.rows) {
        const bar = h('i', { style: { width: r.progress + '%' } });
        const info = h('small', {}, this.infoText(r));
        const el = h('div', { class: 'task ' + r.status, 'data-id': r.id },
          h('input', { type: 'checkbox', checked: this.sel.has(r.id), onchange: (e) => { if (e.target.checked) this.sel.add(r.id); else this.sel.delete(r.id); } }),
          r.cover ? h('img', { src: r.cover, referrerpolicy: 'no-referrer', alt: '', loading: 'lazy' }) : h('div', {}),
          h('div', { class: 't' },
            h('b', { title: r.title }, (r.part ? r.title + '　' + r.part : r.title) || r.bvid),
            h('div', { class: 'row-flex', style: { margin: '3px 0' } }, F.pill(r.status), r.demo ? h('span', { class: 'pill vio' }, '虛擬範例') : null,
              h('div', { class: 'prog-bar thin grow' + (r.status === 'failed' ? ' err' : '') }, bar)),
            info),
          h('div', { class: 'acts' }, this.buttons(r)));
        this.els[r.id] = { bar, info };
        this.list.append(el);
      }
    },
    update() {
      for (const r of this.rows) {
        const e = this.els && this.els[r.id];
        if (!e) continue;
        e.bar.style.width = r.progress + '%';
        e.info.textContent = this.infoText(r);
      }
    },
    infoText(r) {
      const parts = [r.up_name];
      if (['running', 'merging'].includes(r.status)) {
        parts.push((r.stage || '') + ' ' + r.progress + '%');
        if (r.size) parts.push(F.size(r.done_bytes || 0) + '／' + F.size(r.size));
        if (r.speed) parts.push(F.speed(r.speed));
        if (r.speed && r.size) parts.push('剩 ' + F.dur(Math.max(0, (r.size - (r.done_bytes || 0)) / r.speed)));
      } else {
        if (r.quality) parts.push(r.quality);
        if (r.size) parts.push(F.size(r.size));
        if (r.status === 'paused' || r.status === 'queued') parts.push(r.progress ? '已完成 ' + r.progress + '%' : '');
        if (r.message && r.status !== 'done') parts.push(r.message);
        if (r.status === 'done') parts.push(r.ended_at);
      }
      return parts.filter(Boolean).join('　·　');
    },
    buttons(r) {
      const b = (t, fn, cls) => h('button', { class: 'small ' + (cls || ''), onclick: fn }, t);
      const out = [];
      if (['running', 'merging', 'queued'].includes(r.status)) out.push(b('⏸', () => this.act([r.id], 'pause')));
      if (r.status === 'paused') out.push(b('▶ 繼續', () => this.act([r.id], 'resume'), 'primary'));
      if (['failed', 'cancelled'].includes(r.status)) out.push(b('🔁 重試', () => this.act([r.id], 'retry'), 'primary'));
      if (r.status === 'done') {
        if (P.desktop) {
          out.push(b('▶ 播放', () => P.api('open_file', { path: r.out_path }).catch((e) => UI.toast(e.message, 'err')), 'primary'));
          out.push(b('📂', () => P.reveal(r.out_path)));
        } else out.push(b('📚 學習彙整', () => global.App.go('library'), 'primary'));
      }
      if (!['done', 'cancelled'].includes(r.status)) out.push(b('⏹', () => this.act([r.id], 'cancel')));
      out.push(b('🗑', () => this.act([r.id], 'delete'), 'danger'));
      return out;
    },

    async act(ids, action) {
      if (!ids.length) { UI.toast('請先勾選任務', 'err'); return; }
      const body = { ids, action };
      if (action === 'delete') {
        const hasDone = this.rows.some((r) => ids.includes(r.id) && r.status === 'done');
        if (hasDone) {
          const v = await new Promise((res) => {
            let x = null;
            UI.dialog({ title: '刪除任務紀錄', body: h('p', { class: 'msg' }, '只刪除任務紀錄，還是連下載好的影片檔一起刪除？（學習彙整裡的紀錄不受影響）'),
              buttons: [{ text: '取消' }, { text: '只刪紀錄', onclick: () => { x = 'rec'; } }, { text: '連影片一起刪', cls: 'danger', onclick: () => { x = 'all'; } }], onClose: () => res(x) });
          });
          if (!v) return;
          body.delete_files = v === 'all';
        } else if (!(await UI.confirm('刪除 ' + ids.length + ' 筆任務紀錄？未完成的暫存檔也會清掉。', '刪除'))) return;
      }
      if (action === 'cancel' && !(await UI.confirm('取消 ' + ids.length + ' 個任務？已下載的部分會刪除。', '取消任務'))) return;
      try {
        const r = await P.api('task_action', body);
        UI.toast({ pause: '已暫停', resume: '已繼續', retry: '已重新排隊', cancel: '已取消', delete: '已刪除' }[action] + ' ' + r.n + ' 個', 'ok');
        this.sel.clear();
        const a = document.getElementById('taskAll'); if (a) a.checked = false;
        await this.refresh(true);
      } catch (e) { UI.toast(e.message, 'err'); }
    },
  };

  global.App.register('tasks', Page);
})(window);

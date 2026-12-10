/* 格式化小工具：檔案大小、時間長度、速度、路徑、任務狀態 */
(function (global) {
  'use strict';
  const F = {};
  F.size = (n) => {
    n = Number(n || 0);
    if (n < 1024) return n + ' B';
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + ' ' + u[i];
  };
  const BS = String.fromCharCode(92);
  const TRAIL = new RegExp('[' + BS + BS + '/]+$');
  const SEP = new RegExp('[' + BS + BS + '/]');
  F.base = (p) => String(p || '').replace(TRAIL, '').split(SEP).pop();
  F.dir = (p) => { const s = String(p || '').replace(TRAIL, ''); const i = Math.max(s.lastIndexOf(BS), s.lastIndexOf('/')); return i > 0 ? s.slice(0, i) : s; };
  F.join = (a, b) => (a ? a.replace(TRAIL, '') + BS + b : b);
  F.BS = BS;
  F.pct = (d, t) => (t ? Math.max(0, Math.min(100, Math.round((d * 100) / t))) : 0);
  F.dur = (sec) => { sec = Math.round(Number(sec || 0)); const hh = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  F.speed = (bps) => (bps > 0 ? F.size(bps) + '/s' : '');
  F.status = {
    queued: ['排隊中', ''], running: ['下載中', 'run'], merging: ['合併中', 'run'], paused: ['已暫停', 'warn'], done: ['完成', 'ok'],
    failed: ['失敗', 'bad'], cancelled: ['已取消', ''],
  };
  F.pill = (st) => { const s = F.status[st] || [st, '']; return global.UI.h('span', { class: 'pill ' + s[1] }, s[0]); };
  global.F = F;
})(window);

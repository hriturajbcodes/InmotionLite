/* In-Motion Weighbridge: all page scripts in one file. Each section runs only on its own page (body data-page). */

/* ===== Shared helpers (window.WP) ===== */
/* Shared helpers for Overview and Insights. Exposes window.WP. */
(function () {
  'use strict';
  var WP = window.WP = window.WP || {};
  var cfg = WP.cfg = WP.cfg || { tolerance: 1.0, target: 95 };
  cfg.tolerance = Number(cfg.tolerance) || 1.0;
  cfg.target = Number(cfg.target) || 95;

  /* ---------- small utilities ---------- */
  WP.$ = function (id) { return document.getElementById(id); };
  WP.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  WP.fmt = function (v, d) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toLocaleString('en-IN', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
  };
  WP.sgn = function (v, d) {
    if (v == null || isNaN(v)) return '—';
    d = d == null ? 2 : d;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
  };
  WP.mt = function (v, d) { return v == null || isNaN(v) ? '—' : WP.fmt(v, d) + ' MT'; };
  WP.pad = function (n) { return n < 10 ? '0' + n : '' + n; };

  /* ---------- plant clock (IST). All times are wall-clock strings. ---------- */
  WP.parseWall = function (s) {
    if (!s) return NaN;
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  };
  WP.wallStr = function (ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + '-' + WP.pad(d.getUTCMonth() + 1) + '-' + WP.pad(d.getUTCDate()) + ' ' +
      WP.pad(d.getUTCHours()) + ':' + WP.pad(d.getUTCMinutes()) + ':' + WP.pad(d.getUTCSeconds());
  };
  WP.plantNow = function () {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      }).formatToParts(new Date());
      var o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      var h = o.hour === '24' ? '00' : o.hour;
      return WP.parseWall(o.year + '-' + o.month + '-' + o.day + ' ' + h + ':' + o.minute + ':' + o.second);
    } catch (e) {
      return Date.now() + 5.5 * 3600 * 1000;
    }
  };
  var DAY = 86400000;
  /* Production day D runs D-1 22:00 to D 22:00. Returns 'YYYY-MM-DD'. */
  WP.prodDateOf = function (ms) {
    var d = new Date(ms);
    var base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (d.getUTCHours() >= 22) base += DAY;
    return WP.wallStr(base).slice(0, 10);
  };
  WP.shiftOf = function (ms) {
    var h = new Date(ms).getUTCHours();
    if (h >= 22 || h < 6) return 'C';
    return h < 14 ? 'A' : 'B';
  };
  /* Start (ms) of the shift that contains ms. */
  WP.shiftStart = function (ms) {
    var d = new Date(ms);
    var day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    var h = d.getUTCHours();
    if (h >= 22) return day + 22 * 3600000;
    if (h < 6) return day - DAY + 22 * 3600000;
    if (h < 14) return day + 6 * 3600000;
    return day + 14 * 3600000;
  };
  WP.SHIFT_LABEL = { C: 'Shift C · 22:00–06:00', A: 'Shift A · 06:00–14:00', B: 'Shift B · 14:00–22:00' };
  WP.hhmm = function (ms) {
    var d = new Date(ms);
    return WP.pad(d.getUTCHours()) + ':' + WP.pad(d.getUTCMinutes());
  };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  WP.dayLabel = function (ms) { var d = new Date(ms); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  WP.dateTimeLabel = function (ms) { return WP.dayLabel(ms) + ', ' + WP.hhmm(ms); };
  /* A row with no gross, tare or net weight at all (static or in-motion) whose time is more than WP.STALE_EMPTY_MS old is
     an abandoned placeholder (a static record nobody weighed): it is not shown. Change the 2 to change the limit (hours). */
  WP.STALE_EMPTY_MS = 2 * 3600000;
  var WEIGHT_FIELDS = ['STATIC_GROSS_WT', 'STATIC_TARE_WT', 'STATIC_NET_WT', 'IMWB_GROSS_WT', 'IMWB_TARE_WT', 'IMWB_NET_WT'];
  var TIME_FIELDS = ['STATIC_RECORD_TIME', 'STATIC_GROSS_TIME', 'STATIC_TARE_TIME', 'IMWB_GROSS_TIME', 'IMWB_TARE_TIME'];
  WP.isStaleEmpty = function (r) {
    var x = r.raw || {}, t = r.t;   /* r.t = the row's own time (what the table shows) */
    if (WEIGHT_FIELDS.some(function (f) { return x[f] != null && x[f] !== ''; })) return false;
    if (t == null || isNaN(t)) { t = -Infinity; TIME_FIELDS.forEach(function (f) { var v = WP.parseWall(x[f]); if (!isNaN(v) && v > t) t = v; }); }
    return t !== -Infinity && WP.plantNow() - t > WP.STALE_EMPTY_MS;
  };
  WP.pdLabel = function (pd) { return WP.dayLabel(WP.parseWall(pd + ' 00:00:00')); };

  /* ---------- row mapping and stats ---------- */
  function num(v) { return v == null || v === '' || isNaN(v) ? null : Number(v); }
  WP.isComplete = function (r) {
    return r.MATCH_STATUS === 'MATCHED' &&
      ['STATIC_GROSS_WT', 'STATIC_TARE_WT', 'STATIC_NET_WT', 'IMWB_GROSS_WT', 'IMWB_TARE_WT', 'IMWB_NET_WT']
        .every(function (k) { return r[k] != null; });
  };
  WP.mapRow = function (r) {
    /* The date of a row is its record time; if the view has none, the next time it does have (so no row is dropped). */
    var tStr = r.STATIC_RECORD_TIME || r.STATIC_GROSS_TIME || r.STATIC_TARE_TIME || r.IMWB_GROSS_TIME || r.IMWB_TARE_TIME || '';
    var t = WP.parseWall(tStr);
    var stN = num(r.STATIC_NET_WT), inN = num(r.IMWB_NET_WT);
    var diff = num(r.NET_WT_DIFFERENCE);
    if (diff == null && stN != null && inN != null) diff = stN - inN;
    var inTimeStr = r.IMWB_TARE_TIME || r.IMWB_GROSS_TIME || '';
    return {
      raw: r, t: t, ts: tStr,
      cast: r.BFCASTID || '—', torp: r.TORPEDO_NO || '—', area: r.STATIC_SOURCE || '—',
      stG: num(r.STATIC_GROSS_WT), stT: num(r.STATIC_TARE_WT), stN: stN,
      inG: num(r.IMWB_GROSS_WT), inT: num(r.IMWB_TARE_WT), inN: inN,
      diff: diff, pct: num(r.NET_WT_DIFFERENCE_PCT),
      /* gross / tare difference = in-motion minus static (same sign as the view's net difference) */
      gdiff: num(r.IMWB_GROSS_WT) != null && num(r.STATIC_GROSS_WT) != null ? num(r.IMWB_GROSS_WT) - num(r.STATIC_GROSS_WT) : null,
      tdiff: num(r.IMWB_TARE_WT) != null && num(r.STATIC_TARE_WT) != null ? num(r.IMWB_TARE_WT) - num(r.STATIC_TARE_WT) : null,
      inTime: WP.parseWall(inTimeStr), inTimeStr: inTimeStr,
      pd: WP.prodDateOf(t), shift: WP.shiftOf(t),
      ok: WP.isComplete(r) && diff != null
    };
  };
  WP.within = function (d) { return d != null && Math.abs(d) <= cfg.tolerance + 1e-9; };
  WP.stats = function (rows) {
    var xs = rows.filter(function (r) { return r.diff != null; });
    var n = xs.length;
    if (!n) return { n: 0, pass: 0, pct: null, bias: null, mean: null, sd: null, maxAbs: null, tons: 0 };
    var sum = 0, pass = 0, maxAbs = 0, tons = 0;
    xs.forEach(function (r) {
      sum += r.diff; if (WP.within(r.diff)) pass++;
      maxAbs = Math.max(maxAbs, Math.abs(r.diff)); tons += r.stN || 0;
    });
    var mean = sum / n, v = 0;
    xs.forEach(function (r) { v += Math.pow(r.diff - mean, 2); });
    return { n: n, pass: pass, pct: pass / n * 100, bias: mean, mean: mean, sd: n > 1 ? Math.sqrt(v / (n - 1)) : 0, maxAbs: maxAbs, tons: tons };
  };
  /* Shift readiness: Ready if pct >= target and |bias| <= 0.3; Hold if pct < 90 or |bias| > 0.5; else Watch. */
  WP.shiftStatus = function (s) {
    if (!s.n) return { k: 'neu', t: 'No trips' };
    if (s.pct < 90 || Math.abs(s.bias) > 0.5) return { k: 'bad', t: 'Hold' };
    if (s.pct >= cfg.target && Math.abs(s.bias) <= 0.3) return { k: 'ok', t: 'Ready' };
    return { k: 'warn', t: 'Watch' };
  };

  /* ---------- network ---------- */
  WP.getJSON = function (url) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);
    return fetch(url, { cache: 'no-cache', signal: ctl ? ctl.signal : undefined }).then(function (res) {
      clearTimeout(to);
      if (!res.ok) { var err = new Error('HTTP ' + res.status); err.status = res.status; throw err; }
      return res.json();
    }, function (e) { clearTimeout(to); throw e; });
  };
  WP.setLive = function (ok, text) {
    var d = WP.$('dot'), t = WP.$('liveTxt');
    if (d) d.className = 'live-dot ' + (ok ? 'ok' : 'bad');
    if (t) t.textContent = text;
  };

  /* ---------- theme ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('imwb_theme', t); } catch (e) {}
    var l = WP.$('themeLight'), d = WP.$('themeDark');
    if (l) l.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
    if (d) d.setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
  }
  document.addEventListener('DOMContentLoaded', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    var l = WP.$('themeLight'), d = WP.$('themeDark');
    if (l) l.addEventListener('click', function () { applyTheme('light'); });
    if (d) d.addEventListener('click', function () { applyTheme('dark'); });
  });

  /* ---------- browser tab: icon, and a nudge while the user is on another tab ---------- */
  /* The icon is the file static/inmotion.png. To change the message, edit AWAY_TITLE. */
  (function () {
    var AWAY_TITLE = 'Inmotion';
    var me = document.querySelector('script[src*="common.js"]');
    var base = me && me.src ? me.src.replace(/common\.js.*$/, '') : '/static/';

    var link = document.querySelector('link[rel~="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.type = 'image/png';
    link.href = base + 'inmotion.png';

    var saved = null;                       /* the real page title, kept while the away message is showing */
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (saved === null) { saved = document.title; document.title = AWAY_TITLE; }
      } else if (saved !== null) {
        document.title = saved; saved = null;
      }
    });
  })();

  /* ---------- tooltip ---------- */
  WP.tip = {
    show: function (html, x, y) {
      var t = WP.$('tip'); if (!t) return;
      t.innerHTML = html; t.hidden = false;
      var w = t.offsetWidth, h = t.offsetHeight;
      var left = Math.min(Math.max(8, x + 14), window.innerWidth - w - 8);
      var top = y - h - 14; if (top < 8) top = y + 18;
      t.style.left = left + 'px'; t.style.top = top + 'px';
    },
    hide: function () { var t = WP.$('tip'); if (t) t.hidden = true; }
  };

  /* Segmented control helper: onChange(value). */
  WP.seg = function (id, onChange) {
    var el = WP.$(id); if (!el) return;
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]'); if (!b) return;
      Array.prototype.forEach.call(el.querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      onChange(b.getAttribute('data-v'));
    });
  };
  WP.pillHtml = function (k, t) { return '<span class="pill ' + k + '">' + WP.esc(t) + '</span>'; };
})();

/* ===== Overview page ===== */
/* Overview page. Data: /api/dashboard (polled), export: POST /api/export. */
(function () {
  'use strict';
  if (!(document.body.getAttribute('data-page') === 'index')) return;
  var WP = window.WP, $ = WP.$, esc = WP.esc;
  var DAY = 86400000, PAGE = 10;
  var PD0 = WP.prodDateOf(WP.plantNow());   /* current production day: yesterday 22:00 to today 22:00 */
  var S = {
    area: 'ALL', rows: [], all: [], gr: [], tr: [], first: true,
    /* ONE date selection drives the trip cards, the chart, the summary and the table. */
    d: { preset: 'day', from: PD0, to: PD0, mode: 'day', pd: true, auto: true },
    c: { key: null },
    g: { type: 'scatter', hi: '', grp: 'day', pinned: null, view: null, note: '', measure: 'net' },
    t: { shown: PAGE, f: { cast: '', torp: '', area: '', shift: '', dir: '', status: '', min: 0, sort: 'time' } }
  };
  var PRESET_LABEL = { shift: 'Current shift', day: 'Current production day', '7': 'Last 7 days', '30': 'Last 30 days', all: 'All available data' };

  function key(r) { return r.cast + '|' + r.torp + '|' + r.ts; }
  var STATUS_LABEL = { GROSS_ONLY: 'Waiting for in-motion tare', TARE_ONLY: 'In-motion tare only', PENDING: 'No in-motion match yet', IMWB_ONLY: 'In-motion only, waiting for static', IMWB_UNMATCHED: 'In-motion only, no static match', MATCHED: 'Matched' };
  /* What an unfinished trip is waiting for, from the weights it already has (static side first, then in-motion). */
  function waitingText(r, m) {
    if (m === 'MATCHED') return '';
    if (r.stG == null && r.stT == null && r.stN == null) {   /* nothing from the static side yet */
      if (m === 'IMWB_UNMATCHED') return r.inG != null ? 'No static gross match' : 'No static tare match';
      return r.inG != null ? 'Waiting for static gross' : '';
    }
    if (r.inG == null) return 'Waiting for in-motion gross';
    if (r.stT == null) return 'Waiting for static tare';
    if (r.inT == null) return 'Waiting for in-motion tare';
    return '';
  }
  function statusOf(r) {
    if (r.diff != null) return WP.within(r.diff) ? { k: 'ok', t: 'Inside tolerance' } : { k: 'bad', t: 'Outside tolerance' };
    var m = r.raw && r.raw.MATCH_STATUS;
    var w = r.raw ? waitingText(r, m) : '';
    if (w) return { k: m === 'PENDING' ? 'neu' : 'warn', t: w };
    return { k: m === 'PENDING' ? 'neu' : 'warn', t: STATUS_LABEL[m] || m || 'Incomplete' };
  }
  function dayMs(s) { return WP.parseWall(s + ' 00:00:00'); }
  function cmpNat(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); }

  /* ---------- date ranges ---------- */
  function resolve(o) {
    var now = WP.plantNow();
    if (o.pd && o.from && o.from === o.to) return { from: dayMs(o.from) - 2 * 3600000, to: dayMs(o.from) + 22 * 3600000 };
    if (o.from || o.to) return { from: o.from ? dayMs(o.from) : -Infinity, to: o.to ? dayMs(o.to) + DAY : Infinity };
    switch (o.preset) {
      case 'shift': var st = WP.shiftStart(now); return { from: st, to: st + 8 * 3600000 };
      case 'day': var e = dayMs(WP.prodDateOf(now)) + 22 * 3600000; return { from: e - DAY, to: e };
      case '7': return { from: now - 7 * DAY, to: now + 60000 };
      case '30': return { from: now - 30 * DAY, to: now + 60000 };
      default: return { from: -Infinity, to: Infinity };
    }
  }
  /* A finished trip belongs to the period of its record time (the figures stay as they were). A trip still in progress belongs to
     the period of its latest weighing, so a trip recorded earlier but weighed in this shift / day is not hidden. */
  function inRange(rows, rg) { return rows.filter(function (r) { if (WP.isStaleEmpty(r)) return false; var t = r.ok ? r.t : lastTime(r); return t >= rg.from && t < rg.to; }); }
  function describe(o) {
    if (o.from && o.from === o.to) return o.pd ? 'Production day ' + WP.dayLabel(dayMs(o.from)) + ' (22:00 to 22:00)' : WP.dayLabel(dayMs(o.from)) + ' (full day)';
    if (o.from || o.to) {
      return (o.from ? WP.dayLabel(dayMs(o.from)) : 'start') + ' to ' + (o.to ? WP.dayLabel(dayMs(o.to)) : 'now');
    }
    return PRESET_LABEL[o.preset];
  }
  function syncSeg(id, v) {
    var el = $(id); if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-v') === v ? 'true' : 'false'); });
  }
  function syncRange(o, segId, fromId, toId) {
    var p = fromId.charAt(0), day = o.mode === 'day', ctl = $(p + 'Ctl');
    if (segId) syncSeg(segId, (o.from || o.to) ? null : o.preset);
    $(fromId).value = o.from; $(toId).value = o.to;
    ctl.querySelector('.dr-range').hidden = day; ctl.querySelector('.dr-day').hidden = !day;
    syncSeg(p + 'Mode', o.mode);
    $(p + 'Day').value = (o.from && o.from === o.to) ? o.from : '';
    $(p + 'Pd').checked = !!o.pd;
  }
  /* Date controls shared by cards, chart and table: range or single day (with prev/next). */
  function wireDate(p, o, segId, onChange) {
    function refresh() { syncRange(o, segId, p + 'From', p + 'To'); onChange(); }
    WP.seg(p + 'Mode', function (v) {
      o.mode = v;
      if (v === 'day') { var d = o.from || o.to || $(p + 'Day').getAttribute('data-max'); if (d) { o.from = o.to = d; } } else { o.pd = false; }
      refresh();
    });
    function rangeChanged() {
      o.from = $(p + 'From').value; o.to = $(p + 'To').value; o.pd = false;
      if (o.from && o.to && o.from > o.to) { var t = o.from; o.from = o.to; o.to = t; }
      refresh();
    }
    $(p + 'From').addEventListener('change', rangeChanged); $(p + 'To').addEventListener('change', rangeChanged);
    $(p + 'Day').addEventListener('change', function () { o.from = o.to = this.value; if (!this.value) o.from = o.to = ''; refresh(); });
    function step(dir) {
      var inp = $(p + 'Day'), base = (o.from && o.from === o.to) ? o.from : (inp.getAttribute('data-max') || WP.wallStr(WP.plantNow()).slice(0, 10)), lo = inp.getAttribute('data-min'), hi = inp.getAttribute('data-max');
      var d = WP.wallStr(dayMs(base) + dir * DAY).slice(0, 10);
      if (lo && d < lo) d = lo;
      if (hi && d > hi) d = hi;
      o.from = o.to = d; refresh();
    }
    $(p + 'DPrev').addEventListener('click', function () { step(-1); });
    $(p + 'DNext').addEventListener('click', function () { step(1); });
    $(p + 'Pd').addEventListener('change', function () { o.pd = this.checked; refresh(); });
  }
  function setBounds() {
    if (!S.all.length) return;
    var min = WP.wallStr(S.all[S.all.length - 1].t).slice(0, 10), max = WP.wallStr(Math.max(WP.plantNow(), S.all[0].t)).slice(0, 10);
    /* Only the Previous/Next day buttons stop at the first and last day with data; the date boxes accept any date. */
    ['dFrom', 'dTo', 'dDay'].forEach(function (id) { $(id).setAttribute('data-min', min); $(id).setAttribute('data-max', max); });
  }

  /* ---------- load ---------- */
  var inflight = false, lastOk = 0, fullArea = null;
  /* load()      = the history (the server starts it at HISTORY_START, 1 Nov), loaded once: first load and area change
     load(true)  = fast poll: only the current production cycle (yesterday 22:00 to today 22:00), merged into what is shown */
  function load(light) {
    if (inflight) return;
    var area = S.area;
    light = !!light && fullArea === area;
    inflight = true;
    WP.getJSON('/api/dashboard?' + (light ? 'light=1' : 'days=all') + '&area=' + encodeURIComponent(area)).then(function (j) {
      /* S.all = every row of the view, exactly as received; S.rows = only the complete trips (used for the chart and statistics) */
      if (area !== S.area) return;   /* the area was switched while this was loading */
      var mapped = (j.rows || []).map(WP.mapRow);
      var fresh = mapped.filter(function (r) { return !isNaN(r.t); });
      if (light) {
        var seen = {};
        fresh.forEach(function (r) { seen[key(r)] = true; });
        var cut = j.since ? WP.parseWall(j.since) : NaN;   /* start of the polled window: everything inside it is replaced */
        S.all = S.all.filter(function (r) { return !seen[key(r)] && !(r.t >= cut) && r.raw.MATCH_STATUS !== 'IMWB_ONLY'; }).concat(fresh).sort(function (a, b) { return b.t - a.t; });
      } else {
        S.undated = mapped.length - fresh.length;   /* rows with no time of any kind */
        S.all = fresh.sort(function (a, b) { return b.t - a.t; });
        fullArea = area;
      }
      S.rows = S.all.filter(function (r) { return r.ok; });
      S.gr = S.all.filter(function (r) { return r.gdiff != null; });   /* trips with both gross weights (tare not needed) */
      S.tr = S.all.filter(function (r) { return r.tdiff != null; });   /* trips with both tare weights */
      lastOk = Date.now();
      S.prog = j.in_progress || [];
      S.dbDown = false;
      if (S.d.auto) {   /* untouched default: move to the new production day after 22:00 */
        var pdNow = WP.prodDateOf(WP.plantNow());
        if (S.d.from !== pdNow) { S.d.from = S.d.to = pdNow; syncRange(S.d, 'dPresetSeg', 'dFrom', 'dTo'); }
      }
      WP.setLive(true, 'Live · updated ' + WP.hhmm(WP.plantNow()) + ' IST');
      if (S.first) {
        S.first = false;
        var now = WP.plantNow();
        if (S.d.preset === 'shift' && !inRange(S.all, resolve(S.d)).length && S.all.length) {
          S.d.preset = inRange(S.all, { from: now - 7 * DAY, to: now + 60000 }).length ? '7' : 'all';
          S.d.note = 'No trips in the current shift yet, so ' + PRESET_LABEL[S.d.preset].toLowerCase() + ' is shown.';
        }
        syncRange(S.d, 'dPresetSeg', 'dFrom', 'dTo');
      }
      setBounds();
      renderAll();
      renderInProgress();
    }).catch(function (e) {
      var since = lastOk ? ' · showing data from ' + WP.hhmm(WP.plantNow() - (Date.now() - lastOk)) + ' IST' : '';
      /* 503 = the server is up but the plant database cannot be read */
      S.dbDown = !!(e && e.status === 503);
      WP.setLive(false, S.dbDown ? 'Database unavailable' + since : (lastOk ? 'Connection lost' + since : 'Cannot reach server'));
      if (!lastOk) renderAll(); else renderPeriod();
    }).then(function () { inflight = false; });
  }

  /* ---------- in-progress strip: started but not finished trips ---------- */
  var PROG_LABEL = { GROSS_ONLY: 'Waiting for static tare', IMWB_ONLY: 'Waiting for static gross', PENDING: 'Waiting for in-motion gross' };
  function progLabel(r) { return r.MATCH_STATUS === 'GROSS_ONLY' && r.STATIC_TARE_WT != null ? 'Waiting for in-motion tare' : (PROG_LABEL[r.MATCH_STATUS] || r.MATCH_STATUS || 'In progress'); }
  function ageText(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min ago';
  }
  function renderInProgress() {
    var box = $('inProg'), list = (S.prog || []).filter(function (r) {
      var t = WP.parseWall(r.SINCE);   /* nothing weighed on either side and older than the limit: not shown */
      if (r.MATCH_STATUS === 'PENDING' && r.STATIC_GROSS_WT == null && r.STATIC_TARE_WT == null && !isNaN(t) && WP.plantNow() - t > WP.STALE_EMPTY_MS) return false;
      return S.area === 'ALL' || !r.STATIC_SOURCE || r.STATIC_SOURCE === S.area;
    });
    if (!box) return;
    box.hidden = !list.length;
    if (!list.length) return;
    var now = WP.plantNow();
    $('ipSub').textContent = list.length + (list.length === 1 ? ' trip' : ' trips') + ' started, not finished yet. Not counted in the figures below.';
    $('ipList').innerHTML = list.map(function (r) {
      var t = WP.parseWall(r.SINCE), g = r.STATIC_GROSS_TIME ? WP.parseWall(r.STATIC_GROSS_TIME) : t;
      return '<div class="ip-row"><b class="ip-bf">' + WP.esc(r.STATIC_SOURCE || '—') + '</b>' +
        '<span>Torpedo <b>' + WP.esc(r.TORPEDO_NO || '—') + '</b></span>' +
        '<span class="ip-w">Static gross ' + WP.mt(r.STATIC_GROSS_WT) + ' · In-motion gross ' + WP.mt(r.IMWB_GROSS_WT) + '</span>' +
        '<span class="ip-t">' + (isNaN(g) ? '' : 'Gross at ' + WP.hhmm(g) + ' · ') + ageText(now - t) + '</span>' +
        WP.pillHtml('warn', progLabel(r)) + '</div>';
    }).join('');
  }

  /* ---------- latest trip cards ---------- */
/* Cards browse trips where the in-motion gross has appeared (that means the trip is matched), newest first.
     Tare / net may still be pending (or the whole static side: an in-motion pass that is still waiting for its
     static weighment); those show as dashes. "Newest" = the latest of ALL the trip's times, not only its record time. */
  function lastTime(r) {
    var m = isNaN(r.t) ? -Infinity : r.t, raw = r.raw || {};
    [r.inTime, WP.parseWall(raw.STATIC_GROSS_TIME), WP.parseWall(raw.STATIC_TARE_TIME), WP.parseWall(raw.IMWB_TARE_TIME)].forEach(function (v) { if (!isNaN(v) && v > m) m = v; });
    return m;
  }
  function staticTime(r) {   /* when the static side was last weighed (gross or tare), else its record time */
    var raw = r.raw || {}, a = WP.parseWall(raw.STATIC_GROSS_TIME), b = WP.parseWall(raw.STATIC_TARE_TIME), m = Math.max(isNaN(a) ? -Infinity : a, isNaN(b) ? -Infinity : b);
    return m === -Infinity ? r.t : m;
  }
  function noStatic(r) { return r.stG == null && r.stT == null && r.stN == null; }
  function cardRows() { return inRange(S.all.filter(function (r) { return r.inG != null; }), resolve(S.d)).slice().sort(function (a, b) { return lastTime(b) - lastTime(a); }); }
  function renderCards() {
    var list = cardRows(), idx = 0;
    if (S.c.key) { idx = list.findIndex(function (r) { return key(r) === S.c.key; }); if (idx < 0) { idx = 0; S.c.key = null; } }
    var r = list[idx];
    function set(id, v) { var e = $(id); if (e) e.textContent = v; }
    $('cPrev').disabled = !list.length || idx >= list.length - 1;
    $('cNext').disabled = idx <= 0;
    $('cClear').disabled = !S.c.key;
    if (!r) {
      ['lCast', 'lTorp', 'lArea', 'lIG', 'lIT', 'lIN', 'lSG', 'lST', 'lSN', 'nIN', 'nSN', 'nD'].forEach(function (i) { set(i, '—'); });
      set('lITime', 'Weighed at —'); set('lSTime', 'Weighed at —');
      set('latestSub', S.all.some(function (x) { return x.inG != null; }) ? 'No matched trips in the selected period' : 'No matched trips yet'); $('nD').className = 'strong'; return;
    }
    var inP = (S.d.from || S.d.to || S.d.preset !== 'all') ? ' in the selected period' : '';
    var label = idx === 0 ? 'Latest matched trip' + inP : 'Matched trip ' + (idx + 1) + ' of ' + list.length + inP;
    set('latestSub', label + ', last activity ' + WP.dateTimeLabel(lastTime(r)) + ' IST' + (r.ok ? '' : ' · ' + statusOf(r).t));
    set('lCast', r.cast); set('lTorp', r.torp); set('lArea', r.area);
    set('lITime', 'Weighed ' + (isNaN(r.inTime) ? '—' : WP.dateTimeLabel(r.inTime)) + ' IST');
    set('lSTime', noStatic(r) ? 'Not weighed yet' : 'Weighed ' + WP.dateTimeLabel(staticTime(r)) + ' IST');
    set('lIG', WP.mt(r.inG)); set('lIT', WP.mt(r.inT)); set('lIN', WP.mt(r.inN));
    set('lSG', WP.mt(r.stG)); set('lST', WP.mt(r.stT)); set('lSN', WP.mt(r.stN));
    set('nIN', WP.mt(r.inN)); set('nSN', WP.mt(r.stN));
    var d = $('nD');
    if (r.diff == null) { d.textContent = '—'; d.className = 'strong'; }
    else { d.textContent = WP.sgn(r.diff) + ' MT'; d.className = 'strong ' + (WP.within(r.diff) ? 'ok' : 'bad'); }
  }
  function wireCards() {
    $('cClear').addEventListener('click', function () { S.c.key = null; renderCards(); });
    function step(dir) {
      var list = cardRows(), i = S.c.key ? list.findIndex(function (r) { return key(r) === S.c.key; }) : 0;
      if (i < 0) i = 0;
      var n = Math.max(0, Math.min(list.length - 1, i + dir));
      S.c.key = n === 0 ? null : key(list[n]); renderCards();
    }
    $('cPrev').addEventListener('click', function () { step(1); });
    $('cNext').addEventListener('click', function () { step(-1); });
  }

  /* ---------- summary (follows the chart range) ---------- */
  function chartRows() { return inRange(S.rows, resolve(S.d)); }
  /* What the chart plots: net, gross or tare difference. The summary and the table stay on net. */
  var MEAS = {
    net: { what: 'difference', y: 'Difference (MT)', empty: 'No complete trips in this range',
      title: ['Distribution of differences', 'Difference per trip', 'Torpedo by torpedo'], note: 'Difference = static net minus in-motion net.' },
    gdiff: { what: 'gross difference', y: 'Gross difference (MT)', empty: 'No trips with both gross weights in this range',
      title: ['Distribution of gross differences', 'Gross difference per trip', 'Gross difference, torpedo by torpedo'],
      note: 'Gross difference = in-motion gross minus static gross (tare not needed). The zone is the net tolerance, for reference.' },
    tdiff: { what: 'tare difference', y: 'Tare difference (MT)', empty: 'No trips with both tare weights in this range (needs an in-motion tare pass)',
      title: ['Distribution of tare differences', 'Tare difference per trip', 'Tare difference, torpedo by torpedo'],
      note: 'Tare difference = in-motion tare minus static tare. The zone is the net tolerance, for reference.' }
  };
  function plotRows() { var m = S.g.measure; return inRange(m === 'gdiff' ? S.gr : m === 'tdiff' ? S.tr : S.rows, resolve(S.d)); }
  function yv(r) { var m = S.g.measure; return m === 'gdiff' ? r.gdiff : m === 'tdiff' ? r.tdiff : r.diff; }
  function renderSummary() {
    var rows = chartRows(), st = WP.stats(rows);
    $('sumSub').textContent = describe(S.d) + ' · tolerance ±' + WP.fmt(WP.cfg.tolerance, 1) + ' MT';
    var cells = [
      ['Trips', st.n], ['Within tolerance', st.n ? WP.fmt(st.pct, 1) + '%' : '—'], ['Average bias', st.n ? WP.sgn(st.bias) + ' MT' : '—'],
      ['Std deviation', st.n ? WP.fmt(st.sd) + ' MT' : '—'], ['Largest gap', st.n ? WP.fmt(st.maxAbs) + ' MT' : '—'], ['Static tonnes', st.n ? WP.fmt(st.tons, 0) : '—']
    ];
    $('sumStats').innerHTML = cells.map(function (c) { return '<div class="stat"><div class="t">' + c[0] + '</div><div class="v">' + c[1] + '</div></div>'; }).join('');
    $('shifts').innerHTML = ['C', 'A', 'B'].map(function (s) {
      var rs = rows.filter(function (r) { return r.shift === s; }), x = WP.stats(rs), sx = WP.shiftStatus(x);
      return '<div class="shift"><div class="shift-top"><b>' + esc(WP.SHIFT_LABEL[s]) + '</b>' + WP.pillHtml(sx.k, sx.t) + '</div>' +
        (x.n ? '<div class="shift-m"><span>' + x.n + ' trips</span><span>' + WP.fmt(x.pct, 0) + '% within tolerance</span><span>Bias ' + WP.sgn(x.bias) + ' MT</span></div><div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:' + Math.min(100, x.pct).toFixed(1) + '%"></div></div>'
          : '<div class="shift-m"><span>No complete trips in this range</span></div>') + '</div>';
    }).join('');
    var by = {}, tot = {};
    rows.forEach(function (r) { tot[r.torp] = (tot[r.torp] || 0) + 1; if (!WP.within(r.diff)) by[r.torp] = (by[r.torp] || 0) + 1; });
    var top = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).slice(0, 5);
    $('topT').innerHTML = top.length ? top.map(function (t) {
      return '<div class="list-row"><b>' + esc(t) + '</b><span>' + by[t] + ' of ' + tot[t] + ' trips <span class="m">· ' + WP.fmt(by[t] / tot[t] * 100, 0) + '%</span></span></div>';
    }).join('') : '<div class="sub" style="padding:8px 0">' + (rows.length ? 'No trips outside tolerance in this range.' : 'No trips in this range.') + '</div>';
  }

  /* ---------- chart engine (SVG, zoom + pan) ---------- */
  var CH = { m: { l: 60, r: 20, t: 14, b: 50 }, H: 400, W: 800, pw: 0, ph: 0, view: null, fit: null, rows: [], groups: [], pts: [], drag: null };
  function niceTicks(a, b, n) {
    var span = b - a, raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    var step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p, out = [];
    for (var v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(Math.abs(v) < 1e-9 ? 0 : v);
    return { step: step, ticks: out };
  }
  function timeTicks(a, b, px) {
    var steps = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200, 10080, 20160].map(function (m) { return m * 60000; });
    var want = Math.max(3, px / 90), step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) { if ((b - a) / steps[i] <= want) { step = steps[i]; break; } }
    var out = [], off = step >= DAY ? 0 : 0;
    for (var t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t);
    return { step: step, ticks: out };
  }
  function quant(xs, q) { var p = (xs.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return xs[lo] + (xs[hi] - xs[lo]) * (p - lo); }
  function effGrp() { return (S.g.grp === 'day' && S.d.from && S.d.from === S.d.to) ? 'shift' : S.g.grp; }
  function grouping(rows) {
    var g = effGrp(), m = {};
    rows.forEach(function (r) { var k = g === 'day' ? r.pd : g === 'shift' ? r.shift : g === 'hour' ? WP.pad(new Date(r.t).getUTCHours()) : g === 'torp' ? r.torp : r.area; (m[k] = m[k] || []).push(r); });
    var keys = Object.keys(m);
    keys.sort(g === 'shift' ? function (a, b) { return 'CAB'.indexOf(a) - 'CAB'.indexOf(b); } : cmpNat);
    return keys.map(function (k) {
      var d = m[k].map(function (r) { return yv(r); }).sort(function (a, b) { return a - b; });
      var q1 = quant(d, .25), med = quant(d, .5), q3 = quant(d, .75), iqr = q3 - q1;
      var lo = d.filter(function (v) { return v >= q1 - 1.5 * iqr; })[0], hi = d.filter(function (v) { return v <= q3 + 1.5 * iqr; }).pop();
      var out = d.filter(function (v) { return v < lo || v > hi; });
      var label = g === 'day' ? WP.pdLabel(k) : g === 'shift' ? 'Shift ' + k : g === 'hour' ? k + ':00' : k;
      return { k: k, label: label, n: d.length, q1: q1, med: med, q3: q3, lo: lo, hi: hi, out: out, min: d[0], max: d[d.length - 1], outside: d.filter(function (v) { return !WP.within(v); }).length };
    });
  }
  function computeFit() {
    var rows = CH.rows, tol = WP.cfg.tolerance, rg = resolve(S.d), box = S.g.type === 'box';
    var lo = -tol * 1.5, hi = tol * 1.5;
    rows.forEach(function (r) { lo = Math.min(lo, yv(r)); hi = Math.max(hi, yv(r)); });
    var pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    var x0, x1;
    if (box) { x0 = -0.6; x1 = Math.max(CH.groups.length, 1) - 0.4; }
    else {
      var tmin = rows.length ? Math.min.apply(null, rows.map(function (r) { return r.t; })) : WP.plantNow() - 3600000;
      var tmax = rows.length ? Math.max.apply(null, rows.map(function (r) { return r.t; })) : WP.plantNow();
      x0 = isFinite(rg.from) ? rg.from : tmin; x1 = isFinite(rg.to) ? Math.min(rg.to, Math.max(tmax, rg.from + 3600000)) : tmax;
      if (S.d.preset === 'shift' && !S.d.from && !S.d.to) x1 = rg.to;
      var singleDay = S.d.from && S.d.from === S.d.to;
      if (singleDay) { x0 = rg.from; x1 = rg.to; }
      if (x1 - x0 < 1800000) { var mid = (x0 + x1) / 2; x0 = mid - 900000; x1 = mid + 900000; }
      var xp = (x1 - x0) * 0.02; if (!singleDay && (S.d.preset !== 'shift' || S.d.from || S.d.to)) { x0 -= xp; x1 += xp; }
    }
    return { x0: x0, x1: x1, y0: lo, y1: hi };
  }
  function drawChart() {
    var box = $('plotBox'), g = S.g, tol = WP.cfg.tolerance, isBox = g.type === 'box', isBars = g.type === 'bars';
    CH.rows = plotRows();
    CH.groups = isBox ? grouping(CH.rows) : [];
    CH.fit = computeFit();
    var v = CH.view = g.view || CH.fit, m = CH.m;
    var W = CH.W = Math.max(320, box.clientWidth), H = CH.H;
    CH.pw = W - m.l - m.r; CH.ph = H - m.t - m.b;
    var sx = function (x) { return m.l + (x - v.x0) / (v.x1 - v.x0) * CH.pw; };
    var sy = function (y) { return m.t + (1 - (y - v.y0) / (v.y1 - v.y0)) * CH.ph; };
    CH.sx = sx; CH.sy = sy;
    var o = '<svg id="svg" width="' + W + '" height="' + H + '" role="img" aria-label="' + (isBox ? 'Box plot' : g.type === 'bars' ? 'Bar chart' : 'Scatter plot') + ' of ' + MEAS[g.measure].what + ' in MT against ' + (isBox ? 'group' : 'time of weighing') + '. ' + CH.rows.length + ' trips. Use the table below for exact values."><defs><clipPath id="clip"><rect x="' + m.l + '" y="' + m.t + '" width="' + CH.pw + '" height="' + CH.ph + '"/></clipPath></defs>';
    // y grid + labels
    var yt = niceTicks(v.y0, v.y1, 7);
    yt.ticks.forEach(function (t) {
      var y = sy(t);
      o += '<line class="gridl" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="ax" x="' + (m.l - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + (t > 0 ? '+' : t < 0 ? '−' : '') + Math.abs(t).toFixed(yt.step < 1 ? 1 : 0) + '</text>';
    });
    o += '<g clip-path="url(#clip)">';
    // tolerance zone
    var yT = sy(tol), yB = sy(-tol);
    o += '<rect class="zone" x="' + m.l + '" y="' + yT.toFixed(1) + '" width="' + CH.pw + '" height="' + Math.max(0, yB - yT).toFixed(1) + '"/>';
    o += '<line class="zline" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + yT.toFixed(1) + '" y2="' + yT.toFixed(1) + '"/><line class="zline" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + yB.toFixed(1) + '" y2="' + yB.toFixed(1) + '"/>';
    o += '<line class="zero" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + sy(0).toFixed(1) + '" y2="' + sy(0).toFixed(1) + '"/>';
    CH.pts = [];
    if (isBars) {
      var gaps = [], ts = CH.rows.map(function (r) { return r.t; }).sort(function (a, b) { return a - b; });
      for (var gi = 1; gi < ts.length; gi++) if (ts[gi] > ts[gi - 1]) gaps.push(ts[gi] - ts[gi - 1]);
      gaps.sort(function (a, b) { return a - b; });
      var medGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 3600000;
      var barW = Math.max(3, Math.min(18, medGap * CH.pw / (v.x1 - v.x0) * 0.6)), y0 = sy(0);
      CH.rows.forEach(function (r) {
        var x = sx(r.t), y = sy(yv(r));
        if (x < m.l - 10 || x > W - m.r + 10) return;
        CH.pts.push({ r: r, x: x, y: y, y0: y0, bw: barW });
        o += '<rect class="br ' + (WP.within(yv(r)) ? 'in' : 'out') + (g.hi && g.hi !== r.torp ? ' dim' : '') + '" x="' + (x - barW / 2).toFixed(1) + '" y="' + Math.min(y, y0).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1.5, Math.abs(y - y0)).toFixed(1) + '"/>';
        if (g.pinned === key(r)) o += '<circle class="ring" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="8"/>';
      });
    } else if (!isBox) {
      CH.rows.forEach(function (r) {
        var x = sx(r.t), y = sy(yv(r));
        if (x < m.l - 8 || x > W - m.r + 8 || y < m.t - 8 || y > m.t + CH.ph + 8) return;
        CH.pts.push({ r: r, x: x, y: y });
        o += '<circle class="pt ' + (WP.within(yv(r)) ? 'in' : 'out') + (g.hi && g.hi !== r.torp ? ' dim' : '') + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="5"/>';
        if (g.pinned === key(r)) o += '<circle class="ring" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="9"/>';
      });
    } else {
      var bw = Math.max(8, Math.min(70, CH.pw / (v.x1 - v.x0) * 0.55));
      CH.groups.forEach(function (gr, i) {
        var cx = sx(i); if (cx < m.l - bw || cx > W - m.r + bw) return;
        var hov = CH.hov === i;
        o += '<line class="wh" x1="' + cx.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y1="' + sy(gr.hi).toFixed(1) + '" y2="' + sy(gr.lo).toFixed(1) + '"/>';
        o += '<line class="wh" x1="' + (cx - bw / 4).toFixed(1) + '" x2="' + (cx + bw / 4).toFixed(1) + '" y1="' + sy(gr.hi).toFixed(1) + '" y2="' + sy(gr.hi).toFixed(1) + '"/><line class="wh" x1="' + (cx - bw / 4).toFixed(1) + '" x2="' + (cx + bw / 4).toFixed(1) + '" y1="' + sy(gr.lo).toFixed(1) + '" y2="' + sy(gr.lo).toFixed(1) + '"/>';
        o += '<rect class="bx' + (hov ? ' hov' : '') + '" x="' + (cx - bw / 2).toFixed(1) + '" y="' + sy(gr.q3).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, sy(gr.q1) - sy(gr.q3)).toFixed(1) + '" rx="2"/>';
        o += '<line class="med" x1="' + (cx - bw / 2).toFixed(1) + '" x2="' + (cx + bw / 2).toFixed(1) + '" y1="' + sy(gr.med).toFixed(1) + '" y2="' + sy(gr.med).toFixed(1) + '"/>';
        gr.out.forEach(function (d) { o += '<circle class="olr" cx="' + cx.toFixed(1) + '" cy="' + sy(d).toFixed(1) + '" r="3.5"/>'; });
      });
    }
    var labY = (yB - yT) >= 34 ? yT + 15 : yT - 6;
    o += '<text class="zlab" x="' + (m.l + 8) + '" y="' + labY.toFixed(1) + '">Tolerance zone ±' + WP.fmt(tol, 1) + ' MT</text>';
    o += '<text class="zlab" x="' + (W - m.r - 6) + '" y="' + (yT - 4).toFixed(1) + '" text-anchor="end">+' + WP.fmt(tol, 1) + '</text><text class="zlab" x="' + (W - m.r - 6) + '" y="' + (yB + 12).toFixed(1) + '" text-anchor="end">−' + WP.fmt(tol, 1) + '</text>';
    o += '</g>';
    // axes
    o += '<line class="axl" x1="' + m.l + '" x2="' + m.l + '" y1="' + m.t + '" y2="' + (m.t + CH.ph) + '"/><line class="axl" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + (m.t + CH.ph) + '" y2="' + (m.t + CH.ph) + '"/>';
    var by = m.t + CH.ph;
    if (!isBox) {
      var tt = timeTicks(v.x0, v.x1, CH.pw), lastDay = null;
      tt.ticks.forEach(function (t) {
        var x = sx(t), d = new Date(t), mid = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
        var lab = tt.step >= DAY ? WP.dayLabel(t) : WP.hhmm(t);
        o += '<line class="axl" x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + by + '" y2="' + (by + 4) + '"/><text class="ax" x="' + x.toFixed(1) + '" y="' + (by + 17) + '" text-anchor="middle">' + lab + '</text>';
        if (tt.step < DAY) { var dl = WP.dayLabel(t); if (mid || dl !== lastDay) { if (mid || lastDay === null) o += '<text class="ax" x="' + x.toFixed(1) + '" y="' + (by + 30) + '" text-anchor="middle" style="font-weight:600">' + dl + '</text>'; } lastDay = dl; }
      });
    } else {
      var stride = Math.max(1, Math.ceil(54 / (CH.pw / (v.x1 - v.x0))));
      CH.groups.forEach(function (gr, i) {
        var x = sx(i); if (x < m.l - 10 || x > W - m.r + 10 || i % stride) return;
        o += '<text class="ax" x="' + x.toFixed(1) + '" y="' + (by + 17) + '" text-anchor="middle">' + esc(gr.label) + '</text><text class="ax" x="' + x.toFixed(1) + '" y="' + (by + 30) + '" text-anchor="middle" style="opacity:.75">n=' + gr.n + '</text>';
      });
    }
    var xtitle = isBox ? 'Group: ' + ({ day: 'production day', shift: 'shift', hour: 'hour of day', torp: 'torpedo', area: 'area' }[effGrp()]) : 'Time of weighing (IST)';
    o += '<text class="axt" x="' + (m.l + CH.pw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + xtitle + '</text>';
    o += '<text class="axt" transform="translate(14 ' + (m.t + CH.ph / 2) + ') rotate(-90)" text-anchor="middle">' + MEAS[g.measure].y + '</text>';
    if (!CH.rows.length) o += '<text class="ax" x="' + (m.l + CH.pw / 2) + '" y="' + (m.t + CH.ph / 2 - 24) + '" text-anchor="middle" style="font-size:13px">' + MEAS[g.measure].empty + '</text>';
    o += '</svg>';
    box.innerHTML = o;
    CH.svg = $('svg');
    if (g.pinned && !isBox) {
      var p = CH.pts.filter(function (q) { return key(q.r) === g.pinned; })[0];
      if (p) openPop(p, box); else if (!CH.rows.some(function (r) { return key(r) === g.pinned; })) g.pinned = null;
    }
  }
  function renderChart() {
    var g = S.g, isBox = g.type === 'box', rows = plotRows(), tol = WP.cfg.tolerance;
    $('chartTitle').textContent = MEAS[g.measure].title[isBox ? 0 : g.type === 'bars' ? 1 : 2];
    $('chartSub').textContent = describe(S.d) + ' · ' + rows.length + ' trip' + (rows.length === 1 ? '' : 's') + (isBox ? '. Hover a box for its statistics.' : '. Hover a ' + (g.type === 'bars' ? 'bar' : 'dot') + ' for details, select it to pin them.');
    $('legend').innerHTML = (isBox
      ? '<span><i class="sw" style="background:var(--neu-bg);border:1.5px solid var(--blue)"></i>Middle 50% (box)</span><span><i style="background:var(--ink);width:14px;height:3px;border-radius:0"></i>Median</span><span><i style="background:var(--ember)"></i>Outlier</span>'
      : '<span><i' + (g.type === 'bars' ? ' class="sw"' : '') + ' style="background:var(--ok)"></i>Within ±' + WP.fmt(tol, 1) + ' MT</span><span><i' + (g.type === 'bars' ? ' class="sw"' : '') + ' style="background:var(--ember)"></i>Outside</span>') +
      '<span><i class="sw" style="background:var(--ok-bg);border:1px dashed var(--ok)"></i>Tolerance zone</span>';
    $('hiWrap').hidden = isBox; $('grpWrap').hidden = !isBox;
    var torps = Array.from(new Set(rows.map(function (r) { return r.torp; }))).sort(cmpNat), sel = $('hiSel');
    sel.innerHTML = '<option value="">All</option>' + torps.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('');
    if (torps.indexOf(g.hi) < 0) g.hi = ''; sel.value = g.hi;
    $('grpSel').value = effGrp();
    $('chartNote').textContent = 'Scroll to zoom, Shift+scroll to zoom one axis, drag to pan, double-click to reset. ' + MEAS[g.measure].note;
    drawChart();
  }
  function setView(v) { S.g.view = v; drawChart(); }
  function zoom(f, cx, cy, mode) {
    var v = CH.view, fit = CH.fit;
    var nx0 = v.x0, nx1 = v.x1, ny0 = v.y0, ny1 = v.y1;
    var xmin = S.g.type === 'box' ? 0.8 : 5 * 60000, ymin = 0.05;
    if (mode !== 'y') { var c = cx == null ? (v.x0 + v.x1) / 2 : cx, a = c + (v.x0 - c) * f, b = c + (v.x1 - c) * f; if (b - a >= xmin && b - a <= (fit.x1 - fit.x0) * 3) { nx0 = a; nx1 = b; } }
    if (mode !== 'x') { var d = cy == null ? (v.y0 + v.y1) / 2 : cy, a2 = d + (v.y0 - d) * f, b2 = d + (v.y1 - d) * f; if (b2 - a2 >= ymin && b2 - a2 <= (fit.y1 - fit.y0) * 3) { ny0 = a2; ny1 = b2; } }
    setView({ x0: nx0, x1: nx1, y0: ny0, y1: ny1 });
  }
  function tipHtml(r) {
    if (S.g.measure !== 'net') {
      var gm = S.g.measure === 'gdiff', nm = gm ? 'gross' : 'tare';
      return '<b>Torpedo ' + esc(r.torp) + '</b> · Cast ' + esc(r.cast) + '<br>' + WP.dateTimeLabel(r.t) + ' IST<br>In-motion ' + nm + ' ' + WP.mt(gm ? r.inG : r.inT) + ' · Static ' + nm + ' ' + WP.mt(gm ? r.stG : r.stT) + '<br>' + (gm ? 'Gross' : 'Tare') + ' difference <b>' + WP.sgn(yv(r)) + ' MT</b>';
    }
    var st = statusOf(r.diff);
    return '<b>Torpedo ' + esc(r.torp) + '</b> · Cast ' + esc(r.cast) + '<br>' + WP.dateTimeLabel(r.t) + ' IST<br>In-motion ' + WP.mt(r.inN) + ' · Static ' + WP.mt(r.stN) + '<br>Difference <b>' + WP.sgn(r.diff) + ' MT</b> (' + st.t.toLowerCase() + ')';
  }
  function boxTip(gr) {
    return '<b>' + esc(gr.label) + '</b> · ' + gr.n + ' trips<br>Median ' + WP.sgn(gr.med) + ' MT<br>Middle 50%: ' + WP.sgn(gr.q1) + ' to ' + WP.sgn(gr.q3) + '<br>Range: ' + WP.sgn(gr.min) + ' to ' + WP.sgn(gr.max) + '<br>' + gr.outside + ' outside tolerance';
  }
  function openPop(pt, box) {
    var old = $('pop'); if (old) old.remove();
    var r = pt.r, st = statusOf(r.diff), el = document.createElement('div');
    el.className = 'pop'; el.id = 'pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Trip details');
    el.innerHTML = '<button type="button" class="x" aria-label="Close">×</button><h4>Torpedo ' + esc(r.torp) + '</h4>' +
      '<div class="kv"><span>Cast ID</span><b>' + esc(r.cast) + '</b></div><div class="kv"><span>Weighed</span><b>' + WP.dateTimeLabel(r.t) + '</b></div>' +
      (S.g.measure === 'net' ? ('<div class="kv"><span>In-motion net</span><b>' + WP.mt(r.inN) + '</b></div><div class="kv"><span>Static net</span><b>' + WP.mt(r.stN) + '</b></div>' +
      '<div class="kv"><span>Difference</span><b class="' + (WP.within(r.diff) ? 'ok' : 'bad') + '">' + WP.sgn(r.diff) + ' MT</b></div><div style="margin-top:8px">' + WP.pillHtml(st.k, st.t) + '</div>') :
      (S.g.measure === 'gdiff'
        ? '<div class="kv"><span>In-motion gross</span><b>' + WP.mt(r.inG) + '</b></div><div class="kv"><span>Static gross</span><b>' + WP.mt(r.stG) + '</b></div><div class="kv"><span>Gross difference</span><b>' + WP.sgn(r.gdiff) + ' MT</b></div>'
        : '<div class="kv"><span>In-motion tare</span><b>' + WP.mt(r.inT) + '</b></div><div class="kv"><span>Static tare</span><b>' + WP.mt(r.stT) + '</b></div><div class="kv"><span>Tare difference</span><b>' + WP.sgn(r.tdiff) + ' MT</b></div>'));
    box.appendChild(el);
    var left = pt.x + 16; if (left + 250 > CH.W) left = pt.x - 266;
    el.style.left = Math.max(4, left) + 'px'; el.style.top = Math.max(4, Math.min(pt.y - 20, CH.H - el.offsetHeight - 4)) + 'px';
    el.querySelector('.x').addEventListener('click', function (e) { e.stopPropagation(); S.g.pinned = null; drawChart(); });
    el.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    el.addEventListener('click', function (e) { e.stopPropagation(); });
  }
  function nearest(mx, my) {
    var best = null, bd = 11 * 11;
    if (S.g.type === 'bars') {
      var bs = Infinity;
      CH.pts.forEach(function (p) {
        var dx = Math.abs(p.x - mx); if (dx > Math.max(7, p.bw / 2 + 3)) return;
        var lo = Math.min(p.y, p.y0) - 5, hi = Math.max(p.y, p.y0) + 5, dy = my < lo ? lo - my : my > hi ? my - hi : 0;
        var sc = dx + dy * 0.5; if (dy < 12 && sc < bs) { bs = sc; best = p; }
      });
      return best;
    }
    CH.pts.forEach(function (p) { var d = (p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my); if (d < bd) { bd = d; best = p; } });
    return best;
  }
  function wireChart() {
    var box = $('plotBox');
    function local(e) { var rc = CH.svg.getBoundingClientRect(); return { x: e.clientX - rc.left, y: e.clientY - rc.top }; }
    box.addEventListener('mousedown', function (e) {
      if (!CH.svg || e.button !== 0 || !e.target.closest('svg')) return;
      var p = local(e); CH.drag = { x: p.x, y: p.y, v: Object.assign({}, CH.view), moved: false };
      e.preventDefault();
    });
    window.addEventListener('mousemove', function (e) {
      if (!CH.drag) return;
      var p = local(e), dx = p.x - CH.drag.x, dy = p.y - CH.drag.y;
      if (!CH.drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!CH.drag.moved) { CH.drag.moved = true; WP.tip.hide(); CH.svg.classList.add('drag'); }
      var v = CH.drag.v, xs = (v.x1 - v.x0) / CH.pw, ys = (v.y1 - v.y0) / CH.ph;
      S.g.view = { x0: v.x0 - dx * xs, x1: v.x1 - dx * xs, y0: v.y0 + dy * ys, y1: v.y1 + dy * ys };
      drawChart(); CH.svg.classList.add('drag');
    });
    window.addEventListener('mouseup', function (e) {
      var d = CH.drag; CH.drag = null; if (!d) return;
      if (CH.svg) CH.svg.classList.remove('drag');
      if (d.moved || S.g.type === 'box') return;
      var p = nearest(d.x, d.y);
      S.g.pinned = p && S.g.pinned !== key(p.r) ? key(p.r) : null; WP.tip.hide(); drawChart();
    });
    box.addEventListener('mousemove', function (e) {
      if (CH.drag || !CH.svg || !e.target.closest('svg')) return;
      var p = local(e);
      if (S.g.type === 'box') {
        var i = Math.round(CH.view.x0 + (p.x - CH.m.l) / CH.pw * (CH.view.x1 - CH.view.x0)), gr = CH.groups[i];
        var inside = p.x >= CH.m.l && p.x <= CH.m.l + CH.pw && p.y >= CH.m.t && p.y <= CH.m.t + CH.ph;
        var hov = gr && inside && Math.abs(CH.sx(i) - p.x) < Math.max(10, CH.pw / (CH.view.x1 - CH.view.x0) * 0.4) ? i : undefined;
        if (hov !== CH.hov) { CH.hov = hov; drawChart(); }
        if (hov != null) WP.tip.show(boxTip(gr), e.clientX, e.clientY); else WP.tip.hide();
        return;
      }
      var n = nearest(p.x, p.y);
      CH.svg.style.cursor = n ? 'pointer' : '';
      if (n) WP.tip.show(tipHtml(n.r), e.clientX, e.clientY); else WP.tip.hide();
    });
    box.addEventListener('mouseleave', function () { WP.tip.hide(); if (CH.hov != null) { CH.hov = undefined; drawChart(); } });
    box.addEventListener('wheel', function (e) {
      if (!CH.svg || !e.target.closest('svg')) return;
      e.preventDefault();
      var p = local(e), v = CH.view, f = Math.exp(e.deltaY * 0.0016);
      var cx = v.x0 + (p.x - CH.m.l) / CH.pw * (v.x1 - v.x0), cy = v.y0 + (1 - (p.y - CH.m.t) / CH.ph) * (v.y1 - v.y0);
      WP.tip.hide(); zoom(f, cx, cy, e.shiftKey ? 'x' : 'both');
    }, { passive: false });
    box.addEventListener('dblclick', function (e) { if (e.target.closest('svg')) setView(null); });
    $('zIn').addEventListener('click', function () { zoom(0.6, null, null, 'both'); });
    $('zOut').addEventListener('click', function () { zoom(1 / 0.6, null, null, 'both'); });
    $('zFit').addEventListener('click', function () { setView(null); });
    $('zTol').addEventListener('click', function () { var t = WP.cfg.tolerance * 2.2, v = CH.view; setView({ x0: v.x0, x1: v.x1, y0: -t, y1: t }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.g.pinned) { S.g.pinned = null; drawChart(); } });
    document.addEventListener('mousedown', function (e) { if (S.g.pinned && !e.target.closest('#plotBox')) { S.g.pinned = null; drawChart(); } });
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(drawChart, 120); });
    $('hiSel').addEventListener('change', function (e) { S.g.hi = e.target.value; drawChart(); });
    $('grpSel').addEventListener('change', function (e) { S.g.grp = e.target.value; S.g.view = null; renderChart(); });
    WP.seg('typeSeg', function (v) { S.g.type = v; S.g.view = null; S.g.pinned = null; CH.hov = undefined; renderChart(); });
    WP.seg('measureSeg', function (v) { S.g.measure = v; S.g.view = null; S.g.pinned = null; CH.hov = undefined; renderChart(); });
  }

  /* ---------- table ---------- */
  function tableRange() { return inRange(S.all, resolve(S.d)); }
  function filtered() {
    var f = S.t.f, cast = f.cast.trim().toLowerCase();
    var rows = tableRange().filter(function (r) {
      if (cast && String(r.cast).toLowerCase().indexOf(cast) < 0) return false;
      if (f.torp && r.torp !== f.torp) return false;
      if (f.area && r.area !== f.area) return false;
      if (f.shift && r.shift !== f.shift) return false;
      if (f.dir === 'hi' && !(r.diff > 0)) return false;
      if (f.dir === 'lo' && !(r.diff < 0)) return false;
      if (f.status === 'out' && (r.diff == null || WP.within(r.diff))) return false;
      if (f.status === 'in' && (r.diff == null || !WP.within(r.diff))) return false;
      if (f.status === 'inc' && r.diff != null) return false;
      if (f.min && Math.abs(r.diff) < f.min) return false;
      return true;
    });
    var cmp = {
      abs: function (a, b) { return (b.diff == null ? -1 : Math.abs(b.diff)) - (a.diff == null ? -1 : Math.abs(a.diff)); },
      time: function (a, b) { return (b.t - a.t) || (lastTime(b) - lastTime(a)); },   /* the Weighed column, newest first */
      torp: function (a, b) { return cmpNat(a.torp, b.torp) || b.t - a.t; },
      cast: function (a, b) { return cmpNat(a.cast, b.cast) || b.t - a.t; }
    }[f.sort];
    rows.sort(cmp);
    return WP.viewApply ? WP.viewApply(rows, statusOf) : rows;   /* view.js: admin table settings */
  }
  function renderTable() {
    var base = tableRange(), rows = filtered();
    var done = base.filter(function (r) { return r.diff != null; });
    $('diffNote').textContent = describe(S.d) + ': ' + base.length + ' trip' + (base.length === 1 ? '' : 's') + ', ' + done.length + ' with a difference, ' + done.filter(function (r) { return !WP.within(r.diff); }).length + ' outside ±' + WP.fmt(WP.cfg.tolerance, 1) + ' MT. Weights in MT; \u2014 means the view has no value yet.' + (S.undated ? ' ' + S.undated + ' row' + (S.undated === 1 ? '' : 's') + ' in the view ' + (S.undated === 1 ? 'has' : 'have') + ' no date and cannot be listed.' : '');
    var ts = Array.from(new Set(base.map(function (r) { return r.torp; }))).sort(cmpNat), sel = $('fTorp');
    sel.innerHTML = '<option value="">All</option>' + ts.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('');
    sel.value = ts.indexOf(S.t.f.torp) >= 0 ? S.t.f.torp : (S.t.f.torp = '');
    var vis = rows.slice(0, S.t.shown);
    $('tbody').innerHTML = vis.map(function (r) {
      var st = statusOf(r);
      return '<div class="tr" role="row"><div role="cell">' + WP.dateTimeLabel(r.t) + '</div><div role="cell">' + esc(r.cast) + '</div><div role="cell"><b>' + esc(r.torp) + '</b></div><div role="cell">' + esc(r.area) + '</div><div role="cell">' + r.shift + '</div>' +
        '<div role="cell" class="r">' + WP.fmt(r.stG) + '</div><div role="cell" class="r">' + WP.fmt(r.inG) + '</div>' +
        '<div role="cell" class="r">' + WP.fmt(r.stT) + '</div><div role="cell" class="r">' + WP.fmt(r.inT) + '</div>' +
        '<div role="cell" class="r">' + WP.fmt(r.stN) + '</div><div role="cell" class="r">' + WP.fmt(r.inN) + '</div><div role="cell" class="r">' + (r.diff == null ? '<b>\u2014</b>' : '<b class="' + (WP.within(r.diff) ? 'diff-in' : 'diff-out') + '">' + WP.sgn(r.diff) + '</b>') + '</div><div role="cell">' + WP.pillHtml(st.k, st.t.replace(' tolerance', '')) + '</div></div>';
    }).join('');
    $('tEmpty').hidden = rows.length > 0;
    $('tCount').textContent = 'Showing ' + vis.length + ' of ' + rows.length + ' trips';
    $('tFoot').textContent = rows.length ? 'Export includes all ' + rows.length + ' filtered trips, not only those shown.' : '';
    $('tMore').hidden = rows.length <= S.t.shown;
    $('exportBtn').disabled = !rows.length;
    if (WP.viewNote) WP.viewNote();
  }
  function wireTable() {
    var map = { fCast: 'cast', fTorp: 'torp', fArea: 'area', fShift: 'shift', fDir: 'dir', fStatus: 'status', fSort: 'sort' };
    Object.keys(map).forEach(function (id) {
      $(id).addEventListener(id === 'fCast' ? 'input' : 'change', function (e) { S.t.f[map[id]] = e.target.value; S.t.shown = PAGE; renderTable(); });
    });
    $('fMin').addEventListener('change', function (e) { S.t.f.min = +e.target.value; S.t.shown = PAGE; renderTable(); });
    $('fReset').addEventListener('click', function () {
      S.t.f = { cast: '', torp: '', area: '', shift: '', dir: '', status: '', min: 0, sort: 'time' }; S.t.shown = PAGE;
      $('fCast').value = ''; $('fArea').value = ''; $('fShift').value = ''; $('fDir').value = ''; $('fStatus').value = ''; $('fMin').value = '0'; $('fSort').value = 'time';
      renderTable();
    });
    $('tMore').addEventListener('click', function () { S.t.shown += PAGE; renderTable(); });
    $('exportBtn').addEventListener('click', doExport);
  }
  function msg(text, err) { var m = $('exportMsg'); m.textContent = text; m.className = 'note' + (err ? ' err' : ''); m.hidden = !text; }
  function doExport() {
    var rows = filtered();
    if (!rows.length) { msg('Nothing to export with the current filters.', true); return; }
    var f = S.t.f, active = { Period: describe(S.d) };
    if (f.cast) active['Cast ID'] = f.cast;
    if (f.torp) active.Torpedo = f.torp;
    if (f.area) active.Area = f.area;
    if (f.shift) active.Shift = f.shift;
    if (f.dir) active.Direction = f.dir === 'hi' ? 'Static higher' : 'In-motion higher';
    if (f.status) active.Status = f.status === 'out' ? 'Outside tolerance' : f.status === 'in' ? 'Inside tolerance' : 'Not complete';
    if (f.min) active['Min difference'] = f.min + ' MT';
    if (WP.viewExport) WP.viewExport(active);
    var btn = $('exportBtn'); btn.disabled = true; msg('Preparing Excel file…');
    fetch('/api/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'xlsx', scope: 'current_view', area: S.area, filters: active, visible_rows: rows.map(function (r) { return r.raw; }) })
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var cd = res.headers.get('Content-Disposition') || '', m = /filename=([^;]+)/.exec(cd);
      return res.blob().then(function (b) { return { b: b, name: m ? m[1].replace(/"/g, '') : 'IMWB_Weighbridge_Report.xlsx' }; });
    }).then(function (o) {
      var a = document.createElement('a'), u = URL.createObjectURL(o.b);
      a.href = u; a.download = o.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
      msg('Exported ' + rows.length + ' trips to ' + o.name + '.');
    }).catch(function () { msg('Export failed. Check the server connection and try again.', true); })
      .then(function () { btn.disabled = false; });
  }

  function renderPeriod() {
    var rg = resolve(S.d), n = inRange(S.all, rg).length, m = inRange(S.rows, rg).length;
    $('dNow').textContent = describe(S.d) + ' · ' + n + ' trip' + (n === 1 ? '' : 's') + (m === n ? '' : ' · ' + m + ' complete');
    var note = S.dbDown ? 'The plant database is unavailable. The figures below may be missing or out of date.' : S.d.note;
    $('dNote').textContent = note || ''; $('dNote').hidden = !note;
  }
  function renderAll() { renderPeriod(); renderCards(); renderSummary(); renderChart(); renderTable(); }

  document.addEventListener('DOMContentLoaded', function () {
    $('tolTxt').textContent = WP.fmt(WP.cfg.tolerance, 1);
    $('tgtTxt').textContent = WP.fmt(WP.cfg.target, 0);
    WP.seg('areaSeg', function (v) { S.area = v; S.g.pinned = null; S.g.view = null; S.t.shown = PAGE; S.first = true; load(); });
    wireCards(); wireChart(); wireTable();
    function datePicked() {
      S.c.key = null; S.g.view = null; S.g.pinned = null; S.g.hi = ''; S.t.shown = PAGE; S.d.note = '';
      S.d.auto = false;   /* the user chose a date: stop following the clock */
      renderAll();
    }
    WP.seg('dPresetSeg', function (v) { S.d.preset = v; S.d.from = S.d.to = ''; S.d.pd = false; syncRange(S.d, 'dPresetSeg', 'dFrom', 'dTo'); datePicked(); });
    wireDate('d', S.d, 'dPresetSeg', datePicked);
    syncRange(S.d, 'dPresetSeg', 'dFrom', 'dTo');
    renderAll(); load();
    /* every 5 s: fast poll of the current production cycle (the history is loaded only once, above) */
    setInterval(function () { load(true); }, 5000);
  });
})();

/* ===== Insights page ===== */
/* Insights page. Decisions are rules applied to the last 7 days of complete trips. */
(function () {
  'use strict';
  if (!(document.body.getAttribute('data-page') === 'insights')) return;
  var WP = window.WP, $ = WP.$, esc = WP.esc, DAY = 86400000;
  var S = { all: [], rows: [], tol: WP.cfg.tolerance };

  function pctStr(v) { return v == null ? '—' : WP.fmt(v, 1) + '%'; }
  function passAt(rows, tol) {
    if (!rows.length) return { n: 0, pass: 0, pct: null };
    var p = rows.filter(function (r) { return Math.abs(r.diff) <= tol + 1e-9; }).length;
    return { n: rows.length, pass: p, pct: p / rows.length * 100 };
  }
  function confidence(n) { return n >= 200 ? 'High · ' + n + ' trips' : n >= 50 ? 'Medium · ' + n + ' trips' : 'Low · only ' + n + ' trips'; }
  function shiftStats() {
    var o = {};
    ['C', 'A', 'B'].forEach(function (s) {
      var rs = S.rows.filter(function (r) { return r.shift === s; });
      o[s] = { rows: rs, st: WP.stats(rs) };
      o[s].sx = WP.shiftStatus(o[s].st);
    });
    return o;
  }
  function terciles() {
    var xs = S.rows.map(function (r) { return r.stN; }).filter(function (v) { return v != null; }).sort(function (a, b) { return a - b; });
    if (xs.length < 3) return null;
    return [xs[Math.floor(xs.length / 3)], xs[Math.floor(xs.length * 2 / 3)]];
  }
  function band(v, q) { return v < q[0] ? 0 : v < q[1] ? 1 : 2; }

  /* ---------- decisions ---------- */
  var DECS = [];
  function buildDecisions() {
    var ss = shiftStats(), n = S.rows.length, tol = WP.cfg.tolerance, out = [];
    if (!n) { DECS = []; return; }
    var ready = ['A', 'B', 'C'].filter(function (s) { return ss[s].sx.k === 'ok'; });
    var tripsReady = ready.reduce(function (t, s) { return t + ss[s].st.n; }, 0);
    function ev(s) { return 'Shift ' + s + ': ' + pctStr(ss[s].st.pct) + ' within ±' + WP.fmt(tol, 1) + ' MT, average bias ' + WP.sgn(ss[s].st.bias) + ' MT'; }
    if (ready.length) {
      out.push({
        n: 1, k: 'ok', rec: 'Recommend: approve',
        title: 'Rely on in-motion weighing for Shift' + (ready.length > 1 ? 's ' + ready.join(' and ') : ' ' + ready[0]),
        evidence: ready.map(ev).join('. ') + '.',
        impact: 'Removes the second, static weighing on about ' + tripsReady + ' trips a week and frees the static bridge for exceptions.',
        owner: 'Plant head', conf: confidence(n)
      });
    } else {
      out.push({
        n: 1, k: 'bad', rec: 'Recommend: hold',
        title: 'Keep static weighing on every shift for now',
        evidence: ['A', 'B', 'C'].filter(function (s) { return ss[s].st.n; }).map(ev).join('. ') + '.',
        impact: 'No shift meets the bar (at least ' + WP.fmt(WP.cfg.target, 0) + '% within tolerance and average bias within ±0.3 MT).',
        owner: 'Plant head', conf: confidence(n)
      });
    }
    var worst = ['A', 'B', 'C'].filter(function (s) { return ss[s].st.n; }).sort(function (a, b) { return Math.abs(ss[b].st.bias) - Math.abs(ss[a].st.bias); })[0];
    if (worst && ss[worst].sx.k !== 'ok') {
      var outAll = S.rows.filter(function (r) { return !WP.within(r.diff); }).length;
      var outW = ss[worst].rows.filter(function (r) { return !WP.within(r.diff); }).length;
      var share = outAll ? outW / outAll * 100 : null;
      var q = terciles(), heavy = '';
      if (q) {
        var hv = ss[worst].rows.filter(function (r) { return band(r.stN, q) === 2; });
        if (hv.length) heavy = ' Heavy loads average ' + WP.sgn(WP.stats(hv).bias) + ' MT.';
      }
      out.push({
        n: 2, k: 'warn', rec: 'Recommend: do now',
        title: 'Recalibrate the in-motion bridge before relying on it on Shift ' + worst,
        evidence: ev(worst) + '.' + heavy,
        impact: share != null ? 'Shift ' + worst + ' has ' + outW + ' of the ' + outAll + ' trips outside tolerance (' + WP.fmt(share, 0) + '%). Fixing it should lift the overall pass rate.' : 'Shift ' + worst + ' has the largest bias.',
        owner: 'Instrumentation', conf: confidence(ss[worst].st.n)
      });
    } else {
      out.push({
        n: 2, k: 'ok', rec: 'Recommend: no action',
        title: 'No recalibration needed this week',
        evidence: 'Every shift with data meets the bar. Largest average bias is ' + (worst ? WP.sgn(ss[worst].st.bias) + ' MT on Shift ' + worst : 'not available') + '.',
        impact: 'Keep monitoring. Revisit if a shift drops below ' + WP.fmt(WP.cfg.target, 0) + '%.',
        owner: 'Instrumentation', conf: confidence(n)
      });
    }
    var lo = passAt(S.rows, 0.5), cur = passAt(S.rows, tol), hi = passAt(S.rows, 1.5);
    out.push({
      n: 3, k: 'neu', rec: 'Recommend: decide',
      title: 'Confirm the official tolerance and the ' + WP.fmt(WP.cfg.target, 0) + '% pass target',
      evidence: 'The same week passes ' + pctStr(lo.pct) + ' at ±0.5 MT, ' + pctStr(cur.pct) + ' at ±' + WP.fmt(tol, 1) + ' MT (current) and ' + pctStr(hi.pct) + ' at ±1.5 MT.',
      impact: 'Gives operators one agreed limit, and gives this dashboard a verdict that holds up when challenged.',
      owner: 'Quality head', conf: confidence(n) + ' · needs a policy call'
    });
    DECS = out;
  }
  function renderDecisions() {
    var box = $('decisions');
    if (!DECS.length) { box.innerHTML = '<article class="card"><p class="sub">Not enough complete trips in the last 7 days to make recommendations.</p></article>'; return; }
    box.innerHTML = DECS.map(function (d) {
      return '<article class="card dec"><div class="shift-top"><span class="q">Decision ' + d.n + '</span>' + WP.pillHtml(d.k, d.rec) + '</div>' +
        '<h2 class="a">' + esc(d.title) + '</h2>' +
        '<div><div class="q">Evidence</div><div class="why">' + esc(d.evidence) + '</div></div>' +
        '<div><div class="q">What it changes</div><div class="why">' + esc(d.impact) + '</div></div>' +
        '<div class="conf">Proposed owner <b>' + esc(d.owner) + '</b> · Confidence <b>' + esc(d.conf) + '</b></div></article>';
    }).join('');
  }

  /* ---------- material gap by production day ---------- */
  function renderGap() {
    var byDay = {};
    S.rows.forEach(function (r) { (byDay[r.pd] = byDay[r.pd] || []).push(r); });
    var days = Object.keys(byDay).sort();
    var tot = S.rows.reduce(function (t, r) { return t + r.diff; }, 0), moved = S.rows.reduce(function (t, r) { return t + (r.stN || 0); }, 0);
    $('gapSub').textContent = S.rows.length
      ? 'Daily total of static minus in-motion, in MT. ' + WP.sgn(tot, 1) + ' MT for the week, ' + WP.fmt(moved ? Math.abs(tot) / moved * 100 : 0, 2) + '% of the ' + WP.fmt(moved, 0) + ' MT weighed.'
      : 'No complete trips in the last 7 days.';
    var max = Math.max.apply(null, days.map(function (d) { return Math.abs(byDay[d].reduce(function (t, r) { return t + r.diff; }, 0)); }).concat([1]));
    $('gapRows').innerHTML = days.map(function (d) {
      var rs = byDay[d], sum = rs.reduce(function (t, r) { return t + r.diff; }, 0), w = Math.abs(sum) / max * 50;
      var out = rs.filter(function (r) { return !WP.within(r.diff); }).length;
      return '<div class="gap-row"><span>' + esc(WP.pdLabel(d)) + '<br><span class="sub">' + rs.length + ' trips · ' + out + ' outside</span></span>' +
        '<div class="gap-track" aria-hidden="true"><div class="gap-zero"></div><div class="gap-fill ' + (sum >= 0 ? 'pos' : 'neg') + '" style="' + (sum >= 0 ? 'left:50%' : 'right:50%') + ';width:' + w.toFixed(1) + '%"></div></div>' +
        '<span class="num">' + WP.sgn(sum, 1) + ' MT</span></div>';
    }).join('');
    var pos = days.filter(function (d) { return byDay[d].reduce(function (t, r) { return t + r.diff; }, 0) > 0; }).length;
    $('gapRead').textContent = !days.length ? '' : pos === days.length
      ? 'The gap is positive every day. A steady offset like this can be corrected with calibration. Random error could not.'
      : pos === 0 ? 'The gap is negative every day, so in-motion reads consistently higher than static.'
        : 'The gap changes sign between days, which points to random error more than a steady offset.';
  }

  /* ---------- tolerance what-if ---------- */
  function renderWhatIf() {
    var opts = [0.5, 1, 1.5, 2];
    if (opts.indexOf(WP.cfg.tolerance) < 0) opts.push(WP.cfg.tolerance);
    opts.sort(function (a, b) { return a - b; });
    $('whatif').innerHTML = opts.map(function (o) {
      var p = passAt(S.rows, o);
      return '<button type="button" class="wi" data-o="' + o + '" aria-pressed="' + (o === S.tol ? 'true' : 'false') + '"><div class="t">±' + WP.fmt(o, 1) + ' MT' + (o === WP.cfg.tolerance ? ' (current)' : '') + '</div><div class="v">' + pctStr(p.pct) + '</div></button>';
    }).join('');
    var p = passAt(S.rows, S.tol);
    $('wiPct').textContent = pctStr(p.pct);
    $('wiFlag').textContent = p.n ? (p.n - p.pass) + ' of ' + p.n : '—';
    $('wiBar').style.width = (p.pct || 0).toFixed(1) + '%';
    $('wiRead').textContent = !p.n ? '' : p.pct >= WP.cfg.target
      ? 'At ±' + WP.fmt(S.tol, 1) + ' MT the week meets the ' + WP.fmt(WP.cfg.target, 0) + '% target.'
      : 'At ±' + WP.fmt(S.tol, 1) + ' MT the week is ' + WP.fmt(WP.cfg.target - p.pct, 1) + ' points short of the ' + WP.fmt(WP.cfg.target, 0) + '% target.';
  }

  /* ---------- heatmap ---------- */
  function renderHeat() {
    var q = terciles(), box = $('heat');
    if (!q) { box.innerHTML = '<div class="h" style="grid-column:1/-1">Not enough trips yet.</div>'; $('heatRead').textContent = ''; return; }
    var labels = ['Under ' + WP.fmt(q[0], 0) + ' MT', WP.fmt(q[0], 0) + '–' + WP.fmt(q[1], 0) + ' MT', 'Over ' + WP.fmt(q[1], 0) + ' MT'];
    var cells = {}, maxAbs = 0.01;
    ['C', 'A', 'B'].forEach(function (s) {
      cells[s] = [[], [], []];
      S.rows.filter(function (r) { return r.shift === s && r.stN != null; }).forEach(function (r) { cells[s][band(r.stN, q)].push(r); });
    });
    var best = null;
    var html = '<div></div>' + labels.map(function (l) { return '<div class="h" role="columnheader" style="text-align:center">' + esc(l) + '</div>'; }).join('');
    ['C', 'A', 'B'].forEach(function (s) {
      cells[s].forEach(function (rs) { if (rs.length) maxAbs = Math.max(maxAbs, Math.abs(WP.stats(rs).bias)); });
    });
    ['C', 'A', 'B'].forEach(function (s) {
      var tot = cells[s].reduce(function (t, c) { return t + c.length; }, 0);
      html += '<div class="h" role="rowheader">Shift ' + s + '<br><small>' + tot + ' trips</small></div>';
      cells[s].forEach(function (rs, i) {
        if (!rs.length) { html += '<div class="c" role="cell" style="background:var(--track)">—</div>'; return; }
        var b = WP.stats(rs).bias, a = Math.abs(b) / maxAbs * 70 + 8;
        if (!best || Math.abs(b) > Math.abs(best.b)) best = { s: s, i: i, b: b, n: rs.length };
        html += '<div class="c" role="cell" style="background:color-mix(in srgb,' + (b >= 0 ? 'var(--blue)' : 'var(--ember)') + ' ' + a.toFixed(0) + '%,var(--card));color:var(--ink)"><b>' + WP.sgn(b) + '</b><small>' + rs.length + ' trips</small></div>';
      });
    });
    box.innerHTML = html;
    $('heatRead').textContent = best ? 'Largest gap: Shift ' + best.s + ', ' + labels[best.i].toLowerCase() + ', averaging ' + WP.sgn(best.b) + ' MT over ' + best.n + ' trips. Load bands are thirds of this week\'s static net weights.' : '';
  }

  /* ---------- patterns ---------- */
  function renderPatterns() {
    var h = '<div class="sub" style="margin:6px 0">In tolerance by blast furnace</div>';
    ['BF1', 'BF2'].forEach(function (a) {
      var rs = S.rows.filter(function (r) { return r.area === a; }), p = passAt(rs, WP.cfg.tolerance);
      h += '<div class="list-row"><span>' + a + '</span><span><b>' + pctStr(p.pct) + '</b> <span class="m">· ' + rs.length + ' trips</span></span></div>';
    });
    var outRows = S.rows.filter(function (r) { return !WP.within(r.diff); }), by = {};
    outRows.forEach(function (r) { by[r.torp] = (by[r.torp] || 0) + 1; });
    var top = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; })[0];
    h += '<div class="sub" style="margin:14px 0 6px">Torpedo most often outside tolerance</div>';
    h += top && by[top] >= 3
      ? '<div class="why" style="font-size:13px;color:var(--ink2)">Torpedo ' + esc(top) + ' is in ' + by[top] + ' of the ' + outRows.length + ' trips outside tolerance. Checking one vessel is cheaper than recalibrating a scale, so look at it first.</div>'
      : '<div class="why" style="font-size:13px;color:var(--ink2)">No single torpedo stands out this week.</div>';
    var from = WP.plantNow() - 7 * DAY, all7 = S.all.filter(function (r) { return r.t >= from; }), miss = all7.length - S.rows.length;
    h += '<div class="sub" style="margin:14px 0 6px">Missing readings</div><div class="why" style="font-size:13px;color:var(--ink2)">' +
      (all7.length ? miss + ' of ' + all7.length + ' trips (' + WP.fmt(miss / all7.length * 100, 1) + '%) lack a complete matched reading. They are left out of every figure here.' : 'No trips in the last 7 days.') + '</div>';
    $('patterns').innerHTML = h;
  }

  /* ---------- actions ---------- */
  function renderActions() {
    var items = DECS.map(function (d) { return { t: d.title, o: d.owner }; });
    if (DECS.length) items.push({ t: 'Re-run this review one week after any recalibration', o: 'Quality head' });
    $('actions').innerHTML = items.length ? items.map(function (a) {
      return '<div class="act"><div style="flex:1"><b>' + esc(a.t) + '</b><p>Proposed owner: ' + esc(a.o) + ' · Due: to be agreed</p></div>' + WP.pillHtml('neu', 'Proposed') + '</div>';
    }).join('') : '<div class="empty">No actions proposed yet.</div>';
  }

  function renderInterp(j) {
    $('interpSub').textContent = j && j.production_date ? 'Production day ' + WP.pdLabel(j.production_date) + ' · from the server analysis' : '';
    $('interp').innerHTML = (j && j.interpretation || []).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') || '<li>No analysis available yet.</li>';
  }

  function renderAll() {
    S.rows = S.all.filter(function (r) { return r.ok && r.t >= WP.plantNow() - 7 * DAY; });
    buildDecisions(); renderDecisions(); renderGap(); renderWhatIf(); renderHeat(); renderPatterns(); renderActions();
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('tolTxt').textContent = WP.fmt(WP.cfg.tolerance, 1);
    $('tgtTxt').textContent = WP.fmt(WP.cfg.target, 0);
    $('whatif').addEventListener('click', function (e) {
      var b = e.target.closest('.wi'); if (!b) return;
      S.tol = +b.getAttribute('data-o'); renderWhatIf();
    });
    function load() {
      WP.getJSON('/api/dashboard?days=all&area=ALL').then(function (j) {
        S.all = (j.rows || []).map(WP.mapRow).filter(function (r) { return !isNaN(r.t) && !WP.isStaleEmpty(r); });
        WP.setLive(true, 'Live · updated ' + WP.hhmm(WP.plantNow()) + ' IST');
        renderAll();
      }).catch(function (e) { WP.setLive(false, e && e.status === 503 ? 'Database unavailable' : 'Cannot reach server'); });
      WP.getJSON('/api/insights?area=ALL').then(renderInterp).catch(function () { renderInterp(null); });
    }
    load(); setInterval(load, 30000);
  });
})();

/* ===== Admin page ===== */
/* Admin page: polls /api/admin/stats every 5 seconds. */
(function () {
  'use strict';
  if (!(document.body.getAttribute('data-page') === 'admin.page' && window.ADMIN_OK)) return;
  var WP = window.WP, $ = WP.$, esc = WP.esc;
  var PAGE_NAMES = { '/api/dashboard': 'Dashboard data', '/api/insights': 'Insights data', '/api/export': 'Excel export (POST)', '/api/export.csv': 'CSV export', '/': 'Overview page', '/insights': 'Insights page' };

  function ago(sec) {
    if (sec < 5) return 'just now';
    if (sec < 60) return Math.round(sec) + ' s ago';
    if (sec < 3600) return Math.round(sec / 60) + ' min ago';
    return Math.round(sec / 3600) + ' h ago';
  }
  function clock(ts) {
    var d = new Date(ts * 1000 + 5.5 * 3600 * 1000);
    return WP.pad(d.getUTCHours()) + ':' + WP.pad(d.getUTCMinutes()) + ':' + WP.pad(d.getUTCSeconds());
  }
  function ms(v) { return v == null ? '—' : (v < 10 ? v.toFixed(1) : Math.round(v)) + ' ms'; }

  function bars(id, series, key, tip, errKey) {
    var el = $(id), W = 600, H = 150, n = series.length, bw = W / n;
    var max = Math.max.apply(null, series.map(function (s) { return s[key]; }).concat([1]));
    var top = max <= 5 ? 5 : Math.ceil(max / 5) * 5;
    var o = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(key) + ' chart">';
    [0.5, 1].forEach(function (f) { var y = H - f * (H - 4); o += '<line class="g" x1="0" x2="' + W + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/>'; });
    series.forEach(function (s, i) {
      var h = s[key] / top * (H - 4), x = i * bw;
      o += '<rect class="b" data-i="' + i + '" x="' + (x + 1).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(1, bw - 2).toFixed(1) + '" height="' + Math.max(h, s[key] ? 1.5 : 0).toFixed(1) + '"/>';
      if (errKey && s[errKey]) { var eh = s[errKey] / top * (H - 4); o += '<rect class="e" x="' + (x + 1).toFixed(1) + '" y="' + (H - eh).toFixed(1) + '" width="' + Math.max(1, bw - 2).toFixed(1) + '" height="' + eh.toFixed(1) + '"/>'; }
    });
    o += '</svg><span class="mx">' + top + '</span>';
    el.innerHTML = o; el._s = series; el._tip = tip;
  }
  function area(id, series, key, tip) {
    var el = $(id), W = 600, H = 150, n = series.length;
    var lo = Math.min.apply(null, series.map(function (s) { return s[key]; })), hi = Math.max.apply(null, series.map(function (s) { return s[key]; }).concat([1]));
    var base = lo === hi ? 0 : Math.max(0, lo - (hi - lo) * 0.15), span = (hi - base) || 1;
    var pts = series.map(function (s, i) { return [(n > 1 ? i / (n - 1) : 1) * W, H - 4 - (s[key] - base) / span * (H - 12)]; });
    var path = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(key) + ' over time"><path class="ar" d="' + path + ' L' + W + ' ' + H + ' L0 ' + H + ' Z"/><path class="ln" d="' + path + '"/></svg><span class="mx">' + hi + '</span>';
    el._s = series; el._tip = tip;
  }
  function wireChart(id) {
    var el = $(id);
    el.addEventListener('mousemove', function (e) {
      var svg = el.querySelector('svg'); if (!svg || !el._s || !el._tip) return;
      var rc = svg.getBoundingClientRect(), i = Math.min(el._s.length - 1, Math.max(0, Math.floor((e.clientX - rc.left) / rc.width * el._s.length)));
      WP.tip.show(el._tip(el._s[i]), e.clientX, e.clientY);
    });
    el.addEventListener('mouseleave', WP.tip.hide);
  }
  function dayLab(iso) { return WP.dayLabel(WP.parseWall(iso + ' 00:00:00')); }
  function dtLab(ts) { var d = new Date(ts * 1000 + 5.5 * 3600 * 1000); return WP.dayLabel(d.getTime()) + ' ' + WP.pad(d.getUTCHours()) + ':' + WP.pad(d.getUTCMinutes()); }
  function bytes(n) { return n == null ? '—' : n < 1024 ? n + ' bytes' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }

  function renderUsage(u) {
    if (!u) return;
    $('usErr').hidden = !u.error; $('usErr').textContent = u.error || '';
    $('usSub').textContent = !u.enabled ? 'Logging is switched off (USAGE_LOG=0)'
      : u.first_seen ? 'Recording since ' + dtLab(u.first_seen) + ' IST' : 'No visits recorded yet';
    var cells = [
      ['Different users to date', u.total_users], ['Different computers to date', u.total_computers],
      ['Visits to date', u.total_visits], ['New users this week', u.week_new],
      ['Users this week', u.week_users], ['Users today', u.today_users + (u.today_new ? ' (' + u.today_new + ' new)' : '')]
    ];
    $('usKpi').innerHTML = cells.map(function (x) { return '<div class="stat"><div class="t">' + x[0] + '</div><div class="v">' + esc(x[1]) + '</div></div>'; }).join('');
    var dl = u.daily;
    bars('chDaily', dl, 'users', function (s) { return '<b>' + dayLab(s.date) + '</b><br>' + s.users + ' different users<br>' + s.new + ' new, ' + s.visits + ' visits'; });
    area('chTotal', dl, 'total', function (s) { return '<b>' + dayLab(s.date) + '</b><br>' + s.total + ' users to date'; });
    var ax = '<span>' + dayLab(dl[0].date) + '</span><span>' + dayLab(dl[Math.floor(dl.length / 2)].date) + '</span><span>' + dayLab(dl[dl.length - 1].date) + '</span>';
    $('usAx1').innerHTML = ax; $('usAx2').innerHTML = ax;
    $('usPc').innerHTML = u.computers.length ? u.computers.map(function (c) {
      return '<div class="tr" role="row"><div><b>' + esc(c.ip) + '</b></div><div>' + esc(c.browsers.join(', ')) + '</div><div>' + dtLab(c.first) + '</div><div>' + dtLab(c.last) + '</div><div class="r">' + c.days + '</div><div class="r">' + c.visits + '</div></div>';
    }).join('') : '<div class="empty">No computers recorded yet.</div>';
    $('usFile').innerHTML = u.enabled
      ? 'Log file: <b>' + esc(u.path) + '</b> · ' + u.lines + ' lines · ' + bytes(u.size_bytes) + (u.last_write ? ' · last written ' + dtLab(u.last_write) + ' IST' : '') +
        ' · <a href="/admin/usage.csv" style="text-decoration:underline">Download daily summary (Excel)</a> · <a href="/admin/usage.jsonl" style="text-decoration:underline">Download raw log</a>. A "user" is one browser; the same person on two browsers counts twice.'
      : '';
  }

  function health(d) {
    var thr = d.worker_threads, lat = d.latency_5m, inf = d.inflight_peak_1m, errPct = lat.n ? lat.errors / lat.n * 100 : 0;
    var k = 'ok', t = 'Healthy', why = [];
    if (errPct > 5) { k = 'bad'; t = 'Errors'; why.push(errPct.toFixed(0) + '% of requests failed in the last 5 minutes'); }
    if (thr && inf >= thr) { k = 'bad'; t = 'At capacity'; why.push('all ' + thr + ' worker threads were busy at the same time'); }
    else if (thr && inf >= thr * 0.7 && k === 'ok') { k = 'warn'; t = 'Busy'; why.push(inf + ' of ' + thr + ' worker threads were busy at once'); }
    if (lat.p95 != null && lat.p95 > 1500) { if (k === 'ok') { k = 'warn'; t = 'Slow'; } why.push('the slowest 5% of requests took over ' + ms(lat.p95)); }
    if (!lat.n) return { k: 'neu', t: 'No traffic', msg: 'No requests in the last 5 minutes.' };
    return { k: k, t: t, msg: why.length ? why.join('; ') + '.' : 'Typical request took ' + ms(lat.p50) + '; the slowest 5% took ' + ms(lat.p95) + (thr ? '; at most ' + inf + ' of ' + thr + ' worker threads were busy at once.' : '.') };
  }

  function render(d) {
    $('adSub').textContent = 'Updated ' + clock(d.now) + ' IST · refreshes every 5 seconds · server up ' + ago(d.uptime_s).replace(' ago', '');
    $('adWin').textContent = d.active_window_s;
    $('kNow').textContent = d.active_now; $('kNowS').textContent = 'requested data in the last ' + d.active_window_s + ' s';
    $('k5').textContent = d.active_5m; $('kDay').textContent = d.unique_today;
    $('kReq').textContent = d.requests_last_min; $('kReqS').textContent = d.requests_total + ' since start';
    $('kIn').textContent = d.inflight;
    $('kInS').textContent = 'busiest this minute: ' + d.inflight_peak_1m + (d.worker_threads ? ' of ' + d.worker_threads + ' threads' : '');
    var h = health(d); $('adHealth').className = 'pill ' + h.k; $('adHealth').textContent = h.t; $('adVerdict').textContent = h.msg;
    bars('chUsers', d.series, 'users', function (s) { return '<b>' + clock(s.t) + '</b><br>' + s.users + ' people'; });
    bars('chReq', d.series, 'req', function (s) { return '<b>' + clock(s.t) + '</b><br>' + s.req + ' requests' + (s.err ? '<br>' + s.err + ' errors' : ''); }, 'err');
    renderUsage(d.usage);

    var l = d.latency_5m, c = d.cache;
    var cells = [
      ['Typical response', ms(l.p50)], ['Slowest 5%', ms(l.p95)], ['Slowest', ms(l.max)], ['Requests (5 min)', l.n],
      ['Served from cache', c.hit_pct == null ? '—' : c.hit_pct + '%'], ['Errors (5 min)', l.errors],
      ['Worker threads', d.worker_threads || 'unknown'], ['Data source', d.data_source],
      ['Cache lifetime', d.cache_ttl_s > 0 ? d.cache_ttl_s + ' s' : 'off'], ['Peak at once', d.inflight_peak],
      ['Last database error', d.db_error ? String(d.db_error).slice(0, 160) : 'none']
    ];
    $('adCap').innerHTML = cells.map(function (x) { return '<div class="stat"><div class="t">' + x[0] + '</div><div class="v">' + esc(x[1]) + '</div></div>'; }).join('');

    $('adEp').innerHTML = d.endpoints.length ? d.endpoints.map(function (e) {
      return '<div class="tr" role="row"><div><b>' + esc(PAGE_NAMES[e.endpoint] || e.endpoint) + '</b><br><span class="sub">' + esc(e.endpoint) + '</span></div><div class="r">' + e.recent + '</div><div class="r">' + e.total + '</div><div class="r">' + ms(e.avg_ms) + '</div><div class="r">' + ms(e.p95_ms) + '</div><div class="r">' + (e.cache_pct == null ? '—' : e.cache_pct + '%') + '</div><div class="r">' + e.errors + '</div></div>';
    }).join('') : '<div class="empty">No requests yet.</div>';

    $('adWhoSub').textContent = d.visitors.length + ' most recent visitors · ' + d.active_now + ' active now';
    $('adWhoEmpty').hidden = d.visitors.length > 0;
    $('adWho').innerHTML = d.visitors.map(function (v) {
      var a = d.now - v.last;
      return '<div class="tr" role="row"><div><code>#' + esc(v.id) + '</code></div><div>' + esc(v.ip) + '</div><div>' + esc(v.browser) + '</div><div>' + esc(v.page || '—') + '</div><div>' + clock(v.first) + '</div><div>' + ago(a) + '</div><div class="r">' + v.requests + '</div><div>' + WP.pillHtml(v.active ? 'ok' : 'neu', v.active ? 'Active' : 'Idle') + '</div></div>';
    }).join('');
    WP.setLive(true, 'Admin · updated ' + clock(d.now) + ' IST');
  }

  function load() {
    fetch('/api/admin/stats', { cache: 'no-store' }).then(function (r) {
      if (r.status === 401 || r.status === 403 || r.status === 429) { location.reload(); throw new Error('auth'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(render).catch(function (e) { if (e.message !== 'auth') WP.setLive(false, 'Cannot reach server'); });
  }
  /* Tolerance settings: saved on the server, used by every dashboard page. */
  function wireSettings() {
    var form = $('tolForm'); if (!form) return;
    var msg = $('tolMsg');
    function say(t, bad) { msg.textContent = t; msg.style.color = bad ? 'var(--bad-fg)' : 'var(--ok-fg)'; }
    function send(body) {
      $('tolSave').disabled = true;
      fetch('/api/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
        .then(function (r) {
          if (r.status === 401 || r.status === 403 || r.status === 429) { location.reload(); throw new Error('auth'); }
          return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
        })
        .then(function (j) {
          $('tolIn').value = j.tolerance; $('tgtIn').value = j.target;
          say(body.reset ? 'Back to the default: ±' + j.tolerance + ' MT, ' + j.target + '%.' : 'Saved: ±' + j.tolerance + ' MT, pass target ' + j.target + '%.', false);
        })
        .catch(function (e) { if (e.message !== 'auth') say(e.message, true); })
        .then(function () { $('tolSave').disabled = false; });
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      send({ tolerance: parseFloat($('tolIn').value), target: parseFloat($('tgtIn').value) });
    });
    $('tolReset').addEventListener('click', function () { send({ reset: true }); });
  }
  document.addEventListener('DOMContentLoaded', function () {
    wireSettings();
    wireChart('chUsers'); wireChart('chReq'); wireChart('chDaily'); wireChart('chTotal');
    load(); setInterval(load, 5000);
  });
})();

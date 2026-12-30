/* Admin-controlled table view: hide trips whose difference is beyond a +/- limit, and per-column filter / sort.
   Loaded before app.js. Column filters are on by default; the limit and sorting are switched on in /admin. */
(function () {
  'use strict';
  var WP = window.WP = window.WP || {};
  var V = WP.view || { limit_on: false, limit_mt: 45, filter_cols: [], sort_cols: [] };
  /* Same order as the columns of the Trips table. */
  var COLS = ['weighed', 'cast', 'torp', 'area', 'shift', 'stG', 'inG', 'stT', 'inT', 'stN', 'inN', 'diff', 'status'];
  var NUMERIC = ['stG', 'inG', 'stT', 'inT', 'stN', 'inN', 'diff'];
  var BUILT_IN = ['cast', 'torp', 'area', 'shift', 'status'];   /* these already have a filter on the dashboard */
  var text = {}, sortCol = null, sortDir = 1, hidden = 0;
  var $ = function (id) { return document.getElementById(id); };

  /* Number filter: "400" (part of the value), ">400", "<=120", "=5.5", "-2..2" (from..to). */
  function numberMatch(v, q) {
    if (v == null || isNaN(v)) return false;
    q = q.replace(/[\s,]/g, '').replace(/\u2212/g, '-');
    var m = /^(-?\d*\.?\d+)\.\.(-?\d*\.?\d+)$/.exec(q);
    if (m) return v >= Math.min(+m[1], +m[2]) - 1e-9 && v <= Math.max(+m[1], +m[2]) + 1e-9;
    m = /^(>=|<=|>|<|=)(.*)$/.exec(q);
    if (m) {
      if (m[2] === '' || isNaN(m[2])) return true;   /* still being typed */
      var x = +m[2];
      return m[1] === '>' ? v > x : m[1] === '<' ? v < x : m[1] === '>=' ? v >= x - 1e-9 : m[1] === '<=' ? v <= x + 1e-9 : Math.abs(v - x) < 0.005;
    }
    return v.toFixed(2).indexOf(q) >= 0;
  }

  WP.viewApply = function (rows, statusOf) {
    hidden = 0;
    var out = rows.slice();
    if (V.limit_on) {
      out = out.filter(function (r) {
        var hide = r.diff != null && Math.abs(r.diff) > V.limit_mt + 1e-9;   /* no difference yet: always shown */
        if (hide) hidden++;
        return !hide;
      });
    }
    out = out.filter(function (r) {
      for (var c in text) {
        var q = text[c];
        if (!q) continue;
        if (c === 'weighed') { if (WP.dateTimeLabel(r.t).toLowerCase().indexOf(q.toLowerCase()) < 0) return false; }
        else if (!numberMatch(r[c], q)) return false;
      }
      return true;
    });
    if (sortCol) {
      var val = function (r) { return sortCol === 'weighed' ? r.t : sortCol === 'status' ? statusOf(r).t : r[sortCol]; };
      var blank = function (x) { return x == null || x === '\u2014' || (typeof x === 'number' && isNaN(x)); };
      out.sort(function (a, b) {
        var x = val(a), y = val(b);
        if (blank(x) || blank(y)) return blank(x) - blank(y);   /* empty values always last */
        var d = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return d * sortDir || b.t - a.t;
      });
    }
    return out;
  };

  /* Note under the table title, so hidden trips are never silently missing. */
  WP.viewNote = function () {
    if (!V.limit_on) return;
    $('diffNote').textContent += ' ' + hidden + ' trip' + (hidden === 1 ? '' : 's') + ' hidden by the admin rule (difference beyond \u00b1' + V.limit_mt + ' MT).';
  };
  /* Recorded in the header of the Excel export. */
  WP.viewExport = function (active) {
    if (V.limit_on) active['Hidden by admin'] = 'difference beyond \u00b1' + V.limit_mt + ' MT';
    Object.keys(text).forEach(function (c) { if (text[c]) active['Column ' + c] = text[c]; });
  };

  function redraw() { $('fSort').dispatchEvent(new CustomEvent('change', { detail: 'view' })); }

  function wireDashboard() {
    var head = document.querySelector('.tbl .tr.th'), filt = document.querySelector('.tbl .tr.tf');
    if (!head || !filt) return;
    COLS.forEach(function (c, i) {
      var h = head.children[i], cell = filt.children[i];
      if (V.filter_cols.indexOf(c) >= 0 && BUILT_IN.indexOf(c) < 0) {
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'col-filter';
        inp.placeholder = c === 'weighed' ? 'e.g. 12 Dec' : '>, <, a..b';
        inp.setAttribute('aria-label', 'Filter by ' + h.textContent);
        inp.addEventListener('input', function () { text[c] = inp.value.trim(); redraw(); });
        cell.appendChild(inp);
      }
      if (V.sort_cols.indexOf(c) >= 0) {
        var label = h.textContent, b = document.createElement('button');
        b.type = 'button';
        b.className = 'col-sort';
        b.setAttribute('data-col', c);
        b.textContent = label;
        b.title = 'Sort by ' + label;
        h.textContent = '';
        h.appendChild(b);
        b.addEventListener('click', function () {        /* ascending, descending, off */
          if (sortCol !== c) { sortCol = c; sortDir = 1; }
          else if (sortDir === 1) sortDir = -1;
          else sortCol = null;
          mark(); redraw();
        });
      }
    });
    function mark() {
      Array.prototype.forEach.call(head.querySelectorAll('.col-sort'), function (b) {
        var on = b.getAttribute('data-col') === sortCol;
        b.setAttribute('data-dir', on ? (sortDir === 1 ? 'up' : 'down') : '');
        b.parentNode.setAttribute('aria-sort', on ? (sortDir === 1 ? 'ascending' : 'descending') : 'none');
      });
    }
    $('fSort').addEventListener('change', function (e) { if (e.detail !== 'view') { sortCol = null; mark(); } });
    $('fReset').addEventListener('click', function () {
      text = {}; sortCol = null; mark();
      Array.prototype.forEach.call(filt.querySelectorAll('.col-filter'), function (x) { x.value = ''; });
    });
  }

  function wireAdmin() {
    var form = $('viewForm');
    if (!form) return;
    var msg = $('viewMsg');
    var boxes = function (kind) { return Array.prototype.slice.call(form.querySelectorAll('input[data-kind="' + kind + '"]')); };
    function fill(v) {
      $('hideOn').checked = !!v.limit_on;
      $('hideRange').value = v.limit_mt;
      boxes('filter').forEach(function (x) { x.checked = x.disabled || v.filter_cols.indexOf(x.value) >= 0; });
      boxes('sort').forEach(function (x) { x.checked = v.sort_cols.indexOf(x.value) >= 0; });
    }
    function say(t, bad) { msg.textContent = t; msg.style.color = bad ? 'var(--bad-fg)' : 'var(--ok-fg)'; }
    function send(body) {
      fetch('/api/admin/view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
        .then(function (r) {
          if (r.status === 401 || r.status === 403 || r.status === 429) { location.reload(); throw new Error('auth'); }
          return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
        })
        .then(function (j) { fill(j); say('Saved. Refresh the Overview page to see it.'); })
        .catch(function (e) { if (e.message !== 'auth') say(e.message, true); });
    }
    function picked(kind) { return boxes(kind).filter(function (x) { return x.checked && !x.disabled; }).map(function (x) { return x.value; }); }
    fill(V);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      send({ limit_on: $('hideOn').checked, limit_mt: parseFloat($('hideRange').value), filter_cols: picked('filter'), sort_cols: picked('sort') });
    });
    $('viewAll').addEventListener('click', function () { boxes('filter').concat(boxes('sort')).forEach(function (x) { x.checked = true; }); });
    $('viewReset').addEventListener('click', function () { send({ reset: true }); });
  }

  document.addEventListener('DOMContentLoaded', function () {   /* runs before app.js draws the table */
    wireDashboard();
    wireAdmin();
  });
})();

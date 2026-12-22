"""Adds a selector to the Overview chart: Net difference / Gross difference / Tare difference.
Run from the repo folder:  python add_diff_plots.py     (undo: python remove_diff_plots.py)
Edits static/app.js, static/app.css and templates/index.html. Line-ending safe; changes nothing if anything looks different."""
import sys, os

# Edits as (file, old text, new text). Paths are relative to the repo folder.
PAIRS = [('static/app.js', "    area: 'ALL', rows: [], all: [], first: true,", "    area: 'ALL', rows: [], all: [], gr: [], tr: [], first: true,"),
 ('static/app.js',
  "    g: { type: 'scatter', hi: '', grp: 'day', pinned: null, view: null, note: '' },",
  "    g: { type: 'scatter', hi: '', grp: 'day', pinned: null, view: null, note: '', measure: 'net' },"),
 ('static/app.js',
  '      diff: diff, pct: num(r.NET_WT_DIFFERENCE_PCT),\n',
  '      diff: diff, pct: num(r.NET_WT_DIFFERENCE_PCT),\n'
  "      /* gross / tare difference = in-motion minus static (same sign as the view's net difference) */\n"
  '      gdiff: num(r.IMWB_GROSS_WT) != null && num(r.STATIC_GROSS_WT) != null ? num(r.IMWB_GROSS_WT) - num(r.STATIC_GROSS_WT) : null,\n'
  '      tdiff: num(r.IMWB_TARE_WT) != null && num(r.STATIC_TARE_WT) != null ? num(r.IMWB_TARE_WT) - num(r.STATIC_TARE_WT) : null,\n'),
 ('static/app.js',
  '      S.rows = S.all.filter(function (r) { return r.ok; });\n',
  '      S.rows = S.all.filter(function (r) { return r.ok; });\n'
  '      S.gr = S.all.filter(function (r) { return r.gdiff != null; });   /* trips with both gross weights (tare not needed) */\n'
  '      S.tr = S.all.filter(function (r) { return r.tdiff != null; });   /* trips with both tare weights */\n'),
 ('static/app.js',
  '  function chartRows() { return inRange(S.rows, resolve(S.d)); }\n',
  '  function chartRows() { return inRange(S.rows, resolve(S.d)); }\n'
  '  /* What the chart plots: net, gross or tare difference. The summary and the table stay on net. */\n'
  '  var MEAS = {\n'
  "    net: { what: 'difference', y: 'Difference (MT)', empty: 'No complete trips in this range',\n"
  "      title: ['Distribution of differences', 'Difference per trip', 'Torpedo by torpedo'], note: 'Difference = static net minus "
  "in-motion net.' },\n"
  "    gdiff: { what: 'gross difference', y: 'Gross difference (MT)', empty: 'No trips with both gross weights in this range',\n"
  "      title: ['Distribution of gross differences', 'Gross difference per trip', 'Gross difference, torpedo by torpedo'],\n"
  "      note: 'Gross difference = in-motion gross minus static gross (tare not needed). The zone is the net tolerance, for reference.' "
  '},\n'
  "    tdiff: { what: 'tare difference', y: 'Tare difference (MT)', empty: 'No trips with both tare weights in this range (needs an "
  "in-motion tare pass)',\n"
  "      title: ['Distribution of tare differences', 'Tare difference per trip', 'Tare difference, torpedo by torpedo'],\n"
  "      note: 'Tare difference = in-motion tare minus static tare. The zone is the net tolerance, for reference.' }\n"
  '  };\n'
  "  function plotRows() { var m = S.g.measure; return inRange(m === 'gdiff' ? S.gr : m === 'tdiff' ? S.tr : S.rows, resolve(S.d)); }\n"
  "  function yv(r) { var m = S.g.measure; return m === 'gdiff' ? r.gdiff : m === 'tdiff' ? r.tdiff : r.diff; }\n"),
 ('static/app.js', 'var d = m[k].map(function (r) { return r.diff; }).sort(', 'var d = m[k].map(function (r) { return yv(r); }).sort('),
 ('static/app.js',
  '    rows.forEach(function (r) { lo = Math.min(lo, r.diff); hi = Math.max(hi, r.diff); });\n',
  '    rows.forEach(function (r) { lo = Math.min(lo, yv(r)); hi = Math.max(hi, yv(r)); });\n'),
 ('static/app.js', '    CH.rows = chartRows();\n', '    CH.rows = plotRows();\n'),
 ('static/app.js', "' of difference in MT against '", "' of ' + MEAS[g.measure].what + ' in MT against '"),
 ('static/app.js',
  '        var x = sx(r.t), y = sy(r.diff);\n        if (x < m.l - 10',
  '        var x = sx(r.t), y = sy(yv(r));\n        if (x < m.l - 10'),
 ('static/app.js', '\'<rect class="br \' + (WP.within(r.diff) ?', '\'<rect class="br \' + (WP.within(yv(r)) ?'),
 ('static/app.js',
  '        var x = sx(r.t), y = sy(r.diff);\n        if (x < m.l - 8 || x > W - m.r + 8 || y <',
  '        var x = sx(r.t), y = sy(yv(r));\n        if (x < m.l - 8 || x > W - m.r + 8 || y <'),
 ('static/app.js', '\'<circle class="pt \' + (WP.within(r.diff) ?', '\'<circle class="pt \' + (WP.within(yv(r)) ?'),
 ('static/app.js', 'text-anchor="middle">Difference (MT)</text>\';', 'text-anchor="middle">\' + MEAS[g.measure].y + \'</text>\';'),
 ('static/app.js',
  'style="font-size:13px">No complete trips in this range</text>\';',
  'style="font-size:13px">\' + MEAS[g.measure].empty + \'</text>\';'),
 ('static/app.js',
  "isBox = g.type === 'box', rows = chartRows(), tol = WP.cfg.tolerance;",
  "isBox = g.type === 'box', rows = plotRows(), tol = WP.cfg.tolerance;"),
 ('static/app.js',
  "    $('chartTitle').textContent = isBox ? 'Distribution of differences' : g.type === 'bars' ? 'Difference per trip' : 'Torpedo by "
  "torpedo';\n",
  "    $('chartTitle').textContent = MEAS[g.measure].title[isBox ? 0 : g.type === 'bars' ? 1 : 2];\n"),
 ('static/app.js', "Difference = static net minus in-motion net.';\n", "' + MEAS[g.measure].note;\n"),
 ('static/app.js',
  '  function tipHtml(r) {\n',
  '  function tipHtml(r) {\n'
  "    if (S.g.measure !== 'net') {\n"
  "      var gm = S.g.measure === 'gdiff', nm = gm ? 'gross' : 'tare';\n"
  "      return '<b>Torpedo ' + esc(r.torp) + '</b> · Cast ' + esc(r.cast) + '<br>' + WP.dateTimeLabel(r.t) + ' IST<br>In-motion ' + nm + "
  "' ' + WP.mt(gm ? r.inG : r.inT) + ' · Static ' + nm + ' ' + WP.mt(gm ? r.stG : r.stT) + '<br>' + (gm ? 'Gross' : 'Tare') + ' difference "
  "<b>' + WP.sgn(yv(r)) + ' MT</b>';\n"
  '    }\n'),
 ('static/app.js',
  '      \'<div class="kv"><span>In-motion net</span><b>\' + WP.mt(r.inN) + \'</b></div><div class="kv"><span>Static net</span><b>\' + '
  "WP.mt(r.stN) + '</b></div>' +\n"
  '      \'<div class="kv"><span>Difference</span><b class="\' + (WP.within(r.diff) ? \'ok\' : \'bad\') + \'">\' + WP.sgn(r.diff) + \' '
  'MT</b></div><div style="margin-top:8px">\' + WP.pillHtml(st.k, st.t) + \'</div>\';\n',
  '      (S.g.measure === \'net\' ? (\'<div class="kv"><span>In-motion net</span><b>\' + WP.mt(r.inN) + \'</b></div><div '
  'class="kv"><span>Static net</span><b>\' + WP.mt(r.stN) + \'</b></div>\' +\n'
  '      \'<div class="kv"><span>Difference</span><b class="\' + (WP.within(r.diff) ? \'ok\' : \'bad\') + \'">\' + WP.sgn(r.diff) + \' '
  'MT</b></div><div style="margin-top:8px">\' + WP.pillHtml(st.k, st.t) + \'</div>\') :\n'
  "      (S.g.measure === 'gdiff'\n"
  '        ? \'<div class="kv"><span>In-motion gross</span><b>\' + WP.mt(r.inG) + \'</b></div><div class="kv"><span>Static '
  'gross</span><b>\' + WP.mt(r.stG) + \'</b></div><div class="kv"><span>Gross difference</span><b>\' + WP.sgn(r.gdiff) + \' '
  "MT</b></div>'\n"
  '        : \'<div class="kv"><span>In-motion tare</span><b>\' + WP.mt(r.inT) + \'</b></div><div class="kv"><span>Static tare</span><b>\' '
  '+ WP.mt(r.stT) + \'</b></div><div class="kv"><span>Tare difference</span><b>\' + WP.sgn(r.tdiff) + \' MT</b></div>\'));\n'),
 ('static/app.js',
  "    WP.seg('typeSeg', function (v) { S.g.type = v; S.g.view = null; S.g.pinned = null; CH.hov = undefined; renderChart(); });\n",
  "    WP.seg('typeSeg', function (v) { S.g.type = v; S.g.view = null; S.g.pinned = null; CH.hov = undefined; renderChart(); });\n"
  "    WP.seg('measureSeg', function (v) { S.g.measure = v; S.g.view = null; S.g.pinned = null; CH.hov = undefined; renderChart(); });\n"),
 ('templates/index.html',
  '      <div class="seg" id="typeSeg" role="group" aria-label="Chart type">\n'
  '        <button type="button" data-v="scatter" aria-pressed="true">Dots</button>\n'
  '        <button type="button" data-v="bars" aria-pressed="false">Bars</button>\n'
  '        <button type="button" data-v="box" aria-pressed="false">Box plot</button>\n'
  '      </div>\n',
  '      <div class="chart-modes">\n'
  '      <div class="seg" id="measureSeg" role="group" aria-label="Difference plotted">\n'
  '        <button type="button" data-v="net" aria-pressed="true">Net difference</button>\n'
  '        <button type="button" data-v="gdiff" aria-pressed="false">Gross difference</button>\n'
  '        <button type="button" data-v="tdiff" aria-pressed="false">Tare difference</button>\n'
  '      </div>\n'
  '      <div class="seg" id="typeSeg" role="group" aria-label="Chart type">\n'
  '        <button type="button" data-v="scatter" aria-pressed="true">Dots</button>\n'
  '        <button type="button" data-v="bars" aria-pressed="false">Bars</button>\n'
  '        <button type="button" data-v="box" aria-pressed="false">Box plot</button>\n'
  '      </div>\n'
  '      </div>\n'),
 ('static/app.css', '.pt.dim{opacity:.2}\n', '.pt.dim{opacity:.2}\n.chart-modes{display:flex;flex-wrap:wrap;gap:8px}\n')]

FILES = ["static/app.js", "static/app.css", "templates/index.html"]

def load(path):
    raw = open(path, "rb").read().decode("utf-8")
    return raw.replace("\r\n", "\n"), "\r\n" in raw

def save(path, text, crlf):
    open(path, "wb").write((text.replace("\n", "\r\n") if crlf else text).encode("utf-8"))

files, crlf = {}, {}
for f in FILES:
    if not os.path.exists(f):
        sys.exit("Run this from the repo folder (cannot find %s). Nothing changed." % f)
    files[f], crlf[f] = load(f)
js, html = files["static/app.js"], files["templates/index.html"]
installed = "var MEAS = {" in js and 'id="measureSeg"' in html

if installed:
    sys.exit("Already added. Nothing changed.")
if 'id="measureSeg"' in html:
    sys.exit("An earlier version (Net difference / Gross difference / Gross only) is installed. Run remove_gross_plots.py first. Nothing changed.")
if "function plotRows()" in js:
    sys.exit("An earlier version (gross difference only) is installed. Run remove_gross_diff_plot.py first. Nothing changed.")
for f, old, new in PAIRS:
    if files[f].count(old) != 1:
        sys.exit("%s is not the expected version (a spot to edit was not found exactly once). Nothing changed." % f)
    files[f] = files[f].replace(old, new)
for f in FILES:
    save(f, files[f], crlf[f])
print("Done: the chart now has Net difference / Gross difference / Tare difference. Hard-refresh the page (Ctrl+F5).")
"""Adds the Admin button and the admin "Trips table" settings.

Run from the project folder:  python fix.py      To undo:  python revert.py
"""
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- new files
VIEW_JS = r"""/* Admin-controlled table view: hide trips whose difference is beyond a +/- limit, and per-column filter / sort.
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
"""

VIEW_CSS = """/* Admin button, column sort / filter controls, and the admin "Trips table" card */
.admin-btn{min-height:34px}
.admin-btn[aria-current="page"]{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
.col-sort{border:0;background:none;padding:0;cursor:pointer;font:inherit;color:inherit;text-align:inherit}
.col-sort::after{content:' \\2195';opacity:.45}
.col-sort[data-dir="up"]::after{content:' \\2191';opacity:1}
.col-sort[data-dir="down"]::after{content:' \\2193';opacity:1}
.tr.tf .col-filter{width:100%;min-width:0}
.tr.tf select+.col-filter{margin-top:4px}
.view-limit{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:12px 0;padding:10px 14px;background:var(--bg);border:1px solid var(--line);border-radius:10px}
.view-limit input[type=number]{width:90px;min-height:32px;padding:0 8px;border:1px solid var(--line3);border-radius:8px;background:var(--card)}
.view-card input[type=checkbox]{width:17px;height:17px;margin:0;accent-color:var(--blue-sel);cursor:pointer}
.view-card input[type=checkbox]:disabled{cursor:default}
.view-cols{width:100%;min-width:900px;table-layout:fixed;border-collapse:collapse;margin:0 0 14px;font-size:12px;text-align:center}
.view-cols th,.view-cols td{padding:8px 4px;border-top:1px solid var(--line);vertical-align:middle}
.view-cols thead th,.view-cols thead td{border-top:0;font-weight:600;color:var(--ink2);line-height:1.3}
.view-cols tr>:first-child{width:56px;text-align:left}
.view-cols tbody th{font-weight:600}
.view-hint{margin-left:auto}
"""

NEW_FILES = {"static/view.js": VIEW_JS, "static/view.css": VIEW_CSS}

# ---------------------------------------------------------------- edits to existing files: (original, replacement)
APP_PY = '''# ---- Trips table view (hide by difference, column filter / sort), saved to view_settings.json ----
VIEW_PATH = os.environ.get("VIEW_SETTINGS_FILE") or os.path.join(os.path.dirname(SETTINGS_PATH), "view_settings.json")
VIEW_COLUMNS = ("weighed", "cast", "torp", "area", "shift", "stG", "inG", "stT", "inT", "stN", "inN", "diff", "status")


def view_clean(data):
    """A complete, safe set of view settings; defaults: no limit, no sorting, a filter on every column."""
    data = data if isinstance(data, dict) else {}
    rng = _settings_num(data.get("limit_mt"))
    valid = rng is not None and 0 <= rng <= 1000
    out = {"limit_on": data.get("limit_on") is True and valid, "limit_mt": round(rng, 2) if valid else 45.0}
    for key in ("filter_cols", "sort_cols"):
        cols = data.get(key)
        cols = cols if isinstance(cols, list) else (VIEW_COLUMNS if key == "filter_cols" else [])
        out[key] = [c for c in VIEW_COLUMNS if c in cols]
    return out


def view_load():
    try:
        with open(VIEW_PATH, "r", encoding="utf-8") as f:
            return view_clean(json.load(f))
    except (OSError, ValueError):
        return view_clean({})


@app.context_processor
def inject_view():
    return {"view_cfg": view_load()}


@admin_bp.route("/api/admin/view", methods=["POST"], endpoint="view")
def admin_view():
    state = _admin_state()
    if state != "ok":
        return _no_store(make_response(jsonify({"error": state}), {"login": 401, "blocked": 403, "locked": 429}[state]))
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _no_store(make_response(jsonify({"error": "Send the settings as JSON."}), 400))
    with _settings_lock:
        if body.get("reset") is True:
            if os.path.exists(VIEW_PATH):
                os.remove(VIEW_PATH)
        else:
            rng = _settings_num(body.get("limit_mt"))
            if rng is None or not 0 <= rng <= 1000:
                return _no_store(make_response(jsonify({"error": "Range must be a number from 0 to 1000 MT."}), 400))
            tmp = VIEW_PATH + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(view_clean(body), f)
            os.replace(tmp, VIEW_PATH)
    return _no_store(jsonify(view_load()))


'''

ADMIN_CARD = '''<section class="card view-card" aria-labelledby="viewH">
  <div class="head"><h2 class="ct" id="viewH">Trips table</h2><span class="sub">Applies to the Overview table and its Excel export, for everyone. Cards, chart and summary still count every trip.</span></div>
  <form id="viewForm" autocomplete="off">
    <div class="view-limit">
      <label class="inl"><input type="checkbox" id="hideOn"> Hide trips whose difference (static minus in-motion net) is beyond</label>
      <label class="inl">± <input type="number" id="hideRange" step="0.01" min="0" max="1000" required> MT</label>
    </div>
    {% set cols = [('weighed','Weighed'),('cast','Cast ID'),('torp','Torpedo'),('area','Area'),('shift','Shift'),('stG','Static gross'),('inG','In-motion gross'),('stT','Static tare'),('inT','In-motion tare'),('stN','Static net'),('inN','In-motion net'),('diff','Difference'),('status','Status')] %}
    <div class="scroll">
      <table class="view-cols">
        <thead><tr><td></td>{% for key, label in cols %}<th scope="col">{{ label }}</th>{% endfor %}</tr></thead>
        <tbody>
          <tr><th scope="row">Filter</th>{% for key, label in cols %}{% set built_in = key in ['cast','torp','area','shift','status'] %}<td{% if built_in %} title="Always on"{% endif %}><input type="checkbox" data-kind="filter" value="{{ key }}" aria-label="Filter {{ label }}"{% if built_in %} checked disabled{% endif %}></td>{% endfor %}</tr>
          <tr><th scope="row">Sort</th>{% for key, label in cols %}<td><input type="checkbox" data-kind="sort" value="{{ key }}" aria-label="Sort {{ label }}"></td>{% endfor %}</tr>
        </tbody>
      </table>
    </div>
    <div class="rng">
      <button class="btn pri" type="submit">Save</button>
      <button class="btn" type="button" id="viewAll">Tick all</button>
      <button class="btn" type="button" id="viewReset">Reset to default</button>
      <span class="sub" id="viewMsg" role="status" aria-live="polite"></span>
      <span class="sub view-hint">Greyed boxes are filters that are always on.</span>
    </div>
  </form>
</section>

'''


def before(anchor, added):
    return (anchor, added + anchor)


def after(anchor, added):
    return (anchor, anchor + added)


EDITS = {
    "app.py": [before("# Who is using the site (admin page) and the shared-answer cache\n", APP_PY)],
    "templates/base.html": [
        after('<link rel="stylesheet" href="{{ url_for(\'static\', filename=\'app.css\') }}">\n',
              '<link rel="stylesheet" href="{{ url_for(\'static\', filename=\'view.css\') }}">\n'),
        after("      {% block bar_tools %}{% endblock %}\n",
              '      <a class="btn admin-btn" href="{{ url_for(\'admin.page\') }}"{% if request.endpoint == \'admin.page\' %} aria-current="page"{% endif %}>Admin</a>\n'),
        before('<script src="{{ url_for(\'static\', filename=\'app.js\') }}"></script>\n',
               '<script>window.WP.view = {{ view_cfg|tojson }};</script>\n'
               '<script src="{{ url_for(\'static\', filename=\'view.js\') }}"></script>\n'),
    ],
    "templates/admin.html": [before('<section class="ad-kpis" aria-label="Key numbers">\n', ADMIN_CARD)],
    "static/app.js": [
        ("    return rows.sort(cmp);\n",
         "    rows.sort(cmp);\n    return WP.viewApply ? WP.viewApply(rows, statusOf) : rows;   /* view.js: admin table settings */\n"),
        after("    $('exportBtn').disabled = !rows.length;\n", "    if (WP.viewNote) WP.viewNote();\n"),
        after("    if (f.min) active['Min difference'] = f.min + ' MT';\n", "    if (WP.viewExport) WP.viewExport(active);\n"),
    ],
}

# ---------------------------------------------------------------- the earlier layout, so that it can be upgraded or removed
OLD_CARD = '''<section class="card" aria-labelledby="viewH">
  <div class="head"><h2 class="ct" id="viewH">Trips table</h2><span class="sub">Applies to the table at the bottom of the Overview page, and its Excel export, for everyone. Cards, chart and summary still count every trip.</span></div>
  <form id="viewForm" autocomplete="off">
    <div class="rng" style="margin-top:12px">
      <label class="inl"><input type="checkbox" id="hideOn"> Hide trips whose difference (static minus in-motion net) is beyond</label>
      <label class="inl">± <input type="number" id="hideRange" step="0.01" min="0" max="1000" required style="width:90px"> MT</label>
    </div>
    <table class="view-cols">
      <thead><tr><th>Column</th><th>Filter</th><th>Sort</th></tr></thead>
      <tbody>
      {% for key, label in [('weighed','Weighed'),('cast','Cast ID'),('torp','Torpedo'),('area','Area'),('shift','Shift'),('stG','Static gross'),('inG','In-motion gross'),('stT','Static tare'),('inT','In-motion tare'),('stN','Static net'),('inN','In-motion net'),('diff','Difference'),('status','Status')] %}
      {% set built_in = key in ['cast','torp','area','shift','status'] %}
      <tr><td>{{ label }}</td>
        <td><label class="inl"><input type="checkbox" data-kind="filter" value="{{ key }}" aria-label="Filter {{ label }}"{% if built_in %} checked disabled{% endif %}>{% if built_in %} always on{% endif %}</label></td>
        <td><input type="checkbox" data-kind="sort" value="{{ key }}" aria-label="Sort {{ label }}"></td></tr>
      {% endfor %}
      </tbody>
    </table>
    <div class="rng">
      <button class="btn pri" type="submit">Save</button>
      <button class="btn" type="button" id="viewAll">Tick all</button>
      <button class="btn" type="button" id="viewReset">Reset to default</button>
      <span class="sub" id="viewMsg" role="status" aria-live="polite"></span>
    </div>
  </form>
</section>

'''

OLD_CSS = """/* Admin button, column sort / filter controls, and the admin "Trips table" card */
.admin-btn{min-height:34px}
.admin-btn[aria-current="page"]{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
.col-sort{border:0;background:none;padding:0;cursor:pointer;font:inherit;color:inherit;text-align:inherit}
.col-sort::after{content:' \\2195';opacity:.45}
.col-sort[data-dir="up"]::after{content:' \\2191';opacity:1}
.col-sort[data-dir="down"]::after{content:' \\2193';opacity:1}
.tr.tf .col-filter{width:100%;min-width:0}
.tr.tf select+.col-filter{margin-top:4px}
.view-cols{border-collapse:collapse;margin:10px 0;font-size:13px}
.view-cols th,.view-cols td{text-align:left;padding:5px 24px 5px 0;border-top:1px solid var(--line)}
"""

REVERT = False


def read(path):
    with open(path, "r", encoding="utf-8", newline="") as f:
        raw = f.read()
    return raw.replace("\r\n", "\n"), "\r\n" in raw


def write(path, text, crlf):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text.replace("\n", "\r\n") if crlf else text)


def main():
    """All or nothing: if any piece does not fit, no file is changed."""
    if not os.path.exists(os.path.join(ROOT, "app.py")):
        sys.exit("Put this file in the project folder (next to app.py) and run it there.")
    plan, problems, upgrades = [], [], []
    for rel, edits in EDITS.items():
        path = os.path.join(ROOT, *rel.split("/"))
        if not os.path.exists(path):
            problems.append(rel + ": file not found")
            continue
        text, crlf = read(path)
        changed = False
        if rel == "templates/admin.html" and OLD_CARD in text:
            text, changed = text.replace(OLD_CARD, ADMIN_CARD), True   # earlier layout -> this one
        for i, (old, new) in enumerate(edits, 1):
            src, dst = (new, old) if REVERT else (old, new)
            applied = new in text
            if applied != REVERT:
                continue                                  # already in the wanted state
            if text.count(src) == 1:
                text = text.replace(src, dst, 1)
                changed = True
            elif not (REVERT and text.count(old) == 1):
                problems.append("%s: change %d does not fit (the file differs from the expected version)" % (rel, i))
        if changed:
            plan.append((rel, path, text, crlf))
    for rel, content in NEW_FILES.items():
        path = os.path.join(ROOT, *rel.split("/"))
        if os.path.exists(path) and rel == "static/view.css" and read(path)[0] == OLD_CSS:
            upgrades.append((path, content))
        elif os.path.exists(path) and read(path)[0] != content:
            problems.append(rel + ": exists with different content (edited by hand?)")
    if problems:
        print("Nothing was changed.")
        for p in problems:
            print("  - " + p)
        return 1
    for rel, path, text, crlf in plan:
        write(path, text, crlf)
        print(("restored  " if REVERT else "changed   ") + rel)
    for path, content in upgrades:
        write(path, content, False)
        print("updated   static/view.css")
    for rel, content in NEW_FILES.items():
        path = os.path.join(ROOT, *rel.split("/"))
        if REVERT and os.path.exists(path):
            os.remove(path)
            print("removed   " + rel)
        elif not REVERT and not os.path.exists(path):
            write(path, content, False)
            print("added     " + rel)
    print("Done. Restart the site, then press Ctrl+F5 in the browser.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
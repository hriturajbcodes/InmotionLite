"""Real-time polling fix for the Overview page (does not touch the trip cards).

 - The history is loaded once (from HISTORY_START in .env, default 1 Nov 2026), on page open or area switch.
 - After that, every 5 s the page polls ONLY the current production cycle
   (yesterday 22:00 to today 22:00 plant time) and merges it in (light=1).

Run from the repo root:  python fix.py     then restart the app. Safe to run twice.
"""
import re
import sys
from pathlib import Path

APP_JS = []
HTML = []
# --- real-time refresh + history from 1 Nov (exact-text edits) ---
APP_JS += [
    (re.escape("  var inflight = false, lastOk = 0;\n  function load() {\n    if (inflight) return;\n    inflight = true;\n    WP.getJSON('/api/dashboard?days=all&area=' + encodeURIComponent(S.area)).then(function (j) {\n      /* S.all = every row of the view, exactly as received; S.rows = only the complete trips (used for the chart and statistics) */\n      var mapped = (j.rows || []).map(WP.mapRow);\n      S.undated = mapped.filter(function (r) { return isNaN(r.t); }).length;   /* rows with no time of any kind */\n      S.all = mapped.filter(function (r) { return !isNaN(r.t); }).sort(function (a, b) { return b.t - a.t; });\n      S.rows = S.all.filter(function (r) { return r.ok; });\n      S.gr = S.all.filter(function (r) { return r.gdiff != null; });   /* trips with both gross weights (tare not needed) */\n      S.tr = S.all.filter(function (r) { return r.tdiff != null; });   /* trips with both tare weights */\n"), "  var inflight = false, lastOk = 0, fullArea = null;\n  /* load()      = the history (the server starts it at HISTORY_START, 1 Nov), loaded once: first load and area change\n     load(true)  = fast poll: only the current production cycle (yesterday 22:00 to today 22:00), merged into what is shown */\n  function load(light) {\n    if (inflight) return;\n    var area = S.area;\n    light = !!light && fullArea === area;\n    inflight = true;\n    WP.getJSON('/api/dashboard?' + (light ? 'light=1' : 'days=all') + '&area=' + encodeURIComponent(area)).then(function (j) {\n      /* S.all = every row of the view, exactly as received; S.rows = only the complete trips (used for the chart and statistics) */\n      if (area !== S.area) return;   /* the area was switched while this was loading */\n      var mapped = (j.rows || []).map(WP.mapRow);\n      var fresh = mapped.filter(function (r) { return !isNaN(r.t); });\n      if (light) {\n        var seen = {};\n        fresh.forEach(function (r) { seen[key(r)] = true; });\n        S.all = S.all.filter(function (r) { return !seen[key(r)]; }).concat(fresh).sort(function (a, b) { return b.t - a.t; });\n      } else {\n        S.undated = mapped.length - fresh.length;   /* rows with no time of any kind */\n        S.all = fresh.sort(function (a, b) { return b.t - a.t; });\n        fullArea = area;\n      }\n      S.rows = S.all.filter(function (r) { return r.ok; });\n      S.gr = S.all.filter(function (r) { return r.gdiff != null; });   /* trips with both gross weights (tare not needed) */\n      S.tr = S.all.filter(function (r) { return r.tdiff != null; });   /* trips with both tare weights */\n"),
    (re.escape('    renderAll(); load();\n    setInterval(load, 5000);'), '    renderAll(); load();\n    /* every 5 s: fast poll of the current production cycle (the history is loaded only once, above) */\n    setInterval(function () { load(true); }, 5000);'),
]
APP_PY = [
    (re.escape('def fetch_dashboard_rows(area=None, days=None, limit=None):\n    """Queries dbo.dashboard.\n\n    Simulated demo data is used ONLY when no database is configured (IMWB_SERVER\n    empty). If a configured database cannot be read, DataSourceError is raised so\n    the pages report "unavailable" instead of showing made-up numbers.\n    """\n    global LAST_DB_ERROR\n    d_int = _days_to_int(days)\n'), 'def _history_start():\n    """Oldest date the dashboard reads (env HISTORY_START, default 1 Nov 2026). Nothing earlier is fetched."""\n    raw = os.environ.get("HISTORY_START", "2026-11-01")\n    try:\n        return datetime.datetime.fromisoformat(raw).replace(tzinfo=None)\n    except ValueError:\n        return datetime.datetime(2026, 11, 1)\n\n\ndef fetch_dashboard_rows(area=None, days=None, limit=None, since=None):\n    """Queries dbo.dashboard.\n\n    Simulated demo data is used ONLY when no database is configured (IMWB_SERVER\n    empty). If a configured database cannot be read, DataSourceError is raised so\n    the pages report "unavailable" instead of showing made-up numbers.\n    """\n    global LAST_DB_ERROR\n    d_int = _days_to_int(days)\n    lower = _history_start()                                   # never read data older than this\n    if since is not None:\n        lower = max(lower, since.replace(tzinfo=None))\n'),
    (re.escape('            query += " ORDER BY STATIC_RECORD_TIME DESC, STATIC_SOURCE_ID DESC"\n'), '            query += " AND STATIC_RECORD_TIME >= ?"\n            params.append(lower)\n            query += " ORDER BY STATIC_RECORD_TIME DESC, STATIC_SOURCE_ID DESC"\n'),
    (re.escape('    if limit:\n        data = data[:limit]\n    return data\n\n\n# Statistical Engine'), '    data = [r for r in data if datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=None) >= lower]\n    if limit:\n        data = data[:limit]\n    return data\n\n\n# Statistical Engine'),
    (re.escape('    all_rows = fetch_dashboard_rows(area=area, days=days)\n    all_matched = [r for r in all_rows if is_complete_matched(r)]\n'), '    # light=1: the Overview page\'s fast poll. Only the CURRENT PRODUCTION CYCLE (yesterday 22:00 to\n    # today 22:00 plant time) plus the in-progress list, without the full-history query below,\n    # so new in-motion passes show up within seconds. The history itself is loaded once by the page.\n    if request.args.get("light") == "1":\n        prod_date, _ = get_production_date_and_shift(datetime.datetime.now(PLANT_TZ))\n        cycle_start, _ = get_production_window_bounds(prod_date)\n        cycle_rows = fetch_dashboard_rows(area=area, days="all", since=cycle_start)\n        return jsonify({\n            "rows": cycle_rows,\n            "in_progress": _in_progress_trips(cycle_rows),\n            "returned_records": len(cycle_rows),\n            "truncated": False,\n            "light": True\n        })\n\n    all_rows = fetch_dashboard_rows(area=area, days=days)\n    all_matched = [r for r in all_rows if is_complete_matched(r)]\n'),
]

# --- upgrade from the earlier version of this fix (2-day poll + full reload every minute) ---
UPGRADE_JS = [
    (r"var inflight = false, lastOk = 0, fullArea = null, tick = 0;", "var inflight = false, lastOk = 0, fullArea = null;"),
    (r"  /\* load\(true\)  = fast poll: only the last 2 days.*?once a minute to drop deleted rows\) \*/",
     "  /* load()      = the history (the server starts it at HISTORY_START, 1 Nov), loaded once: first load and area change\n"
     "     load(true)  = fast poll: only the current production cycle (yesterday 22:00 to today 22:00), merged into what is shown */"),
    (r"light = !!light && fullArea === area && S\.all\.length > 0;", "light = !!light && fullArea === area;"),
    (r"'days=2&light=1'", "'light=1'"),
    (r"    /\* every 5 s: fast poll of the recent rows.*?setInterval\(function \(\) \{ tick\+\+; load\(tick % 12 !== 0\); \}, 5000\);",
     "    /* every 5 s: fast poll of the current production cycle (the history is loaded only once, above) */\n"
     "    setInterval(function () { load(true); }, 5000);"),
]
UPGRADE_PY = [
    (r"    all_rows = fetch_dashboard_rows\(area=area, days=days\)\n\n    # light=1: the Overview page's fast poll\. Only the recent rows.*?\"light\": True\n        \}\)\n\n",
     '    # light=1: the Overview page\'s fast poll. Only the CURRENT PRODUCTION CYCLE (yesterday 22:00 to\n    # today 22:00 plant time) plus the in-progress list, without the full-history query below,\n    # so new in-motion passes show up within seconds. The history itself is loaded once by the page.\n    if request.args.get("light") == "1":\n        prod_date, _ = get_production_date_and_shift(datetime.datetime.now(PLANT_TZ))\n        cycle_start, _ = get_production_window_bounds(prod_date)\n        cycle_rows = fetch_dashboard_rows(area=area, days="all", since=cycle_start)\n        return jsonify({\n            "rows": cycle_rows,\n            "in_progress": _in_progress_trips(cycle_rows),\n            "returned_records": len(cycle_rows),\n            "truncated": False,\n            "light": True\n        })\n\n    all_rows = fetch_dashboard_rows(area=area, days=days)\n'),
]
UPGRADES = {"static/app.js": UPGRADE_JS, "app.py": UPGRADE_PY}
EDITS = {"static/app.js": APP_JS, "app.py": APP_PY,
         "test_all.py": [(re.escape("        self.assertIn([36500], params)\n"), "        self.assertIn(36500, [ps[0] for ps in params if ps])   # first param is days; the last is the history start\n")]}


def main():
    root = Path(__file__).resolve().parent
    failed = False
    for rel, edits in EDITS.items():
        path = root / rel
        if not path.exists():
            print(f"MISSING  {rel} (run this from the repo root)")
            failed = True
            continue
        text = path.read_text(encoding="utf-8")
        for pattern, new in UPGRADES.get(rel, []):          # earlier-version upgrades; silently skipped if not present
            m = re.search(pattern, text, re.S)
            if m and m.group(0) != new:
                text = text[:m.start()] + new + text[m.end():]
                print(f"upgraded {rel}: {pattern[:45]}...")
        for pattern, new in edits:
            if new in text:
                print(f"skip     {rel}: already applied")
                continue
            m = re.search(pattern, text, re.S)
            if not m:
                print(f"NOT FOUND {rel}: {pattern[:45]}...")
                failed = True
            elif m.group(0) == new:
                print(f"skip     {rel}: already applied")
            else:
                text = text[:m.start()] + new + text[m.end():]
                print(f"applied  {rel}: {new.strip()[:50]}...")
        path.write_text(text, encoding="utf-8")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
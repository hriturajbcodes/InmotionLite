#!/usr/bin/env python3
"""fix_patch.py - adds the Static tare / In-motion tare columns to the Trips table and makes the Overview list
every row of the view for any date.

Run from the project folder (the one that contains app.py):
    python fix_patch.py            apply
    python fix_patch.py --check    only report what it would do, change nothing

Windows line endings are kept. It is all-or-nothing: if any piece does not fit, no file is changed and it says which.
Safe to run twice (pieces that are already in place are skipped). Restart the site afterwards.

What it changes
  templates/index.html   two new column headers (Static tare, In-motion tare) and two filter-row cells
  static/app.js          draws the two columns; a row with no record time is dated by its next-best time instead of
                         being dropped (rows with no time at all are counted in the table note); the date boxes accept
                         any date (Previous/Next day still stop at the first and last day that has data)
  static/app.css         table grid widened to 13 columns
"""
import os
import sys

EDITS = {'static/app.css': [('.tbl{min-width:1080px}\n'
                     '.tr{display:grid;grid-template-columns:1.1fr 1fr .8fr .6fr .6fr .9fr .9fr .9fr .9fr '
                     '.9fr 1.5fr;',
                     '.tbl{min-width:1300px}\n'
                     '.tr{display:grid;grid-template-columns:1.1fr 1fr .8fr .6fr .6fr .9fr .9fr .9fr .9fr '
                     '.9fr .9fr .9fr 1.5fr;')],
 'static/app.js': [('WP.fmt(r.inG) + \'</div>\' +\n        \'<div role="cell" class="r">\' + WP.fmt(r.stN)',
                    "WP.fmt(r.inG) + '</div>' +\n"
                    '        \'<div role="cell" class="r">\' + WP.fmt(r.stT) + \'</div><div role="cell" '
                    'class="r">\' + WP.fmt(r.inT) + \'</div>\' +\n'
                    '        \'<div role="cell" class="r">\' + WP.fmt(r.stN)'),
                   ('    var t = WP.parseWall(r.STATIC_RECORD_TIME);\n',
                    '    /* The date of a row is its record time; if the view has none, the next time it '
                    'does have (so no row is dropped). */\n'
                    '    var tStr = r.STATIC_RECORD_TIME || r.STATIC_GROSS_TIME || r.STATIC_TARE_TIME || '
                    "r.IMWB_GROSS_TIME || r.IMWB_TARE_TIME || '';\n"
                    '    var t = WP.parseWall(tStr);\n'),
                   ('raw: r, t: t, ts: r.STATIC_RECORD_TIME,', 'raw: r, t: t, ts: tStr,'),
                   ('      S.all = (j.rows || []).map(WP.mapRow).filter(function (r) { return !isNaN(r.t); '
                    '}).sort(function (a, b) { return b.t - a.t; });\n',
                    '      var mapped = (j.rows || []).map(WP.mapRow);\n'
                    '      S.undated = mapped.filter(function (r) { return isNaN(r.t); }).length;   /* rows '
                    'with no time of any kind */\n'
                    '      S.all = mapped.filter(function (r) { return !isNaN(r.t); }).sort(function (a, b) '
                    '{ return b.t - a.t; });\n'),
                   ("Weights in MT; \\u2014 means the view has no value yet.';",
                    "Weights in MT; \\u2014 means the view has no value yet.' + (S.undated ? ' ' + S.undated "
                    "+ ' row' + (S.undated === 1 ? '' : 's') + ' in the view ' + (S.undated === 1 ? 'has' : "
                    "'have') + ' no date and cannot be listed.' : '');"),
                   ("    ['dFrom', 'dTo', 'dDay'].forEach(function (id) { $(id).min = min; $(id).max = max; "
                    '});\n',
                    '    /* Only the Previous/Next day buttons stop at the first and last day with data; the '
                    'date boxes accept any date. */\n'
                    "    ['dFrom', 'dTo', 'dDay'].forEach(function (id) { $(id).setAttribute('data-min', "
                    "min); $(id).setAttribute('data-max', max); });\n"),
                   ("if (v === 'day') { var d = o.from || o.to || $(p + 'Day').max; if (d)",
                    "if (v === 'day') { var d = o.from || o.to || $(p + 'Day').getAttribute('data-max'); if "
                    '(d)'),
                   ('base = (o.from && o.from === o.to) ? o.from : (inp.max || '
                    'WP.wallStr(WP.plantNow()).slice(0, 10));',
                    "base = (o.from && o.from === o.to) ? o.from : (inp.getAttribute('data-max') || "
                    "WP.wallStr(WP.plantNow()).slice(0, 10)), lo = inp.getAttribute('data-min'), hi = "
                    "inp.getAttribute('data-max');"),
                   ('      if (inp.min && d < inp.min) d = inp.min;\n'
                    '      if (inp.max && d > inp.max) d = inp.max;\n',
                    '      if (lo && d < lo) d = lo;\n      if (hi && d > hi) d = hi;\n')],
 'templates/index.html': [('<div role="columnheader" class="r">Static gross</div><div role="columnheader" '
                           'class="r">In-motion gross</div>\n'
                           '        <div role="columnheader" class="r">Static net</div>',
                           '<div role="columnheader" class="r">Static gross</div><div role="columnheader" '
                           'class="r">In-motion gross</div>\n'
                           '        <div role="columnheader" class="r">Static tare</div><div '
                           'role="columnheader" class="r">In-motion tare</div>\n'
                           '        <div role="columnheader" class="r">Static net</div>'),
                          ('<div role="cell"></div><div role="cell"></div><div role="cell"></div><div '
                           'role="cell"></div>\n'
                           '        <div role="cell"><select id="fDir"',
                           '<div role="cell"></div><div role="cell"></div><div role="cell"></div><div '
                           'role="cell"></div><div role="cell"></div><div role="cell"></div>\n'
                           '        <div role="cell"><select id="fDir"')]}


def main():
    check = "--check" in sys.argv
    root = os.path.dirname(os.path.abspath(__file__))
    if not os.path.exists(os.path.join(root, "app.py")):
        sys.exit("Run this from the project folder (app.py not found next to fix_patch.py).")
    plan, problems = {}, []
    for rel, edits in EDITS.items():
        path = os.path.join(root, *rel.split("/"))
        if not os.path.exists(path):
            problems.append("%s: file not found" % rel)
            continue
        with open(path, "r", encoding="utf-8", newline="") as f:
            raw = f.read()
        crlf = "\r\n" in raw
        text = raw.replace("\r\n", "\n")
        done = todo = 0
        for i, (old, new) in enumerate(edits, 1):
            if new in text:
                done += 1
            elif text.count(old) == 1:
                text = text.replace(old, new, 1)
                todo += 1
            else:
                problems.append("%s: piece %d does not fit (found %d times). Is this the project from the zip?" % (rel, i, text.count(old)))
        plan[path] = (text, crlf, rel, todo, done)
    if problems:
        print("Nothing was changed.")
        for p in problems:
            print("  - " + p)
        return 1
    for path, (text, crlf, rel, todo, done) in plan.items():
        print("%-24s %d piece(s) %s, %d already in place" % (rel, todo, "to apply" if check else "applied", done))
        if todo and not check:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text.replace("\n", "\r\n") if crlf else text)
    print("Done. Restart the site." if not check else "Check finished, nothing changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

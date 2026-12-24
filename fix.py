"""Trips table: "Latest first" now sorts by the time shown in the Weighed column (newest at the top, strictly descending).
Before, it sorted by each trip's latest activity (e.g. a later tare), which made the Weighed times look out of order.

Run from the repo root:   python fix_sort_weighed.py     then press Ctrl+F5.   Changes static/app.js and templates/index.html. Safe to run twice.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
failed = False


def edit(rel, pairs):
    global failed
    p = ROOT / rel
    t = p.read_text(encoding="utf-8")
    for old, new in pairs:
        label = rel + ": " + old.strip()[:55]
        if new in t:
            print("skip      " + label)
        elif t.count(old) == 1:
            t = t.replace(old, new, 1); print("applied   " + label)
        else:
            print("NOT FOUND %s (found %dx)" % (label, t.count(old))); failed = True
    p.write_text(t, encoding="utf-8")


edit("static/app.js", [
    ("time: function (a, b) { return lastTime(b) - lastTime(a); },",
     "time: function (a, b) { return (b.t - a.t) || (lastTime(b) - lastTime(a)); },   /* the Weighed column, newest first */"),
])
edit("templates/index.html", [
    ('<option value="time">Latest first</option>', '<option value="time">Weighed time, newest first</option>'),
])
sys.exit(1 if failed else 0)
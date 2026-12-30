"""
Jindal Steel & Power - SMS Digital Transformation & Automation
In-Motion + Static Weighbridge Dashboard  -  the whole backend in ONE file.

    python app.py            run the site (waitress, production)      -> http://<server>:PORT
    python app.py dev        run with the Flask development server
    python app.py setup      create the .env settings file interactively

Sections (search for the numbers):
    1  Settings          .env, Flask app, database connection
    2  Admin settings    tolerance / pass target saved from the admin page (settings.json)
    3  Usage log         one line per visit, daily summary (usage log file)
    4  Activity          who is on the site right now (admin page numbers)
    5  Response cache    one shared answer for everybody, gzip, ETag
    6  Rules & data      production day/shift, complete-trip rule, dashboard query, statistics
    7  Excel/CSV export
    8  Pages & API       /, /insights, /api/dashboard, /api/insights, /api/export, /healthz
    9  Admin pages       /admin, /api/admin/*
   10  Start-up
"""
import csv
import datetime
import gzip
import hashlib
import hmac
import io
import json
import logging
import math
import os
import re
import statistics
import sys
import tempfile
import threading
import time
import uuid
from collections import deque
from decimal import Decimal
from functools import wraps
from zoneinfo import ZoneInfo

import openpyxl
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from flask import (Blueprint, Flask, Response, g, jsonify, make_response, redirect,
                   render_template, request, url_for)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


# ============================================================================
# 1. SETTINGS: .env, Flask app, database connection
# ============================================================================

# Safe .env loader (auto-loads if python-dotenv is installed)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

logger = logging.getLogger("imwb_app")

app = Flask(__name__)

# Security Headers Middleware
@app.after_request
def apply_security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "same-origin"
    return response

# Configuration via Environment Variables
IMWB_SERVER = os.environ.get("IMWB_SERVER")
IMWB_DATABASE = os.environ.get("IMWB_DATABASE", "IMWB_STWB")
IMWB_USER = os.environ.get("IMWB_USER")
IMWB_PASSWORD = os.environ.get("IMWB_PASSWORD")
ODBC_DRIVER = os.environ.get("ODBC_DRIVER", "ODBC Driver 18 for SQL Server")
TIMEZONE_STR = os.environ.get("IMWB_TIMEZONE", "Asia/Kolkata")
PLANT_TZ = ZoneInfo(TIMEZONE_STR)

# Try pyodbc import
try:
    import pyodbc
    PYODBC_AVAILABLE = True
except ImportError:
    PYODBC_AVAILABLE = False
    logger.warning("pyodbc is not installed. Live database access is unavailable "
                   "(simulated demo data is used only while IMWB_SERVER is empty).")


class DataSourceError(Exception):
    """The live database is configured but could not be read.

    Raised instead of quietly showing simulated numbers: when the plant database
    is down the dashboard must say "unavailable", never show made-up weighments
    as if they were real.
    """


LAST_DB_ERROR = None   # text of the latest database failure; None while healthy


def get_db_connection():
    if not IMWB_SERVER:
        return None                      # no database configured: simulated demo data
    if not PYODBC_AVAILABLE:
        raise DataSourceError("IMWB_SERVER is set but the pyodbc package is not installed")
    conn_str = (
        f"DRIVER={{{ODBC_DRIVER}}};"
        f"SERVER={IMWB_SERVER};"
        f"DATABASE={IMWB_DATABASE};"
        f"UID={IMWB_USER};"
        f"PWD={IMWB_PASSWORD};"
        f"TrustServerCertificate=yes;"
        f"Connection Timeout=5;"
    )
    return pyodbc.connect(conn_str)


# ============================================================================
# 2. ADMIN SETTINGS (tolerance range and pass target, saved to settings.json)
# ============================================================================

SETTINGS_PATH = os.environ.get("SETTINGS_FILE") or os.path.join(BASE_DIR, "settings.json")
SETTINGS_LIMITS = {"tolerance": (0.1, 50.0), "target": (1.0, 100.0)}
_settings_lock = threading.Lock()


def _settings_num(v):
    if isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def settings_validate(tolerance, target):
    """Returns (values, None) when both are usable, else (None, message)."""
    out = {}
    for key, raw, label, unit in (("tolerance", tolerance, "Tolerance", "MT"), ("target", target, "Pass target", "%")):
        v = _settings_num(raw)
        lo, hi = SETTINGS_LIMITS[key]
        if v is None or not (lo <= v <= hi):
            return None, "%s must be a number from %g to %g %s." % (label, lo, hi, unit)
        out[key] = round(v, 2)
    return out, None


def settings_load():
    """Saved values, or {} when none are saved or the file is unreadable."""
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    vals, err = settings_validate(data.get("tolerance"), data.get("target"))
    return vals or {}


def settings_save(values):
    with _settings_lock:
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(SETTINGS_PATH) or ".", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(values, f)
            os.replace(tmp, SETTINGS_PATH)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)


def settings_clear():
    with _settings_lock:
        try:
            os.remove(SETTINGS_PATH)
        except OSError:
            pass


# ============================================================================
# 3. USAGE LOG
# ============================================================================



def _default_path():
    return os.environ.get("USAGE_LOG_PATH") or os.path.join(BASE_DIR, "logs", "usage_log.jsonl")


class UsageLog:
    def __init__(self, tz=None, path=None):
        self.tz = tz
        self.lock = threading.Lock()
        self.path = path or _default_path()
        self.enabled = os.environ.get("USAGE_LOG", "1").lower() not in ("0", "false", "no", "off")
        try:
            self.gap = float(os.environ.get("USAGE_VISIT_GAP_MINUTES", "30")) * 60
        except ValueError:
            self.gap = 1800.0
        self.users = {}      # vid -> {"first","last","last_logged_date","visits","days":set,"ip","browser"}
        self.days = {}       # date -> {"users": set(vid), "new": int, "visits": int}
        self.ips = {}        # ip -> {"first","last","visits","days":set,"browsers":set}
        self.last_error = None
        self.last_write = None
        self.lines = 0
        self._load()

    # ---- helpers ---------------------------------------------------------
    def _local(self, ts):
        return datetime.datetime.fromtimestamp(ts, self.tz) if self.tz else datetime.datetime.fromtimestamp(ts)

    def _date(self, ts):
        return self._local(ts).strftime("%Y-%m-%d")

    def _apply(self, t, vid, ip, browser, kind, new, date=None):
        date = date or self._date(t)
        u = self.users.get(vid)
        if u is None:
            u = self.users[vid] = {"first": t, "last": t, "last_logged_date": None, "visits": 0,
                                   "days": set(), "ip": ip, "browser": browser}
        d = self.days.setdefault(date, {"users": set(), "new": 0, "visits": 0})
        if new:
            d["new"] += 1
        d["users"].add(vid)
        if kind == "visit":
            d["visits"] += 1
            u["visits"] += 1
        u["first"] = min(u["first"], t)
        u["last"] = max(u["last"], t)
        u["last_logged_date"] = date
        u["days"].add(date)
        u["ip"], u["browser"] = ip, browser
        p = self.ips.setdefault(ip, {"first": t, "last": t, "visits": 0, "days": set(), "browsers": set()})
        p["first"] = min(p["first"], t)
        p["last"] = max(p["last"], t)
        p["days"].add(date)
        p["browsers"].add(browser)
        if kind == "visit":
            p["visits"] += 1

    def _load(self):
        if not self.enabled or not os.path.exists(self.path):
            return
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        r = json.loads(line)
                        self._apply(float(r["t"]), str(r["vid"]), str(r.get("ip", "?")), str(r.get("browser", "")),
                                    r.get("kind", "visit"), bool(r.get("new")), r.get("date"))
                        self.lines += 1
                    except (ValueError, KeyError, TypeError):
                        continue          # a damaged line never stops the server
        except OSError as e:
            self.last_error = "Could not read %s: %s" % (self.path, e)

    # ---- recording -------------------------------------------------------
    def touch(self, vid, ip, browser, page, now=None):
        """Call for every dashboard request. Writes to the file only when a visit or a new day starts."""
        if not self.enabled:
            return
        now = time.time() if now is None else now
        vid = vid[:12]
        with self.lock:
            u = self.users.get(vid)
            date = self._date(now)
            if u is None:
                kind, new = "visit", True
            elif now - u["last"] > self.gap:
                kind, new = "visit", False
            elif u["last_logged_date"] != date:
                kind, new = "day", False
            else:
                u["last"] = now
                return
            self._apply(now, vid, ip, browser, kind, new, date)
            rec = {"t": round(now, 1), "ts": self._local(now).isoformat(timespec="seconds"), "date": date,
                   "vid": vid, "ip": ip, "browser": browser, "page": page, "kind": kind, "new": new}
            try:
                os.makedirs(os.path.dirname(self.path), exist_ok=True)
                with open(self.path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                self.lines += 1
                self.last_write = now
                self.last_error = None
            except OSError as e:
                self.last_error = "Could not write %s: %s" % (self.path, e)

    # ---- reporting -------------------------------------------------------
    def summary(self, now=None, days=60):
        now = time.time() if now is None else now
        with self.lock:
            today = self._date(now)
            today_dt = self._local(now).date()
            series, total = [], 0
            before = sum(d["new"] for k, d in self.days.items() if k < (today_dt - datetime.timedelta(days=days - 1)).isoformat())
            total = before
            for i in range(days - 1, -1, -1):
                k = (today_dt - datetime.timedelta(days=i)).isoformat()
                d = self.days.get(k)
                total += d["new"] if d else 0
                series.append({"date": k, "users": len(d["users"]) if d else 0, "new": d["new"] if d else 0,
                               "visits": d["visits"] if d else 0, "total": total})
            week = {(today_dt - datetime.timedelta(days=i)).isoformat() for i in range(7)}
            week_users = set()
            for k in week:
                if k in self.days:
                    week_users |= self.days[k]["users"]
            firsts = [u["first"] for u in self.users.values()]
            top = sorted(self.ips.items(), key=lambda kv: (-len(kv[1]["days"]), -kv[1]["visits"]))[:15]
            try:
                size = os.path.getsize(self.path) if os.path.exists(self.path) else 0
            except OSError:
                size = None
            return {
                "enabled": self.enabled, "path": self.path, "size_bytes": size, "lines": self.lines,
                "last_write": self.last_write, "error": self.last_error,
                "total_users": len(self.users), "total_computers": len(self.ips),
                "total_visits": sum(u["visits"] for u in self.users.values()),
                "first_seen": min(firsts) if firsts else None,
                "today_users": len(self.days[today]["users"]) if today in self.days else 0,
                "today_new": self.days[today]["new"] if today in self.days else 0,
                "week_users": len(week_users),
                "week_new": sum(self.days[k]["new"] for k in week if k in self.days),
                "daily": series,
                "computers": [{"ip": ip, "browsers": sorted(p["browsers"])[:3], "first": p["first"], "last": p["last"],
                               "visits": p["visits"], "days": len(p["days"])} for ip, p in top],
            }

    def daily_csv(self):
        """All days on record, oldest first, as CSV text (opens in Excel)."""
        with self.lock:
            rows, total = ["date,different_users,new_users,visits,total_users_to_date"], 0
            for k in sorted(self.days):
                d = self.days[k]
                total += d["new"]
                rows.append("%s,%d,%d,%d,%d" % (k, len(d["users"]), d["new"], d["visits"], total))
            return "\n".join(rows) + "\n"


USAGE = UsageLog()


def init_usage(tz=None, path=None):
    """(Re)create the global log for this server run; reads the existing file."""
    global USAGE
    USAGE = UsageLog(tz, path)
    return USAGE


# ============================================================================
# 4. ACTIVITY (who is on the site now)
# ============================================================================

VID_COOKIE = "imwb_vid"
_VID_RE = re.compile(r"^[0-9a-f]{32}$")
PAGES = {"/": "Overview", "/insights": "Insights"}

ACTIVE_WINDOW = int(os.environ.get("ACTIVE_WINDOW_SECONDS", "30"))   # "active now"
RECENT_WINDOW = 300                                                  # "last 5 minutes"
RETENTION = 24 * 3600                                                # visitors remembered
MAX_VISITORS = 5000
MAX_MINUTES = 120


def _tracked(path):
    if path in PAGES:
        return True
    return path.startswith("/api/") and not path.startswith("/api/admin")


def _browser(ua):
    ua = ua or ""
    name = "Edge" if "Edg/" in ua else "Firefox" if "Firefox/" in ua else \
        "Chrome" if ("Chrome/" in ua or "CriOS" in ua) else "Safari" if "Safari/" in ua else \
        "Script" if re.search(r"curl|python|requests|urllib|wget|bot", ua, re.I) else "Other"
    os_ = "Windows" if "Windows" in ua else "Android" if "Android" in ua else \
        "iOS" if ("iPhone" in ua or "iPad" in ua) else "Mac" if "Mac OS" in ua else \
        "Linux" if "Linux" in ua else ""
    return name + (" · " + os_ if os_ else "")


def _pct(sorted_vals, p):
    if not sorted_vals:
        return None
    i = min(len(sorted_vals) - 1, int(round((len(sorted_vals) - 1) * p)))
    return sorted_vals[i]


class Activity:
    def __init__(self, tz=None):
        self.tz = tz
        self.lock = threading.Lock()
        self.started = time.time()
        self.visitors = {}            # vid -> dict
        self.minutes = {}             # minute -> {"req": n, "err": n, "users": set()}
        self.samples = deque(maxlen=6000)   # (ts, ms, endpoint, status, cache)
        self.endpoints = {}           # rule -> {"total": n, "err": n}
        self.inflight = 0
        self.peak_inflight = 0
        self.peak_window = deque()    # (ts, inflight) to answer "peak in last minute"
        self.total = 0
        self.errors = 0
        self.cache = {"hit": 0, "miss": 0, "304": 0}

    # ---- recording -------------------------------------------------------
    def begin(self):
        with self.lock:
            self.inflight += 1
            self.peak_inflight = max(self.peak_inflight, self.inflight)
            now = time.time()
            self.peak_window.append((now, self.inflight))
            while self.peak_window and self.peak_window[0][0] < now - 60:
                self.peak_window.popleft()

    def end(self):
        with self.lock:
            self.inflight = max(0, self.inflight - 1)

    def record(self, vid, ip, ua, path, endpoint, status, ms, cache=None, now=None):
        now = time.time() if now is None else now
        minute = int(now // 60)
        with self.lock:
            v = self.visitors.get(vid)
            if v is None:
                if len(self.visitors) >= MAX_VISITORS:
                    oldest = min(self.visitors, key=lambda k: self.visitors[k]["last"])
                    del self.visitors[oldest]
                v = self.visitors[vid] = {"first": now, "last": now, "req": 0, "page": None,
                                          "ip": ip, "browser": _browser(ua)}
            v["last"] = max(v["last"], now)
            v["req"] += 1
            v["ip"] = ip
            if path in PAGES:
                v["page"] = PAGES[path]
            elif v["page"] is None:
                v["page"] = "(data only)"

            m = self.minutes.get(minute)
            if m is None:
                m = self.minutes[minute] = {"req": 0, "err": 0, "users": set()}
                for k in [k for k in self.minutes if k < minute - MAX_MINUTES]:
                    del self.minutes[k]
            m["req"] += 1
            m["users"].add(vid)
            self.total += 1
            if status >= 500:
                m["err"] += 1
                self.errors += 1
            e = self.endpoints.setdefault(endpoint, {"total": 0, "err": 0})
            e["total"] += 1
            if status >= 500:
                e["err"] += 1
            if cache in self.cache:
                self.cache[cache] += 1
            self.samples.append((now, ms, endpoint, status, cache))

    # ---- reporting -------------------------------------------------------
    def snapshot(self, extra=None, now=None):
        now = time.time() if now is None else now
        with self.lock:
            cutoff_ret = now - RETENTION
            for k in [k for k, v in self.visitors.items() if v["last"] < cutoff_ret]:
                del self.visitors[k]

            def active(window):
                return sum(1 for v in self.visitors.values() if v["last"] >= now - window)

            if self.tz is not None:
                local = datetime.datetime.fromtimestamp(now, self.tz)
                midnight = local.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
            else:
                midnight = now - (now % 86400)

            cur = int(now // 60)
            series = []
            for mi in range(cur - 59, cur + 1):
                m = self.minutes.get(mi)
                series.append({"t": mi * 60, "users": len(m["users"]) if m else 0,
                               "req": m["req"] if m else 0, "err": m["err"] if m else 0})

            recent = [s for s in self.samples if s[0] >= now - RECENT_WINDOW]
            durs = sorted(s[1] for s in recent)
            by_ep = {}
            for s in recent:
                by_ep.setdefault(s[2], []).append(s)
            eps = []
            for name, tot in self.endpoints.items():
                rs = by_ep.get(name, [])
                d = sorted(x[1] for x in rs)
                served = [x for x in rs if x[4] is not None]
                hits = sum(1 for x in served if x[4] in ("hit", "304"))
                eps.append({
                    "endpoint": name, "recent": len(rs), "total": tot["total"], "errors": tot["err"],
                    "avg_ms": round(sum(d) / len(d), 1) if d else None, "p95_ms": _pct(d, 0.95),
                    "cache_pct": round(hits / len(served) * 100) if served else None,
                })
            eps.sort(key=lambda r: (-r["recent"], -r["total"]))

            vis = sorted(self.visitors.items(), key=lambda kv: -kv[1]["last"])[:60]
            visitors = [{
                "id": vid[:6], "ip": v["ip"], "browser": v["browser"], "page": v["page"],
                "first": v["first"], "last": v["last"], "requests": v["req"],
                "active": v["last"] >= now - ACTIVE_WINDOW,
            } for vid, v in vis]

            peak_min = max([x[1] for x in self.peak_window] + [self.inflight])
            served_total = sum(self.cache.values())
            out = {
                "now": now, "uptime_s": int(now - self.started),
                "active_window_s": ACTIVE_WINDOW,
                "active_now": active(ACTIVE_WINDOW), "active_5m": active(RECENT_WINDOW),
                "active_1h": active(3600),
                "unique_today": sum(1 for v in self.visitors.values() if v["last"] >= midnight),
                "peak_active_hour": max([s["users"] for s in series] + [0]),
                "requests_last_min": sum(1 for x in self.samples if x[0] >= now - 60),
                "requests_total": self.total, "errors_total": self.errors,
                "inflight": self.inflight, "inflight_peak_1m": peak_min, "inflight_peak": self.peak_inflight,
                "latency_5m": {"n": len(durs), "p50": _pct(durs, 0.5), "p95": _pct(durs, 0.95),
                               "max": durs[-1] if durs else None,
                               "errors": sum(1 for s in recent if s[3] >= 500)},
                "cache": dict(self.cache, hit_pct=round((self.cache["hit"] + self.cache["304"]) / served_total * 100)
                              if served_total else None),
                "series": series, "endpoints": eps, "visitors": visitors,
            }
        if extra:
            out.update(extra)
        return out


ACT = Activity()


def init_activity(app, tz=None):
    """Attach the tracker to a Flask app."""
    ACT.tz = tz
    init_usage(tz)
    trust_proxy = os.environ.get("TRUST_PROXY", "").lower() in ("1", "true", "yes")

    def client_ip():
        if trust_proxy:
            fwd = request.headers.get("X-Forwarded-For", "")
            if fwd:
                return fwd.split(",")[0].strip()
        return request.remote_addr or "?"

    @app.before_request
    def _act_begin():
        g._act_t0 = time.perf_counter()
        g._act_tracked = _tracked(request.path)
        if g._act_tracked:
            g._act_inflight = True
            ACT.begin()

    @app.after_request
    def _act_after(resp):
        if getattr(g, "_act_tracked", False):
            ua = request.headers.get("User-Agent", "")
            ip = client_ip()
            vid = request.cookies.get(VID_COOKIE, "")
            set_cookie = False
            if not _VID_RE.match(vid):
                if request.path in PAGES:
                    vid = uuid.uuid4().hex          # first visit of a browser: give it an identity
                    set_cookie = True
                else:                               # script or cookie-less client: one identity per IP + browser
                    vid = hashlib.sha1((ip + "|" + ua).encode("utf-8", "replace")).hexdigest()[:32]
            ms = (time.perf_counter() - g._act_t0) * 1000
            ACT.record(vid, ip, ua, request.path,
                       request.url_rule.rule if request.url_rule else request.path,
                       resp.status_code, ms, getattr(g, "_cache_outcome", None))
            USAGE.touch(vid, ip, _browser(ua), PAGES.get(request.path, "(data only)"))
            if set_cookie:
                resp.set_cookie(VID_COOKIE, vid, max_age=365 * 86400, httponly=True, samesite="Lax")
        return resp

    @app.teardown_request
    def _act_teardown(exc):
        if getattr(g, "_act_inflight", False):
            g._act_inflight = False
            ACT.end()


# ============================================================================
# 5. RESPONSE CACHE
# ============================================================================

CACHE_MAX_ENTRIES = 64
_cache_store = {}
_cache_locks = {}
_cache_guard = threading.Lock()


def _cache_ttl():
    try:
        return float(os.environ.get("RESPONSE_CACHE_TTL_SECONDS", "4"))
    except ValueError:
        return 4.0


def cache_clear():
    with _cache_guard:
        _cache_store.clear()


def _cache_lock_for(key):
    with _cache_guard:
        return _cache_locks.setdefault(key, threading.Lock())


def _cache_put(key, entry):
    with _cache_guard:
        _cache_store[key] = entry
        while len(_cache_store) > CACHE_MAX_ENTRIES:
            oldest = min(_cache_store, key=lambda k: _cache_store[k]["t"])
            del _cache_store[oldest]
            _cache_locks.pop(oldest, None)


def _cache_respond(e):
    if e.get("status", 200) != 200:
        # a remembered "database unavailable" answer: never gzip/ETag it, never let a browser keep it
        return Response(e["body"], status=e["status"], mimetype=e["mime"],
                        headers={"Cache-Control": "no-store", "Retry-After": "5"})
    etag = e["etag"]
    headers = {"ETag": etag, "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    if request.headers.get("If-None-Match") == etag:
        g._cache_outcome = "304"
        return Response(status=304, headers=headers)
    if e["gz"] is not None and "gzip" in request.headers.get("Accept-Encoding", "").lower():
        headers["Content-Encoding"] = "gzip"
        return Response(e["gz"], status=200, mimetype=e["mime"], headers=headers)
    return Response(e["body"], status=200, mimetype=e["mime"], headers=headers)


def cached_view(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        ttl = _cache_ttl()
        if ttl <= 0:
            return fn(*args, **kwargs)
        key = request.path + "?" + "&".join(sorted("%s=%s" % kv for kv in request.args.items(multi=True)))
        e = _cache_store.get(key)
        outcome = "hit"
        if e is None or time.monotonic() - e["t"] >= ttl:
            with _cache_lock_for(key):
                e = _cache_store.get(key)                       # someone may have rebuilt it while we waited
                if e is None or time.monotonic() - e["t"] >= ttl:
                    resp = make_response(fn(*args, **kwargs))
                    if resp.status_code == 503:
                        # "database unavailable": hold it for the same few seconds so the browsers
                        # waiting on this lock get the answer at once instead of each retrying a
                        # slow connection one after another (which would stall every thread).
                        e = {"t": time.monotonic(), "body": resp.get_data(),
                             "mime": resp.mimetype or "application/json",
                             "status": 503, "etag": None, "gz": None}
                        _cache_put(key, e)
                        outcome = "miss"
                    elif resp.status_code != 200:
                        return resp
                    else:
                        body = resp.get_data()
                        e = {"t": time.monotonic(), "body": body, "mime": resp.mimetype or "application/json",
                             "etag": '"%s"' % hashlib.sha1(body).hexdigest()[:20],
                             "gz": gzip.compress(body, 5) if len(body) > 1024 else None}
                        _cache_put(key, e)
                        outcome = "miss"
        g._cache_outcome = outcome
        return _cache_respond(e)
    return wrapper


# ============================================================================
# 6. RULES & DATA
# ============================================================================

# Production Day & Shift Calculation (Authoritative Section 9)
def get_production_date_and_shift(dt):
    """
    Production Date D runs D-1 22:00 -> D 22:00.
    Shift C: D-1 22:00 -> D 06:00
    Shift A: D 06:00 -> D 14:00
    Shift B: D 14:00 -> D 22:00
    """
    h = dt.hour
    if h >= 22:
        prod_date = dt.date() + datetime.timedelta(days=1)
        shift = "C"
    elif h < 6:
        prod_date = dt.date()
        shift = "C"
    elif 6 <= h < 14:
        prod_date = dt.date()
        shift = "A"
    else:
        prod_date = dt.date()
        shift = "B"
    return prod_date, shift


def get_production_window_bounds(prod_date):
    """Returns start and end datetime for production date D."""
    prev_date = prod_date - datetime.timedelta(days=1)
    start_dt = datetime.datetime(prev_date.year, prev_date.month, prev_date.day, 22, 0, 0, tzinfo=PLANT_TZ)
    end_dt = datetime.datetime(prod_date.year, prod_date.month, prod_date.day, 22, 0, 0, tzinfo=PLANT_TZ)
    return start_dt, end_dt


# Complete Matched Trip Definition (Section 8)
def _is_num(v):
    """A real, finite number (not None, not text, not NaN/Infinity)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def is_complete_matched(r):
    # A row only counts when every figure the statistics need is a usable number,
    # so one damaged row can never break the Insights page or the exports.
    if not isinstance(r, dict) or r.get("MATCH_STATUS") != "MATCHED":
        return False
    required_fields = [
        "STATIC_GROSS_WT", "STATIC_TARE_WT", "STATIC_NET_WT",
        "IMWB_GROSS_WT", "IMWB_TARE_WT", "IMWB_NET_WT",
        "NET_WT_DIFFERENCE"
    ]
    return all(_is_num(r.get(f)) for f in required_fields)


# Format helper for JSON
def serialize_val(val):
    if isinstance(val, (datetime.datetime, datetime.date)):
        return val.strftime("%Y-%m-%d %H:%M:%S") if isinstance(val, datetime.datetime) else val.isoformat()
    if isinstance(val, Decimal):
        val = float(val)
    if isinstance(val, float) and not math.isfinite(val):
        return None            # NaN / Infinity are not valid JSON
    return val


def _days_to_int(days):
    """'all' or junk -> None (no date filter); otherwise whole days kept in a safe range."""
    if not days or days == "all":
        return None
    try:
        return max(0, min(int(days), 36500))
    except (TypeError, ValueError):
        return None


def _in_window(r, start, end):
    """True if the row's STATIC_RECORD_TIME falls in [start, end); unreadable times never match."""
    try:
        t = datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=PLANT_TZ)
    except (KeyError, TypeError, ValueError):
        return False
    return start <= t < end


def _in_progress_trips(rows, now=None, limit=12):
    """Trips that have started but are not finished (status other than MATCHED, e.g. GROSS_ONLY).

    They are NOT complete trips, so they never enter the statistics; the Overview lists them
    in a separate "In progress" strip. A trip counts as in progress for IN_PROGRESS_HOURS
    (default 24) after its newest timestamp, so old unfinished rows do not pile up.
    """
    try:
        hours = float(os.environ.get("IN_PROGRESS_HOURS", "24"))
    except ValueError:
        hours = 24.0
    now = now or datetime.datetime.now(PLANT_TZ)
    keep = ("STATIC_SOURCE", "STATIC_SOURCE_ID", "BFCASTID", "TORPEDO_NO", "MATCH_STATUS", "STATIC_RECORD_TIME", "STATIC_TARE_WT",
            "STATIC_GROSS_WT", "STATIC_GROSS_TIME", "IMWB_GROSS_WT", "IMWB_GROSS_TIME")
    found = []
    for r in rows:
        status = r.get("MATCH_STATUS")
        if status in ("MATCHED", "IMWB_UNMATCHED") or r.get("STATIC_DELETE_FLAG") in (1, True, "1"):
            continue
        times = []
        for f in ("STATIC_GROSS_TIME", "IMWB_GROSS_TIME", "STATIC_RECORD_TIME"):
            try:
                times.append(datetime.datetime.fromisoformat(str(r[f])[:19]).replace(tzinfo=PLANT_TZ))
            except (KeyError, TypeError, ValueError):
                pass
        if not times:
            continue
        since = max(times)
        if (now - since).total_seconds() > hours * 3600:
            continue
        item = {k: r.get(k) for k in keep}
        item["SINCE"] = since.strftime("%Y-%m-%d %H:%M:%S")
        found.append(item)
    found.sort(key=lambda x: x["SINCE"], reverse=True)
    return found[:limit]


# Simulated Data Generator for Offline / Local Verification
def generate_sample_dataset():
    now = datetime.datetime.now(PLANT_TZ)
    records = []
    torpedo_pool = ["T-01", "T-04", "T-06", "T-08", "T-12", "T-15", "T-19", "T-22"]
    
    # Generate 50 realistic historical hot-metal torpedo movements
    for i in range(50):
        t = now - datetime.timedelta(minutes=35 * i)
        torp = torpedo_pool[i % len(torpedo_pool)]
        cast_id = f"C26{1000 + (i // 2)}"
        source = "BF1" if (i % 2 == 0) else "BF2"

        static_gross = round(410.0 + (i * 1.7) % 20, 2)
        static_tare = round(125.0 + (i * 0.9) % 10, 2)
        static_net = round(static_gross - static_tare, 2)

        # Seeded deltas
        if i == 0:
            delta = 9.48   # Exact spec validation delta
        elif i == 4:
            delta = -14.29 # Negative IMWB higher
        elif i == 8:
            delta = 0.00
        else:
            delta = round(((i * 5) % 13 - 6) * 0.55, 2)

        imwb_net = round(static_net - delta, 2)
        imwb_tare = round(static_tare + 0.35, 2)
        imwb_gross = round(imwb_net + imwb_tare, 2)
        delta_pct = round((delta / static_net) * 100, 2) if static_net else 0.0

        # Incomplete rows for edge testing
        if i == 47:
            match_status = "GROSS_ONLY"
            imwb_tare = None
            imwb_net = None
            delta = None
            delta_pct = None
        elif i == 48:
            match_status = "PENDING"
        else:
            match_status = "MATCHED"

        gross_time = t - datetime.timedelta(minutes=20)
        tare_time = t + datetime.timedelta(minutes=40)

        records.append({
            "STATIC_SOURCE": source,
            "STATIC_SOURCE_ID": 20000 + i,
            "BFCASTID": cast_id,
            "TORPEDO_NO": torp,
            "STATIC_SEQNO": i + 1,
            "STATIC_GROSS_WT": static_gross,
            "STATIC_GROSS_TIME": gross_time.strftime("%Y-%m-%d %H:%M:%S"),
            "STATIC_TARE_WT": static_tare,
            "STATIC_TARE_TIME": tare_time.strftime("%Y-%m-%d %H:%M:%S"),
            "STATIC_NET_WT": static_net,
            "STATIC_RECORD_TIME": t.strftime("%Y-%m-%d %H:%M:%S"),
            "IMWB_GROSS_LOAD_ID": 70000 + i,
            "IMWB_GROSS_WT": imwb_gross,
            "IMWB_GROSS_TIME": (gross_time + datetime.timedelta(seconds=55)).strftime("%Y-%m-%d %H:%M:%S"),
            "GROSS_TIME_DIFF_SECONDS": 55,
            "IMWB_TARE_LOAD_ID": 80000 + i if imwb_tare is not None else None,
            "IMWB_TARE_WT": imwb_tare,
            "IMWB_TARE_TIME": (tare_time - datetime.timedelta(seconds=25)).strftime("%Y-%m-%d %H:%M:%S") if imwb_tare is not None else None,
            "TARE_TIME_DIFF_SECONDS": 25 if imwb_tare is not None else None,
            "IMWB_NET_WT": imwb_net,
            "NET_WT_DIFFERENCE": delta,
            "NET_WT_DIFFERENCE_PCT": delta_pct,
            "MATCH_STATUS": match_status
        })

    return records


def _history_start():
    """Oldest date the dashboard reads (env HISTORY_START, default 1 Nov 2026). Nothing earlier is fetched."""
    raw = os.environ.get("HISTORY_START", "2026-11-01")
    try:
        return datetime.datetime.fromisoformat(raw).replace(tzinfo=None)
    except ValueError:
        return datetime.datetime(2026, 11, 1)


def fetch_dashboard_rows(area=None, days=None, limit=None, since=None):
    """Queries dbo.dashboard.

    Simulated demo data is used ONLY when no database is configured (IMWB_SERVER
    empty). If a configured database cannot be read, DataSourceError is raised so
    the pages report "unavailable" instead of showing made-up numbers.
    """
    global LAST_DB_ERROR
    d_int = _days_to_int(days)
    lower = _history_start()                                   # never read data older than this
    if since is not None:
        lower = max(lower, since.replace(tzinfo=None))
    conn = None
    try:
        conn = get_db_connection()
        if conn:
            cursor = conn.cursor()
            query = "SELECT * FROM dbo.dashboard WHERE 1=1"
            params = []
            if area and area.upper() in ("BF1", "BF2"):
                # also keep rows with no area: an in-motion pass that has no static record yet belongs to neither
                query += " AND (STATIC_SOURCE = ? OR STATIC_SOURCE IS NULL)"
                params.append(area.upper())
            if d_int is not None:
                query += " AND COALESCE(STATIC_RECORD_TIME, IMWB_GROSS_TIME) >= DATEADD(day, -?, GETDATE())"
                params.append(d_int)
            # A row is read if ANY of its times is on or after the lower bound. An in-motion-only row has no static
            # times (they are NULL), and a trip recorded earlier can still be weighed later, so the record time alone
            # must not decide it.
            query += (" AND (STATIC_RECORD_TIME >= ? OR STATIC_GROSS_TIME >= ? OR STATIC_TARE_TIME >= ?"
                      " OR IMWB_GROSS_TIME >= ? OR IMWB_TARE_TIME >= ?)")
            params.extend([lower] * 5)
            query += " ORDER BY COALESCE(STATIC_RECORD_TIME, IMWB_GROSS_TIME) DESC, STATIC_SOURCE_ID DESC"
            cursor.execute(query, params)
            columns = [column[0] for column in cursor.description]
            raw_rows = cursor.fetchall()
            if limit:
                raw_rows = raw_rows[:limit]
            results = []
            for row in raw_rows:
                r_dict = {}
                for idx, col in enumerate(columns):
                    r_dict[col] = serialize_val(row[idx])
                results.append(r_dict)
            LAST_DB_ERROR = None
            return results
    except DataSourceError as e:
        LAST_DB_ERROR = str(e)
        logger.error(f"Database not usable: {e}")
        raise
    except Exception as e:
        LAST_DB_ERROR = f"{type(e).__name__}: {e}"
        logger.error(f"Database query failed: {e}")
        raise DataSourceError("database_unavailable") from e
    finally:
        if conn:
            try:
                conn.close()
            except Exception:
                pass

    # No database configured: deterministic sample dataset (demo / offline mode)
    data = generate_sample_dataset()
    if area and area.upper() in ("BF1", "BF2"):
        data = [r for r in data if r["STATIC_SOURCE"] == area.upper()]
    if d_int is not None:
        cutoff = datetime.datetime.now(PLANT_TZ) - datetime.timedelta(days=d_int)
        data = [
            r for r in data
            if datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=PLANT_TZ) >= cutoff
        ]
    data = [r for r in data if datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=None) >= lower]
    if limit:
        data = data[:limit]
    return data


# Statistical Engine for Insights (Section 21)
def calculate_complete_stats(matched_rows):
    # EDGE CASE: If no matched trips exist for this shift/day
    if not matched_rows:
        return {
            "count": 0, "mean": 0.0, "median": 0.0, "mode": 0.0, "stdev": 0.0,
            "q1": 0.0, "q3": 0.0, "iqr": 0.0, "q5": 0.0, "q95": 0.0, 
            "p90_abs": 0.0, "min": 0.0, "max": 0.0,
            "outlier_count": 0, "outlier_rate": 0.0, "static_net_total": 0.0,
            "imwb_net_total": 0.0, "total_signed_delta": 0.0
        }

    deltas = [r["NET_WT_DIFFERENCE"] for r in matched_rows]
    n = len(deltas)
    s_deltas = sorted(deltas)

    mean_val = round(sum(s_deltas) / n, 2)
    median_val = round(statistics.median(s_deltas), 2)

    # Mode rounded to 0.1 MT
    rounded_deltas = [round(x, 1) for x in s_deltas]
    counts = {}
    for r_val in rounded_deltas:
        counts[r_val] = counts.get(r_val, 0) + 1
    max_c = max(counts.values())
    mode_val = round([k for k, v in counts.items() if v == max_c][0], 2)

    std_val = round(statistics.stdev(s_deltas), 2) if n > 1 else 0.0

    # Q1, Q3, IQR
    if n >= 4:
        q1, _, q3 = statistics.quantiles(s_deltas, n=4, method="inclusive")
    elif n == 3:
        q1, q3 = s_deltas[0], s_deltas[2]
    elif n == 2:
        q1, q3 = s_deltas[0], s_deltas[1]
    else:
        q1, q3 = s_deltas[0], s_deltas[0]
    q1 = round(q1, 2)
    q3 = round(q3, 2)
    iqr = round(q3 - q1, 2)

    lower_bound = q1 - 1.5 * iqr
    upper_bound = q3 + 1.5 * iqr
    outliers = [x for x in s_deltas if x < lower_bound or x > upper_bound]
    outlier_count = len(outliers)
    outlier_rate = round((outlier_count / n) * 100, 1)

    # P90 Absolute Delta
    abs_deltas = sorted([abs(x) for x in s_deltas])
    p90_idx = max(0, min(n - 1, int(math.ceil(0.9 * n)) - 1))
    p90_abs = round(abs_deltas[p90_idx], 2)

    # Q5 and Q95
    q5 = round(statistics.quantiles(s_deltas, n=20, method="inclusive")[0], 2) if n > 1 else s_deltas[0]
    q95 = round(statistics.quantiles(s_deltas, n=20, method="inclusive")[-1], 2) if n > 1 else s_deltas[0]

    static_net_total = round(sum(r["STATIC_NET_WT"] for r in matched_rows), 2)
    imwb_net_total = round(sum(r["IMWB_NET_WT"] for r in matched_rows), 2)
    total_signed_delta = round(static_net_total - imwb_net_total, 2)

    return {
        "count": n,
        "mean": mean_val,
        "median": median_val,
        "mode": mode_val,
        "stdev": std_val,
        "q1": q1,
        "q3": q3,
        "iqr": iqr,
        "q5": q5,
        "q95": q95,
        "p90_abs": p90_abs,
        "min": round(s_deltas[0], 2),
        "max": round(s_deltas[-1], 2),
        "outlier_count": outlier_count,
        "outlier_rate": outlier_rate,
        "static_net_total": static_net_total,
        "imwb_net_total": imwb_net_total,
        "total_signed_delta": total_signed_delta
    }


# Deterministic Operational Interpretation Engine (Section 23)
def generate_operational_interpretation(stats):
    if not stats or stats["count"] == 0:
        return ["No complete matched trips recorded for the selected production window."]

    lines = []
    n = stats["count"]
    mean = stats["mean"]
    median = stats["median"]
    stdev = stats["stdev"]
    iqr = stats["iqr"]
    outlier_count = stats["outlier_count"]
    outlier_rate = stats["outlier_rate"]

    # 1. Systematic signed bias
    if abs(mean) < 0.25:
        lines.append(
            f"Systematic Signed Bias: Negligible average bias ({mean:+.2f} MT across {n} complete trips). "
            f"Static and In-Motion scale measurements demonstrate tight mean alignment across the operational cycle."
        )
    elif mean > 0:
        lines.append(
            f"Systematic Signed Bias: Positive systematic bias of {mean:+.2f} MT across {n} complete trips. "
            f"Static weighbridge yields higher net hot-metal weights on average compared to the in-motion weighbridge."
        )
    else:
        lines.append(
            f"Systematic Signed Bias: Negative systematic bias of {mean:+.2f} MT across {n} complete trips. "
            f"In-motion weighbridge registers higher net hot-metal weights on average than the static platform."
        )

    # 2. Typical trip (median) & Mean/Median skew
    skew_diff = round(mean - median, 2)
    if abs(skew_diff) < 0.2:
        lines.append(
            f"Central Tendency: Symmetrical distribution. The typical trip delta (median: {median:+.2f} MT) "
            f"closely tracks the mean ({mean:+.2f} MT), indicating that operational trips are not distorted by heavy tails."
        )
    elif skew_diff > 0:
        lines.append(
            f"Central Tendency & Skew: Right-skewed distribution. The typical trip delta (median: {median:+.2f} MT) "
            f"is lower than the mean ({mean:+.2f} MT), pulled upward by high positive tare/gross measurement excursions."
        )
    else:
        lines.append(
            f"Central Tendency & Skew: Left-skewed distribution. The typical trip delta (median: {median:+.2f} MT) "
            f"is higher than the mean ({mean:+.2f} MT), pulled lower by heavier dynamic impact readings."
        )

    # 3. Repeatability & Robust spread (IQR)
    if iqr == 0:
        lines.append(
            f"Robust Spread & Repeatability: Standard deviation is {stdev:.2f} MT. "
            f"The interquartile range (IQR) is 0.00 MT, showing that the middle 50% of torpedo trips share "
            f"the exact same signed delta ({stats['q1']:+.2f} MT)."
        )
    else:
        lines.append(
            f"Robust Spread & Repeatability: Standard deviation is {stdev:.2f} MT, with a middle 50% spread "
            f"(IQR) of {iqr:.2f} MT (Q1: {stats['q1']:+.2f} MT, Q3: {stats['q3']:+.2f} MT)."
        )

    # 4. Outliers
    if outlier_count == 0:
        lines.append(
            "Weighment Stability: Zero statistical outliers detected outside 1.5× IQR thresholds; "
            "all dynamic torpedo passes conformed to normal operational variance."
        )
    else:
        lines.append(
            f"Weighment Stability: {outlier_count} outlier trip(s) detected ({outlier_rate:.1f}% of matched trips) "
            f"outside 1.5× IQR bounds, indicating localized transient rail vibrations or slag build-up."
        )
        
    # 5. Q5-Q95 Error Envelope
    lines.append(
        f"Observed Error Envelope: 90% of all trips fall between the Q5 ({stats['q5']:+.2f} MT) and Q95 ({stats['q95']:+.2f} MT) bounds, "
        f"representing the core operational variance of the weighbridges."
    )

    return lines


# ============================================================================
# 7. EXCEL / CSV EXPORT
# ============================================================================

def _x_clean(val):
    """Make a value safe for an Excel cell: Excel rejects control characters, holds at
    most 32,767 characters per cell and cannot store NaN/Infinity (those become empty).
    Anything that is not plain text or a number is written as text."""
    if isinstance(val, float):
        return val if math.isfinite(val) else None
    if val is None or isinstance(val, (int, bool)):
        return val
    return ILLEGAL_CHARACTERS_RE.sub("", str(val))[:32767]


def _x_fmt2(val):
    """Two-decimal text for the CSV; anything that is not a usable number becomes empty."""
    try:
        f = float(val)
    except (TypeError, ValueError):
        return ""
    return f"{f:.2f}" if math.isfinite(f) else ""


def generate_excel_report(records, stats, metadata):
    wb = openpyxl.Workbook()

    # 1. Main Sheet: Weighment Records
    ws_records = wb.active
    ws_records.title = "Weighment Records"
    ws_records.views.sheetView[0].showGridLines = True

    # Styling Palettes
    title_font = Font(name="Segoe UI", size=15, bold=True, color="0F172A")
    subtitle_font = Font(name="Segoe UI", size=11, bold=True, color="334155")
    meta_font = Font(name="Segoe UI", size=9, italic=True, color="64748B")
    header_font = Font(name="Segoe UI", size=10, bold=True, color="FFFFFF")
    data_font = Font(name="Segoe UI", size=9, color="0F172A")
    bold_data_font = Font(name="Segoe UI", size=9, bold=True, color="0F172A")

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    alt_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    net_fill = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")      # light blue
    delta_fill = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")    # soft amber

    border_thin = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )

    # Title Area
    ws_records["A1"] = "Jindal Steel"
    ws_records["A1"].font = title_font
    ws_records["A2"] = "In-Motion Weighbridge Comparison Report"
    ws_records["A2"].font = subtitle_font

    gen_time = metadata.get("generated_at", datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    area = metadata.get("area", "ALL")
    date_range = metadata.get("date_range", "All Data")
    filter_desc = metadata.get("filters", "None")
    ws_records["A3"] = _x_clean(
        f"Generated: {gen_time} | Production Area: {area} | "
        f"Date Range: {date_range} | Active Filters: {filter_desc}"
    )
    ws_records["A3"].font = meta_font

    headers = [
        "Cast ID",
        "Torpedo No.",
        "Source",
        "Static Gross (MT)",
        "Static Tare (MT)",
        "Static Net (MT)",
        "In-Motion Gross (MT)",
        "In-Motion Tare (MT)",
        "In-Motion Net (MT)",
        "Net Difference (MT)",
        "Net Difference (%)",
        "Production Time",
        "Match Status",
    ]

    header_row_idx = 5
    for col_idx, h in enumerate(headers, 1):
        cell = ws_records.cell(row=header_row_idx, column=col_idx, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border_thin
    ws_records.row_dimensions[header_row_idx].height = 28

    current_row = header_row_idx
    for r in records:
        current_row += 1
        ws_records.row_dimensions[current_row].height = 19
        row_fill = alt_fill if (current_row % 2 == 0) else None

        values = [
            (r.get("BFCASTID") or "-", "left", bold_data_font, row_fill, "@"),
            (r.get("TORPEDO_NO") or "-", "center", bold_data_font, row_fill, "@"),
            (r.get("STATIC_SOURCE") or "-", "center", data_font, row_fill, "@"),
            (r.get("STATIC_GROSS_WT"), "right", data_font, row_fill, "0.00"),
            (r.get("STATIC_TARE_WT"), "right", data_font, row_fill, "0.00"),
            (r.get("STATIC_NET_WT"), "right", bold_data_font, net_fill, "0.00"),
            (r.get("IMWB_GROSS_WT"), "right", data_font, row_fill, "0.00"),
            (r.get("IMWB_TARE_WT"), "right", data_font, row_fill, "0.00"),
            (r.get("IMWB_NET_WT"), "right", bold_data_font, net_fill, "0.00"),
            (r.get("NET_WT_DIFFERENCE"), "right", bold_data_font, delta_fill, "+0.00;-0.00;0.00"),
            (r.get("NET_WT_DIFFERENCE_PCT"), "right", data_font, delta_fill, "+0.00%;-0.00%;0.00%"),
            (r.get("STATIC_RECORD_TIME") or "-", "center", data_font, row_fill, "YYYY-MM-DD HH:MM:SS"),
            (r.get("MATCH_STATUS") or "-", "center", bold_data_font, row_fill, "@"),
        ]

        for col_idx, (val, align, font, fill, num_fmt) in enumerate(values, 1):
            val = _x_clean(val)
            cell = ws_records.cell(row=current_row, column=col_idx)
            cell.alignment = Alignment(horizontal=align, vertical="center")
            cell.font = font
            cell.border = border_thin
            if fill:
                cell.fill = fill
            if val is not None and val != "-":
                cell.value = val
                cell.number_format = num_fmt
            else:
                cell.value = "-"

    # Freeze header and enable Excel Autofilter
    ws_records.freeze_panes = "A6"
    ws_records.auto_filter.ref = f"A5:M{max(current_row, 5)}"

    # Auto column sizing
    for col in ws_records.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            v_str = str(cell.value or "")
            if len(v_str) > max_len:
                max_len = len(v_str)
        ws_records.column_dimensions[col_letter].width = max(max_len + 4, 12)

    # 2. Executive Summary Sheet
    ws_summary = wb.create_sheet(title="Summary")
    ws_summary.views.sheetView[0].showGridLines = True

    ws_summary["A1"] = "Jindal Steel"
    ws_summary["A1"].font = title_font
    ws_summary["A2"] = "Weighment Statistical Summary"
    ws_summary["A2"].font = subtitle_font
    ws_summary["A3"] = _x_clean(f"Evaluation Window: {date_range} | Production Area: {area}")
    ws_summary["A3"].font = meta_font

    sum_headers = ["Metric", "Value", "Unit / Operational Context"]
    for col_idx, h in enumerate(sum_headers, 1):
        cell = ws_summary.cell(row=5, column=col_idx, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center" if col_idx > 1 else "left", vertical="center")
        cell.border = border_thin
    ws_summary.row_dimensions[5].height = 25

    summary_rows = [
        ("Exported trips", stats.get("total_records", len(records)), "Total torpedo rows exported"),
        ("Matched trips", stats.get("matched_records", 0), "Complete matched trips (all 6 weights non-null)"),
        ("Average signed delta", stats.get("mean", 0.0), "MT (Static Net - In-Motion Net)"),
        ("Median delta", stats.get("median", 0.0), "MT (Typical trip difference)"),
        ("Standard deviation", stats.get("stdev", 0.0), "MT (Scale repeatability)"),
        ("P90 absolute delta", stats.get("p90_abs", 0.0), "MT (Observed historical error envelope)"),
        ("Static Net total", stats.get("static_net_total", 0.0), "MT (Total hot-metal weighed statically)"),
        ("In-Motion Net total", stats.get("imwb_net_total", 0.0), "MT (Total hot-metal weighed in-motion)"),
        ("Total signed delta", stats.get("total_signed_delta", 0.0), "MT (Cumulative scale variance)"),
    ]

    for idx, (metric, val, desc) in enumerate(summary_rows, 6):
        c1 = ws_summary.cell(row=idx, column=1, value=metric)
        c2 = ws_summary.cell(row=idx, column=2, value=val)
        c3 = ws_summary.cell(row=idx, column=3, value=desc)
        for c in (c1, c2, c3):
            c.border = border_thin
            c.font = data_font
        c1.font = bold_data_font
        c2.alignment = Alignment(horizontal="right")
        if isinstance(val, float):
            c2.number_format = "#,##0.00"
        elif isinstance(val, int):
            c2.number_format = "#,##0"

    ws_summary.column_dimensions["A"].width = 28
    ws_summary.column_dimensions["B"].width = 18
    ws_summary.column_dimensions["C"].width = 46

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def generate_csv_report(records):
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")

    headers = [
        "Cast ID",
        "Torpedo No.",
        "Source",
        "Static Gross (MT)",
        "Static Tare (MT)",
        "Static Net (MT)",
        "In-Motion Gross (MT)",
        "In-Motion Tare (MT)",
        "In-Motion Net (MT)",
        "Net Difference (MT)",
        "Net Difference (%)",
        "Production Time",
        "Match Status",
    ]
    writer.writerow(headers)

    for r in records:
        writer.writerow([
            r.get("BFCASTID") or "",
            r.get("TORPEDO_NO") or "",
            r.get("STATIC_SOURCE") or "",
            _x_fmt2(r.get("STATIC_GROSS_WT")),
            _x_fmt2(r.get("STATIC_TARE_WT")),
            _x_fmt2(r.get("STATIC_NET_WT")),
            _x_fmt2(r.get("IMWB_GROSS_WT")),
            _x_fmt2(r.get("IMWB_TARE_WT")),
            _x_fmt2(r.get("IMWB_NET_WT")),
            _x_fmt2(r.get("NET_WT_DIFFERENCE")),
            _x_fmt2(r.get("NET_WT_DIFFERENCE_PCT")),
            r.get("STATIC_RECORD_TIME") or "",
            r.get("MATCH_STATUS") or "",
        ])

    return output.getvalue().encode("utf-8")


# ============================================================================
# 8. PAGES & API
# ============================================================================

# Web Routes
def page_config():
    """Tolerance (MT) and pass target (%) shown on the dashboard pages.

    Values saved from the admin page (settings.json) win over the .env defaults."""
    def _f(name, default):
        try:
            return float(os.environ.get(name, default))
        except ValueError:
            return float(default)
    cfg = {"tolerance": _f("DELTA_TOLERANCE_MT", "1.0"), "target": _f("PASS_TARGET_PCT", "95")}
    cfg.update(settings_load())
    return cfg


@app.route("/")
def index():
    return render_template("index.html", **page_config())


@app.route("/insights")
def insights():
    return render_template("insights.html", **page_config())


@app.route("/healthz")
def healthz():
    conn = None
    try:
        conn = get_db_connection()
        if conn:
            cursor = conn.cursor()
            cursor.execute("SELECT 1")
            cursor.fetchone()
            return jsonify({"status": "ok"}), 200
        else:
            return jsonify({"status": "ok", "mode": "simulated_plant"}), 200
    except Exception as e:
        logger.error(f"Health check database failure: {e}")
        return jsonify({"status": "error", "error": "database_unavailable"}), 503
    finally:
        if conn:
            try:
                conn.close()
            except Exception:
                pass


def _db_unavailable_response():
    resp = jsonify({
        "status": "error",
        "error": "database_unavailable",
        "message": "The plant database could not be read. Figures on screen may be out of date.",
    })
    resp.status_code = 503
    resp.headers["Retry-After"] = "5"
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.errorhandler(DataSourceError)
def handle_data_source_error(e):
    return _db_unavailable_response()


def db_guard(fn):
    """Turn a database failure into a clean 503 response (which respcache holds for a
    few seconds, so a crowd of waiting browsers does not each retry a slow connection)."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except DataSourceError:
            return _db_unavailable_response()
    return wrapper


@app.route("/favicon.ico")
def favicon():
    return "", 204


IMWB_GROSS_OFFSET = float(os.environ.get("IMWB_GROSS_OFFSET", "6.3"))   # MT taken off the in-motion gross (same as the view)


def fetch_unmatched_imwb(rows, since):
    """In-motion passes that are in NO row of the dashboard view, built straight from dbo.vw_IMWB_WEIGHMENT.

    The view only lists a pass when a static record claims it (or, for a gross pass, while it is still
    waiting for one). Passes it never lists - unreadable torpedo number, a tare pass with no static tare,
    an older pass of the same torpedo, a gross pass that no static record ever claimed - would be skipped
    silently. They are returned here as rows with MATCH_STATUS 'IMWB_UNMATCHED' so nothing is skipped.
    A failure here must never break the dashboard, so it just returns no rows.
    """
    if not IMWB_SERVER or not PYODBC_AVAILABLE:
        return []
    known = set()
    for r in rows:
        for f in ("IMWB_GROSS_LOAD_ID", "IMWB_TARE_LOAD_ID"):
            if r.get(f) is not None:
                known.add(r[f])
    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT load_id, entry_time, direction, dynamic_weight, torpedo_no "
                       "FROM dbo.vw_IMWB_WEIGHMENT WHERE entry_time >= ? ORDER BY entry_time DESC",
                       [since.replace(tzinfo=None)])
        out = []
        for load_id, entry_time, direction, weight, torpedo in cursor.fetchall():
            if load_id in known or entry_time is None:
                continue
            d = str(direction or "")
            gross = "Steel Meting Point" in d or "Steel Melting Point" in d or "Steel Metling Point" in d
            if not gross and "Blast Furnace" not in d:
                continue                       # a direction we cannot classify as gross or tare
            raw = str(torpedo).strip() if torpedo is not None else ""
            try:
                tno = str(int(raw))
            except ValueError:
                tno = raw or "?"               # '?' = the OCR gave no number
            w = serialize_val(weight)
            if gross and isinstance(w, (int, float)):
                w = round(w - IMWB_GROSS_OFFSET, 2)
            row = {k: None for k in ("STATIC_SOURCE", "STATIC_SOURCE_ID", "BFCASTID", "STATIC_GROSS_WT", "STATIC_GROSS_TIME",
                                     "STATIC_TARE_WT", "STATIC_TARE_TIME", "STATIC_NET_WT", "STATIC_RECORD_TIME",
                                     "STATIC_DELETE_FLAG", "IMWB_GROSS_LOAD_ID", "IMWB_GROSS_TIME", "IMWB_GROSS_WT",
                                     "IMWB_TARE_LOAD_ID", "IMWB_TARE_TIME", "IMWB_TARE_WT", "IMWB_NET_WT",
                                     "NET_WT_DIFFERENCE", "NET_WT_DIFFERENCE_PCT")}
            row["TORPEDO_NO"] = tno
            row["MATCH_STATUS"] = "IMWB_UNMATCHED"
            side = "GROSS" if gross else "TARE"
            row["IMWB_%s_LOAD_ID" % side] = load_id
            row["IMWB_%s_TIME" % side] = serialize_val(entry_time)
            row["IMWB_%s_WT" % side] = w
            out.append(row)
        return out
    except Exception as e:
        logger.error(f"Unmatched in-motion passes could not be read: {e}")
        return []
    finally:
        if conn:
            try:
                conn.close()
            except Exception:
                pass


@app.route("/api/dashboard")
@cached_view
@db_guard
def api_dashboard():
    area = request.args.get("area", "ALL")
    days = request.args.get("days", "7")
    chart_count = request.args.get("chart_count", "10")

    # light=1: the Overview page's fast poll. Only the CURRENT PRODUCTION CYCLE (yesterday 22:00 to
    # today 22:00 plant time) plus the in-progress list, without the full-history query below,
    # so new in-motion passes show up within seconds. The history itself is loaded once by the page.
    if request.args.get("light") == "1":
        prod_date, _ = get_production_date_and_shift(datetime.datetime.now(PLANT_TZ))
        cycle_start, _ = get_production_window_bounds(prod_date)
        # 3 h of overlap before the cycle start: a trip started before 22:00 and finished after it, and an in-motion
        # pass still waiting for its static weighment, keep updating across the 22:00 change.
        poll_start = cycle_start - datetime.timedelta(hours=3)
        cycle_rows = fetch_dashboard_rows(area=area, days="all", since=poll_start)
        extra = fetch_unmatched_imwb(cycle_rows, poll_start) if area.upper() == "ALL" else []
        return jsonify({
            "rows": cycle_rows + extra,
            "in_progress": _in_progress_trips(cycle_rows),
            "returned_records": len(cycle_rows),
            "truncated": False,
            "light": True,
            "since": poll_start.strftime("%Y-%m-%d %H:%M:%S")
        })

    all_rows = fetch_dashboard_rows(area=area, days=days)
    all_matched = [r for r in all_rows if is_complete_matched(r)]

    # in-motion passes that are in no row of the view (never counted in the summary / chart)
    since_um = _history_start()
    if _days_to_int(days) is not None:
        since_um = max(since_um, datetime.datetime.now(PLANT_TZ).replace(tzinfo=None) - datetime.timedelta(days=_days_to_int(days)))
    extra_unmatched = fetch_unmatched_imwb(all_rows, since_um) if area.upper() == "ALL" else []

    # Latest Complete Matched Trip (Card 1 rule: newest complete matched trip)
    latest_matched = all_matched[0] if all_matched else None

    # Chart Selection: Independent of date filter (fetched from recent matched trips)
    unfiltered_rows = all_rows if days == "all" else fetch_dashboard_rows(area=area, days="all")
    unfiltered_matched = [r for r in unfiltered_rows if is_complete_matched(r)]

    if chart_count.lower() == "all":
        chart_trips = unfiltered_matched[:20000]
        chart_capped = len(unfiltered_matched) > 20000
    else:
        try:
            c_int = int(chart_count)
            chart_trips = unfiltered_matched[:c_int]
            chart_capped = False
        except ValueError:
            chart_trips = unfiltered_matched[:10]
            chart_capped = False

    # Chart data points chronologically (oldest to newest for visual sequence)
    chart_data = []
    for r in reversed(chart_trips):
        t_raw = r.get("STATIC_RECORD_TIME") or ""
        t_short = t_raw[11:16] if len(t_raw) >= 16 else t_raw
        chart_data.append({
            "torpedo_no": r.get("TORPEDO_NO") or "-",
            "prod_time": t_short,
            "delta": r.get("NET_WT_DIFFERENCE") or 0.0
        })

    summary = {
        "total_records": len(all_rows),
        "matched_records": len(all_matched),
        "match_rate": round((len(all_matched) / len(all_rows) * 100), 1) if all_rows else 0.0,
        "latest_complete_matched": latest_matched,
        "chart_capped": chart_capped,
        "total_matched_available": len(unfiltered_matched)
    }

    return jsonify({
        "summary": summary,
        "chart_data": chart_data,
        "rows": all_rows + extra_unmatched,
        "in_progress": _in_progress_trips(all_rows),
        "returned_records": len(all_rows),
        "truncated": False
    })


@app.route("/api/insights")
@cached_view
@db_guard
def api_insights():
    area = request.args.get("area", "ALL")
    date_param = request.args.get("production_date")

    now = datetime.datetime.now(PLANT_TZ)
    if date_param:
        try:
            prod_date = datetime.date.fromisoformat(date_param)
        except ValueError:
            prod_date, _ = get_production_date_and_shift(now)
    else:
        prod_date, _ = get_production_date_and_shift(now)

    try:
        start_window, end_window = get_production_window_bounds(prod_date)
    except OverflowError:                 # e.g. production_date=0001-01-01
        prod_date, _ = get_production_date_and_shift(now)
        start_window, end_window = get_production_window_bounds(prod_date)

    all_rows = fetch_dashboard_rows(area=area, days="all")
    day_rows = []
    for r in all_rows:
        try:
            dt = datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=PLANT_TZ)
            if start_window <= dt < end_window:
                day_rows.append(r)
        except Exception:
            continue

    # Classify by Shifts in authoritative order: C, A, B
    shifts_data = {"C": [], "A": [], "B": []}
    for r in day_rows:
        dt = datetime.datetime.fromisoformat(r["STATIC_RECORD_TIME"]).replace(tzinfo=PLANT_TZ)
        _, shift = get_production_date_and_shift(dt)
        shifts_data[shift].append(r)

    shift_cards = []
    pivot_rows = []
    for s_name in ["C", "A", "B"]:
        rows = shifts_data[s_name]
        matched = [r for r in rows if is_complete_matched(r)]
        stats = calculate_complete_stats(matched)

        shift_cards.append({
            "shift": s_name,
            "total_records": len(rows),
            "complete_matched": len(matched),
            "static_net_total": stats["static_net_total"],
            "imwb_net_total": stats["imwb_net_total"],
            "total_signed_delta": stats["total_signed_delta"],
            "mean_delta": stats["mean"]
        })

        pivot_rows.append({
            "shift": s_name,
            "trips": len(matched),
            "static_total": stats["static_net_total"],
            "imwb_total": stats["imwb_net_total"],
            "delta_total": stats["total_signed_delta"],
            "mean": stats["mean"],
            "median": stats["median"],
            "mode": stats["mode"],
            "stdev": stats["stdev"],
            "iqr": stats["iqr"],
            "q5": stats["q5"],       
            "q95": stats["q95"],     
            "p90_abs": stats["p90_abs"], 
            "outlier_pct": stats["outlier_rate"]
        })

    day_matched = [r for r in day_rows if is_complete_matched(r)]
    day_stats = calculate_complete_stats(day_matched)
    interpretation = generate_operational_interpretation(day_stats)

    return jsonify({
        "production_date": prod_date.isoformat(),
        "production_window": {
            "start": start_window.strftime("%Y-%m-%d %H:%M:%S"),
            "end": end_window.strftime("%Y-%m-%d %H:%M:%S")
        },
        "shift_cards": shift_cards,
        "statistics": day_stats,
        "by_shift": pivot_rows,
        "interpretation": interpretation
    })


@app.route("/api/export", methods=["POST"])
def api_export():
    def bad_request(code, message):
        return jsonify({"status": "error", "error": code, "message": message}), 400

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        payload = {}
    scope = payload.get("scope")
    scope = scope if isinstance(scope, str) else "current_view"
    area = payload.get("area")
    area = area if isinstance(area, str) else "ALL"
    fmt = payload.get("format") or "xlsx"
    fmt = fmt.lower() if isinstance(fmt, str) else ""
    if fmt not in ("xlsx", "csv"):
        return bad_request("unsupported_format", "format must be 'xlsx' or 'csv'")
    custom_from = payload.get("from_date")
    custom_to = payload.get("to_date")
    active_filters = payload.get("filters")
    if not isinstance(active_filters, dict):
        active_filters = {}

    now = datetime.datetime.now(PLANT_TZ)
    if scope == "current_day":
        prod_date, _ = get_production_date_and_shift(now)
        start_w, end_w = get_production_window_bounds(prod_date)
        raw_rows = fetch_dashboard_rows(area=area, days="all")
        rows = [r for r in raw_rows if _in_window(r, start_w, end_w)]
        date_desc = f"Production Day {prod_date.isoformat()}"
    elif scope == "7_days":
        rows = fetch_dashboard_rows(area=area, days="7")
        date_desc = "Last 7 Days"
    elif scope == "14_days":
        rows = fetch_dashboard_rows(area=area, days="14")
        date_desc = "Last 14 Days"
    elif scope == "30_days":
        rows = fetch_dashboard_rows(area=area, days="30")
        date_desc = "Last 30 Days"
    elif scope == "custom" and custom_from and custom_to:
        try:
            f_day = datetime.datetime.fromisoformat(custom_from).date()
            t_day = datetime.datetime.fromisoformat(custom_to).date()
            f_dt = datetime.datetime(f_day.year, f_day.month, f_day.day, tzinfo=PLANT_TZ)
            t_dt = datetime.datetime(t_day.year, t_day.month, t_day.day, tzinfo=PLANT_TZ) + datetime.timedelta(days=1)
        except (TypeError, ValueError, OverflowError):
            return bad_request("invalid_date", "from_date and to_date must be dates like 2026-11-23")
        raw_rows = fetch_dashboard_rows(area=area, days="all")
        rows = [r for r in raw_rows if _in_window(r, f_dt, t_dt)]
        date_desc = f"{custom_from} to {custom_to}"
    elif scope == "all":
        rows = fetch_dashboard_rows(area=area, days="all")
        date_desc = "All Available History"
    else:  # current_view
        visible = payload.get("visible_rows")
        if visible is None or visible == []:
            rows = fetch_dashboard_rows(area=area, days="7")
        elif isinstance(visible, list) and all(isinstance(r, dict) for r in visible):
            rows = visible
        else:
            return bad_request("invalid_rows", "visible_rows must be a list of row objects")
        date_desc = "Current Filtered Table View"

    # Filter application
    if active_filters:
        filter_str = ", ".join(f"{k}: {v}" for k, v in active_filters.items())
    else:
        filter_str = "None"

    matched = [r for r in rows if is_complete_matched(r)]
    stats = calculate_complete_stats(matched)
    stats["total_records"] = len(rows)
    stats["matched_records"] = len(matched)

    metadata = {
        "generated_at": now.strftime("%Y-%m-%d %H:%M:%S"),
        "area": area,
        "date_range": date_desc,
        "filters": filter_str
    }

    timestamp_str = now.strftime("%Y%m%d_%H%M%S")
    if fmt == "csv":
        csv_bytes = generate_csv_report(rows)
        return Response(
            csv_bytes,
            mimetype="text/csv",
            headers={"Content-Disposition": f"attachment; filename=IMWB_Weighbridge_Report_{timestamp_str}.csv"}
        )

    excel_bytes = generate_excel_report(rows, stats, metadata)
    return Response(
        excel_bytes,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=IMWB_Weighbridge_Report_{timestamp_str}.xlsx"}
    )


@app.route("/api/export.csv")
def legacy_export_csv():
    rows = fetch_dashboard_rows()
    csv_bytes = generate_csv_report(rows)
    timestamp_str = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    return Response(
        csv_bytes,
        mimetype="text/csv",
        headers={"Content-Disposition": f"attachment; filename=IMWB_Weighbridge_Report_{timestamp_str}.csv"}
    )


def _admin_info():
    """Server facts shown on the admin page."""
    try:
        threads = int(os.environ.get("WAITRESS_THREADS", ""))
    except ValueError:
        threads = None
    try:
        ttl = float(os.environ.get("RESPONSE_CACHE_TTL_SECONDS", "4"))
    except ValueError:
        ttl = 4.0
    live = bool(IMWB_SERVER)
    return {"worker_threads": threads, "cache_ttl_s": ttl,
            "data_source": "Live database" if live else "Simulated data",
            "db_error": LAST_DB_ERROR}


# ============================================================================
# 9. ADMIN PAGES
# ============================================================================

admin_bp = Blueprint("admin", __name__)
ADMIN_COOKIE = "imwb_admin"
_admin_fails = {}
_admin_fail_lock = threading.Lock()


def _admin_digest(key):
    return hmac.new(b"imwb-admin", key.encode("utf-8"), hashlib.sha256).hexdigest()


def _too_many_failures(ip):
    now = time.time()
    with _admin_fail_lock:
        recent = [t for t in _admin_fails.get(ip, []) if t > now - 60]
        _admin_fails[ip] = recent
        return len(recent) >= 5


def _note_failure(ip):
    with _admin_fail_lock:
        _admin_fails.setdefault(ip, []).append(time.time())


def _admin_state():
    """Returns 'ok', 'login' (key needed), 'blocked' (remote and no key set) or 'locked'."""
    key = os.environ.get("ADMIN_KEY", "")
    ip = request.remote_addr or ""
    if not key:
        return "ok" if ip in ("127.0.0.1", "::1") else "blocked"
    if _too_many_failures(ip):
        return "locked"
    want = _admin_digest(key)
    given = request.headers.get("X-Admin-Key")
    if given is not None and hmac.compare_digest(_admin_digest(given), want):
        return "ok"
    if hmac.compare_digest(request.cookies.get(ADMIN_COOKIE, ""), want):
        return "ok"
    return "login"


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


@admin_bp.route("/admin", endpoint="page")
def admin_page():
    key = os.environ.get("ADMIN_KEY", "")
    supplied = request.args.get("key")
    if key and supplied is not None:
        ip = request.remote_addr or ""
        if _too_many_failures(ip):
            state = "locked"
        elif hmac.compare_digest(_admin_digest(supplied), _admin_digest(key)):
            resp = redirect(url_for("admin.page"))
            resp.set_cookie(ADMIN_COOKIE, _admin_digest(key), max_age=30 * 86400, httponly=True, samesite="Strict")
            return _no_store(resp)
        else:
            _note_failure(ip)
            state = "login"
    else:
        state = _admin_state()
    code = {"ok": 200, "login": 401, "blocked": 403, "locked": 429}[state]
    resp = make_response(render_template("admin.html", state=state, **page_config()), code)
    return _no_store(resp)


@admin_bp.route("/api/admin/stats", endpoint="stats")
def admin_stats():
    state = _admin_state()
    if state != "ok":
        return _no_store(make_response(jsonify({"error": state}), {"login": 401, "blocked": 403, "locked": 429}[state]))
    out = ACT.snapshot(extra=_admin_info())
    out["usage"] = USAGE.summary()
    return _no_store(jsonify(out))


@admin_bp.route("/api/admin/settings", methods=["POST"], endpoint="settings")
def admin_settings():
    """Save the tolerance range and pass target shown on every dashboard page.

    Body (JSON): {"tolerance": 1.0, "target": 95}, or {"reset": true} to go back to the
    .env defaults. JSON only, so another website cannot submit it as a plain form."""
    state = _admin_state()
    if state != "ok":
        return _no_store(make_response(jsonify({"error": state}), {"login": 401, "blocked": 403, "locked": 429}[state]))
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _no_store(make_response(jsonify({"error": "Send the settings as JSON."}), 400))
    if body.get("reset") is True:
        settings_clear()
    else:
        vals, err = settings_validate(body.get("tolerance"), body.get("target"))
        if err:
            return _no_store(make_response(jsonify({"error": err}), 400))
        settings_save(vals)
    return _no_store(jsonify(dict(page_config(), saved=bool(settings_load()))))


def _admin_download(name, mimetype, text_fn):
    state = _admin_state()
    if state != "ok":
        return _no_store(make_response("Not allowed", {"login": 401, "blocked": 403, "locked": 429}[state]))
    resp = Response(text_fn(), mimetype=mimetype)
    resp.headers["Content-Disposition"] = "attachment; filename=" + name
    return _no_store(resp)


@admin_bp.route("/admin/usage.csv", endpoint="usage_csv")
def admin_usage_csv():
    """One row per day: different users, new users, visits, running total. Opens in Excel."""
    return _admin_download("dashboard_usage_by_day.csv", "text/csv", USAGE.daily_csv)


@admin_bp.route("/admin/usage.jsonl", endpoint="usage_raw")
def admin_usage_raw():
    """The raw log file, one JSON line per visit."""
    def read():
        try:
            with open(USAGE.path, "r", encoding="utf-8") as f:
                return f.read()
        except OSError:
            return ""
    return _admin_download("dashboard_usage_log.jsonl", "application/x-ndjson", read)


# ============================================================================
# 10. START-UP
# ============================================================================

# ---- Trips table view (hide by difference, column filter / sort), saved to view_settings.json ----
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


# Who is using the site (admin page) and the shared-answer cache
init_activity(app, PLANT_TZ)
app.register_blueprint(admin_bp)


def setup_env():
    """python app.py setup - writes the .env settings file."""
    path = os.path.join(BASE_DIR, ".env")
    items = [
        ("IMWB_SERVER", "", "SQL Server IP/Hostname (leave empty for simulated mode)"),
        ("IMWB_DATABASE", "IMWB_STWB", "Target Database Name"),
        ("IMWB_USER", "sa", "Database Username"),
        ("IMWB_PASSWORD", "", "Database Password"),
        ("ODBC_DRIVER", "ODBC Driver 18 for SQL Server", "Installed ODBC Driver"),
        ("IMWB_TIMEZONE", "Asia/Kolkata", "Plant Local Timezone"),
        ("PORT", "5002", "Dashboard Web Port"),
        ("ADMIN_KEY", "", "Admin page key (empty = admin page only on the server itself)"),
    ]
    print("In-Motion Weighbridge Dashboard - .env setup. Press Enter to keep the value in brackets.\n")
    lines = ["# In-Motion + Static Weighbridge Dashboard Configuration"]
    for key, default, text in items:
        given = input("%s [%s]: " % (text, default)).strip()
        lines.append("%s=%s" % (key, given or default))
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\nSaved to %s" % path)


def main(argv):
    cmd = argv[1].lower() if len(argv) > 1 else "serve"
    port = int(os.environ.get("PORT", "5002"))
    host = os.environ.get("HOST", "0.0.0.0")
    if cmd == "setup":
        setup_env()
    elif cmd == "dev":
        # Development only. The Flask debugger stays OFF unless FLASK_DEBUG=1 is set on purpose.
        debug = os.environ.get("FLASK_DEBUG", "").lower() in ("1", "true", "yes")
        app.run(host=host, port=port, debug=debug)
    else:
        try:
            from waitress import serve
        except ImportError:
            print("The 'waitress' package is missing (pip install -r requirements.txt). Using the Flask development server instead.")
            app.run(host=host, port=port, debug=False, threaded=True)
            return
        threads = int(os.environ.get("WAITRESS_THREADS", "16"))
        os.environ["WAITRESS_THREADS"] = str(threads)        # so the admin page can report it
        print("In-Motion Weighbridge on http://%s:%d  (%d worker threads)" % (host, port, threads))
        serve(app, host=host, port=port, threads=threads,
              connection_limit=int(os.environ.get("WAITRESS_CONNECTION_LIMIT", "200")),
              channel_timeout=int(os.environ.get("WAITRESS_CHANNEL_TIMEOUT", "60")), ident="IMWB")


if __name__ == "__main__":
    main(sys.argv)

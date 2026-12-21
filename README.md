# In-Motion + Static Weighbridge Dashboard

**SMS - Digital Transformation & Automation | Jindal Steel**
Compares **Static Weighbridge** hot-metal torpedo weighments with **In-Motion Weighbridge (IMWB)** dynamic weighments.

```text
BF1 Static DB --+
                +-- dbo.vw_STATIC_WEIGHMENT --+
BF2 Static DB --+                             +-- dbo.dashboard -- app.py (Flask) -- Browser
PostgreSQL IMWB -- dbo.vw_IMWB_WEIGHMENT -----+
```

## Files

| File | What it is |
|---|---|
| `app.py` | The whole backend: settings, database, rules, statistics, pages, API, Excel/CSV export, admin page, usage log, cache, start-up. Numbered sections at the top of the file. |
| `templates/` | `base.html` (header, shared layout), `index.html` (Overview), `insights.html`, `admin.html` |
| `static/app.js` | All page scripts. Each part runs only on its own page. |
| `static/app.css` | All styles (admin styles are at the end). |
| `static/*.png` | Logos and the browser-tab icon |
| `start.bat` | Windows launcher (creates the environment on the first run) |
| `requirements.txt` | Python packages |
| `schema_views.sql` | Reference SQL for the database views (the live database may differ) |
| `test_all.py` | Automated checks (no database needed): `python -m unittest test_all -v` |

## Run

```text
start.bat setup      once: asks for the database details and writes .env
start.bat            starts the site
```
Any system: `pip install -r requirements.txt`, then `python app.py` (or `python app.py setup`, `python app.py dev`).
The site is at `http://<server>:PORT` (default 5002).

## Settings (.env)

`IMWB_SERVER` (empty = simulated demo data), `IMWB_DATABASE` (IMWB_STWB), `IMWB_USER`, `IMWB_PASSWORD`, `ODBC_DRIVER`,
`IMWB_TIMEZONE` (Asia/Kolkata), `PORT`, `ADMIN_KEY` (open `/admin?key=...` once; empty = admin only on the server itself),
`DELTA_TOLERANCE_MT` (1.0), `PASS_TARGET_PCT` (95), `WAITRESS_THREADS` (16), `RESPONSE_CACHE_TTL_SECONDS` (4),
`ACTIVE_WINDOW_SECONDS`, `USAGE_LOG_PATH`, `SETTINGS_FILE`.
Tolerance and pass target can also be changed on the admin page; that is saved in `settings.json` and wins over `.env`.

## What the pages show

Every row of `dbo.dashboard` is shown as it is, matched or not (rows without an in-motion match are labelled, e.g.
"No in-motion match yet"). The statistics, chart and Insights use complete matched trips only
(`MATCH_STATUS = MATCHED` and all seven weights numeric).

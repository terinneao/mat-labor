# TPSO Construction Material Price Viewer

Two pages:
- **Material prices** (`/`) – monthly construction material prices by province from the TPSO open API
  (`POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month`).
- **Labor rates ว 480** (`/labor.html`) – บัญชีค่าแรงงาน/ดำเนินการ สำหรับถอดแบบคำนวณราคากลางงานก่อสร้าง,
  หนังสือกรมบัญชีกลาง ด่วนที่สุด ที่ กค 0433.2/ว 480 ลงวันที่ 26 มิถุนายน 2569.
  The table is read from the official PDF (and kept in your browser), so the numbers are never typed by hand.
  Search, filter by category, download CSV; the "หน้า" column links to the PDF page.

## Run
Open a terminal (Command Prompt / PowerShell) in this folder and run **one** of these:

    python app.py        (needs Python 3.8+)
    node app.js          (needs Node.js 18+)

Your browser opens at http://localhost:8000. Keep the terminal open while you use the app; press Ctrl+C to stop.
If port 8000 is busy (for example an older copy is still running), the app uses 8001, 8002, … and opens that instead.

Options (both): `--port 8080`, `--no-browser`. app.py also has `--insecure` (only if HTTPS certificate checks fail).

Tip (Windows): in File Explorer, click the address bar of this folder, type `cmd`, press Enter, then run the command.


## Deploy on Netlify
Everything Netlify needs is in `netlify.toml`:
- the pages are published from `public/`
- `/api/master` and `/api/prices` run as a Netlify Function (`netlify/functions/api.mjs`)
- `/api/w480.pdf` and `/vendor/pdfjs/*` are passed through Netlify's proxy

Steps:
1. Commit and push this folder to GitHub (`terinneao/mat-labor`).
2. On https://app.netlify.com choose **Add new site → Import an existing project → GitHub**, pick `mat-labor`.
   Leave the build command empty (the settings come from `netlify.toml`) and click **Deploy**.
3. Open the `https://<name>.netlify.app` address. The labor page is at `/labor.html`.

Note: Netlify Drop (drag-and-drop a folder) does not run functions, so material prices would not load that way — use the GitHub import.

## Why a local server?
The TPSO API and the ว 480 PDF can't be fetched directly by a web page from another site (no CORS headers),
so app.py / app.js serve the pages and forward the requests. Both use only built-in libraries — nothing to install.

## Files
- `public/index.html` – material price page (province/month/year form, sortable table, filter, CSV export)
- `public/labor.html` – ว 480 labor-rate page (search, category filter, CSV export)
- `app.py` – local server and proxy (Python)
- `app.js` – the same server (Node.js)
- `netlify.toml`, `netlify/functions/api.mjs` – Netlify hosting setup

Routes:
- `GET  /api/master` → `GET  https://index-api.tpso.go.th/OpenApi/CmiPrice/Month/MasterData` (provinces, available months)
- `POST /api/prices` → `POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month` with `{"year": 2569, "month": 11, "type": 14}`
- `GET  /api/w480.pdf` → official ว 480 PDF (moc.go.th)
- `GET  /vendor/pdfjs/...` → PDF reader library (pdfjs-dist 5.2.133, jsDelivr)

## Notes
- `year` is the Thai Buddhist Era year (2569 = 2026). A Gregorian year is converted automatically.
- `type` is the TPSO province code (e.g. 10 = ส่วนกลาง, 14 = พระนครศรีอยุธยา, 50 = เชียงใหม่).

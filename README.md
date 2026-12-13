# TPSO Construction Material Price Viewer

Two pages:
- **Material prices** (`/`) – monthly construction material prices by province from the TPSO open API
  (`POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month`).
- **Labor rates ว 480** (`/labor.html`) – บัญชีค่าแรงงาน/ดำเนินการ สำหรับถอดแบบคำนวณราคากลางงานก่อสร้าง,
  หนังสือกรมบัญชีกลาง ด่วนที่สุด ที่ กค 0433.2/ว 480 ลงวันที่ 26 มิถุนายน 2569.
  The table is read from the official PDF each time it's refreshed (cached in your browser), so the numbers
  are never typed by hand. Search, filter by category, download CSV; the "หน้า" column links to the PDF page.

## Run
1. Double-click **start.bat**. A black window opens; keep it open while you use the app.
2. Your browser opens at http://localhost:8000. Pick a province, month and year, then click **Get prices**.

Close the black window to stop. Nothing needs installing: start.bat uses Windows PowerShell (`server.ps1`).
If you have Python, `python server.py` does the same thing.

Don't open index.html by double-clicking it on its own: the page needs the server running.

## Why a local server?
The TPSO API doesn't allow requests from other websites (no CORS headers), so a page
can't call it directly. `server.py` serves the page and forwards the requests to TPSO.
It uses only the Python standard library, so there's nothing to install.

## Files
- `index.html` – material price page (province/month/year form, sortable table, filter, CSV export)
- `labor.html` – ว 480 labor-rate page (search, category filter, CSV export)
- `server.ps1` – local server and proxy for Windows (used by start.bat)
- `server.py` – the same server in Python (optional)
  - `GET  /api/master` → `GET  /OpenApi/CmiPrice/Month/MasterData` (provinces, available months)
  - `POST /api/prices` → `POST /OpenApi/CmiPrice/Month` with `{"year": 2569, "month": 11, "type": 14}`
  - `GET  /api/w480.pdf` → official ว 480 PDF (moc.go.th)
  - `GET  /vendor/pdfjs/...` → PDF reader library (pdfjs-dist 5.2.133, jsDelivr)
- `start.bat` – Windows launcher

## Notes
- `year` is the Thai Buddhist Era year (2569 = 2026). The server converts a Gregorian year automatically.
- `type` is the TPSO province code (e.g. 10 = ส่วนกลาง, 14 = พระนครศรีอยุธยา, 50 = เชียงใหม่).
- Options: `python server.py --port 8080`, `--no-browser`, `--insecure` (only if HTTPS certificate checks fail).

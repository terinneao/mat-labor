#!/usr/bin/env python3
"""
TPSO construction material price viewer - local web server + API proxy.

Serves index.html and forwards requests to the TPSO open API:
  GET  /api/master  -> GET  https://index-api.tpso.go.th/OpenApi/CmiPrice/Month/MasterData
  POST /api/prices  -> POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month
                       body: {"year": <B.E. year>, "month": <1-12>, "type": <province code>}

The browser cannot call the TPSO API directly (no CORS headers), so this
small proxy is needed. Uses only the Python standard library.

Usage:  python app.py [--port 8000] [--no-browser] [--insecure]
"""
import argparse
import json
import re
import os
import ssl
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

UPSTREAM = os.environ.get("TPSO_UPSTREAM", "https://index-api.tpso.go.th/OpenApi/CmiPrice")
W480_URL = os.environ.get("W480_URL", "https://www.moc.go.th/file/get/1.20260629d28b26cd8fba8f03f81b7fe921e2c9ce092923.pdf")
PDFJS_BASE = os.environ.get("PDFJS_BASE", "https://cdn.jsdelivr.net/npm/pdfjs-dist@5.2.133/")
PAGES = {"/": "index.html", "/index.html": "index.html", "/labor.html": "labor.html"}
VENDOR_RE = re.compile(r"^/vendor/pdfjs/((build|cmaps|standard_fonts)/[A-Za-z0-9._-]+)$")
_cache = {}  # url -> (time, status, body)
HERE = os.path.dirname(os.path.abspath(__file__))
SSL_CTX = ssl.create_default_context()


def call_upstream(method, path, body=None):
    """Return (status, bytes) from the TPSO API."""
    return fetch(method, UPSTREAM + path, body)


def cached_get(url, ttl):
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < ttl:
        return hit[1], hit[2]
    status, body = fetch("GET", url)
    if status == 200:
        _cache[url] = (time.time(), status, body)
    return status, body


def fetch(method, url, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = Request(
        url,
        data=data,
        method=method,
        headers={
            "Content-Type": "application/json",
            "Accept": "*/*",
            "User-Agent": "Mozilla/5.0 (TPSO material price viewer)",
        },
    )
    try:
        ctx = SSL_CTX if url.startswith("https") else None
        with urlopen(req, timeout=90, context=ctx) as r:
            return r.status, r.read()
    except HTTPError as e:
        return e.code, e.read() or json.dumps({"error": f"TPSO returned HTTP {e.code}"}).encode()
    except URLError as e:
        msg = f"Could not reach {url.split('/')[2]}: {e.reason}"
        if isinstance(e.reason, ssl.SSLError):
            msg += " (try: python app.py --insecure)"
        return 502, json.dumps({"error": msg}).encode()
    except Exception as e:  # timeouts etc.
        return 502, json.dumps({"error": f"Could not reach {url.split('/')[2]}: {e}"}).encode()


class Handler(BaseHTTPRequestHandler):
    server_version = "TPSOPriceViewer/1.0"

    def _send(self, status, body, ctype="application/json; charset=utf-8", cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def _json_error(self, status, msg):
        self._send(status, json.dumps({"error": msg}).encode())

    def do_OPTIONS(self):
        self._send(204, b"")

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in PAGES:
            try:
                with open(os.path.join(HERE, "public", PAGES[path]), "rb") as f:
                    self._send(200, f.read(), "text/html; charset=utf-8")
            except OSError:
                self._json_error(404, f"{PAGES[path]} not found in the public folder")
        elif path == "/api/master":
            self._send(*cached_get(UPSTREAM + "/Month/MasterData", 3600))
        elif path == "/api/w480.pdf":
            status, body = cached_get(W480_URL, 86400)
            self._send(status, body, "application/pdf" if status == 200 else "application/json; charset=utf-8")
        elif VENDOR_RE.match(path):
            sub = VENDOR_RE.match(path).group(1)
            status, body = cached_get(PDFJS_BASE + sub, 7 * 86400)
            if status != 200:
                return self._send(status, body)
            ctype = "text/javascript; charset=utf-8" if sub.endswith((".mjs", ".js")) else "application/octet-stream"
            self._send(200, body, ctype, "max-age=86400")
        else:
            self._json_error(404, "Not found")

    def do_POST(self):
        if self.path.split("?", 1)[0] != "/api/prices":
            return self._json_error(404, "Not found")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length) or b"{}")
            year, month = int(req["year"]), int(req["month"])
            ptype = req["type"]
        except (ValueError, KeyError, TypeError, json.JSONDecodeError):
            return self._json_error(400, "Send JSON: {year, month, type}")
        if year < 2400:  # Gregorian year given -> convert to Buddhist Era
            year += 543
        if not 1 <= month <= 12:
            return self._json_error(400, "month must be 1-12")
        try:
            ptype = int(ptype)
        except (ValueError, TypeError):
            pass  # keep as string if the code is not numeric
        status, body = call_upstream("POST", "/Month", {"year": year, "month": month, "type": ptype})
        self._send(status, body)

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


def main():
    global SSL_CTX
    ap = argparse.ArgumentParser(description="TPSO material price viewer")
    hosted = bool(os.environ.get("PORT"))  # e.g. on Render: listen on all interfaces on exactly $PORT
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8000)))
    ap.add_argument("--host", default="0.0.0.0" if hosted else "127.0.0.1")
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser")
    ap.add_argument("--insecure", action="store_true",
                    help="skip HTTPS certificate checks (only if TPSO's certificate fails to verify)")
    args = ap.parse_args()
    if args.insecure:
        SSL_CTX = ssl._create_unverified_context()

    httpd = None
    for port in range(args.port, args.port + (1 if hosted else 11)):
        try:
            httpd = ThreadingHTTPServer((args.host, port), Handler)
            break
        except OSError:
            print(f"Port {port} is busy (another copy may still be running), trying the next one...")
    if httpd is None:
        sys.exit("Could not find a free port. Close other copies of this app and try again.")
    url = f"http://localhost:{port}/"
    print(f"TPSO material price viewer running at {url}")
    print(f"  Labor rates (W.480): {url}labor.html")
    print("Press Ctrl+C to stop.")
    if not args.no_browser and not hosted:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()

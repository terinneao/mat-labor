#!/usr/bin/env node
/*
 * TPSO construction material price viewer - local web server + proxy.
 * Node.js 18 or newer, no packages needed.   Run:  node app.js  [--port 8000] [--no-browser]
 *
 *   /                 -> index.html  (material prices)
 *   /labor.html       -> labor.html  (labor rates, circular W.480)
 *   GET  /api/master  -> GET  https://index-api.tpso.go.th/OpenApi/CmiPrice/Month/MasterData
 *   POST /api/prices  -> POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month  {year, month, type}
 *   GET  /api/w480.pdf        -> the official W.480 labor-rate PDF (moc.go.th)
 *   GET  /vendor/pdfjs/<path> -> PDF reader library (pdfjs-dist 5.2.133 from cdn.jsdelivr.net)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

if (typeof fetch !== 'function') {
  console.error('This app needs Node.js 18 or newer (you have ' + process.version + '). Get it from https://nodejs.org');
  process.exit(1);
}

const UPSTREAM = process.env.TPSO_UPSTREAM || 'https://index-api.tpso.go.th/OpenApi/CmiPrice';
const W480_URL = process.env.W480_URL || 'https://www.moc.go.th/file/get/1.20260629d28b26cd8fba8f03f81b7fe921e2c9ce092923.pdf';
const PDFJS_BASE = process.env.PDFJS_BASE || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.2.133/';
const PAGES = { '/': 'index.html', '/index.html': 'index.html', '/labor.html': 'labor.html' };
const VENDOR_RE = /^\/vendor\/pdfjs\/((build|cmaps|standard_fonts)\/[A-Za-z0-9._-]+)$/;
const cache = new Map(); // url -> {at, status, body}

const args = process.argv.slice(2);
const argVal = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
// On a host such as Render, PORT is set: listen on all interfaces on exactly that port, and don't open a browser.
const HOSTED = !!process.env.PORT;
const START_PORT = parseInt(argVal('--port', process.env.PORT || '8000'), 10);
const HOST = process.env.HOST || (HOSTED ? '0.0.0.0' : '127.0.0.1');
const NO_BROWSER = HOSTED || args.includes('--no-browser');

const errJson = msg => Buffer.from(JSON.stringify({ error: msg }));

async function remote(method, url, body) {
  try {
    const headers = { Accept: '*/*', 'User-Agent': 'Mozilla/5.0 (TPSO material price viewer)' };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90000) });
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  } catch (e) {
    const reason = (e.cause && (e.cause.code || e.cause.message)) || e.message;
    return { status: 502, body: errJson(`Could not reach ${new URL(url).host}: ${reason}`) };
  }
}

async function cachedGet(url, ttlSeconds) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit;
  const r = await remote('GET', url);
  if (r.status === 200) cache.set(url, { at: Date.now(), ...r });
  return r;
}

function send(res, status, body, type = 'application/json; charset=utf-8', cacheControl = 'no-store') {
  body = body || Buffer.alloc(0);
  res.writeHead(status, {
    'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function handle(req, res) {
  const p = new URL(req.url, 'http://localhost').pathname;
  console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${p}`);

  if (req.method === 'OPTIONS') return send(res, 204);

  if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(PAGES, p)) {
    try { return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', PAGES[p])), 'text/html; charset=utf-8'); }
    catch { return send(res, 404, errJson(`${PAGES[p]} not found in the public folder`)); }
  }

  if (req.method === 'GET' && p === '/api/master') {
    const r = await cachedGet(UPSTREAM + '/Month/MasterData', 3600);
    return send(res, r.status, r.body);
  }

  if (req.method === 'GET' && p === '/api/w480.pdf') {
    const r = await cachedGet(W480_URL, 86400);
    return send(res, r.status, r.body, r.status === 200 ? 'application/pdf' : undefined);
  }

  const vm = req.method === 'GET' && VENDOR_RE.exec(p);
  if (vm) {
    const r = await cachedGet(PDFJS_BASE + vm[1], 7 * 86400);
    if (r.status !== 200) return send(res, r.status, r.body);
    const type = /\.m?js$/.test(vm[1]) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    return send(res, 200, r.body, type, 'max-age=86400');
  }

  if (req.method === 'POST' && p === '/api/prices') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let o = null;
    try { o = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
    if (!o || !o.year || !o.month || !o.type) return send(res, 400, errJson('Send JSON: {year, month, type}'));
    let year = parseInt(o.year, 10), month = parseInt(o.month, 10);
    if (!year || !month) return send(res, 400, errJson('year and month must be numbers'));
    if (year < 2400) year += 543; // Gregorian -> Buddhist Era
    if (month < 1 || month > 12) return send(res, 400, errJson('month must be 1-12'));
    const type = /^\d+$/.test(String(o.type)) ? parseInt(o.type, 10) : String(o.type);
    const r = await remote('POST', UPSTREAM + '/Month', { year, month, type });
    return send(res, r.status, r.body);
  }

  send(res, 404, errJson('Not found'));
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

// Use the requested port; if it is busy (e.g. an older copy is still running), try the next ones.
function listen(port) {
  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => { console.error('Error:', e.message); try { send(res, 500, errJson(e.message)); } catch {} });
  });
  server.once('error', e => {
    if (e.code === 'EADDRINUSE' && !HOSTED && port < START_PORT + 10) {
      console.log(`Port ${port} is busy (another copy may still be running), trying the next one...`);
      listen(port + 1);
    } else {
      console.error('Could not start the server:', e.message);
      process.exit(1);
    }
  });
  server.listen(port, HOST, () => {
    const url = HOSTED ? `port ${port}` : `http://localhost:${port}/`;
    console.log(`TPSO material price viewer is running at ${url}`);
    if (!HOSTED) {
      console.log(`  Labor rates (W.480): ${url}labor.html`);
      console.log('Keep this window open while you use the app. Press Ctrl+C to stop.');
    }
    if (!NO_BROWSER) openBrowser(url);
  });
}
listen(START_PORT);

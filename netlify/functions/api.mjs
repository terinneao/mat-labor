// Netlify Function: proxies the TPSO open API for the web pages.
//   GET  /api/master  -> GET  https://index-api.tpso.go.th/OpenApi/CmiPrice/Month/MasterData
//   POST /api/prices  -> POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month  {year, month, type}
const UPSTREAM = process.env.TPSO_UPSTREAM || 'https://index-api.tpso.go.th/OpenApi/CmiPrice';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (TPSO material price viewer)' };

const json = (status, obj, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });

async function forward(url, init, cacheControl) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(9000) });
    return new Response(await r.arrayBuffer(), {
      status: r.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': r.ok ? cacheControl : 'no-store' },
    });
  } catch (e) {
    const reason = (e.cause && (e.cause.code || e.cause.message)) || e.message;
    return json(502, { error: `Could not reach the TPSO API: ${reason}` });
  }
}

export default async (req) => {
  const path = new URL(req.url).pathname;

  if (path === '/api/master' && req.method === 'GET') {
    return forward(UPSTREAM + '/Month/MasterData', { headers: HEADERS }, 'public, max-age=3600');
  }

  if (path === '/api/prices' && req.method === 'POST') {
    let o = null;
    try { o = await req.json(); } catch {}
    if (!o || !o.year || !o.month || !o.type) return json(400, { error: 'Send JSON: {year, month, type}' });
    let year = parseInt(o.year, 10), month = parseInt(o.month, 10);
    if (!year || !month) return json(400, { error: 'year and month must be numbers' });
    if (year < 2400) year += 543; // Gregorian -> Buddhist Era
    if (month < 1 || month > 12) return json(400, { error: 'month must be 1-12' });
    const type = /^\d+$/.test(String(o.type)) ? parseInt(o.type, 10) : String(o.type);
    return forward(UPSTREAM + '/Month', {
      method: 'POST',
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ year, month, type }),
    }, 'public, max-age=600');
  }

  return json(404, { error: 'Not found' });
};

export const config = { path: ['/api/master', '/api/prices'] };

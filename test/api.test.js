import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import app from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let server;
let base;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function get(path) {
  const res = await fetch(base + path);
  const body = await res.json();
  return { status: res.status, body, headers: res.headers };
}

test('security headers are set on responses', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('unknown API routes return JSON 404, not the HTML shell', async () => {
  const res = await fetch(`${base}/api/definitely-not-a-route`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error, 'Not found');
  const html = await res.text().catch(() => '');
  assert.ok(!html.includes('<html'), 'not an HTML response');
  // non-API unknown paths still fall back to the SPA shell
  const page = await fetch(`${base}/some/deep/link`);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('<div id="app">'), 'SPA fallback works');
});

test('malformed JSON body gets a friendly 400', async () => {
  const res = await fetch(`${base}/api/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"broken": ',
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Invalid JSON body');
});

test('GET /api/health reports providers and mode', async () => {
  const { status, body } = await get('/api/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.ok(['probing', 'live', 'degraded', 'demo-offline'].includes(body.mode));
  assert.ok(body.providers.yahoo && body.providers.coingecko && body.providers.kraken);
  assert.ok(typeof body.caches.charts === 'number');
});

test('GET /api/quote/:symbol returns a full normalised quote', async () => {
  const { status, body } = await get('/api/quote/RELIANCE.NS?range=1y');
  assert.equal(status, 200);
  assert.equal(body.symbol, 'RELIANCE.NS');
  assert.ok(body.candles.length > 100);
  assert.ok(body.price > 0);
  assert.equal(typeof body.live, 'boolean');
  assert.ok(body.source);
  // even when offline, the shape is complete enough for the AI engine
  assert.ok('changePct' in body && 'week52High' in body && 'currency' in body);
  if (!body.live) assert.equal(body.source, 'demo');
});

test('GET /api/quotes handles a batch and reports live/demo counts', async () => {
  const { status, body } = await get('/api/quotes?symbols=RELIANCE.NS,AAPL,BTC-USD,^NSEI&range=1y');
  assert.equal(status, 200);
  assert.equal(body.count, 4);
  assert.equal(body.quotes.length, 4);
  assert.equal(body.liveCount + 0 <= 4, true);
  for (const q of body.quotes) {
    assert.ok(q.symbol);
    assert.ok(Array.isArray(q.candles) && q.candles.length > 50);
  }
  // batch dedupes repeated symbols
  const dup = await get('/api/quotes?symbols=AAPL,AAPL');
  assert.equal(dup.body.count, 1);
});

test('GET /api/quotes rejects bad input', async () => {
  const { status, body } = await get('/api/quotes?symbols=');
  assert.equal(status, 400);
  assert.ok(body.error);
  const bad = await get('/api/quote/..%2Fetc%2Fpasswd');
  assert.equal(bad.status, 400);
});

test('GET /api/search returns local results when offline, live results when online', async () => {
  const { status, body } = await get('/api/search?q=reliance');
  assert.equal(status, 200);
  assert.ok(body.results.length > 0);
  // local search ranks RELIANCE.NS first; live Yahoo may order differently
  assert.ok(body.results.some((r) => r.symbol === 'RELIANCE.NS'), 'reliance result present');
  assert.ok(typeof body.live === 'boolean');
  // cached second call
  const again = await get('/api/search?q=reliance');
  assert.deepEqual(again.body.results, body.results);
});

test('GET /api/crypto/markets returns coins with sparklines', async () => {
  const { status, body } = await get('/api/crypto/markets');
  assert.equal(status, 200);
  assert.ok(body.coins.length >= 20);
  assert.ok(body.coins.every((c) => c.symbol_yahoo && c.name && c.price > 0));
  assert.ok(body.coins.every((c) => Array.isArray(c.sparkline) || c.sparkline === null));
  assert.ok(['demo', 'mixed', 'CoinGecko (keyless)', 'Kraken (keyless)'].includes(body.source) || typeof body.source === 'string');
});

test('GET /api/crypto/history/:id returns candles', async () => {
  const { status, body } = await get('/api/crypto/history/bitcoin?days=365');
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.candles) && body.candles.length > 50);
  assert.ok(body.candles.every((c) => c.c > 0));
  const bad = await get('/api/crypto/history/..%2F..%2Fetc');
  assert.equal(bad.status, 400);
});

test('GET /api/news/:symbol returns keyless news or an honest offline payload', async () => {
  const { status, body } = await get('/api/news/AAPL');
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.items));
  assert.equal(body.query, 'AAPL');
  assert.equal(typeof body.live, 'boolean');
  if (body.live) {
    assert.ok(body.items.length > 0, 'live news items');
    for (const n of body.items) {
      assert.ok(n.title);
      assert.ok(n.publisher);
      assert.ok(n.link == null || /^https?:\/\//.test(n.link), 'links are http(s)');
      assert.ok(n.publishedAt == null || Number.isFinite(n.publishedAt));
    }
  } else {
    assert.equal(body.items.length, 0);
    assert.equal(body.source, 'offline');
  }
  // cached second call
  const again = await get('/api/news/AAPL');
  assert.deepEqual(again.body.items, body.items);
  // invalid symbol rejected
  const bad = await get('/api/news/..%2F..%2Fetc');
  assert.equal(bad.status, 400);
});

test('GET /sw.js serves the offline app shell and its precache list is valid', async () => {
  const res = await fetch(`${base}/sw.js`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('SHELL_CACHE'), 'defines a versioned shell cache');
  assert.ok(text.includes("url.pathname.startsWith('/api/')"), 'API responses are excluded from caching');
  const list = text.match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(list, 'SHELL list present');
  const urls = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(urls.length >= 15, 'precaches the whole shell');
  for (const url of urls) {
    const r = await fetch(base + url);
    assert.equal(r.status, 200, `precached shell asset ${url}`);
  }
  // every browser module in public/js must be precached, or the offline shell
  // breaks as soon as a new module is added
  const modules = fs
    .readdirSync(path.join(__dirname, '../public/js'))
    .filter((f) => f.endsWith('.js'))
    .sort();
  assert.ok(modules.length >= 11, 'found the browser modules');
  for (const mod of modules) {
    assert.ok(urls.includes(`/js/${mod}`), `precaches /js/${mod}`);
  }
});

test('GET /manifest.webmanifest and its icons are served', async () => {
  const res = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.short_name, 'StockPilot');
  assert.ok(json.name.includes('StockPilot'));
  assert.equal(json.start_url, '/');
  assert.equal(json.display, 'standalone');
  assert.ok(Array.isArray(json.icons) && json.icons.length >= 1);
  for (const icon of json.icons) {
    const r = await fetch(base + icon.src);
    assert.equal(r.status, 200, `icon ${icon.src} served`);
    assert.ok((await r.text()).includes('<svg'), 'icon is SVG');
  }
  // the app shell links the manifest
  const page = await fetch(`${base}/`);
  const html = await page.text();
  assert.ok(html.includes('rel="manifest"'));
});

test('GET /api/reference returns market definitions', async () => {
  const { status, body } = await get('/api/reference');
  assert.equal(status, 200);
  assert.ok(body.markets.india && body.markets.us && body.markets.uk && body.markets.crypto);
  assert.ok(body.benchmarks.length >= 8);
});

test('after real calls, /api/health reports provider probes honestly', async () => {
  await get('/api/quotes?symbols=AAPL,MSFT&range=6mo');
  await get('/api/crypto/markets');
  const { body } = await get('/api/health');
  assert.ok(body.providers.yahoo.lastCheckedAt != null, 'yahoo provider was probed');
  assert.ok(body.providers.coingecko.lastCheckedAt != null, 'coingecko provider was probed');
  assert.ok(['up', 'degraded', 'down'].includes(body.providers.yahoo.state));
  assert.ok(['probing', 'live', 'degraded', 'demo-offline'].includes(body.mode));
  if (body.mode === 'demo-offline') {
    // no provider has succeeded yet, so none may report "up"
    const states = [body.providers.yahoo.state, body.providers.coingecko.state, body.providers.kraken.state];
    assert.ok(!states.includes('up'), `no provider should be up in demo-offline mode: ${states.join(',')}`);
  }
  if (body.mode === 'live') {
    assert.ok([body.providers.yahoo, body.providers.coingecko, body.providers.kraken].some((p) => p.state === 'up'));
  }
});

test('liveCount matches the quotes that report live data', async () => {
  const { body } = await get('/api/quotes?symbols=AAPL,MSFT,RELIANCE.NS&range=6mo');
  const expected = body.quotes.filter((q) => q.live === true).length;
  assert.equal(body.liveCount, expected);
  assert.equal(body.live, expected === body.quotes.length);
});

test('POST /api/refresh clears caches', async () => {
  await get('/api/quote/AAPL');
  const res = await fetch(base + '/api/refresh', { method: 'POST' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  const health = await get('/api/health');
  assert.equal(health.body.caches.charts, 0);
});

test('static assets are served (app shell, shared modules, CSS)', async () => {
  const html = await fetch(base + '/');
  assert.equal(html.status, 200);
  const text = await html.text();
  assert.ok(text.includes('StockPilot'));
  assert.ok(text.includes('/js/app.js'));

  for (const path of ['/shared/universe.js', '/shared/yahoo.js', '/shared/format.js', '/js/ai-engine.js', '/js/views.js', '/js/drawer.js', '/js/chart.js', '/js/api.js', '/css/styles.css']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, `${path} should be served`);
  }
  const js = await fetch(base + '/shared/yahoo.js');
  assert.ok(js.headers.get('content-type').includes('javascript'));

  // SPA fallback for unknown non-API paths
  const spa = await fetch(base + '/some/deep/route');
  assert.equal(spa.status, 200);
  assert.ok((await spa.text()).includes('StockPilot'));
});

test('CORS headers allow cross-origin API access', async () => {
  const res = await fetch(base + '/api/health', { headers: { Origin: 'https://example.preview.app' } });
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
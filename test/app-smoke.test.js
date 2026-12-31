/**
 * Frontend smoke test: boots the real app.js in a jsdom DOM against the real
 * Express API (running on an ephemeral port), simulating an offline browser
 * (browser-direct upgrades fail, demo data stays).
 *
 * This catches runtime errors in app bootstrap, rendering, tabs, search and
 * the detail drawer without needing a real browser.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

import app from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

const realFetch = globalThis.fetch;
let server;
let base;
let dom;
let win;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait until `predicate` is truthy (polling every 60ms, up to 8s). */
async function waitFor(predicate, label = 'condition', timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  dom = new JSDOM(html, {
    url: 'http://localhost:3000/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  win = dom.window;

  // Stub browser-only APIs that jsdom doesn't implement
  win.scrollTo = () => {};
  win.HTMLElement.prototype.scrollIntoView = () => {};

  // Node globals the app expects
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.localStorage = win.localStorage;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.Event = win.Event;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.FormData = win.FormData;
  globalThis.FileReader = win.FileReader;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  // Route relative /api calls to the test server; external calls fail like an
  // offline sandbox would (browser-direct upgrades then stay on demo data).
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('/')) {
      return realFetch(base + url, init);
    }
    if (url.startsWith('http://localhost:3000')) {
      return realFetch(base + url.replace('http://localhost:3000', ''), init);
    }
    const err = new Error(`offline (simulated): ${url.slice(0, 60)}`);
    err.type = 'network';
    throw err;
  };
});

after(async () => {
  try {
    win.StockPilot?.destroy();
  } catch { /* app may not have booted */ }
  // Close keep-alive sockets immediately — otherwise `server.close()` waits
  // for them and the test process lingers ~12s before exiting.
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
  dom?.window?.close();
});

test('app boots, renders the dashboard and loads data from the API', async () => {
  await import('../public/js/app.js');
  // wait for initial render + dashboard quotes
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Market Dashboard'), 'dashboard render');
  // market session strip renders with one badge per market
  assert.ok(win.document.getElementById('main').innerHTML.includes('Market sessions'), 'session strip on dashboard');
  assert.equal((win.document.getElementById('main').innerHTML.match(/session-badge/g) || []).length, 4, 'four market badges');
  // live Yahoo reports "NIFTY 50", the demo universe "Nifty 50" — match either
  await waitFor(() => /nifty 50/i.test(win.document.getElementById('main').innerHTML), 'benchmark data load');

  // equity universes are preloaded in the background so Top Picks fill with real stocks
  await waitFor(() => win.StockPilot.state.quotes.size > 100, 'equity preload on dashboard', 30000);
  await waitFor(() => win.document.querySelectorAll('.pick-row').length >= 3, 'picks filled');
  const main = win.document.getElementById('main').innerHTML;
  assert.ok(main.includes('AI Market Mood'));
  assert.ok(main.includes('AI Top Picks'));
  // indices/commodities must never show up as AI picks
  const pickSymbols = [...win.document.querySelectorAll('.pick-row .pick-id b')].map((b) => b.textContent);
  assert.ok(pickSymbols.length >= 3, `expected picks, got ${pickSymbols.length}`);
  assert.ok(pickSymbols.every((s) => !s.startsWith('^') && !s.includes('=')), `indices leaked into picks: ${pickSymbols.join(',')}`);
  assert.ok(!main.includes('undefined'), 'no undefined leaks');
  assert.ok(!main.includes('NaN'), 'no NaN leaks');

  // tabs rendered with active state
  const tabs = win.document.querySelectorAll('#tabs .tab');
  assert.ok(tabs.length >= 8, `expected 8 tabs, got ${tabs.length}`);
  assert.ok(win.document.querySelector('#tabs .tab.active').dataset.view === 'dashboard');

  // source badge reflects demo data (offline sandbox simulation)
  const badge = win.document.getElementById('source-badge');
  assert.ok(badge.textContent.trim().length > 0);
  assert.ok(/DEMO|LIVE/i.test(badge.textContent), `badge text: ${badge.textContent}`);
});

test('switching tabs loads market data and renders cards', async () => {
  win.document.querySelector('#tabs .tab[data-view="india"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('AI-scored stocks'), 'india view render');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('RELIANCE.NS'), 'india quotes load');
  const main = win.document.getElementById('main').innerHTML;
  assert.ok(main.includes('NSE · BSE'));
  assert.ok(main.includes('sort'));
  assert.ok(!main.includes('undefined'));

  win.document.querySelector('#tabs .tab[data-view="us"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('NYSE · NASDAQ'), 'us view render');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('AAPL'), 'us quotes load');

  win.document.querySelector('#tabs .tab[data-view="uk"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('LSE'), 'uk view render');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('BP.L'), 'uk quotes load');
  // pence formatting: BP.L is quoted in GBp, so its price must render with a
  // trailing "p" (not $/£). Check the real card so this holds for live prices too.
  await waitFor(() => win.document.querySelector('.asset-card[data-symbol="BP.L"] .price'), 'BP.L card price');
  const bpPrice = win.document.querySelector('.asset-card[data-symbol="BP.L"] .price').textContent.trim();
  assert.match(bpPrice, /^\d+(\.\d+)?p$/, `BP.L should be shown in pence, got "${bpPrice}"`);

  win.document.querySelector('#tabs .tab[data-view="crypto"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Crypto Market'), 'crypto view render');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Bitcoin'), 'crypto coins load');
  assert.ok(win.document.getElementById('main').innerHTML.includes('Mkt cap'));
});

test('AI Picks and Watchlist and Portfolio views render', async () => {
  win.document.querySelector('#tabs .tab[data-view="picks"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('AI Picks'), 'picks view');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('RELIANCE.NS'), 'picks rows');
  const picks = win.document.getElementById('main').innerHTML;
  assert.ok(picks.includes('AI score'));
  assert.ok(!picks.includes('undefined') && !picks.includes('NaN'));

  win.document.querySelector('#tabs .tab[data-view="watchlist"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Watchlist'), 'watchlist view');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('RELIANCE.NS'), 'watchlist cards');

  // add a holding through the portfolio form
  win.document.querySelector('#tabs .tab[data-view="portfolio"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Add a holding'), 'portfolio view');
  const form = win.document.querySelector('form[data-form="add-holding"]');
  form.querySelector('[name="symbol"]').value = 'AAPL';
  form.querySelector('[name="qty"]').value = '5';
  form.querySelector('[name="avgCost"]').value = '300';
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Total P&amp;L'), 'portfolio summary');
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Holdings'), 'holdings table');
  const pf = win.document.getElementById('main').innerHTML;
  assert.ok(pf.includes('AI Portfolio Review'));
  assert.ok(!pf.includes('undefined') && !pf.includes('NaN'));

  // persisted to localStorage
  const stored = JSON.parse(win.localStorage.getItem('sp_ai_portfolio_v1') || '[]');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].symbol, 'AAPL');
});

test('detail drawer opens with chart, AI verdict and trade plan', async () => {
  win.document.querySelector('#tabs .tab[data-view="india"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('AI-scored stocks'), 'india view for drawer test');
  await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'drawer test card');
  const card = win.document.querySelector('#main [data-action="open"][data-symbol]');
  assert.ok(card, 'a clickable card exists');
  const symbol = card.dataset.symbol;
  card.click();
  await waitFor(() => win.document.getElementById('drawer').innerHTML.includes('AI Verdict'), 'drawer AI verdict');
  const drawer = win.document.getElementById('drawer');
  assert.ok(drawer.classList.contains('open'));
  const html = drawer.innerHTML;
  assert.ok(html.includes('Trade plan'));
  assert.ok(html.includes('Entry zone'));
  assert.ok(html.includes('Stop loss'));
  assert.ok(html.includes('Indicators'));
  assert.ok(html.includes('AI factor breakdown'));
  assert.ok(html.includes('<svg'), 'chart SVG rendered');
  assert.ok(!html.includes('undefined'), `drawer leaks undefined for ${symbol}`);
  assert.ok(!html.includes('NaN'), 'drawer leaks NaN');

  // related-news panel renders (offline note or live headlines) once it settles
  await waitFor(() => win.document.getElementById('drawer').innerHTML.includes('Related news'), 'news panel');
  await waitFor(() => {
    const h = win.document.getElementById('drawer').innerHTML;
    return h.includes('News is only available with live data') || h.includes('news-item');
  }, 'news settled (offline note or headlines)');
  assert.ok(win.document.getElementById('drawer').innerHTML.includes('news-panel'));

  // range switch triggers a new fetch + re-render
  const rangeBtn = drawer.querySelector('[data-action="drawer-range"][data-range="6mo"]');
  assert.ok(rangeBtn, 'range buttons present');
  rangeBtn.click();
  await waitFor(() => drawer.querySelector('[data-action="drawer-range"][data-range="6mo"]').classList.contains('active'), 'range switch');

  // close
  drawer.querySelector('[data-action="drawer-close"]').click();
  await waitFor(() => !win.document.getElementById('drawer').classList.contains('open'), 'drawer close');
});

test('search returns local results immediately and opens a drawer', async () => {
  const input = win.document.getElementById('search-input');
  input.value = 'reliance';
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  await waitFor(() => !win.document.getElementById('search-results').hidden, 'search dropdown');
  const results = win.document.getElementById('search-results').innerHTML;
  assert.ok(results.includes('RELIANCE.NS'));
  const item = win.document.querySelector('#search-results [data-action="search-open"]');
  item.click();
  await waitFor(() => win.document.getElementById('drawer').innerHTML.includes('AI Verdict'), 'search opens drawer');
  assert.ok(win.document.getElementById('drawer').innerHTML.includes('RELIANCE'));
  win.document.getElementById('drawer').querySelector('[data-action="drawer-close"]').click();
});

test('drawer shows live related news with a sentiment mood', async () => {
  const now = Date.now();
  const items = [
    { title: 'Shares surge on strong earnings', publisher: 'TestWire', link: 'https://example.com/a', publishedAt: now - 3_600_000, type: 'STORY', thumbnail: 'https://media.example.com/1.jpg', relatedTickers: ['RELIANCE.NS'] },
    { title: 'Stock rallies to record high', publisher: 'TestWire', link: 'https://example.com/b', publishedAt: now - 7_200_000, type: 'STORY', thumbnail: null, relatedTickers: [] },
    { title: 'Regulator launches probe', publisher: 'TestWire', link: 'https://example.com/c', publishedAt: now - 10_800_000, type: 'STORY', thumbnail: null, relatedTickers: [] },
    { title: 'Profit warning rattles investors', publisher: 'TestWire', link: 'https://example.com/d', publishedAt: now - 14_400_000, type: 'STORY', thumbnail: null, relatedTickers: [] },
  ];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : String(input);
    if (url.includes('/api/news/')) {
      return new Response(JSON.stringify({ items, live: true, source: 'Yahoo Finance', query: 'TEST', time: Date.now() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return previousFetch(input, init);
  };
  try {
    win.StockPilot.setView('india');
    await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'india cards');
    win.document.querySelector('#main [data-action="open"][data-symbol]').click();
    await waitFor(() => win.document.getElementById('drawer').innerHTML.includes('News mood:'), 'news mood rendered');

    const html = win.document.getElementById('drawer').innerHTML;
    assert.ok(html.includes('News mood: Positive'), 'overall mood is positive');
    assert.ok(html.includes('2 bullish') && html.includes('2 bearish'), 'bullish/bearish counts');
    assert.ok(html.includes('news-item'), 'headline rows rendered');
    assert.ok(html.includes('news-thumb'), 'thumbnail rendered');
    assert.ok(html.includes('rel="noopener noreferrer"'), 'external links hardened');
    assert.ok(html.includes('sent-dot bullish') && html.includes('sent-dot bearish'), 'per-headline tone dots');
    assert.ok(html.includes('Regulator launches probe'), 'headline text rendered');
    assert.ok(!html.includes('undefined') && !html.includes('NaN'), 'no leaked values');
    win.StockPilot.closeDrawer();
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('alerts tab: add an alert, trigger it, show a toast, delete it', async () => {
  win.StockPilot.state.alerts = [];
  win.localStorage.removeItem('sp_ai_alerts_v1');
  win.document.querySelector('#tabs .tab[data-view="alerts"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Price Alerts'), 'alerts view');
  await waitFor(() => win.document.querySelector('form[data-form="add-alert"]'), 'alert form');

  // 1) add an alert that is NOT met yet (AAPL demo price ~340, target 9999)
  const form = win.document.querySelector('form[data-form="add-alert"]');
  form.querySelector('[name="symbol"]').value = 'AAPL';
  form.querySelector('[name="direction"]').value = 'above';
  form.querySelector('[name="price"]').value = '9999';
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => win.StockPilot.state.alerts.length === 1, 'alert added via form');
  const stored = JSON.parse(win.localStorage.getItem('sp_ai_alerts_v1'));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].symbol, 'AAPL');
  assert.equal(stored[0].direction, 'above');
  assert.equal(stored[0].triggeredAt, null);
  assert.ok(win.document.getElementById('main').innerHTML.includes('0 active · 1 alert') || win.document.getElementById('main').innerHTML.includes('1 active'));

  // 2) add an alert whose condition is already met -> triggers immediately + toast
  win.StockPilot.addAlert({ symbol: 'AAPL', direction: 'below', price: 9999 });
  await waitFor(() => win.StockPilot.state.alerts.length === 2 && win.StockPilot.state.alerts[1].triggeredAt, 'alert triggered');
  await waitFor(() => win.document.querySelector('.toast'), 'toast shown');
  assert.ok(win.document.getElementById('toasts').textContent.includes('Alert triggered'));
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('1 active · 1 triggered'), 'triggered row rendered');

  // 3) delete the active alert
  const del = win.document.querySelector('#main [data-action="remove-alert"]');
  assert.ok(del, 'delete button present');
  del.click();
  await waitFor(() => win.StockPilot.state.alerts.length === 1, 'alert removed');
  assert.equal(win.StockPilot.state.alerts[0].triggeredAt != null, true);
});

test('backup export/import round-trips through the portfolio view', async () => {
  win.StockPilot.state.watchlist = ['AAPL'];
  win.StockPilot.state.portfolio = [];
  win.StockPilot.state.alerts = [];
  win.StockPilot.state.cash = 0;
  win.document.querySelector('#tabs .tab[data-view="portfolio"]').click();
  await waitFor(() => win.document.getElementById('main').innerHTML.includes('Backup &amp; restore'), 'backup controls');

  // export produces a valid backup string (via the pure serializer the UI uses)
  const { serializeBackup, parseBackup } = await import('../public/js/backup.js');
  const json = serializeBackup({ watchlist: ['AAPL'], portfolio: [], cash: 0, alerts: [] });
  assert.ok(parseBackup(json).watchlist.includes('AAPL'));

  // import through the UI: feed a backup file into the hidden file input
  const backup = {
    app: 'stockpilot-ai',
    version: 1,
    watchlist: ['RELIANCE.NS', 'BTC-USD'],
    portfolio: [{ id: 'h9', symbol: 'TCS.NS', qty: 4, avgCost: 4000 }],
    cash: 2500,
    alerts: [],
  };
  const file = new win.File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' });
  const input = win.document.getElementById('backup-file');
  assert.ok(input, 'backup file input exists');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
  await waitFor(() => win.StockPilot.state.watchlist.includes('BTC-USD'), 'backup imported into state');
  assert.deepEqual(win.StockPilot.state.watchlist, ['RELIANCE.NS', 'BTC-USD']);
  assert.equal(win.StockPilot.state.portfolio[0].symbol, 'TCS.NS');
  assert.equal(win.StockPilot.state.cash, 2500);
  assert.equal(JSON.parse(win.localStorage.getItem('sp_ai_watchlist_v1')).length, 2);
  await waitFor(() => win.document.getElementById('toasts').textContent.includes('Backup restored'), 'restore toast');
});

test('CSV export downloads portfolio + watchlist files, chime toggle persists', async () => {
  win.StockPilot.state.watchlist = ['AAPL', 'RELIANCE.NS'];
  win.StockPilot.state.portfolio = [{ id: 'h1', symbol: 'TCS.NS', qty: 5, avgCost: 4100 }];
  win.StockPilot.state.sound = false;

  const downloads = [];
  const origClick = win.HTMLAnchorElement.prototype.click;
  const origCreate = typeof URL.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null;
  const origRevoke = typeof URL.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null;
  win.HTMLAnchorElement.prototype.click = function () {
    downloads.push({ name: this.download, href: this.href });
  };
  if (typeof URL.createObjectURL !== 'function') URL.createObjectURL = () => 'blob:fake';
  if (typeof URL.revokeObjectURL !== 'function') URL.revokeObjectURL = () => {};
  try {
    win.StockPilot.exportWatchlistCsv();
    win.StockPilot.exportPortfolioCsv();
    await waitFor(() => downloads.length >= 2, 'two csv downloads');
    const names = downloads.map((d) => d.name);
    assert.ok(names.some((n) => /^stockpilot-watchlist-\d{4}-\d{2}-\d{2}\.csv$/.test(n)), 'watchlist csv name: ' + names.join(', '));
    assert.ok(names.some((n) => /^stockpilot-portfolio-\d{4}-\d{2}-\d{2}\.csv$/.test(n)), 'portfolio csv name: ' + names.join(', '));
    await waitFor(() => win.document.getElementById('toasts').textContent.includes('CSV'), 'csv toast');

    // chime toggle: off -> on -> persisted (the button lives on the Alerts tab)
    win.document.querySelector('#tabs .tab[data-view="alerts"]').click();
    await waitFor(() => win.document.querySelector('[data-action="toggle-sound"]'), 'sound toggle rendered');
    win.document.querySelector('[data-action="toggle-sound"]').click();
    await waitFor(() => win.StockPilot.state.sound === true, 'sound toggled on');
    assert.equal(JSON.parse(win.localStorage.getItem('sp_ai_alert_sound_v1')), true);
    await waitFor(() => win.document.getElementById('main').innerHTML.includes('Chime on'), 'view re-rendered with Chime on');
  } finally {
    win.HTMLAnchorElement.prototype.click = origClick;
    if (origCreate) URL.createObjectURL = origCreate;
    if (origRevoke) URL.revokeObjectURL = origRevoke;
    win.StockPilot.state.sound = false;
  }
});

test('watchlist toggle persists', async () => {
  win.document.querySelector('#tabs .tab[data-view="india"]').click();
  await waitFor(() => win.document.querySelector('#main [data-action="star"]'), 'star button');
  // the watchlist starts from the in-memory default until the first change is saved
  const before = win.StockPilot.state.watchlist.slice();
  const star = win.document.querySelector('#main [data-action="star"]');
  assert.ok(star, 'star button exists');
  const symbol = star.dataset.symbol;
  star.click();
  await sleep(160);
  const after = JSON.parse(win.localStorage.getItem('sp_ai_watchlist_v1') || '[]');
  assert.notDeepEqual(after, before, 'watchlist changed');
  const expected = before.includes(symbol) ? before.filter((s) => s !== symbol) : [...before, symbol];
  assert.deepEqual(after, expected);
});
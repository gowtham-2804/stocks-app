/**
 * SEC EDGAR panel (drawer) UI test in jsdom.
 *
 * Boots the real app against the real Express API, but intercepts
 * `/api/fundamentals/*` so the panel can be exercised with a full payload
 * (facts + metrics + valuation + filings) even in an offline sandbox.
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
let fundamentalsPayload = null; // null -> serve the honest "unavailable" payload

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, label = 'condition', timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function factsFixture() {
  return {
    revenue: { value: 416161000000, end: '2025-09-27', fy: 2025, form: '10-K', filed: '2025-10-31' },
    grossProfit: { value: 187000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    operatingIncome: { value: 133000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    netIncome: { value: 112010000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    epsDiluted: { value: 7.46, end: '2025-09-27', fy: 2025, form: '10-K' },
    operatingCashFlow: { value: 111000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    capex: { value: 11000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    freeCashFlow: { value: 100000000000, end: '2025-09-27' },
    totalAssets: { value: 359000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    cash: { value: 35900000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    equity: { value: 73000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    debt: { value: 85000000000, end: '2025-09-27', fy: 2025, form: '10-K' },
    shares: { value: 14800000000, end: '2025-10-17', fy: 2025, form: '10-K' },
    dividendsPerShare: { value: 1.04, end: '2025-09-27', fy: 2025, form: '10-K' },
  };
}

function fullPayload({ valuation = true } = {}) {
  return {
    symbol: 'AAPL',
    cik: 320193,
    name: 'Apple Inc.',
    currency: 'USD',
    fiscalYear: 2025,
    periodEnd: '2025-09-27',
    source: 'SEC EDGAR (keyless)',
    live: true,
    facts: factsFixture(),
    previous: {
      revenue: { value: 391035000000, end: '2024-09-28' },
      netIncome: { value: 93736000000, end: '2024-09-28' },
      epsDiluted: { value: 6.08, end: '2024-09-28' },
      freeCashFlow: { value: 108807000000, end: '2024-09-28' },
    },
    metrics: {
      grossMargin: 44.9,
      operatingMargin: 32,
      netMargin: 26.9,
      fcfMargin: 24,
      revenueGrowth: 6.4,
      netIncomeGrowth: 19.5,
      epsGrowth: 22.7,
      freeCashFlowGrowth: -8.1,
      roe: 153.4,
      debtToEquity: 1.16,
      bookValuePerShare: 4.93,
      priorPeriodEnd: '2024-09-28',
    },
    valuation: valuation
      ? { price: 230, marketCap: 3404000000000, pe: 30.83, priceToBook: 46.63, priceToSales: 8.18, fcfYield: 2.94, dividendYield: 0.45 }
      : null,
    price: valuation ? 230 : null,
    priceLive: valuation,
    valuationNote: valuation ? null : 'needs-live-price',
    filings: {
      name: 'Apple Inc.',
      sicDescription: 'Electronic Computers',
      filings: [
        { form: '10-K', filingDate: '2025-10-31', reportDate: '2025-09-27', accession: '0000320193-25-000079', primaryDocument: 'aapl-20250927.htm', description: 'Annual report', url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/aapl-20250927.htm' },
        { form: '8-K', filingDate: '2025-11-01', reportDate: '2025-10-30', accession: '0000320193-25-000088', primaryDocument: 'aapl-20251030.htm', description: 'Current report', url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019325000088/aapl-20251030.htm' },
      ],
    },
    filingsError: null,
    time: Date.now(),
  };
}

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  dom = new JSDOM(html, { url: 'http://localhost:3000/', pretendToBeVisual: true, runScripts: 'outside-only' });
  win = dom.window;
  win.scrollTo = () => {};
  win.HTMLElement.prototype.scrollIntoView = () => {};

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

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('/api/fundamentals/')) {
      const body = fundamentalsPayload || { symbol: 'AAPL', live: false, source: 'SEC EDGAR (keyless)', reason: 'unavailable', error: 'stubbed', time: Date.now() };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('/')) return realFetch(base + url, init);
    if (url.startsWith('http://localhost:3000')) return realFetch(base + url.replace('http://localhost:3000', ''), init);
    const err = new Error(`offline (simulated): ${url.slice(0, 60)}`);
    err.type = 'network';
    throw err;
  };

  await import('../public/js/app.js');
  await waitFor(() => win.StockPilot?.openDrawer, 'app boot');
});

after(async () => {
  try {
    win.StockPilot?.destroy();
  } catch { /* app may not have booted */ }
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
  dom?.window?.close();
});

async function openAndLoad() {
  win.StockPilot.openDrawer('AAPL');
  await waitFor(() => win.document.getElementById('drawer').innerHTML.includes('AI Verdict'), 'drawer');
  const btn = win.document.querySelector('#drawer [data-action="drawer-fundamentals"]');
  assert.ok(btn, 'fundamentals button offered for a US ticker');
  btn.click();
  await waitFor(() => /fundamentals-table|SEC EDGAR could not be reached/.test(win.document.getElementById('drawer').innerHTML), 'fundamentals panel');
  return win.document.getElementById('drawer').innerHTML;
}

test('SEC panel: facts + key ratios + valuation + filings render without NaN', async () => {
  fundamentalsPayload = fullPayload();
  const d = await openAndLoad();

  assert.ok(d.includes('fundamentals-table'), 'annual figures table');
  assert.ok(d.includes('Key ratios'), 'key ratios block');
  assert.ok(d.includes('Revenue growth'), 'revenue growth tile');
  assert.ok(d.includes('+6.4%'), `revenue growth formatted as +6.4%, got ${d.match(/Revenue growth[\s\S]{0,120}/)?.[0]}`);
  assert.ok(d.includes('Net income growth'));
  assert.ok(d.includes('Gross margin'));
  assert.ok(d.includes('ROE'));
  assert.ok(d.includes('Debt / equity'));
  assert.ok(d.includes('Book value / share'));
  assert.ok(d.includes('vs FY ending 2024-09-28'), 'prior period named');

  assert.ok(d.includes('Valuation'), 'valuation block');
  assert.ok(d.includes('$3.40T'), 'market cap formatted from shares × live price');
  assert.ok(d.includes('30.83×'), 'P/E = live price / EPS');
  assert.ok(d.includes('2.94%'), 'FCF yield');
  assert.ok(d.includes('0.45%'), 'dividend yield');

  assert.ok(d.includes('Recent SEC filings'), 'filings block');
  assert.ok(d.includes('10-K') && d.includes('8-K'), 'both filings listed');
  const links = [...win.document.querySelectorAll('.filing-list a.filing-link')].map((a) => a.getAttribute('href'));
  assert.equal(links.length, 2);
  assert.ok(links.every((h) => /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\//.test(h)), `sec.gov links only: ${links.join(', ')}`);
  assert.ok(win.document.querySelectorAll('.filing-list a[target="_blank"][rel~="noopener"]').length === 2, 'links open safely');

  const panel = d.slice(d.indexOf('Fundamentals') - 40);
  assert.ok(!/NaN|undefined/.test(panel), 'no NaN/undefined in the panel');
});

test('SEC panel: without a live price no valuation is invented', async () => {
  fundamentalsPayload = fullPayload({ valuation: false });
  const d = await openAndLoad();

  assert.ok(d.includes('Key ratios'), 'ratios still shown — they need no price');
  assert.ok(d.includes('Valuation'));
  assert.ok(d.includes('needs a live price'), 'explains why there is no valuation');
  assert.ok(!d.includes('30.83×'), 'no P/E invented from a demo price');
  assert.ok(!d.includes('$3.40T'), 'no market cap invented from a demo price');
  assert.ok(!d.includes('Price / book'), 'no price/book tile without a live price');
  assert.ok(d.includes('Recent SEC filings'), 'filings still listed');
  const panel = d.slice(d.indexOf('Fundamentals') - 40);
  assert.ok(!/NaN|undefined/.test(panel), 'no NaN/undefined in the panel');
});

test('SEC panel: SEC unreachable renders the honest note, not a fake table', async () => {
  fundamentalsPayload = null;
  const d = await openAndLoad();
  assert.ok(d.includes('SEC EDGAR could not be reached'), 'honest unavailable note');
  assert.ok(!d.includes('fundamentals-table'), 'no table without data');
  assert.ok(win.document.querySelector('#drawer [data-action="drawer-fundamentals"]'), 'retry button offered');
});
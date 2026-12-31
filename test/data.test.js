import test from 'node:test';
import assert from 'node:assert/strict';

import { demoQuote, demoCandles, demoCryptoMarkets, tradesOnWeekends } from '../lib/demo.js';
import { parseYahooChart, parseYahooSearch, buildYahooChartUrl, buildYahooSearchUrl, inferCurrency, isSafeSymbol, parseYahooChart as parse } from '../shared/yahoo.js';
import { localSearch, UNIVERSE, ALL_ENTRIES, findEntry, getUniverse } from '../shared/universe.js';
import {
  fmtPrice, fmtPct, fmtChange, fmtCompact, fmtVolume, fmtRelative, toPounds, normCurrency, roundPrice, clamp,
} from '../shared/format.js';
import { niceTicks, computeLayout, renderChartSVG } from '../public/js/chart.js';
import {
  renderDashboard, renderMarketView, renderCryptoView, renderPicksView, renderWatchlistView, renderPortfolioView,
  sparklineSVG, scoreRing, esc, toUsd, marketOfSymbol,
} from '../public/js/views.js';
import { analyze } from '../public/js/ai-engine.js';

/* ------------------------------------------------------------------ */
/* Demo generator                                                      */
/* ------------------------------------------------------------------ */

test('demoQuote: candles are OHLC-consistent and end at the base price', () => {
  const q = demoQuote('RELIANCE.NS', { range: '1y' });
  assert.ok(q.candles.length >= 240, `expected ~250 daily bars, got ${q.candles.length}`);
  for (const c of q.candles) {
    assert.ok(c.h >= Math.max(c.o, c.c) - 1e-9);
    assert.ok(c.l <= Math.min(c.o, c.c) + 1e-9);
    assert.ok(c.v > 0);
    assert.ok(Number.isFinite(c.t));
  }
  assert.equal(q.price, 1223);
  assert.equal(q.currency, 'INR');
  assert.equal(q.live, false);
  assert.equal(q.source, 'demo');
  assert.ok(q.week52High >= q.price);
  assert.ok(q.week52Low <= q.price);
  assert.ok(Math.abs(q.changePct) < 5);
});

test('demoQuote: deterministic within a day, different across symbols', () => {
  const a = demoQuote('AAPL', { range: '6mo' });
  const b = demoQuote('AAPL', { range: '6mo' });
  assert.deepEqual(a.candles, b.candles);
  const c = demoQuote('MSFT', { range: '6mo' });
  assert.notDeepEqual(a.candles.map((x) => x.c), c.candles.map((x) => x.c));
});

test('demoQuote: equities skip weekends, crypto trades 7 days a week', () => {
  const equity = demoCandles('AAPL', 40);
  const equityDays = equity.map((c) => new Date(c.t).getUTCDay());
  assert.ok(!equityDays.includes(0) && !equityDays.includes(6), 'equity bars must skip Sat/Sun');
  const crypto = demoCandles('BTC-USD', 40);
  const cryptoDays = crypto.map((c) => new Date(c.t).getUTCDay());
  assert.ok(cryptoDays.includes(0) && cryptoDays.includes(6), 'crypto trades on weekends');
  assert.equal(tradesOnWeekends('BTC-USD'), true);
  assert.equal(tradesOnWeekends('AAPL'), false);
  assert.equal(tradesOnWeekends('USDINR=X'), true);
});

test('demoQuote: 5y range uses weekly bars and smaller payloads', () => {
  const q = demoQuote('AAPL', { range: '5y' });
  assert.equal(q.interval, '1wk');
  assert.ok(q.candles.length > 200 && q.candles.length < 300, `weekly bars: ${q.candles.length}`);
});

test('demoQuote: unknown symbols still get a sane deterministic series', () => {
  const q = demoQuote('ZZZZZ', { range: '3mo' });
  assert.ok(q.candles.length >= 60);
  assert.ok(q.price > 0);
  assert.equal(q.currency, 'USD');
});

test('demoCryptoMarkets: mirrors the CoinGecko trimmed shape', () => {
  const coins = demoCryptoMarkets();
  assert.equal(coins.length, UNIVERSE.crypto.length);
  const btc = coins.find((c) => c.id === 'bitcoin');
  assert.equal(btc.symbol, 'btc');
  assert.equal(btc.symbol_yahoo, 'BTC-USD');
  assert.ok(btc.price > 0);
  assert.equal(btc.sparkline.length, 168);
  assert.ok(Math.abs(btc.sparkline[167] - btc.price) < 0.02);
  assert.ok(btc.marketCap > 1e12);
  assert.equal(coins[0].rank, 1);
  assert.ok(coins.every((c) => c.live === false && c.source === 'demo'));
});

test('demoCryptoMarkets: sub-cent coins keep usable prices, ranges and sparklines', () => {
  const coins = demoCryptoMarkets();
  const tiny = coins.filter((c) => c.price > 0 && c.price < 0.01);
  assert.ok(tiny.length >= 2, 'universe has sub-cent coins (pepe, shiba-inu)');
  for (const c of tiny) {
    assert.ok(c.price > 0, `${c.id} price must not round to 0`);
    assert.ok(c.high24h > c.low24h && c.low24h > 0, `${c.id} 24h range must be positive`);
    assert.ok(c.ath > c.price, `${c.id} ath must keep precision`);
    assert.equal(c.sparkline.length, 168);
    assert.ok(c.sparkline.every((v) => v > 0), `${c.id} sparkline must not be all zeros`);
    assert.ok(Math.abs(c.sparkline[167] - c.price) < c.price * 0.05, `${c.id} sparkline ends near price`);
  }
  const q = demoQuote('PEPE-USD', { range: '1y' });
  assert.ok(q.price > 0 && q.price < 0.001, 'demoQuote keeps PEPE price precision');
  assert.ok(q.dayHigh >= q.price, 'dayHigh above price');
  assert.ok(q.dayLow > 0 && q.dayLow <= q.price, 'dayLow positive and below price');
  assert.ok(q.candles.every((bar) => bar.c > 0 && bar.h > 0 && bar.l > 0), 'candles keep precision');
});

/* ------------------------------------------------------------------ */
/* Yahoo parsing                                                       */
/* ------------------------------------------------------------------ */

const FIXTURE = {
  chart: {
    result: [
      {
        meta: {
          symbol: 'AAPL',
          currency: 'USD',
          longName: 'Apple Inc.',
          shortName: 'Apple Inc.',
          fullExchangeName: 'NasdaqGS',
          exchangeName: 'NMS',
          instrumentType: 'EQUITY',
          regularMarketPrice: 102.5,
          regularMarketChange: 2.5,
          regularMarketChangePercent: 2.5,
          fiftyTwoWeekHigh: 120,
          fiftyTwoWeekLow: 80,
          regularMarketDayHigh: 104,
          regularMarketDayLow: 99,
          regularMarketVolume: 12345678,
          regularMarketTime: 1700000000,
          chartPreviousClose: 95,
          dataGranularity: '1d',
          range: '5d',
        },
        timestamp: [1699999000, 1700000000, 1700001000],
        indicators: {
          quote: [
            { open: [95, 98, null], high: [99, 101, null], low: [94, 97, null], close: [97, 100, null], volume: [1000, 2000, 0] },
          ],
          adjclose: [{ adjclose: [97, 100, null] }],
        },
      },
    ],
    error: null,
  },
};

test('parseYahooChart: normalises meta + candles and drops null bars', () => {
  const q = parseYahooChart(FIXTURE, 'AAPL');
  assert.equal(q.symbol, 'AAPL');
  assert.equal(q.name, 'Apple Inc.');
  assert.equal(q.currency, 'USD');
  assert.equal(q.price, 102.5);
  assert.equal(q.change, 2.5);
  assert.equal(q.prevClose, 100); // 102.5 - 2.5
  assert.equal(q.changePct, 2.5);
  assert.equal(q.candles.length, 2, 'null candle filtered out');
  assert.equal(q.week52High, 120);
  assert.equal(q.week52Low, 80);
  assert.equal(q.volume, 12345678);
  assert.equal(q.marketTime, 1700000000 * 1000);
});

test('parseYahooChart: prevClose falls back to previous candle when meta change missing', () => {
  const json = structuredClone(FIXTURE);
  delete json.chart.result[0].meta.regularMarketChange;
  delete json.chart.result[0].meta.regularMarketChangePercent;
  // make the last candle close match the live price (as Yahoo does in reality)
  json.chart.result[0].indicators.quote[0].close[1] = 102.5;
  const q = parseYahooChart(json, 'AAPL');
  // candles are [97, 102.5] -> the bar before the latest one is 97
  assert.equal(q.prevClose, 97);
  assert.ok(Math.abs(q.change - 5.5) < 1e-9);
  assert.ok(q.changePct > 0);
  // without a previous candle either, it still degrades to chartPreviousClose
  json.chart.result[0].timestamp = [1700001000];
  json.chart.result[0].indicators.quote[0] = { open: [102.5], high: [104], low: [99], close: [102.5], volume: [1] };
  const q2 = parseYahooChart(json, 'AAPL');
  assert.equal(q2.prevClose, 95);
});

test('parseYahooChart: throws a 404-style error on empty/failed responses', () => {
  assert.throws(() => parseYahooChart({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } }, 'XXX'), /No data found/);
  assert.throws(() => parseYahooChart({}, 'XXX'), /empty response/);
  assert.throws(() => parseYahooChart({ chart: { result: [{ meta: {}, timestamp: [], indicators: {} }] } }, 'XXX'), /No price data/);
});

test('buildYahooChartUrl: encodes ^ and symbols correctly', () => {
  const url = buildYahooChartUrl('^NSEI', { range: '1y' });
  assert.ok(url.includes('/v8/finance/chart/%5ENSEI'));
  assert.ok(url.includes('range=1y'));
  assert.ok(url.includes('interval=1d'));
  const url5y = buildYahooChartUrl('BP.L', { range: '5y' });
  assert.ok(url5y.includes('interval=1wk'));
  assert.ok(buildYahooSearchUrl('tata motors').includes('q=tata%20motors'));
});

test('parseYahooSearch + inferCurrency', () => {
  const json = {
    quotes: [
      { symbol: 'RELIANCE.NS', longname: 'Reliance Industries Limited', shortname: 'RELIANCE', exchDisp: 'NSE', exchange: 'NSI', quoteType: 'EQUITY', typeDisp: 'Equity', sector: 'Energy' },
      { symbol: 'BTC-USD', shortname: 'Bitcoin USD', exchDisp: 'CCC', quoteType: 'CRYPTOCURRENCY', typeDisp: 'Cryptocurrency' },
    ],
  };
  const res = parseYahooSearch(json, 10);
  assert.equal(res.length, 2);
  assert.equal(res[0].name, 'Reliance Industries Limited');
  assert.equal(res[0].exchange, 'NSE');
  assert.equal(res[1].type, 'CRYPTOCURRENCY');
  assert.equal(inferCurrency('RELIANCE.NS'), 'INR');
  assert.equal(inferCurrency('BP.L'), 'GBp');
  assert.equal(inferCurrency('BTC-USD'), 'USD');
  assert.equal(inferCurrency('^NSEI'), 'INR');
  assert.equal(isSafeSymbol('RELIANCE.NS'), true);
  assert.equal(isSafeSymbol('../etc/passwd'), false);
  assert.equal(isSafeSymbol('AAPL%0A'), false);
});

/* ------------------------------------------------------------------ */
/* Universe & local search                                             */
/* ------------------------------------------------------------------ */

test('universe: every market has entries with base prices and unique symbols', () => {
  for (const key of ['india', 'us', 'uk', 'crypto']) {
    const list = getUniverse(key);
    assert.ok(list.length >= 20, `${key} has ${list.length} entries`);
    assert.ok(list.every((e) => e.symbol && e.name && typeof e.base === 'number' && e.base > 0));
  }
  const symbols = ALL_ENTRIES.map((e) => e.symbol);
  assert.equal(new Set(symbols).size, symbols.length, 'symbols are unique');
  assert.ok(findEntry('reliance.ns').market === 'india');
  assert.ok(findEntry('bp.l').base === 575.7);
});

test('localSearch: prefix matches beat substring matches; crypto works', () => {
  const r1 = localSearch('reliance', 5);
  assert.equal(r1[0].symbol, 'RELIANCE.NS');
  assert.ok(r1.some((r) => r.symbol === 'RELIANCE.NS'));
  const r2 = localSearch('btc', 5);
  assert.equal(r2[0].symbol, 'BTC-USD');
  const r3 = localSearch('zzzz', 5);
  assert.deepEqual(r3, []);
  const r4 = localSearch('energy', 20);
  assert.ok(r4.length >= 3, 'sector search');
});

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

test('fmtPrice: currencies, pence, tiny crypto prices', () => {
  assert.equal(fmtPrice(1223.1, 'INR'), '₹1,223.10');
  assert.equal(fmtPrice(339.98, 'USD'), '$339.98');
  assert.equal(fmtPrice(575.7, 'GBp'), '575.70p');
  assert.equal(fmtPrice(4250, 'USD'), '$4,250.00');
  assert.equal(fmtPrice(0.0000142, 'USD'), '$0.0000142');
  assert.equal(fmtPrice(0.0000082, 'USD'), '$0.0000082');
  assert.equal(fmtPrice(null, 'USD'), '—');
  assert.equal(fmtPrice(1234567.89, 'INR'), '₹12,34,567.89'); // Indian digit grouping
});

test('roundPrice: 4 decimals above $1, 4-5 significant digits below $1', () => {
  assert.equal(roundPrice(65000.12345), 65000.1235);
  assert.equal(roundPrice(2.5), 2.5);
  assert.equal(roundPrice(1), 1);
  assert.equal(roundPrice(0.5), 0.5);
  assert.equal(roundPrice(0.00001234), 0.00001234);
  assert.equal(roundPrice(0.0000082), 0.0000082);
  assert.equal(roundPrice(0.000000123456789), 0.00000012346); // 5 significant digits for tiny values
  assert.ok(roundPrice(0.00001234) > 0, 'sub-cent prices must not collapse to zero');
  assert.equal(roundPrice(0), 0);
  assert.equal(roundPrice(null), null);
  assert.equal(roundPrice(undefined), null);
  assert.equal(roundPrice(NaN), null);
  assert.equal(roundPrice(Infinity), null);
  assert.equal(roundPrice(-0.00001234), -0.00001234);
  // idempotent
  for (const v of [0.00001234, 12345.6789, 0.9999, 0.0000000001]) {
    assert.equal(roundPrice(roundPrice(v)), roundPrice(v));
  }
});

test('clamp: NaN falls back to the midpoint, infinities clamp to the bounds', () => {
  assert.equal(clamp(NaN, 0, 100), 50);
  assert.equal(clamp(Infinity, 0, 100), 100);
  assert.equal(clamp(-Infinity, 0, 100), 0);
  assert.equal(clamp(120, 0, 100), 100);
  assert.equal(clamp(-3, 0, 100), 0);
  assert.equal(clamp(42, 0, 100), 42);
});

test('fmtPct / fmtChange / fmtCompact', () => {
  assert.equal(fmtPct(1.234), '+1.23%');
  assert.equal(fmtPct(-1.5), '−1.50%');
  assert.equal(fmtPct(null), '—');
  assert.equal(fmtChange(2.4, 'INR'), '+₹2.40');
  assert.equal(fmtChange(-0.8, 'GBp'), '−0.80p');
  assert.equal(fmtPrice(0.8, 'GBp'), '0.80p');
  assert.equal(fmtCompact(1.2e9, '$'), '$1.20B');
  assert.equal(fmtCompact(3.45e12, '$'), '$3.45T');
  assert.equal(fmtCompact(12345, '', 2), '12.35K');
  assert.equal(fmtVolume(1e6), '1.00M');
});

test('currency helpers', () => {
  assert.equal(normCurrency('GBp'), 'GBP');
  assert.ok(Math.abs(toPounds(575.7, 'GBp') - 5.757) < 1e-9);
  assert.equal(toPounds(100, 'USD'), 100);
  assert.equal(fmtRelative(Date.now() - 60_000), '1m ago');
});

/* ------------------------------------------------------------------ */
/* Chart geometry                                                      */
/* ------------------------------------------------------------------ */

test('niceTicks: ascending ticks within the range', () => {
  const ticks = niceTicks(95, 105, 5);
  assert.ok(ticks.length >= 3);
  for (let i = 1; i < ticks.length; i += 1) assert.ok(ticks[i] > ticks[i - 1]);
  assert.ok(ticks[0] >= 95 && ticks[ticks.length - 1] <= 105.001);
});

test('computeLayout: prices map inside the plot area, volumes stay in range', () => {
  const q = demoQuote('AAPL', { range: '6mo' });
  const L = computeLayout(q.candles, { width: 1000, height: 420 });
  assert.ok(L.min < L.max);
  for (const v of [L.max, L.min, (L.max + L.min) / 2]) {
    const y = L.yPrice(v);
    assert.ok(y >= L.plot.top - 1 && y <= L.plot.bottom + 1, `y=${y} in plot`);
  }
  assert.ok(L.yVol(0) <= 420);
  assert.ok(L.yVol(L.maxVol) >= 0);
  assert.ok(L.barWidth >= 1);
  assert.equal(L.xs.length, q.candles.length);
});

test('renderChartSVG: produces well-formed SVG with candles, overlays and axis text', () => {
  const q = demoQuote('TCS.NS', { range: '6mo' });
  const closes = q.candles.map((c) => c.c);
  const svg = renderChartSVG(q.candles, {
    mode: 'candle',
    overlays: { sma20: closes.map((_, i) => (i >= 19 ? closes.slice(i - 19, i + 1).reduce((a, b) => a + b, 0) / 20 : null)) },
    fmtPrice: (v) => `₹${v.toFixed(0)}`,
    fmtDate: (t) => new Date(t).toISOString().slice(0, 10),
  });
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  assert.ok(svg.includes('<rect'));
  assert.ok(svg.includes('<line'));
  assert.ok(svg.includes('<polyline'));
  assert.ok(svg.includes('<text'));
  assert.ok(!svg.includes('NaN'), 'no NaN in SVG');
  const lineSvg = renderChartSVG(q.candles, { mode: 'line' });
  assert.ok(lineSvg.includes('<path'));
});

test('renderChartSVG: empty candle list renders a friendly empty state, no throw', () => {
  const svg = renderChartSVG([]);
  assert.ok(svg.includes('chart-empty'));
  assert.ok(!svg.includes('NaN'));
  const svg2 = renderChartSVG(null);
  assert.ok(svg2.includes('chart-empty'), 'null candles must not throw');
});

test('renderChartSVG: candles without a volume field do not leak NaN', () => {
  const candles = demoCandles('AAPL', 60).map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c }));
  const svg = renderChartSVG(candles, {});
  assert.ok(!svg.includes('NaN'), 'missing volume must be treated as 0');
  const withZero = demoCandles('AAPL', 60).map((c) => ({ ...c, v: 0 }));
  assert.ok(!renderChartSVG(withZero, {}).includes('NaN'));
  // flat prices must not divide by zero either
  const flat = Array.from({ length: 40 }, (_, i) => ({ t: 1700000000000 + i * 86400000, o: 5, h: 5, l: 5, c: 5, v: 10 }));
  const flatSvg = renderChartSVG(flat, {});
  assert.ok(!flatSvg.includes('NaN'));
  assert.ok(flatSvg.includes('<svg'));
});

test('sparklineSVG + scoreRing render usable SVG', () => {
  const spark = sparklineSVG([1, 2, 3, 2, 4, 5], { width: 100, height: 30 });
  assert.ok(spark.includes('<polyline'));
  assert.ok(sparklineSVG([]).includes('spark-empty'));
  const ring = scoreRing(72, { size: 44 });
  assert.ok(ring.includes('stroke-dasharray'));
  assert.ok(ring.includes('>72<'));
  assert.ok(esc('<script>alert(1)</script>').includes('&lt;script&gt;'));
});

/* ------------------------------------------------------------------ */
/* View rendering (string-level smoke tests with realistic state)      */
/* ------------------------------------------------------------------ */

function buildState() {
  const quotes = new Map();
  const analyses = new Map();
  for (const sym of ['RELIANCE.NS', 'TCS.NS', 'AAPL', 'MSFT', 'BP.L', 'BTC-USD', '^NSEI', '^GSPC', 'GC=F', 'USDINR=X']) {
    const q = demoQuote(sym, { range: '1y' });
    quotes.set(sym, q);
    analyses.set(sym, analyze(q));
  }
  const markets = { india: { quotes: {} }, us: { quotes: {} }, uk: { quotes: {} } };
  for (const [sym, q] of quotes) {
    const m = marketOfSymbol(sym);
    if (m && markets[m]) markets[m].quotes[sym] = q;
  }
  return {
    view: 'dashboard',
    quotes,
    analyses,
    markets,
    crypto: { coins: demoCryptoMarkets().slice(0, 12), live: false, source: 'demo', time: Date.now(), loading: false },
    watchlist: ['RELIANCE.NS', 'AAPL', 'BTC-USD'],
    portfolio: [{ id: 'h1', symbol: 'RELIANCE.NS', qty: 10, avgCost: 1100 }, { id: 'h2', symbol: 'AAPL', qty: 3, avgCost: 300 }],
    cash: 5000,
    fx: { rates: { 'USDINR=X': 89.5, 'GBPUSD=X': 1.24, 'EURUSD=X': 1.05 }, live: false, source: 'static' },
    regime: { mood: 61, label: 'Cautious', breadth: 60, avgScore: 55 },
    sort: { india: 'score', us: 'score', uk: 'score', crypto: 'score' },
    picksFilter: { market: 'all', signal: 'all', minScore: '' },
    search: { results: [], live: false, source: '', query: '', open: false },
    banner: null,
    lastUpdated: Date.now(),
    loadedMarkets: new Set(),
  };
}

test('views render HTML without undefined/NaN leaks', () => {
  const state = buildState();
  const outputs = [
    ['dashboard', renderDashboard(state)],
    ['india', renderMarketView(state, 'india')],
    ['us', renderMarketView(state, 'us')],
    ['uk', renderMarketView(state, 'uk')],
    ['crypto', renderCryptoView(state)],
    ['picks', renderPicksView(state)],
    ['watchlist', renderWatchlistView(state)],
    ['portfolio', renderPortfolioView(state)],
  ];
  for (const [name, html] of outputs) {
    assert.ok(html.length > 500, `${name} should render a page`);
    assert.ok(!html.includes('undefined'), `${name} leaks "undefined"`);
    assert.ok(!html.includes('NaN'), `${name} leaks "NaN"`);
    assert.ok(!html.includes('[object Object]'), `${name} leaks [object Object]`);
  }
});

test('market view shows index cards, sort options and data-source labels', () => {
  const state = buildState();
  const html = renderMarketView(state, 'india');
  assert.ok(html.includes('Nifty 50'));
  assert.ok(html.includes('RELIANCE.NS'));
  assert.ok(html.includes('AI score'));
  assert.ok(html.includes('data-action="open"'));
  assert.ok(html.includes('Demo') || html.includes('Live'));
});

test('crypto view lists coins with market cap and AI column', () => {
  const state = buildState();
  const html = renderCryptoView(state);
  assert.ok(html.includes('Bitcoin'));
  assert.ok(html.includes('Mkt cap'));
  assert.ok(html.includes('AI signal'));
  assert.ok(html.includes('CoinGecko') || html.includes('demo'));
});

test('picks view respects filters', () => {
  const state = buildState();
  const all = renderPicksView(state);
  assert.ok(all.includes('AI Picks'));
  state.picksFilter.market = 'india';
  const india = renderPicksView(state);
  assert.ok(india.includes('RELIANCE.NS'));
  assert.ok(!india.includes('BTC-USD</b>'), 'crypto filtered out');
  state.picksFilter.minScore = '95';
  const top = renderPicksView(state);
  assert.ok(top.includes('No symbols match') || top.includes('AI Picks'));
});

test('portfolio view computes P&L, weights and the AI review', () => {
  const state = buildState();
  const html = renderPortfolioView(state);
  assert.ok(html.includes('Total P&amp;L'));
  assert.ok(html.includes('AI Portfolio Review'));
  assert.ok(html.includes('RELIANCE.NS'));
  assert.ok(html.includes('Add a holding'));
  assert.ok(html.includes('AI score'));
});

test('toUsd converts INR / GBp / USD using live or static FX', () => {
  assert.equal(toUsd(100, 'USD'), 100);
  assert.ok(Math.abs(toUsd(8950, 'INR') - 100) < 0.01);
  assert.ok(Math.abs(toUsd(575.7, 'GBp') - (575.7 / 100) * 1.24) < 0.01);
  assert.ok(Math.abs(toUsd(100, 'INR', { 'USDINR=X': 100 }) - 1) < 1e-9);
  assert.equal(toUsd(50, 'GBP', { 'GBPUSD=X': 1.5 }), 75);
});
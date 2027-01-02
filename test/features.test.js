import test from 'node:test';
import assert from 'node:assert/strict';

import { buildYahooNewsUrl, parseYahooNews } from '../shared/yahoo.js';
import {
  createAlert, alertMet, evaluateAlerts, activeAlerts, distanceToTrigger, describeAlert, sanitizeAlerts,
  suggestLevels, recordTriggers, sanitizeHistory, HISTORY_LIMIT, ALERT_HISTORY_LS_KEY,
} from '../public/js/alerts.js';
import { serializeBackup, parseBackup, backupFilename } from '../public/js/backup.js';
import { topMovers, renderAlertsView, renderMarketView, renderPortfolioView, renderWatchlistView, renderDashboard, renderCryptoView } from '../public/js/views.js';
import { demoQuote, demoCryptoMarkets } from '../lib/demo.js';
import { analyze } from '../public/js/ai-engine.js';
import { scoreText, sentimentLabel, sentimentSummary } from '../public/js/sentiment.js';
import { playChime, ALERT_SOUND_LS_KEY } from '../public/js/chime.js';

/* ------------------------------------------------------------------ */
/* News parsing (keyless Yahoo search news)                            */
/* ------------------------------------------------------------------ */

const NEWS_FIXTURE = {
  news: [
    {
      uuid: 'abc',
      title: 'Apple Accepts 30% Samsung Memory Price Hike',
      publisher: 'GuruFocus.com',
      link: 'https://finance.yahoo.com/markets/stocks/articles/report-apple-231131001.html',
      providerPublishTime: 1798672291,
      type: 'STORY',
      thumbnail: { resolutions: [{ url: 'https://media.example.com/orig.jpg', width: 1366, height: 768, tag: 'original' }, { url: 'https://media.example.com/140.jpg', width: 140, height: 140, tag: '140x140' }] },
      relatedTickers: ['005930.KS', 'AAPL'],
    },
    { title: 'No link or time here', publisher: 'TestWire' },
    { nope: true },
  ],
};

test('parseYahooNews: maps headline fields, prefers the 140px thumbnail, skips junk', () => {
  const items = parseYahooNews(NEWS_FIXTURE, 8);
  assert.equal(items.length, 2, 'entry without a title is dropped');
  const first = items[0];
  assert.equal(first.title, 'Apple Accepts 30% Samsung Memory Price Hike');
  assert.equal(first.publisher, 'GuruFocus.com');
  assert.equal(first.link, 'https://finance.yahoo.com/markets/stocks/articles/report-apple-231131001.html');
  assert.equal(first.publishedAt, 1798672291 * 1000);
  assert.equal(first.thumbnail, 'https://media.example.com/140.jpg');
  assert.deepEqual(first.relatedTickers, ['005930.KS', 'AAPL']);
  assert.equal(items[1].link, null);
  assert.equal(items[1].publishedAt, null);
  assert.equal(parseYahooNews({}, 5).length, 0);
  assert.equal(parseYahooNews(null, 5).length, 0);
  assert.equal(parseYahooNews({ news: Array.from({ length: 12 }, (_, i) => ({ title: `T${i}` })) }, 5).length, 5);
});

test('buildYahooNewsUrl asks for news but no quotes', () => {
  const url = buildYahooNewsUrl('RELIANCE.NS', { newsCount: 8 });
  assert.ok(url.includes('/v1/finance/search'));
  assert.ok(url.includes('q=RELIANCE.NS'));
  assert.ok(url.includes('quotesCount=1'));
  assert.ok(url.includes('newsCount=8'));
});

/* ------------------------------------------------------------------ */
/* News sentiment (local lexicon)                                      */
/* ------------------------------------------------------------------ */

test('scoreText: positive, negative, negated and neutral headlines', () => {
  assert.ok(scoreText('Apple shares surge as earnings beat forecasts') > 0.5, 'positive');
  assert.ok(scoreText('Shares plunge as regulator launches probe') < -0.5, 'negative');
  assert.ok(scoreText('Profit warning sends stock lower') < -0.3, 'profit warning is negative');
  assert.ok(scoreText('Analysts raise price target after record profit') > 0.5, 'raised target positive');
  assert.ok(scoreText('Shares did not surge today') < -0.1, 'negation flips polarity');
  assert.equal(scoreText('Mixed trading ahead of data'), 0, 'neutral');
  assert.equal(scoreText(''), 0);
  assert.equal(scoreText(null), 0);
  // clamped
  const long = scoreText('surge rally beat growth profit boom upgrade jump rise');
  assert.ok(long <= 1 && long >= -1);
});

test('sentimentLabel thresholds', () => {
  assert.equal(sentimentLabel(0.5), 'bullish');
  assert.equal(sentimentLabel(0.13), 'bullish');
  assert.equal(sentimentLabel(0.12), 'neutral');
  assert.equal(sentimentLabel(0), 'neutral');
  assert.equal(sentimentLabel(-0.12), 'neutral');
  assert.equal(sentimentLabel(-0.13), 'bearish');
});

test('sentimentSummary counts bullish/bearish/neutral and picks a label', () => {
  const items = [
    { title: 'Shares surge on strong earnings' },
    { title: 'Regulator probes firm over accounting' },
    { title: 'Analysts note mixed trading' },
    { title: 'Profit warning rattles investors' },
    { title: 'Stock rallies to record high' },
  ];
  const sum = sentimentSummary(items);
  assert.equal(sum.items.length, 5);
  assert.equal(sum.positive, 2);
  assert.equal(sum.negative, 2);
  assert.equal(sum.neutral, 1);
  assert.equal(sum.label, 'Positive');
  assert.equal(sum.tone, 'up');
  // every item carries a tone
  assert.ok(sum.items.every((n) => ['bullish', 'bearish', 'neutral'].includes(n.tone)));
  // all-negative -> Negative
  const bad = sentimentSummary([{ title: 'Shares plunge' }, { title: 'Lawsuit filed' }]);
  assert.equal(bad.label, 'Negative');
  assert.equal(bad.tone, 'down');
  // empty input is safe
  const empty = sentimentSummary([]);
  assert.equal(empty.label, 'Neutral');
  assert.equal(empty.items.length, 0);
  assert.equal(empty.avg, 0);
  assert.deepEqual(sentimentSummary(null).items, []);
});

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

test('createAlert: validates input and normalises direction', () => {
  const a = createAlert({ symbol: 'reliance.ns', direction: 'above', price: 1300, note: 'breakout' });
  assert.equal(a.symbol, 'RELIANCE.NS');
  assert.equal(a.direction, 'above');
  assert.equal(a.price, 1300);
  assert.equal(a.triggeredAt, null);
  assert.ok(a.id.startsWith('a_'));
  assert.throws(() => createAlert({ symbol: '', price: 10 }), /symbol/i);
  assert.throws(() => createAlert({ symbol: 'AAPL', price: -5 }), /price/i);
  assert.throws(() => createAlert({ symbol: 'AAPL', price: 'abc' }), /price/i);
  assert.equal(createAlert({ symbol: 'AAPL', direction: 'sideways', price: 10 }).direction, 'above');
});

test('alertMet: above/below boundaries are inclusive', () => {
  const above = createAlert({ symbol: 'AAPL', direction: 'above', price: 100 });
  const below = createAlert({ symbol: 'AAPL', direction: 'below', price: 100 });
  assert.equal(alertMet(above, 100), true);
  assert.equal(alertMet(above, 100.01), true);
  assert.equal(alertMet(above, 99.99), false);
  assert.equal(alertMet(below, 100), true);
  assert.equal(alertMet(below, 99.99), true);
  assert.equal(alertMet(below, 100.01), false);
  assert.equal(alertMet(above, null), false);
  assert.equal(alertMet(above, NaN), false);
});

test('evaluateAlerts: triggers once, ignores other symbols, keeps order', () => {
  const alerts = [
    createAlert({ symbol: 'AAPL', direction: 'above', price: 300 }),
    createAlert({ symbol: 'MSFT', direction: 'above', price: 1 }),
    createAlert({ symbol: 'AAPL', direction: 'below', price: 10 }),
  ];
  const r1 = evaluateAlerts(alerts, { symbol: 'AAPL', price: 350 });
  assert.equal(r1.triggered.length, 1);
  assert.equal(r1.triggered[0].symbol, 'AAPL');
  assert.ok(r1.triggered[0].triggeredAt > 0);
  assert.equal(r1.updated.length, 3);
  // triggered alert does not fire again
  const r2 = evaluateAlerts(r1.updated, { symbol: 'AAPL', price: 400 });
  assert.equal(r2.triggered.length, 0);
  assert.equal(r2.updated, r1.updated, 'array reference reused when nothing changed');
  // other symbols untouched
  assert.equal(r2.updated[1].triggeredAt, null);
  // case-insensitive symbol match + null-safety
  const r3 = evaluateAlerts(alerts, { symbol: 'aapl', price: 500 });
  assert.equal(r3.triggered.length, 1);
  assert.equal(evaluateAlerts(alerts, null).triggered.length, 0);
  assert.equal(evaluateAlerts(null, { symbol: 'AAPL', price: 1 }).triggered.length, 0);
});

test('activeAlerts / distanceToTrigger / describeAlert', () => {
  const a = createAlert({ symbol: 'AAPL', direction: 'above', price: 400 });
  const b = { ...a, id: 'x', triggeredAt: Date.now() };
  assert.deepEqual(activeAlerts([a, b]), [a]);
  assert.ok(Math.abs(distanceToTrigger(a, 350) - ((400 - 350) / 350) * 100) < 1e-9);
  assert.ok(distanceToTrigger(a, 450) < 0, 'target below price is negative distance');
  assert.equal(distanceToTrigger(a, null), null);
  assert.equal(describeAlert(a), 'above 400');
  assert.ok(describeAlert({ ...a, direction: 'below', price: 1234.5 }).startsWith('below 1,234.5'));
});

test('sanitizeAlerts: drops garbage rows, keeps valid ones', () => {
  const clean = sanitizeAlerts([
    { symbol: ' aapl ', price: 300, direction: 'above' },
    { symbol: 'MSFT', price: -1 },
    { nope: true },
    null,
    { symbol: 'BTC-USD', price: 50000, direction: 'below', triggeredAt: 123, note: 'x'.repeat(300) },
  ]);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].symbol, 'AAPL');
  assert.equal(clean[1].direction, 'below');
  assert.equal(clean[1].triggeredAt, 123);
  assert.ok(clean[1].note.length <= 140);
  assert.deepEqual(sanitizeAlerts(null), []);
});

/* ------------------------------------------------------------------ */
/* Backup export / import                                              */
/* ------------------------------------------------------------------ */

test('serializeBackup → parseBackup round-trips user data', () => {
  const data = {
    watchlist: ['RELIANCE.NS', 'AAPL'],
    portfolio: [{ id: 'h1', symbol: 'TCS.NS', qty: 5, avgCost: 4100, addedAt: 111 }],
    cash: 1200.5,
    alerts: [{ id: 'a1', symbol: 'AAPL', direction: 'above', price: 400, note: '', createdAt: 1, triggeredAt: null }],
    history: [{ id: 'a1', symbol: 'AAPL', direction: 'above', price: 400, hitPrice: 401, triggeredAt: 1700000000000 }],
  };
  const json = serializeBackup(data);
  const parsed = JSON.parse(json);
  assert.equal(parsed.app, 'stockpilot-ai');
  assert.equal(parsed.version, 1);
  assert.ok(parsed.exportedAt);
  const back = parseBackup(json);
  assert.deepEqual(back, { ...data, cash: 1200.5 });
  assert.equal(back.history.length, 1);
  assert.equal(back.history[0].hitPrice, 401);
});

test('parseBackup: rejects non-backups and sanitises bad rows', () => {
  assert.throws(() => parseBackup('not json'), /not valid JSON/i);
  assert.throws(() => parseBackup('{"hello":"world"}'), /not a StockPilot AI backup/i);
  assert.throws(() => parseBackup('[]'), /not a StockPilot AI backup/i);
  const clean = parseBackup(
    JSON.stringify({
      app: 'stockpilot-ai',
      watchlist: ['aapl', 'AAPL', ' ', 42],
      portfolio: [{ symbol: 'AAPL', qty: 2, avgCost: 300 }, { symbol: 'BAD', qty: -1, avgCost: 1 }, null],
      alerts: [{ symbol: 'MSFT', price: 500, direction: 'below' }],
      cash: -50,
    }),
  );
  assert.deepEqual(clean.watchlist, ['AAPL']);
  assert.equal(clean.portfolio.length, 1);
  assert.equal(clean.portfolio[0].symbol, 'AAPL');
  assert.ok(clean.portfolio[0].id);
  assert.equal(clean.alerts.length, 1);
  assert.equal(clean.alerts[0].direction, 'below');
  assert.equal(clean.cash, 0);
});

test('backupFilename is a dated stockpilot json name', () => {
  const name = backupFilename(new Date('2026-12-31T10:00:00Z'));
  assert.equal(name, 'stockpilot-backup-2026-12-31.json');
});

/* ------------------------------------------------------------------ */
/* Movers + new views                                                  */
/* ------------------------------------------------------------------ */

test('topMovers: picks biggest gainers and losers, ignores missing change', () => {
  const mk = (symbol, changePct) => ({ symbol, changePct, price: 100, currency: 'USD', name: symbol });
  const quotes = [mk('A', 5), mk('B', -3), mk('C', 1.5), mk('D', -7), mk('E', 0), mk('F', null), mk('G', 9)];
  const { gainers, losers } = topMovers(quotes, 2);
  assert.deepEqual(gainers.map((q) => q.symbol), ['G', 'A']);
  assert.deepEqual(losers.map((q) => q.symbol), ['D', 'B']);
  assert.deepEqual(topMovers([], 3), { gainers: [], losers: [] });
  assert.deepEqual(topMovers(null, 3), { gainers: [], losers: [] });
  assert.deepEqual(topMovers([mk('X', 0)], 3).gainers, []);
});

function buildState() {
  const quotes = new Map();
  const analyses = new Map();
  for (const sym of ['RELIANCE.NS', 'TCS.NS', 'AAPL', 'MSFT', 'BP.L', 'BTC-USD', '^NSEI', '^GSPC']) {
    const q = demoQuote(sym, { range: '1y' });
    quotes.set(sym, q);
    analyses.set(sym, analyze(q));
  }
  const markets = { india: { quotes: {} }, us: { quotes: {} }, uk: { quotes: {} } };
  for (const [sym, q] of quotes) {
    if (sym.endsWith('.NS')) markets.india.quotes[sym] = q;
    if (sym.endsWith('.L')) markets.uk.quotes[sym] = q;
    if (['AAPL', 'MSFT', '^GSPC'].includes(sym)) markets.us.quotes[sym] = q;
    if (sym === '^NSEI') markets.india.quotes[sym] = q;
  }
  return {
    quotes,
    analyses,
    markets,
    crypto: { coins: demoCryptoMarkets().slice(0, 6), live: false, source: 'demo', time: Date.now(), loading: false },
    watchlist: ['RELIANCE.NS', 'AAPL'],
    portfolio: [{ id: 'h1', symbol: 'RELIANCE.NS', qty: 10, avgCost: 1100 }],
    cash: 500,
    alerts: [
      createAlert({ symbol: 'AAPL', direction: 'above', price: 400, note: 'breakout watch' }),
      { ...createAlert({ symbol: 'BTC-USD', direction: 'below', price: 30000 }), triggeredAt: Date.now() },
    ],
    fx: { rates: {}, live: false, source: 'static' },
    regime: null,
    sort: {},
    picksFilter: { market: 'all', signal: 'all', minScore: '' },
    search: {},
    banner: null,
    lastUpdated: Date.now(),
    loadedMarkets: new Set(),
  };
}

test('market view shows breadth, avg AI score and top movers', () => {
  const state = buildState();
  const html = renderMarketView(state, 'india');
  assert.ok(html.includes('Market breadth'));
  assert.ok(html.includes('Avg AI score'));
  assert.ok(html.includes('Top gainers today'));
  assert.ok(html.includes('Top losers today'));
  assert.ok(html.includes('mover-chip'));
  assert.ok(!html.includes('undefined') && !html.includes('NaN'));
});

test('crypto view shows breadth and top movers', () => {
  const state = buildState();
  const html = renderCryptoView(state);
  assert.ok(html.includes('Crypto breadth'));
  assert.ok(html.includes('Avg 24h move'));
  assert.ok(html.includes('Top gainer 24h'));
  assert.ok(html.includes('Top loser 24h'));
  assert.ok(!html.includes('undefined') && !html.includes('NaN'));
});

test('market movers exclude index/benchmark symbols', () => {
  const state = buildState();
  // inject an index quote into the india market quotes; it must not become a mover chip
  const idx = demoQuote('^NSEI', { range: '1y' });
  state.markets.india.quotes['^NSEI'] = idx;
  const html = renderMarketView(state, 'india');
  // look only at the mover chips (not the index card row, which legitimately has the symbol)
  const chips = [...html.matchAll(/<button class="mover-chip"[^>]*data-symbol="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(chips.length > 0, 'mover chips rendered');
  assert.ok(!chips.some((sym) => sym.startsWith('^')), 'no index mover chips: ' + chips.join(','));
});

test('views show market session badges (open/closed per market)', () => {
  const state = buildState();
  const indiaHtml = renderMarketView(state, 'india');
  assert.ok(indiaHtml.includes('session-badge'), 'market view has a session badge');
  assert.ok(indiaHtml.includes('Market open') || indiaHtml.includes('Market closed'), 'open/closed label present');
  assert.ok(!indiaHtml.includes('undefined'));

  const cryptoHtml = renderCryptoView(state);
  assert.ok(cryptoHtml.includes('Trades 24/7'));

  const dash = renderDashboard(state);
  assert.ok(dash.includes('Market sessions'));
  assert.ok(dash.includes('session-strip'));
  const badges = (dash.match(/class="session-badge/g) || []).length;
  assert.equal(badges, 4, 'india, us, uk, crypto badges');
  assert.ok(!dash.includes('undefined'));
});

test('watchlist/portfolio views offer CSV export, hidden when empty', () => {
  const state = buildState();
  assert.ok(renderWatchlistView(state).includes('data-action="export-watchlist-csv"'));
  assert.ok(renderPortfolioView(state).includes('data-action="export-portfolio-csv"'));
  const empty = { ...state, watchlist: [], portfolio: [] };
  assert.ok(!renderWatchlistView(empty).includes('export-watchlist-csv'));
  assert.ok(!renderPortfolioView(empty).includes('export-portfolio-csv'));
});

test('alerts view exposes the chime toggle and reflects its state', () => {
  const state = buildState();
  const off = renderAlertsView({ ...state, sound: false });
  assert.ok(off.includes('data-action="toggle-sound"'));
  assert.ok(off.includes('Chime off'));
  const on = renderAlertsView({ ...state, sound: true });
  assert.ok(on.includes('Chime on'));
  assert.ok(on.includes('aria-pressed="true"'));
});

test('playChime fails silently where WebAudio is unavailable', () => {
  assert.equal(typeof AudioContext, 'undefined');
  assert.equal(playChime(), false);
  assert.equal(ALERT_SOUND_LS_KEY, 'sp_ai_alert_sound_v1');
});

test('alerts view explains browser-notification support honestly', () => {
  const state = buildState();
  const html = renderAlertsView(state);
  // Node/jsdom have no Notification API -> the view must say so, not pretend
  assert.ok(typeof Notification === 'undefined');
  assert.ok(html.includes('Browser notifications not available here'));
  assert.ok(!html.includes('data-action="enable-notifications"'));
});

test('alerts view renders the suggestion strip, trigger history and clear buttons', () => {
  const state = buildState();
  const withHistory = {
    ...state,
    history: [
      { id: 'a1', symbol: 'AAPL', direction: 'above', price: 400, hitPrice: 402, triggeredAt: 1700000000000 },
      { id: 'a2', symbol: 'MSFT', direction: 'below', price: 300, hitPrice: 299, triggeredAt: 1700000000000 },
    ],
  };
  const html = renderAlertsView(withHistory);
  assert.ok(html.includes('id="alert-suggestions"'), 'suggestion strip');
  assert.ok(html.includes('Type a symbol to see suggested levels'));
  assert.ok(html.includes('Trigger history'));
  assert.ok(html.includes('AAPL') && html.includes('MSFT'));
  assert.ok(html.includes('data-action="clear-alert-history"'));
  assert.ok(html.includes('data-action="clear-triggered-alerts"'), 'clear-triggered button when something fired');
  assert.ok(!html.includes('undefined') && !html.includes('NaN'), `leaks: ${html.match(/.{0,40}(undefined|NaN).{0,40}/)?.[0]}`);
  // no history, no triggered alerts -> neither panel nor buttons
  const bare = renderAlertsView({ ...state, history: [], alerts: [] });
  assert.ok(!bare.includes('Trigger history'));
  assert.ok(!bare.includes('data-action="clear-triggered-alerts"'));
  assert.ok(!bare.includes('data-action="clear-alert-history"'));
  // the history is capped at 12 rows in the UI
  const many = renderAlertsView({
    ...withHistory,
    history: Array.from({ length: 30 }, (_, i) => ({ id: `h${i}`, symbol: 'AAPL', direction: 'above', price: 400, hitPrice: 401, triggeredAt: 1700000000000 + i })),
  });
  assert.equal((many.match(/<tr data-action="open"/g) || []).length, 12, 'shows the latest 12');
  assert.ok(many.includes('last 12 of 30'));
});

test('alerts view renders the add form, active + triggered rows and no leaks', () => {
  const state = buildState();
  const html = renderAlertsView(state);
  assert.ok(html.includes('Price Alerts'));
  assert.ok(html.includes('1 active · 1 triggered'));
  assert.ok(html.includes('data-form="add-alert"'));
  assert.ok(html.includes('AAPL'));
  assert.ok(html.includes('above 400'));
  assert.ok(html.includes('Active'));
  assert.ok(html.includes('Triggered'));
  assert.ok(html.includes('data-action="remove-alert"'));
  assert.ok(!html.includes('undefined') && !html.includes('NaN'));
  // empty state
  const empty = renderAlertsView({ ...state, alerts: [] });
  assert.ok(empty.includes('No alerts yet'));
  assert.ok(empty.includes('0 active · 0 triggered'));
});

test('portfolio view includes backup export/import controls', () => {
  const state = buildState();
  const html = renderPortfolioView(state);
  assert.ok(html.includes('Backup &amp; restore'));
  assert.ok(html.includes('data-action="backup-export"'));
  assert.ok(html.includes('data-action="backup-import"'));
  assert.ok(!html.includes('undefined'));
});

test('dashboard still renders with the alerts field present', () => {
  const state = buildState();
  const html = renderDashboard(state);
  assert.ok(html.includes('Market Dashboard'));
  assert.ok(!html.includes('undefined') && !html.includes('NaN'));
});
/* ------------------------------------------------------------------ */
/* Suggested alert levels + triggered history                          */
/* ------------------------------------------------------------------ */

const AAPL_Q = () => {
  const q = demoQuote('AAPL', { range: '1y' });
  return { q, a: analyze(q) };
};

test('suggestLevels: offers levels on the correct side of the price, deduped and capped', () => {
  const { q, a } = AAPL_Q();
  const levels = suggestLevels(q, a);
  assert.ok(levels.length >= 2 && levels.length <= 4, `got ${levels.length} levels`);
  for (const l of levels) {
    assert.ok(Number.isFinite(l.price) && l.price > 0, `bad price ${l.price}`);
    if (l.direction === 'above') assert.ok(l.price > q.price, `${l.reason} ${l.price} should be above ${q.price}`);
    else assert.ok(l.price < q.price, `${l.reason} ${l.price} should be below ${q.price}`);
    assert.ok(l.reason && l.reason.length > 0);
  }
  // no near-duplicates on the same side
  for (let i = 0; i < levels.length; i += 1) {
    for (let j = i + 1; j < levels.length; j += 1) {
      if (levels[i].direction !== levels[j].direction) continue;
      assert.ok(Math.abs(levels[i].price - levels[j].price) / levels[i].price >= 0.0025, 'duplicate level');
    }
  }
  // The capped list only keeps the nearest levels, so whether a generic
  // ±pct anchor survives depends on how close the named levels happen to be —
  // and the demo quote is seeded by the day. Check the anchors on a bare quote
  // (no 52-week range, no pivots), where the result is date-independent, and
  // only require the capped list to be drawn from the generated levels.
  const bare = suggestLevels({ price: 100 }, null, { max: 20 });
  assert.deepEqual(bare.map((l) => l.reason).sort(), ['+5% from here', '−5% from here'].sort(), 'both ±pct anchors on a bare quote');
  assert.deepEqual(bare.map((l) => l.price).sort((a, b) => a - b), [95, 105]);
  const all = suggestLevels(q, a, { max: 20 });
  for (const l of levels) {
    assert.ok(all.some((o) => o.reason === l.reason && o.price === l.price), `capped level ${l.reason} came from the generated set`);
  }
});

test('suggestLevels: 52-week range and pivots are used when they are the nearest levels', () => {
  const { q, a } = AAPL_Q();
  // a hand-built quote whose 52-week high/low sit just above/below the price
  const custom = {
    ...q,
    price: 100,
    week52High: 104,
    week52Low: 96,
  };
  const levels = suggestLevels(custom, null);
  const reasons = levels.map((l) => l.reason);
  assert.ok(reasons.includes('52-week high'), `reasons: ${reasons.join(', ')}`);
  assert.ok(reasons.includes('52-week low'), `reasons: ${reasons.join(', ')}`);
  assert.equal(levels.find((l) => l.reason === '52-week high').direction, 'above');
  assert.equal(levels.find((l) => l.reason === '52-week low').direction, 'below');
  assert.ok(levels.find((l) => l.reason === '52-week high').price > 100);
});

test('suggestLevels: honours `max` and returns [] without a usable quote', () => {
  const { q, a } = AAPL_Q();
  assert.equal(suggestLevels(q, a, { max: 2 }).length, 2);
  assert.deepEqual(suggestLevels(null, null), []);
  assert.deepEqual(suggestLevels({ price: 0 }, null), []);
  assert.deepEqual(suggestLevels({ price: 'abc' }, null), []);
  // a quote with no 52-week range still gets the ±pct anchors
  const bare = { price: 50 };
  const levels = suggestLevels(bare, null);
  assert.equal(levels.length, 2);
  assert.ok(levels.every((l) => l.reason.includes('from here')));
  assert.ok(Math.abs(levels.find((l) => l.direction === 'above').price - 52.5) < 1e-9);
});

test('recordTriggers: newest first, deduped by alert id, capped, ignores junk', () => {
  assert.deepEqual(recordTriggers([], []), []);
  const one = recordTriggers([], { id: 'a1', symbol: 'aapl', direction: 'above', price: 400, hitPrice: 401, triggeredAt: 10 });
  assert.equal(one.length, 1);
  assert.equal(one[0].symbol, 'AAPL');
  assert.equal(one[0].hitPrice, 401);
  const two = recordTriggers(one, { id: 'a2', symbol: 'MSFT', direction: 'below', price: 300, hitPrice: 299, triggeredAt: 20 });
  assert.deepEqual(two.map((h) => h.symbol), ['MSFT', 'AAPL'], 'newest first');
  // re-recording the same alert id replaces it instead of duplicating
  const again = recordTriggers(two, { id: 'a1', symbol: 'AAPL', direction: 'above', price: 400, hitPrice: 402, triggeredAt: 30 });
  assert.equal(again.length, 2);
  assert.equal(again[0].id, 'a1');
  assert.equal(again[0].hitPrice, 402);
  // junk entries are dropped
  assert.equal(recordTriggers([], [{ symbol: 'AAPL', price: -1 }, null, { symbol: 42, price: 5 }]).length, 0);
  // capped at HISTORY_LIMIT
  const many = recordTriggers([], Array.from({ length: HISTORY_LIMIT + 25 }, (_, i) => ({
    id: `x${i}`, symbol: 'AAPL', direction: 'above', price: 400, hitPrice: 401, triggeredAt: 1000 + i,
  })));
  assert.equal(many.length, HISTORY_LIMIT);
  assert.equal(many[0].triggeredAt, 1000 + HISTORY_LIMIT + 24);
});

test('sanitizeHistory: repairs storage / backup rows and caps the list', () => {
  assert.deepEqual(sanitizeHistory(null), []);
  assert.deepEqual(sanitizeHistory('nope'), []);
  const clean = sanitizeHistory([
    { symbol: ' aapl ', direction: 'sideways', price: '400', hitPrice: '401', triggeredAt: 5 },
    { symbol: 'MSFT', price: 300, triggeredAt: 9 },
    { symbol: 'BAD', price: 0 },
    { price: 10 },
    null,
  ]);
  assert.deepEqual(clean.map((h) => h.symbol), ['MSFT', 'AAPL']);
  assert.equal(clean[1].direction, 'above');
  assert.equal(clean[1].price, 400);
  assert.equal(clean[1].hitPrice, 401);
  assert.ok(clean[1].id);
  assert.equal(clean[0].hitPrice, null);
  assert.equal(ALERT_HISTORY_LS_KEY, 'sp_ai_alert_history_v1');
});

test('parseBackup: history is optional, sanitised and capped', () => {
  const base = { app: 'stockpilot-ai', watchlist: [], portfolio: [], alerts: [], cash: 0 };
  assert.deepEqual(parseBackup(JSON.stringify(base)).history, [], 'old backups have no history');
  const parsed = parseBackup(JSON.stringify({
    ...base,
    history: [{ symbol: 'aapl', direction: 'above', price: 400, hitPrice: 401, triggeredAt: 7 }, { symbol: 'X', price: 0 }, null],
  }));
  assert.equal(parsed.history.length, 1);
  assert.equal(parsed.history[0].symbol, 'AAPL');
  assert.equal(parsed.history[0].hitPrice, 401);
});

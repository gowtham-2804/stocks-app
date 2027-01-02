/**
 * Live provider smoke test — hits the real keyless endpoints once.
 *
 * The sandbox has no outbound internet, so the test suite and the UI audit run
 * against stubs and demo data. This script is the one place that talks to the
 * real providers: Yahoo chart, CoinGecko and SEC EDGAR (tickers, company
 * facts, submissions). CI runs it with LIVE_SMOKE_REQUIRED=1 so a broken
 * upstream is caught; locally it prints SKIPPED instead of failing, because
 * there is nothing to check without a network.
 *
 *   node scripts/live-smoke.js
 */
import { secTickerMap, secFundamentals, deriveValuation } from '../lib/sec.js';
import { yahooChart } from '../lib/yahoo.js';
import { coinGeckoMarkets } from '../lib/crypto.js';
import app from '../server.js';

const REQUIRED = process.env.LIVE_SMOKE_REQUIRED === '1';
const checks = [];
let networkDown = false;

function record(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then((detail) => {
      checks.push({ name, ok: true, detail });
      console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
    })
    .catch((err) => {
      const msg = err?.message || String(err);
      checks.push({ name, ok: false, detail: msg });
      console.log(`  ✗ ${name} — ${msg}`);
      if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|network|abort/i.test(msg)) networkDown = true;
    });
}

const isNum = (v) => Number.isFinite(v);

console.log('\nLive provider smoke (Yahoo · CoinGecko · SEC EDGAR)\n');

await record('SEC ticker map resolves AAPL -> CIK 320193', async () => {
  const map = await secTickerMap();
  const aapl = map.get('AAPL');
  if (!aapl || aapl.cik !== 320193) throw new Error(`AAPL -> ${JSON.stringify(aapl)}`);
  return `${map.size} tickers`;
});

await record('SEC companyfacts: annual revenue, ratios and filings', async () => {
  const f = await secFundamentals('AAPL');
  const rev = f.facts?.revenue?.value;
  if (!isNum(rev) || rev < 1e11) throw new Error(`unexpected revenue ${rev}`);
  if (!f.filings?.filings?.length) throw new Error(`no filings (${f.filingsError || 'empty'})`);
  if (!f.filings.filings.every((x) => /^https:\/\/www\.sec\.gov\//.test(x.url || ''))) throw new Error('filing link is not on sec.gov');
  if (!f.filings.filings.some((x) => x.form === '10-K')) throw new Error('no 10-K in the filing list');
  return `revenue $${(rev / 1e9).toFixed(1)}B · ${f.filings.filings.length} filings · net margin ${f.metrics?.netMargin}%`;
});

await record('SEC non-US ticker answers honestly (not-us-listed)', async () => {
  let err = null;
  try {
    await secFundamentals('RELIANCE.NS');
  } catch (e) {
    err = e;
  }
  if (!err || err.status !== 404) throw new Error(`expected 404, got ${err ? err.message : 'success'}`);
  return 'RELIANCE.NS -> 404';
});

await record('Yahoo chart is live for AAPL', async () => {
  const q = await yahooChart('AAPL', { range: '1mo' });
  if (!q.live || !isNum(q.price) || q.price <= 0) throw new Error(`price ${q.price} live ${q.live}`);
  return `$${q.price} · ${q.candles.length} candles`;
});

await record('CoinGecko markets are live', async () => {
  const coins = await coinGeckoMarkets();
  const btc = coins.find((c) => c.id === 'bitcoin' || c.symbol === 'btc');
  if (!btc || !isNum(btc.price) || btc.price <= 0) throw new Error(`bitcoin ${btc?.price}`);
  return `${coins.length} coins · BTC $${btc.price}`;
});

await record('route /api/fundamentals/AAPL: valuation from a live price', async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${base}/api/fundamentals/AAPL`);
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (!body.live) throw new Error(`live:false (${body.reason})`);
    if (!body.priceLive) throw new Error('no live price, valuation skipped');
    const v = body.valuation;
    if (!v || !isNum(v.pe) || v.pe <= 0) throw new Error(`P/E ${v?.pe}`);
    if (!isNum(v.marketCap) || v.marketCap < 1e11) throw new Error(`market cap ${v?.marketCap}`);
    // cross-check the route's numbers against the pure functions
    const direct = deriveValuation(body.facts, body.price);
    if (direct.pe !== v.pe) throw new Error(`P/E mismatch ${direct.pe} vs ${v.pe}`);
    return `$${body.price} · P/E ${v.pe} · market cap $${(v.marketCap / 1e12).toFixed(2)}T`;
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
  }
});

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} live checks passed`);

// Surface the numbers where CI keeps them readable: workflow commands become
// check-run annotations, and the step summary survives even when raw logs do
// not.
const skipped = failed.length > 0 && networkDown && !REQUIRED;
console.log(
  skipped
    ? '::notice::live-smoke — skipped (no outbound network in this environment)'
    : `::notice::live-smoke — ${checks.length - failed.length}/${checks.length} checks passed`,
);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['## Live provider smoke', '', '| Check | Result | Detail |', '| --- | --- | --- |'];
  for (const c of checks) {
    lines.push(`| ${c.name} | ${c.ok ? 'pass' : '**FAIL**'} | ${String(c.detail).replace(/\|/g, '\\|')} |`);
  }
  try {
    (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  } catch { /* summary is best-effort */ }
}

if (failed.length) {
  if (networkDown && !REQUIRED) {
    console.log('LIVE SMOKE SKIPPED — no outbound network in this environment (nothing to check).');
    process.exit(0);
  }
  console.log('LIVE SMOKE FAILED');
  process.exit(1);
}
console.log('LIVE SMOKE PASSED');
process.exit(0);
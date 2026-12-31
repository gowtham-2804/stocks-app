import test from 'node:test';
import assert from 'node:assert/strict';

import {
  portfolioRisk, trailingReturn, riskLabelFor, riskScoreFor, RISK_FREE_PCT,
  dailyReturns, annualisedFromReturns, correlationOf, covarianceRisk, MIN_CORR_OBS,
} from '../public/js/risk.js';
import { demoQuote } from '../lib/demo.js';
import { riskShare } from '../public/js/views.js';
import { analyze } from '../public/js/ai-engine.js';

/** Minimal analysis-shaped object for the portfolio-risk math. */
function analysis({ volatility = 20, maxDrawdown = 10, y1 = 30 } = {}) {
  return {
    insufficient: false,
    indicators: {
      volatility,
      maxDrawdown,
      returns: { y1 },
    },
  };
}

function holding(symbol, usd, a = analysis(), extra = {}) {
  return { symbol, usd, a, ...extra };
}

test('portfolioRisk: empty portfolio returns an honest empty result', () => {
  const r = portfolioRisk([]);
  assert.equal(r.totalUsd, 0);
  assert.equal(r.holdings, 0);
  assert.equal(r.coverage, 0);
  assert.equal(r.volatility, null);
  assert.equal(r.maxDrawdown, null);
  assert.equal(r.sharpe, null);
  assert.equal(r.effectiveHoldings, 0);
  assert.equal(r.riskLabel, 'Unknown');
  assert.equal(r.riskScore, null);
  assert.deepEqual(r.contributions, []);
});

test('portfolioRisk: single holding mirrors its own indicators', () => {
  const r = portfolioRisk([holding('AAPL', 1000, analysis({ volatility: 20, maxDrawdown: 12, y1: 30 }))]);
  assert.equal(r.totalUsd, 1000);
  assert.equal(r.coverage, 1);
  assert.equal(r.volatility, 20);
  assert.equal(r.maxDrawdown, 12);
  assert.equal(r.return1y, 30);
  assert.ok(Math.abs(r.sharpe - (30 - RISK_FREE_PCT) / 20) < 1e-9);
  assert.equal(r.effectiveHoldings, 1);
  assert.equal(r.contributions.length, 1);
  assert.ok(Math.abs(r.contributions[0].contributionPct - 100) < 1e-9);
  assert.equal(r.contributions[0].weight, 100);
});

test('portfolioRisk: weighted volatility, drawdown and return follow USD weights', () => {
  const rows = [
    holding('AAPL', 1000, analysis({ volatility: 20, maxDrawdown: 10, y1: 10 })),
    holding('MSFT', 3000, analysis({ volatility: 40, maxDrawdown: 20, y1: 50 })),
  ];
  const r = portfolioRisk(rows);
  assert.equal(r.volatility, Number((0.25 * 20 + 0.75 * 40).toFixed(10))); // 35
  assert.equal(r.maxDrawdown, Number((0.25 * 10 + 0.75 * 20).toFixed(10))); // 17.5
  assert.equal(r.return1y, Number((0.25 * 10 + 0.75 * 50).toFixed(10))); // 40
  // shares of risk sum to 100
  const sum = r.contributions.reduce((s, c) => s + c.contributionPct, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6, `risk shares sum to ${sum}`);
  // the bigger, more volatile holding dominates the risk
  assert.equal(r.contributions[0].symbol, 'MSFT');
  assert.ok(r.contributions[0].contributionPct > 70);
  assert.equal(r.contributions[0].weight, 75);
});

test('portfolioRisk: effective holdings = inverse Herfindahl', () => {
  const equal = portfolioRisk([holding('A', 1000), holding('B', 1000), holding('C', 1000), holding('D', 1000)]);
  assert.ok(Math.abs(equal.effectiveHoldings - 4) < 1e-9);
  const concentrated = portfolioRisk([holding('A', 9000), holding('B', 1000)]);
  assert.ok(Math.abs(concentrated.effectiveHoldings - 1 / (0.81 + 0.01)) < 1e-9);
  assert.ok(concentrated.effectiveHoldings < 2);
});

test('portfolioRisk: holdings without enough history are excluded from weighted figures', () => {
  const rows = [
    holding('AAPL', 1000, analysis({ volatility: 20, maxDrawdown: 10, y1: 30 })),
    { symbol: 'NEW', usd: 1000, a: { insufficient: true, reason: 'Not enough price history' } },
    { symbol: 'NOPE', usd: 500, a: null },
  ];
  const r = portfolioRisk(rows);
  assert.equal(r.coverage, 1);
  assert.equal(r.holdings, 3);
  assert.equal(r.volatility, 20, 'only the analysed holding drives volatility');
  assert.equal(r.return1y, 30);
  // unanalysed holdings still show their weight but contribute no risk
  const nope = r.contributions.find((c) => c.symbol === 'NOPE');
  assert.ok(Math.abs(nope.weight - 500 / 2500 * 100) < 1e-9);
  assert.equal(nope.contributionPct, 0);
});

test('portfolioRisk: zero or negative USD rows are ignored', () => {
  const r = portfolioRisk([holding('A', 0), holding('B', -50), holding('C', 100)]);
  assert.equal(r.holdings, 1);
  assert.equal(r.totalUsd, 100);
});

test('portfolioRisk: sharpe is null without volatility or return', () => {
  const flat = portfolioRisk([holding('A', 100, analysis({ volatility: 0, y1: 10 }))]);
  assert.equal(flat.sharpe, null);
  const noReturn = portfolioRisk([holding('A', 100, { insufficient: false, indicators: { volatility: 20, maxDrawdown: 10, returns: {} } })]);
  assert.equal(noReturn.return1y, null);
  assert.equal(noReturn.sharpe, null);
});

test('portfolioRisk: 1-year return falls back to the quote candles', () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({ c: 100 + i }));
  const r = portfolioRisk([holding('A', 100, { insufficient: false, indicators: { volatility: 20, maxDrawdown: 10 } }, { q: { candles } })]);
  assert.ok(Math.abs(r.return1y - 59) < 1e-9, `return1y was ${r.return1y}`);
});

test('portfolioRisk: risk labels and score thresholds', () => {
  assert.equal(riskLabelFor(null), 'Unknown');
  assert.equal(riskLabelFor(14.9), 'Low');
  assert.equal(riskLabelFor(15), 'Moderate');
  assert.equal(riskLabelFor(24.9), 'Moderate');
  assert.equal(riskLabelFor(25), 'High');
  assert.equal(riskLabelFor(39.9), 'High');
  assert.equal(riskLabelFor(40), 'Very high');
  assert.equal(riskScoreFor(null), null);
  assert.equal(riskScoreFor(0), 0);
  assert.equal(riskScoreFor(30), 50);
  assert.equal(riskScoreFor(60), 100);
  assert.equal(riskScoreFor(200), 100);
  const r = portfolioRisk([holding('A', 100, analysis({ volatility: 45, y1: 10 }))]);
  assert.equal(r.riskLabel, 'Very high');
  assert.ok(r.riskScore >= 75);
});

test('trailingReturn: sane on real candles, null on degenerate input', () => {
  assert.equal(trailingReturn([], 252), null);
  assert.equal(trailingReturn([{ c: 100 }], 252), null);
  assert.equal(trailingReturn([{ c: 0 }, { c: 5 }], 252), null);
  assert.equal(trailingReturn([{ c: 100 }, { c: 50 }], 252), -50);
  assert.equal(trailingReturn([{ c: 100 }, { c: 110 }, { c: 99 }], 2), -10, 'uses only the last `bars` closes');
});

test('portfolioRisk: works end-to-end on real demo quotes + analyses', () => {
  const symbols = ['AAPL', 'RELIANCE.NS', 'BTC-USD'];
  const rows = symbols.map((symbol, i) => {
    const q = demoQuote(symbol, { range: '1y' });
    return { symbol, usd: 1000 * (i + 1), q, a: analyze(q) };
  });
  const r = portfolioRisk(rows);
  assert.equal(r.holdings, 3);
  assert.equal(r.coverage, 3);
  assert.ok(Number.isFinite(r.volatility) && r.volatility > 0);
  assert.ok(Number.isFinite(r.maxDrawdown) && r.maxDrawdown >= 0);
  assert.ok(Number.isFinite(r.return1y));
  assert.ok(r.sharpe == null || Number.isFinite(r.sharpe));
  assert.ok(Number.isFinite(r.effectiveHoldings) && r.effectiveHoldings > 0);
  assert.equal(r.contributions.length, 3);
  const sum = r.contributions.reduce((s, c) => s + c.contributionPct, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6);
  assert.ok(!JSON.stringify(r).includes('NaN'));
});
/* ------------------------------------------------------------------ */
/* Correlation / covariance risk (daily returns from candles)          */
/* ------------------------------------------------------------------ */

/** Build a candle series with daily closes and timestamps. */
function series(closes, startDay = 1_700_000_000) {
  return closes.map((c, i) => ({ t: startDay + i * 86400, c }));
}

/** Deterministic pseudo-random returns in [-amp, +amp]. */
function noisyCloses(n, { seed = 1, amp = 0.01, drift = 0.0005 } = {}) {
  let s = seed;
  const out = [];
  let px = 100;
  for (let i = 0; i < n; i += 1) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const r = ((s / 2147483648) * 2 - 1) * amp + drift;
    px *= 1 + r;
    out.push(Number(px.toFixed(4)));
  }
  return out;
}

test('dailyReturns: one return per consecutive pair of closes', () => {
  const rets = dailyReturns(series([100, 110, 99]));
  assert.equal(rets.length, 2);
  assert.ok(Math.abs(rets[0].r - 10) < 1e-9);
  assert.ok(Math.abs(rets[1].r - (-10)) < 1e-9);
  assert.equal(rets[0].t, 1_700_000_000 + 86400);
  assert.deepEqual(dailyReturns([]), []);
  assert.deepEqual(dailyReturns([{ c: 100 }]), []);
  // unusable rows are dropped, not turned into NaN
  assert.deepEqual(dailyReturns([{ c: 100 }, { c: 0 }, { c: 120 }]).length, 1);
  assert.ok(dailyReturns([{ c: 100 }, { c: 0 }, { c: 120 }])[0].r > 0);
});

test('annualisedFromReturns: stdev of daily returns scaled by sqrt(252)', () => {
  const vol = annualisedFromReturns([{ r: -1 }, { r: 1 }]);
  // mean 0, sample stdev = sqrt(2), × √252
  assert.ok(Math.abs(vol - Math.sqrt(2) * Math.sqrt(252)) < 1e-9, `vol ${vol}`);
  assert.equal(annualisedFromReturns([]), null);
  assert.equal(annualisedFromReturns([{ r: 1 }]), null);
});

test('correlationOf: +1 identical, -1 inverted, ~0 independent, null when undefined', () => {
  const a = noisyCloses(200, { seed: 7 }).map((c, i) => ({ t: 1_700_000_000 + i * 86400, c }));
  const b = noisyCloses(200, { seed: 7 }).map((c, i) => ({ t: 1_700_000_000 + i * 86400, c }));
  const inverted = a.map((x) => ({ t: x.t, c: 20000 - x.c })); // same moves, opposite sign
  const independent = noisyCloses(200, { seed: 42 }).map((c, i) => ({ t: 1_700_000_000 + i * 86400, c }));

  const ra = dailyReturns(a);
  const rb = dailyReturns(b);
  const rInv = dailyReturns(inverted);
  const rInd = dailyReturns(independent);

  assert.ok(Math.abs(correlationOf(ra, rb) - 1) < 1e-9, 'identical series correlate +1');
  assert.ok(correlationOf(ra, rInv) < -0.95, `inverted series should be ~-1, got ${correlationOf(ra, rInv)}`);
  assert.ok(Math.abs(correlationOf(ra, rInd)) < 0.3, `independent series should be ~0, got ${correlationOf(ra, rInd)}`);

  // fewer than MIN_CORR_OBS overlapping days -> unknown, not 0
  assert.equal(correlationOf(ra.slice(0, 10), rb.slice(0, 10)), null);
  // a flat leg has zero variance -> undefined
  const flat = Array.from({ length: 100 }, (_, i) => ({ t: 1_700_000_000 + i * 86400, r: 0 }));
  assert.equal(correlationOf(ra, flat), null);
  // timestamps must line up: a series shifted by one day has no overlap
  const shifted = rb.map((x) => ({ ...x, t: x.t + 1 }));
  assert.equal(correlationOf(ra, shifted), null);
  assert.equal(MIN_CORR_OBS, 30);
});

test('covarianceRisk: two identical holdings are as risky as one', () => {
  const candles = series(noisyCloses(200, { seed: 3 }));
  const rows = [
    { symbol: 'A', usd: 500, series: dailyReturns(candles) },
    { symbol: 'B', usd: 500, series: dailyReturns(candles) },
  ];
  const cov = covarianceRisk(rows);
  assert.ok(cov, 'covariance available');
  assert.equal(cov.values[0][1], 1);
  assert.equal(cov.values[1][0], 1);
  assert.ok(Math.abs(cov.diversificationRatio - 1) < 1e-9, 'no diversification gain');
  // 50/50 with ρ=1 -> portfolio vol equals each leg's vol
  const sigma = annualisedFromReturns(dailyReturns(candles));
  assert.ok(Math.abs(cov.volatility - sigma) < 1e-9, `got ${cov.volatility} vs ${sigma}`);
  const sum = cov.contributions.reduce((s, c) => s + c.contributionPct, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6, `Euler contributions sum to ${sum}`);
  assert.ok(Math.abs(cov.contributions[0].contributionPct - 50) < 1e-9);
});

test('covarianceRisk: uncorrelated holdings reduce portfolio volatility', () => {
  const rows = [
    { symbol: 'A', usd: 500, series: dailyReturns(series(noisyCloses(200, { seed: 11 }))) },
    { symbol: 'B', usd: 500, series: dailyReturns(series(noisyCloses(200, { seed: 23 }))) },
  ];
  const cov = covarianceRisk(rows);
  assert.ok(cov);
  const rho = cov.values[0][1];
  assert.ok(Math.abs(rho) < 0.3, `rho was ${rho}`);
  const expected = Math.sqrt(0.25 * cov.contributions[0].vol ** 2 + 0.25 * cov.contributions[1].vol ** 2 + 2 * 0.25 * rho * cov.contributions[0].vol * cov.contributions[1].vol);
  assert.ok(Math.abs(cov.volatility - expected) < 1e-6, `cov ${cov.volatility} vs ${expected}`);
  assert.ok(cov.diversificationRatio > 1.05, `diversification ratio ${cov.diversificationRatio}`);
  assert.ok(cov.volatility < cov.weightedVolatility, 'covariance volatility is below the weighted average');
});

test('covarianceRisk: needs two holdings with overlapping history', () => {
  assert.equal(covarianceRisk([]), null);
  const one = [{ symbol: 'A', usd: 1000, series: dailyReturns(series(noisyCloses(200, { seed: 5 }))) }];
  assert.equal(covarianceRisk(one), null, 'one holding cannot be correlated with anything');
  const short = [
    { symbol: 'A', usd: 1000, series: dailyReturns(series(noisyCloses(200, { seed: 5 }))) },
    { symbol: 'B', usd: 1000, series: dailyReturns(series(noisyCloses(10, { seed: 6 }))) },
  ];
  assert.equal(covarianceRisk(short), null, 'a 10-day history is below MIN_CORR_OBS');
  const disjoint = [
    { symbol: 'A', usd: 1000, series: dailyReturns(series(noisyCloses(200, { seed: 5 }))) },
    { symbol: 'B', usd: 1000, series: dailyReturns(series(noisyCloses(200, { seed: 6 }), 1_700_000_000 + 400 * 86400)) },
  ];
  assert.equal(covarianceRisk(disjoint), null, 'non-overlapping windows cannot be correlated');
});

test('portfolioRisk: covariance volatility + correlation matrix on real demo candles', () => {
  const symbols = ['AAPL', 'MSFT', 'BTC-USD'];
  const rows = symbols.map((symbol, i) => {
    const q = demoQuote(symbol, { range: '1y' });
    return { symbol, usd: 1000 * (i + 1), q, a: analyze(q) };
  });
  const r = portfolioRisk(rows);
  assert.equal(r.volatilityMode, 'covariance');
  assert.ok(r.correlation, 'correlation matrix present');
  assert.deepEqual(r.correlation.symbols, symbols);
  assert.equal(r.correlation.values.length, 3);
  assert.equal(r.correlation.values[0][0], 1);
  assert.equal(r.correlation.pairs.length, 3);
  for (const p of r.correlation.pairs) assert.ok(p.rho == null || (p.rho >= -1 && p.rho <= 1), `rho ${p.rho}`);
  assert.ok(r.diversificationRatio >= 1 - 1e-9, `diversification ${r.diversificationRatio}`);
  assert.ok(r.diversificationRatio <= Math.max(...symbols.map(() => 1)) + 5);
  assert.ok(Number.isFinite(r.volatility) && r.volatility > 0);
  const sum = r.contributions.reduce((s, c) => s + c.contributionPct, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6, `Euler contributions sum to ${sum}`);
  assert.equal(r.contributions.length, 3);
  assert.equal(r.riskLabel, riskLabelFor(r.volatility));
  assert.ok(!JSON.stringify(r).includes('NaN'));
});

test('portfolioRisk: falls back to the weighted average when candles are missing', () => {
  const rows = [
    holding('AAPL', 1000, analysis({ volatility: 20, maxDrawdown: 10, y1: 30 })),
    holding('MSFT', 3000, analysis({ volatility: 40, maxDrawdown: 20, y1: 50 })),
  ];
  const r = portfolioRisk(rows);
  assert.equal(r.volatilityMode, 'weighted');
  assert.equal(r.correlation, null);
  assert.equal(r.diversificationRatio, null);
  assert.equal(r.volatility, 35);
});

test('portfolioRisk: holdings with too-short history keep their weight but sit out the covariance', () => {
  const good = demoQuote('AAPL', { range: '1y' });
  const short = { candles: [{ t: 1_700_000_000, c: 100 }, { t: 1_700_086_400, c: 101 }] };
  const rows = [
    { symbol: 'AAPL', usd: 1000, q: good, a: analyze(good) },
    { symbol: 'NEW', usd: 1000, q: short, a: { insufficient: true } },
  ];
  const r = portfolioRisk(rows);
  // only one usable leg -> covariance unavailable, weighted fallback
  assert.equal(r.volatilityMode, 'weighted');
  assert.equal(r.correlation, null);
  const nw = r.contributions.find((c) => c.symbol === 'NEW');
  assert.ok(Math.abs(nw.weight - 50) < 1e-9);
  assert.equal(nw.contributionPct, 0);
});

test('riskShare: renders positive, zero and negative (hedging) shares', () => {
  assert.equal(riskShare(32), '32%');
  assert.equal(riskShare(0.4), '0%');
  assert.equal(riskShare(-0.4), '0%');
  assert.equal(riskShare(-4), '−4%');
  assert.equal(riskShare(NaN), '0%');
  assert.equal(riskShare(null), '0%');
});

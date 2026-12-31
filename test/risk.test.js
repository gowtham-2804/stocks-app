import test from 'node:test';
import assert from 'node:assert/strict';

import { portfolioRisk, trailingReturn, riskLabelFor, riskScoreFor, RISK_FREE_PCT } from '../public/js/risk.js';
import { demoQuote } from '../lib/demo.js';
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
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  smaSeries, emaSeries, rsiSeries, macdSeries, bollingerSeries, atrSeries,
  returnOver, annualizedVolatility, maxDrawdown, slopePct, swingLevels, pivotPoints,
  signalForScore, signalTone, analyze, marketRegime, clamp,
} from '../public/js/ai-engine.js';
import { demoQuote } from '../lib/demo.js';

/** Build a deterministic synthetic candle series: `days` bars of given daily drift + noise. */
function makeCandles(days, { drift = 0.002, vol = 0.012, start = 100, seed = 7 } = {}) {
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = [];
  let price = start;
  const now = Date.UTC(2026, 11, 31);
  for (let i = 0; i < days; i += 1) {
    const ret = drift + (rand() - 0.5) * vol * 2;
    const open = price;
    const close = open * (1 + ret);
    const hi = Math.max(open, close) * (1 + rand() * vol * 0.4);
    const lo = Math.min(open, close) * (1 - rand() * vol * 0.4);
    out.push({ t: now - (days - i) * 86400000, o: open, h: hi, l: lo, c: close, v: 1_000_000 + Math.floor(rand() * 500_000) });
    price = close;
  }
  return out;
}

function quoteFrom(candles, extra = {}) {
  const closes = candles.map((c) => c.c);
  return {
    symbol: 'TEST',
    name: 'Test Asset',
    currency: 'USD',
    price: closes[closes.length - 1],
    week52High: Math.max(...closes),
    week52Low: Math.min(...closes),
    candles,
    ...extra,
  };
}

test('smaSeries: classic moving average', () => {
  assert.deepEqual(smaSeries([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.equal(smaSeries([1, 2, 3], 5)[2], null);
});

test('emaSeries: seeded with SMA, then recursive', () => {
  const out = emaSeries([1, 2, 3, 4], 3);
  assert.equal(out[2], 2);
  const k = 2 / (3 + 1);
  assert.ok(Math.abs(out[3] - (4 * k + 2 * (1 - k))) < 1e-9);
});

test('rsiSeries: 100 for a pure uptrend, 0 for a pure downtrend, ~50 when flat', () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  const down = Array.from({ length: 30 }, (_, i) => 100 - i);
  const flat = Array.from({ length: 30 }, () => 100);
  assert.equal(rsiSeries(up, 14)[29], 100);
  assert.equal(rsiSeries(down, 14)[29], 0);
  assert.ok(Math.abs(rsiSeries(flat, 14)[29] - 50) < 1e-9);
});

test('macdSeries: accelerating uptrend => positive macd line & histogram', () => {
  // Exponential growth makes the MACD line rise, so the signal line lags => hist > 0
  const up = Array.from({ length: 80 }, (_, i) => 100 * 1.015 ** i);
  const { macd, signal, hist } = macdSeries(up);
  assert.ok(macd[79] > 0);
  assert.ok(hist[79] > 0, `hist=${hist[79]}`);
  assert.ok(signal[79] != null);
  // a perfectly linear trend has macd ≈ constant => histogram ≈ 0 (sanity, not a bug)
  const linear = Array.from({ length: 80 }, (_, i) => 100 + i);
  const lin = macdSeries(linear);
  assert.ok(Math.abs(lin.hist[79]) < 1e-6);
});

test('bollingerSeries: bands bracket the price, %B inside 0..1', () => {
  const closes = makeCandles(120, { drift: 0.001 }).map((c) => c.c);
  const bb = bollingerSeries(closes, 20, 2);
  const i = closes.length - 1;
  assert.ok(bb.upper[i] > bb.mid[i] && bb.mid[i] > bb.lower[i]);
  assert.ok(bb.pctB[i] >= -0.1 && bb.pctB[i] <= 1.1);
  assert.ok(bb.width[i] > 0);
});

test('atrSeries: positive, roughly proportional to volatility', () => {
  const calm = atrSeries(makeCandles(80, { vol: 0.004 }), 14);
  const wild = atrSeries(makeCandles(80, { vol: 0.04 }), 14);
  assert.ok(calm[79] > 0);
  assert.ok(wild[79] > calm[79]);
});

test('returnOver / maxDrawdown / slopePct / annualizedVolatility sanity', () => {
  const closes = makeCandles(260, { drift: 0.003 }).map((c) => c.c);
  assert.ok(returnOver(closes, 21) > 0);
  assert.ok(returnOver(closes, 1) != null);
  assert.ok(maxDrawdown(closes) >= 0);
  assert.ok(annualizedVolatility(closes) > 0);
  assert.ok(slopePct(closes, 20) > 0);
  assert.equal(returnOver([1, 2, 3], 5), null);
});

test('swingLevels & pivotPoints produce sane levels around price', () => {
  const candles = makeCandles(120, { drift: 0.001, vol: 0.02 });
  const { support, resistance } = swingLevels(candles, { lookback: 90, width: 3 });
  const price = candles[candles.length - 1].c;
  for (const s of support) assert.ok(s < price);
  for (const r of resistance) assert.ok(r > price);

  const last = candles[candles.length - 1];
  const p = pivotPoints(last);
  assert.ok(p.r1 > p.p && p.p > p.s1);
  assert.ok(p.r2 > p.r1 && p.s2 < p.s1);
  assert.ok(p.s1 <= last.l + 1e-9 || p.s1 < last.c); // s1 below price region
});

test('signal thresholds', () => {
  assert.equal(signalForScore(90), 'Strong Buy');
  assert.equal(signalForScore(72), 'Strong Buy');
  assert.equal(signalForScore(58), 'Buy');
  assert.equal(signalForScore(57), 'Hold');
  assert.equal(signalForScore(43), 'Hold');
  assert.equal(signalForScore(42), 'Sell');
  assert.equal(signalForScore(30), 'Sell');
  assert.equal(signalForScore(29), 'Strong Sell');
  assert.equal(signalTone('Buy'), 'buy');
});

test('analyze(): uptrend scores bullish with a coherent trade plan', () => {
  const candles = makeCandles(260, { drift: 0.004, vol: 0.01 });
  const a = analyze(quoteFrom(candles));
  assert.equal(a.insufficient, false);
  assert.ok(a.score > 55, `expected bullish score, got ${a.score}`);
  assert.ok(['Buy', 'Strong Buy'].includes(a.signal), `signal was ${a.signal}`);
  assert.ok(a.confidence >= 20 && a.confidence <= 95);
  assert.ok(a.factors.length >= 7, 'at least 7 factors computed');
  assert.ok(a.bullets.length >= 3);
  assert.ok(a.summary.includes('AI score'));
  // trade plan invariants
  const plan = a.plan;
  assert.ok(plan.stopLoss < plan.entryMid, 'stop below entry for long setup');
  assert.ok(plan.targets[0] > plan.entryMid, 'target above entry');
  assert.ok(plan.targets[1] >= plan.targets[0]);
  assert.ok(plan.rr > 0);
  assert.ok(plan.maxPositionPct >= 0.5 && plan.maxPositionPct <= 25);
  assert.ok(a.levels.support.every((s) => s < a.indicators.price));
  assert.ok(a.levels.resistance.every((r) => r > a.indicators.price));
});

test('analyze(): downtrend scores bearish with a bearish plan', () => {
  const candles = makeCandles(260, { drift: -0.004, vol: 0.01 });
  const a = analyze(quoteFrom(candles));
  assert.ok(a.score < 50, `expected bearish score, got ${a.score}`);
  assert.ok(['Sell', 'Strong Sell'].includes(a.signal));
  assert.ok(a.plan.stopLoss > a.plan.entryMid, 'stop above entry for short setup');
  assert.ok(a.plan.targets[0] < a.plan.entryMid, 'targets below entry for short setup');
});

test('analyze(): insufficient data is handled gracefully', () => {
  const a = analyze(quoteFrom(makeCandles(5)));
  assert.equal(a.insufficient, true);
  assert.equal(a.signal, 'Hold');
  assert.ok(a.bullets.length >= 1);
});

test('analyze(): deterministic — identical input gives identical output', () => {
  const candles = makeCandles(220, { drift: 0.0015, seed: 99 });
  const a1 = analyze(quoteFrom(candles));
  const a2 = analyze(quoteFrom(candles));
  assert.deepEqual(a1, a2);
});

test('analyze(): works on demo crypto candles too (24/7 series)', () => {
  const q = demoQuote('BTC-USD', { range: '1y' });
  const a = analyze(q);
  assert.equal(a.insufficient, false);
  assert.ok(a.score >= 0 && a.score <= 100);
  assert.ok(a.plan.stopLoss > 0);
});

test('analyze(): short history still produces a result with re-spread weights', () => {
  const candles = makeCandles(70, { drift: 0.002 });
  const a = analyze(quoteFrom(candles));
  assert.equal(a.insufficient, false);
  assert.ok(a.factors.some((f) => f.key === 'trendShort'));
  assert.ok(!a.factors.some((f) => f.key === 'trendLong'), 'SMA200 factor skipped without 200 bars');
  const weights = a.factors.reduce((s, f) => s + f.weight, 0);
  assert.ok(weights > 0);
});

test('marketRegime: risk-on for broad uptrends, risk-off for downtrends', () => {
  const up = Array.from({ length: 5 }, (_, i) => analyze(quoteFrom(makeCandles(200, { drift: 0.004, seed: 10 + i }), { symbol: `UP${i}` })));
  const down = Array.from({ length: 5 }, (_, i) => analyze(quoteFrom(makeCandles(200, { drift: -0.004, seed: 50 + i }), { symbol: `DN${i}` })));
  const bull = marketRegime(up);
  const bear = marketRegime(down);
  assert.equal(bull.label, 'Risk-On');
  assert.ok(bull.breadth > 80);
  assert.equal(bear.label, 'Risk-Off');
  assert.ok(bear.breadth < 20);
  assert.ok(bull.mood > bear.mood);
  assert.equal(marketRegime([]).mood, 50);
});

/* ------------------------------------------------------------------ */
/* Robustness: degenerate inputs must never poison the score           */
/* ------------------------------------------------------------------ */

test('clamp() is NaN-safe (midpoint), clamps infinities', () => {
  assert.equal(clamp(NaN, -1, 1), 0);
  assert.equal(clamp(NaN, 0.5, 25), 12.75);
  assert.equal(clamp(Infinity, -1, 1), 1);
  assert.equal(clamp(-Infinity, -1, 1), -1);
  assert.equal(clamp(2, -1, 1), 1);
  assert.equal(clamp(-2, -1, 1), -1);
});

test('annualizedVolatility() ignores zero/NaN prices instead of returning NaN', () => {
  assert.equal(annualizedVolatility([0, 0, 0, 0]), null, 'all-zero series has no volatility');
  assert.equal(annualizedVolatility([100, 0, 0, 0]), null, 'fewer than 2 usable returns -> null');
  for (const noisy of [[100, 110, 121, 0], [100, 0, 110, 121], [0, 100, 110, 121]]) {
    const v = annualizedVolatility(noisy);
    assert.ok(Number.isFinite(v) && v >= 0, `${JSON.stringify(noisy)} -> ${v} must be finite`);
  }
  assert.ok(annualizedVolatility([100, 110, 121, 0]) > 100, 'a crash to zero is a real, large move');
  const v = annualizedVolatility([100, 101, 99, 102, 101]);
  assert.ok(Number.isFinite(v) && v >= 0);
});

test('analyze(): zero volume (data source without volume) still yields a finite score', () => {
  const candles = makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, v: 0 }));
  const a = analyze(quoteFrom(candles));
  assert.ok(Number.isFinite(a.score), `score was ${a.score}`);
  assert.ok(a.score >= 0 && a.score <= 100);
  const vol = a.factors.find((f) => f.key === 'volumeTrend');
  assert.ok(vol && Number.isFinite(vol.score), 'volume factor must be finite');
  assert.ok(!JSON.stringify(a).includes('NaN'));
});

test('analyze(): missing volume field (undefined) still yields a finite score', () => {
  const candles = makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, v: undefined }));
  const a = analyze(quoteFrom(candles));
  assert.ok(Number.isFinite(a.score), `score was ${a.score}`);
  assert.ok(!JSON.stringify(a).includes('NaN'));
});

test('analyze(): all-zero prices produce a finite score (no NaN)', () => {
  const candles = makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, o: 0, h: 0, l: 0, c: 0, v: 100 }));
  const q = quoteFrom(candles);
  q.price = 0;
  q.prevClose = 0;
  const a = analyze(q);
  assert.ok(Number.isFinite(a.score), `score was ${a.score}`);
  assert.ok(a.score >= 0 && a.score <= 100);
  assert.ok(!JSON.stringify(a).includes('NaN'));
});

test('analyze(): every factor score is finite across hostile inputs', () => {
  const hostile = [
    makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, v: 0 })),
    makeCandles(60, { drift: 0 }).map((c) => ({ ...c, o: 100, h: 100, l: 100, c: 100, v: 10 })),
    makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, v: 1e300 })),
    makeCandles(120, { drift: 0.001 }).map((c) => ({ ...c, o: -c.o, h: -c.h, l: -c.l, c: -c.c })),
  ];
  for (const candles of hostile) {
    const a = analyze(quoteFrom(candles));
    assert.ok(Number.isFinite(a.score), `score ${a.score}`);
    for (const f of a.factors) assert.ok(Number.isFinite(f.score), `${f.key} = ${f.score}`);
    assert.ok(Number.isFinite(a.confidence), 'confidence finite');
    assert.ok(Number.isFinite(a.plan.entryMid), 'entry finite');
    assert.ok(Number.isFinite(a.plan.stopLoss), 'stop finite');
    assert.ok(a.plan.targets.every((t) => Number.isFinite(t)), 'targets finite');
  }
});

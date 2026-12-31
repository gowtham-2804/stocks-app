/**
 * StockPilot AI — local analysis engine (no API keys, no external calls).
 *
 * Everything here is deterministic technical analysis turned into an
 * explainable "AI verdict":
 *
 *   1. indicators  — SMA/EMA, RSI(14), MACD, Bollinger Bands, ATR, volume,
 *                    volatility, drawdown, swings, pivots
 *   2. factors     — 10 weighted signals scored -1..+1 with a human-readable reading
 *   3. verdict     — composite 0-100 score, signal (Strong Buy .. Strong Sell),
 *                    confidence, trend (short/medium/long), bullets, risks
 *   4. trade plan  — entry zone, stop loss, targets, risk:reward, position sizing
 *   5. regime      — market-wide risk-on / risk-off from index + breadth data
 *
 * Pure functions only — works in Node (tests) and in the browser.
 */

const last = (arr) => (arr && arr.length ? arr[arr.length - 1] : null);

export function clamp(v, lo, hi) {
  // A NaN/Infinity input must never poison a downstream score — clamp to the
  // nearest bound (or the midpoint when the value is not a number at all).
  if (Number.isNaN(v)) return (lo + hi) / 2;
  if (v === Infinity) return hi;
  if (v === -Infinity) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function mean(arr, from = 0, to = arr.length) {
  let s = 0;
  let n = 0;
  for (let i = from; i < to; i += 1) {
    if (arr[i] == null || Number.isNaN(arr[i])) continue;
    s += arr[i];
    n += 1;
  }
  return n ? s / n : null;
}

function stdev(arr, from = 0, to = arr.length) {
  const m = mean(arr, from, to);
  if (m == null) return null;
  let s = 0;
  let n = 0;
  for (let i = from; i < to; i += 1) {
    if (arr[i] == null || Number.isNaN(arr[i])) continue;
    s += (arr[i] - m) ** 2;
    n += 1;
  }
  return n > 1 ? Math.sqrt(s / n) : null;
}

/* ------------------------------------------------------------------ */
/* Indicators                                                          */
/* ------------------------------------------------------------------ */

/** Simple moving average series (null-padded). */
export function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i] ?? 0;
    if (i >= period) sum -= values[i - period] ?? 0;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Exponential moving average series (seeded with the first SMA). */
export function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period < 1) return out;
  const k = 2 / (period + 1);
  let prev = null;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v == null || Number.isNaN(v)) continue;
    if (prev == null) {
      sum += v;
      if (i >= period - 1) {
        prev = sum / period;
        out[i] = prev;
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

/** Wilder's RSI series. */
export function rsiSeries(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  // No losses at all => RSI 100; completely flat series => 50
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/** MACD line / signal / histogram series. */
export function macdSeries(values, fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = emaSeries(values, fast);
  const emaSlow = emaSeries(values, slow);
  const macd = values.map((_, i) => (emaFast[i] != null && emaSlow[i] != null ? emaFast[i] - emaSlow[i] : null));
  const signal = emaSeries(macd.filter((v) => v != null), signalPeriod);
  // align signal back to original indices
  const signalAligned = new Array(values.length).fill(null);
  let j = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (macd[i] == null) continue;
    signalAligned[i] = signal[j] ?? null;
    j += 1;
  }
  const hist = macd.map((v, i) => (v != null && signalAligned[i] != null ? v - signalAligned[i] : null));
  return { macd, signal: signalAligned, hist };
}

/** Bollinger Bands series. */
export function bollingerSeries(values, period = 20, mult = 2) {
  const mid = smaSeries(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const pctB = new Array(values.length).fill(null);
  const width = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    const sd = stdev(values, i - period + 1, i + 1);
    if (sd == null || mid[i] == null) continue;
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
    width[i] = mid[i] ? (upper[i] - lower[i]) / mid[i] : null;
    pctB[i] = upper[i] - lower[i] > 0 ? (values[i] - lower[i]) / (upper[i] - lower[i]) : 0.5;
  }
  return { mid, upper, lower, pctB, width };
}

/** Average True Range (Wilder) series from OHLC candles. */
export function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const trs = new Array(candles.length).fill(null);
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const prevC = candles[i - 1].c;
    trs[i] = Math.max(c.h - c.l, Math.abs(c.h - prevC), Math.abs(c.l - prevC));
  }
  let sum = 0;
  for (let i = 1; i <= period; i += 1) sum += trs[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < candles.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

/** Percentage change between the last close and `bars` bars earlier. */
export function returnOver(closes, bars) {
  if (!closes.length || closes.length <= bars) return null;
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - bars];
  return then ? ((now - then) / then) * 100 : null;
}

/** Annualised volatility of daily returns (252 trading days). */
export function annualizedVolatility(closes, bars = 120) {
  const tail = closes.slice(-bars);
  if (tail.length < 3) return null;
  const rets = [];
  for (let i = 1; i < tail.length; i += 1) {
    if (tail[i - 1]) {
      const r = tail[i] / tail[i - 1] - 1;
      if (Number.isFinite(r)) rets.push(r);
    }
  }
  const sd = stdev(rets, 0, rets.length);
  if (sd == null || !Number.isFinite(sd)) return null;
  return sd * Math.sqrt(252) * 100;
}

/** Largest peak-to-trough decline (%). */
export function maxDrawdown(closes, bars = 252) {
  const tail = closes.slice(-bars);
  let peak = tail[0] ?? 0;
  let dd = 0;
  for (const c of tail) {
    if (c > peak) peak = c;
    if (peak) dd = Math.max(dd, (peak - c) / peak);
  }
  return dd * 100;
}

/** Linear regression slope of the last `bars` points, normalised per bar (%). */
export function slopePct(closes, bars = 20) {
  const tail = closes.slice(-bars);
  const n = tail.length;
  if (n < 2) return null;
  const meanX = (n - 1) / 2;
  const meanY = tail.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - meanX) * (tail[i] - meanY);
    den += (i - meanX) ** 2;
  }
  if (!den) return null;
  const slope = num / den;
  return meanY ? (slope / meanY) * 100 : null;
}

/** Local swing highs/lows over a lookback window (support & resistance). */
export function swingLevels(candles, { lookback = 90, width = 3, maxLevels = 3 } = {}) {
  const tail = candles.slice(-lookback);
  const highs = [];
  const lows = [];
  for (let i = width; i < tail.length - width; i += 1) {
    const c = tail[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - width; j <= i + width; j += 1) {
      if (j === i) continue;
      if (tail[j].h > c.h) isHigh = false;
      if (tail[j].l < c.l) isLow = false;
    }
    if (isHigh) highs.push(c.h);
    if (isLow) lows.push(c.l);
  }
  const price = tail[tail.length - 1]?.c;
  const resistance = [...new Set(highs.map((v) => Math.round(v * 100) / 100))]
    .filter((v) => price == null || v > price * 1.002)
    .sort((a, b) => a - b)
    .slice(0, maxLevels);
  const support = [...new Set(lows.map((v) => Math.round(v * 100) / 100))]
    .filter((v) => price == null || v < price * 0.998)
    .sort((a, b) => b - a)
    .slice(0, maxLevels);
  return { resistance, support };
}

/** Classic floor-trader pivot points from the latest candle. */
export function pivotPoints(candle) {
  const { h: high, l: low, c: close } = candle;
  const p = (high + low + close) / 3;
  const range = high - low;
  return {
    p,
    r1: 2 * p - low,
    s1: 2 * p - high,
    r2: p + range,
    s2: p - range,
  };
}

/* ------------------------------------------------------------------ */
/* Signal helpers                                                      */
/* ------------------------------------------------------------------ */

export function signalForScore(score) {
  if (score >= 72) return 'Strong Buy';
  if (score >= 58) return 'Buy';
  if (score >= 43) return 'Hold';
  if (score >= 30) return 'Sell';
  return 'Strong Sell';
}

export function signalTone(signal) {
  if (signal === 'Strong Buy') return 'strong-buy';
  if (signal === 'Buy') return 'buy';
  if (signal === 'Hold') return 'hold';
  if (signal === 'Sell') return 'sell';
  return 'strong-sell';
}

function toneOf(score) {
  if (score >= 0.15) return 'pos';
  if (score <= -0.15) return 'neg';
  return 'neu';
}

/* ------------------------------------------------------------------ */
/* Core analysis                                                       */
/* ------------------------------------------------------------------ */

/**
 * Analyse one quote ({ candles, price, currency, name, symbol, ... }).
 * Works with as few as ~35 candles; SMA200 needs 210+ (weight is re-spread
 * when it is unavailable). Returns a plain object (serialisable).
 */
export function analyze(quote, options = {}) {
  const candles = (quote?.candles || []).filter((c) => c && c.c != null);
  const closes = candles.map((c) => c.c);
  const price = quote?.price ?? (closes.length ? closes[closes.length - 1] : null);
  if (closes.length < 10 || price == null) {
    return {
      insufficient: true,
      reason: 'Not enough price history to analyse',
      score: 50,
      signal: 'Hold',
      tone: 'hold',
      confidence: 0,
      bullets: [{ tone: 'neu', text: 'Not enough price history yet — AI analysis needs at least ~35 trading days.' }],
    };
  }

  const n = closes.length;
  const isCrypto = String(quote?.symbol || '').endsWith('-USD') || quote?.kind === 'crypto';

  /* ---------- indicators ---------- */
  const sma20 = last(smaSeries(closes, 20));
  const sma50 = last(smaSeries(closes, 50));
  const sma200 = last(smaSeries(closes, 200));
  const ema12 = last(emaSeries(closes, 12));
  const ema26 = last(emaSeries(closes, 26));
  const rsi = last(rsiSeries(closes, 14));
  const macd = macdSeries(closes);
  const macdLine = last(macd.macd);
  const macdSignal = last(macd.signal);
  const macdHist = last(macd.hist);
  const bb = bollingerSeries(closes, 20, 2);
  const bbUpper = last(bb.upper);
  const bbLower = last(bb.lower);
  const bbMid = last(bb.mid);
  const pctB = last(bb.pctB);
  const atrArr = atrSeries(candles, 14);
  const atr = last(atrArr);
  const atrPct = atr && price ? (atr / price) * 100 : null;
  const vol = annualizedVolatility(closes, 120);
  const drawdown = maxDrawdown(closes, 252);
  const slope20 = slopePct(closes, 20);
  const slope60 = slopePct(closes, 60);

  const volumes = candles.map((c) => c.v || 0);
  const avgVol5 = mean(volumes, Math.max(0, n - 5), n);
  const avgVol20 = mean(volumes, Math.max(0, n - 20), n);
  const avgVol50 = mean(volumes, Math.max(0, n - 50), n);
  const volRatio = avgVol20 ? (avgVol5 ?? 0) / avgVol20 : 1;

  const ret1d = returnOver(closes, 1);
  const ret1w = returnOver(closes, 5);
  const ret1m = returnOver(closes, 21);
  const ret3m = returnOver(closes, 63);
  const ret6m = returnOver(closes, 126);
  const ret1y = returnOver(closes, 252);

  const hi52 = quote?.week52High ?? Math.max(...closes.slice(-252));
  const lo52 = quote?.week52Low ?? Math.min(...closes.slice(-252));
  const fromHigh52 = hi52 ? ((price - hi52) / hi52) * 100 : null;
  const fromLow52 = lo52 ? ((price - lo52) / lo52) * 100 : null;
  const rangePos52 = hi52 && lo52 && hi52 > lo52 ? ((price - lo52) / (hi52 - lo52)) * 100 : null;

  const swings = swingLevels(candles, { lookback: 90, width: 3 });
  const pivots = pivotPoints(candles[candles.length - 1]);

  /* ---------- factors (weighted, each -1..+1) ---------- */
  const factors = [];
  const add = (key, label, weight, score, reading) =>
    factors.push({ key, label, weight, score: clamp(Number.isFinite(score) ? score : 0, -1, 1), reading });

  // 1. Short-term trend: price vs SMA20 + EMA12/EMA26 cross
  if (sma20 != null && ema12 != null && ema26 != null) {
    const dev = (price - sma20) / sma20;
    const cross = ema12 > ema26 ? 1 : -1;
    const s = clamp(dev / 0.06, -1, 1) * 0.55 + cross * 0.45;
    add(
      'trendShort',
      'Short-term trend (price vs 20-day)',
      18,
      s,
      `Price ${price >= sma20 ? 'above' : 'below'} the 20-day average${sma20 ? ` (${fmtNum(sma20)})` : ''}; EMA12 ${ema12 >= ema26 ? '>' : '<'} EMA26`,
    );
  }

  // 2. Medium-term trend: price vs SMA50 + 60-bar slope
  if (sma50 != null) {
    const dev = (price - sma50) / sma50;
    const slope = slope60 != null ? clamp(slope60 / 0.12, -1, 1) : 0;
    const s = clamp(dev / 0.12, -1, 1) * 0.6 + slope * 0.4;
    add(
      'trendMedium',
      'Medium-term trend (price vs 50-day)',
      16,
      s,
      `Price ${price >= sma50 ? 'above' : 'below'} the 50-day average (${fmtNum(sma50)}) by ${fmtPct((price / sma50 - 1) * 100)}`,
    );
  }

  // 3. Long-term trend: price vs SMA200
  if (sma200 != null) {
    const dev = (price - sma200) / sma200;
    add(
      'trendLong',
      'Long-term trend (price vs 200-day)',
      12,
      clamp(dev / 0.25, -1, 1),
      `Price ${price >= sma200 ? 'above' : 'below'} the 200-day average (${fmtNum(sma200)}) — ${price >= sma200 ? 'secular uptrend' : 'secular downtrend'}`,
    );
  }

  // 4. RSI momentum: ideal zone ~50-68; overbought >72, oversold <28
  if (rsi != null) {
    let s;
    if (rsi > 72) s = -clamp((rsi - 72) / 18, 0, 1); // overbought penalty
    else if (rsi < 28) s = -clamp((28 - rsi) / 18, 0, 1) * 0.8 + 0.2; // oversold: mild mean-reversion support
    else s = clamp((rsi - 50) / 18, -1, 1);
    add(
      'momentumRsi',
      'RSI(14) momentum',
      12,
      s,
      rsi > 72
        ? `RSI ${fmtNum(rsi)} is overbought (>72) — pullbacks are common from here`
        : rsi < 28
          ? `RSI ${fmtNum(rsi)} is oversold (<28) — stretched to the downside`
          : `RSI ${fmtNum(rsi)} — ${rsi >= 55 ? 'healthy' : rsi <= 45 ? 'soft' : 'neutral'} momentum zone`,
    );
  }

  // 5. Momentum: 3m + 6m return
  const m3 = ret3m;
  const m6 = ret6m;
  if (m3 != null && m6 != null) {
    const scale = isCrypto ? 60 : 25;
    const s = clamp(m3 / scale, -1, 1) * 0.45 + clamp(m6 / scale, -1, 1) * 0.55;
    add('momentumReturn', 'Price momentum (3m & 6m)', 10, s, `3-month return ${fmtPct(m3)}, 6-month ${fmtPct(m6)}`);
  }

  // 6. MACD
  if (macdLine != null && macdSignal != null) {
    const s = clamp((macdHist ?? 0) / (Math.abs(macdSignal) + Math.abs(macdLine) + 1e-9) * 2, -1, 1) * 0.6 + (macdLine > macdSignal ? 0.2 : -0.2) + (macdLine > 0 ? 0.2 : -0.2);
    add(
      'macd',
      'MACD(12,26,9)',
      8,
      clamp(s, -1, 1),
      macdHist != null
        ? `MACD ${macdLine > macdSignal ? 'above' : 'below'} signal (histogram ${macdHist >= 0 ? 'positive' : 'negative'})`
        : 'MACD unavailable',
    );
  }

  // 7. Volume confirmation
  if (avgVol5 != null && avgVol20 != null && avgVol50 != null) {
    const dir = ret1w != null ? Math.sign(ret1w) : 0;
    const spike = clamp((volRatio - 1) / 0.8, -1, 1);
    // avgVol50 can be 0 (data source without volume) — 0/0 would poison the score
    const volRatio50 = avgVol50 ? avgVol20 / avgVol50 : 1;
    const s = dir * spike * 0.7 + clamp((volRatio50 - 1) / 0.4, -1, 1) * 0.3;
    add(
      'volumeTrend',
      'Volume trend',
      8,
      s,
      `Recent 5-day volume is ${fmtPct((volRatio - 1) * 100)} vs the 20-day average${dir > 0 && volRatio > 1.05 ? ' — rising volume supports the move' : ''}`,
    );
  }

  // 8. Volatility regime (lower is calmer)
  if (vol != null) {
    const calm = isCrypto ? 45 : 20;
    const wild = isCrypto ? 100 : 45;
    const s = clamp((wild - vol) / (wild - calm), -1, 1) * 2 - 1; // map [calm..wild] -> [+1..-1]
    add(
      'volatilityRegime',
      'Volatility regime',
      6,
      s,
      `Annualised volatility ${fmtNum(vol)}% — ${vol <= calm ? 'calm' : vol <= (calm + wild) / 2 ? 'moderate' : 'elevated'}`,
    );
  }

  // 9. Drawdown recovery
  if (drawdown != null) {
    const s = clamp((20 - drawdown) / 30, -1, 1) * 0.6 + (fromHigh52 != null ? clamp(fromHigh52 / 25, -1, 1) * 0.4 : 0);
    add(
      'drawdown',
      'Drawdown & recovery',
      4,
      s,
      `Max drawdown over the last year ${fmtNum(drawdown)}%; price is ${fmtPct(fromHigh52)} from its 52-week high`,
    );
  }

  // 10. Market structure (higher highs / higher lows)
  if (swings.support.length || swings.resistance.length) {
    const headroom = swings.resistance.length ? ((swings.resistance[0] - price) / price) * 100 : null;
    const cushion = swings.support.length ? ((price - swings.support[0]) / price) * 100 : null;
    const s = clamp(((cushion ?? 0) - (headroom ?? 0)) / 8, -1, 1);
    add(
      'structure',
      'Structure (support/resistance)',
      6,
      s,
      `Nearest support ${swings.support.length ? fmtNum(swings.support[0]) : '—'} · nearest resistance ${swings.resistance.length ? fmtNum(swings.resistance[0]) : '—'}`,
    );
  }

  /* ---------- composite score ---------- */
  const totalWeight = factors.reduce((a, f) => a + f.weight, 0) || 1;
  const rawWeighted = factors.reduce((a, f) => a + f.weight * f.score, 0) / totalWeight; // -1..+1
  const weighted = Number.isFinite(rawWeighted) ? rawWeighted : 0;
  const score = Math.round(clamp(50 + weighted * 50, 0, 100));
  const signal = signalForScore(score);
  const tone = signalTone(signal);

  /* ---------- confidence ---------- */
  const trendScores = factors.filter((f) => f.key.startsWith('trend')).map((f) => f.score);
  const trendConsistency = trendScores.length
    ? Math.abs(trendScores.reduce((a, b) => a + b, 0)) / trendScores.length
    : 0;
  const dataQuality = n >= 210 ? 1 : n >= 120 ? 0.8 : n >= 60 ? 0.55 : 0.3;
  const agreement = Math.abs(weighted); // 0..1 — how one-sided the factors are
  const confidence = Math.round(clamp(30 + agreement * 34 + trendConsistency * 22 + dataQuality * 14, 20, 95));

  /* ---------- trend labels ---------- */
  const trendShort = sma20 != null ? (price > sma20 ? 'uptrend' : 'downtrend') : 'n/a';
  const trendMedium = sma50 != null ? (price > sma50 ? 'uptrend' : 'downtrend') : 'n/a';
  const trendLong = sma200 != null ? (price > sma200 ? 'uptrend' : 'downtrend') : 'n/a';

  /* ---------- narrative bullets ---------- */
  const bullets = factors
    .map((f) => ({ tone: toneOf(f.score), text: f.reading, key: f.key }))
    .sort((a, b) => Math.abs(scoreOf(b.key)) - Math.abs(scoreOf(a.key)));
  function scoreOf(key) {
    return factors.find((f) => f.key === key)?.score ?? 0;
  }
  const topBullets = bullets.slice(0, 6);
  // make sure the summary has at least one neutral fact if everything is extreme
  if (!topBullets.some((b) => b.tone === 'neu')) {
    topBullets.push({
      tone: 'neu',
      text: `Range position: ${rangePos52 != null ? fmtNum(rangePos52) + '%' : '—'} of the 52-week range (${fmtNum(lo52)} – ${fmtNum(hi52)})`,
      key: 'range',
    });
  }

  /* ---------- risk ---------- */
  const calm = isCrypto ? 45 : 20;
  const wild = isCrypto ? 100 : 45;
  let risk = 'Moderate';
  if (vol != null) {
    if (vol <= calm) risk = 'Low';
    else if (vol <= (calm + wild) / 2) risk = 'Moderate';
    else if (vol <= wild) risk = 'High';
    else risk = 'Very high';
  }

  /* ---------- trade plan ---------- */
  const plan = buildTradePlan({ price, atr, atrPct, signal, tone, swings, pivots, bb: { upper: bbUpper, lower: bbLower, pctB }, sma20, sma50, isCrypto, score });

  /* ---------- summary paragraph ---------- */
  const summary = [
    `${quote?.name || quote?.symbol || 'This asset'} is trading ${price ? fmtNum(price) : '—'}${quote?.currency ? ` ${quote.currency}` : ''}, `,
    `${price >= sma50 || sma50 == null ? 'above' : 'below'} its 50-day average`,
    sma200 != null ? ` and ${price >= sma200 ? 'above' : 'below'} its 200-day average` : '',
    `. `,
    rsi != null ? `RSI is ${fmtNum(rsi)}` : 'Momentum is flat',
    `, 6-month return ${fmtPct(ret6m)}, volatility ${fmtNum(vol)}%. `,
    `AI score ${score}/100 → ${signal.toUpperCase()} (confidence ${confidence}%).`,
  ].join('');

  return {
    insufficient: false,
    symbol: quote?.symbol || null,
    name: quote?.name || null,
    currency: quote?.currency || 'USD',
    score,
    signal,
    tone,
    confidence,
    risk,
    trend: { short: trendShort, medium: trendMedium, long: trendLong, slope20: slope20 != null ? round2(slope20) : null },
    factors: factors.map((f) => ({ ...f, score: round2(f.score) })),
    indicators: {
      price: round2(price),
      rsi: round2(rsi),
      sma20: round2(sma20),
      sma50: round2(sma50),
      sma200: round2(sma200),
      ema12: round2(ema12),
      ema26: round2(ema26),
      macd: { line: round2(macdLine), signal: round2(macdSignal), hist: round2(macdHist) },
      bollinger: { upper: round2(bbUpper), mid: round2(bbMid), lower: round2(bbLower), pctB: round2(pctB), widthPct: bbMid ? round2(((bbUpper - bbLower) / bbMid) * 100) : null },
      atr: round2(atr),
      atrPct: round2(atrPct),
      volatility: round2(vol),
      maxDrawdown: round2(drawdown),
      volumeRatio: round2(volRatio),
      avgVol20: avgVol20 != null ? Math.round(avgVol20) : null,
      returns: { d1: round2(ret1d), w1: round2(ret1w), m1: round2(ret1m), m3: round2(ret3m), m6: round2(ret6m), y1: round2(ret1y) },
      fromHigh52: round2(fromHigh52),
      fromLow52: round2(fromLow52),
      rangePos52: round2(rangePos52),
      bars: n,
    },
    levels: {
      support: swings.support,
      resistance: swings.resistance,
      pivots: { p: round2(pivots.p), r1: round2(pivots.r1), s1: round2(pivots.s1), r2: round2(pivots.r2), s2: round2(pivots.s2) },
      week52High: round2(hi52),
      week52Low: round2(lo52),
    },
    bullets: topBullets,
    summary: summary.replace(/\s+/g, ' ').trim(),
    plan,
  };
}

function buildTradePlan({ price, atr, atrPct, signal, tone, swings, pivots, bb, sma20, sma50, isCrypto, score }) {
  const bullish = tone === 'buy' || tone === 'strong-buy';
  const bearish = tone === 'sell' || tone === 'strong-sell';
  const a = atr || price * (isCrypto ? 0.025 : 0.012);
  const sup1 = swings.support[0] ?? null;
  const res1 = swings.resistance[0] ?? null;
  const sup2 = swings.support[1] ?? null;
  const res2 = swings.resistance[1] ?? null;

  const entryLow = bullish
    ? Math.max(sup1 != null ? sup1 : price - 0.8 * a, price - 0.9 * a)
    : Math.max(price - 0.2 * a, Math.min(pivots.s1, price - 0.4 * a));
  const entryHigh = bullish ? Math.min(price + 0.25 * a, res1 != null ? res1 : price + 0.5 * a) : price + 0.3 * a;
  const entryMid = (entryLow + entryHigh) / 2;

  let stop;
  let targets;
  let rr;
  if (bearish) {
    stop = entryHigh + 1.4 * a;
    targets = [entryMid - 1.8 * a, entryMid - 3.4 * a];
    rr = (entryMid - targets[0]) / (stop - entryMid);
  } else {
    stop = Math.min(entryLow, sup1 != null ? Math.min(sup1, entryLow - 0.2 * a) : entryLow) - 1.3 * a;
    const t1 = Math.max(res1 != null ? res1 : entryHigh + 1.6 * a, entryMid + 1.6 * a);
    const t2 = Math.max(res2 != null ? res2 : entryHigh + 3.2 * a, entryMid + 3.2 * a);
    targets = [t1, t2];
    rr = (t1 - entryMid) / Math.max(entryMid - stop, 1e-9);
  }

  // Position sizing: risk 1% of portfolio at the stop distance.
  const stopDistPct = ((Math.abs(entryMid - stop)) / entryMid) * 100;
  const maxPositionPct = clamp((1 / Math.max(stopDistPct, 0.01)) * 100, 0.5, 25);
  const horizon = tone === 'strong-buy' || tone === 'buy' ? '2–6 weeks' : tone === 'hold' ? 'Wait for a setup' : 'Exit / reduce';

  const note = tone === 'hold'
    ? 'No edge right now — wait for price to confirm a breakout above resistance or a pullback into support.'
    : bullish
      ? `Accumulate near support (${fmtNum(entryLow)}) with a stop below ${fmtNum(stop)}.`
      : `Risk is to the downside — rallies into ${fmtNum(entryHigh)} are exits, not entries.`;

  return {
    entryZone: [round2(Math.min(entryLow, entryHigh)), round2(Math.max(entryLow, entryHigh))],
    entryMid: round2(entryMid),
    stopLoss: round2(stop),
    stopPct: round2(stopDistPct),
    targets: targets.map(round2),
    rr: round2(Math.max(0, rr)),
    horizon,
    maxPositionPct: round2(maxPositionPct),
    note,
    atr: round2(a),
    atrPct: round2(atrPct ?? (a / price) * 100),
    tone,
  };
}

/* ------------------------------------------------------------------ */
/* Market regime (risk-on / risk-off)                                  */
/* ------------------------------------------------------------------ */

/**
 * Market-wide mood from a list of analysed quotes.
 * Breadth = % of names trading above their 50-day average; trend = average
 * AI score. Returns 0-100 mood + label.
 */
export function marketRegime(analyses = []) {
  const list = analyses.filter((a) => a && !a.insufficient);
  if (!list.length) return { mood: 50, label: 'Neutral', breadth: null, avgScore: null, riskOn: null };
  const above = list.filter((a) => a.trend.medium === 'uptrend').length;
  const breadth = (above / list.length) * 100;
  const avgScore = list.reduce((s, a) => s + a.score, 0) / list.length;
  const mood = Math.round(clamp(breadth * 0.55 + avgScore * 0.45, 0, 100));
  let label = 'Neutral';
  if (mood >= 62) label = 'Risk-On';
  else if (mood >= 45) label = 'Cautious';
  else label = 'Risk-Off';
  return { mood, label, breadth: round2(breadth), avgScore: round2(avgScore), riskOn: mood >= 62 };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers (local, no dependency on shared/format.js)       */
/* ------------------------------------------------------------------ */

function fmtNum(v) {
  if (v == null || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.01) return v.toFixed(4);
  return v.toPrecision(4);
}

function fmtPct(v) {
  if (v == null || Number.isNaN(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}%`;
}

function round2(v) {
  if (v == null || Number.isNaN(v)) return null;
  return Math.round(v * 100) / 100;
}

export default { analyze, marketRegime, signalForScore, signalTone };
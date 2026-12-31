/**
 * Portfolio risk metrics — computed locally from each holding's own analysis
 * and candle history.
 *
 * No external data, no API keys: volatility, max drawdown and 1-year return
 * come from the same indicators the AI engine already computes per symbol, and
 * the *correlation* between holdings comes from their own daily returns.
 *
 * Headline volatility is covariance-based when at least two holdings have
 * enough overlapping history (`volatilityMode: 'covariance'`), otherwise it
 * falls back to the USD-weighted average of the holdings' own volatilities.
 * Either way this is an honest, quick read-out — not a VaR model — and the UI
 * says so.
 */

/** Rough long-run cash yield used for the Sharpe proxy (the user can't set it). */
export const RISK_FREE_PCT = 4.5;

/** Minimum aligned daily returns before a correlation is trusted. */
export const MIN_CORR_OBS = 30;

/** Daily returns used for the correlation matrix (about one trading year). */
export const CORR_BARS = 252;

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Trailing return in % over the last `bars` closes of a candle series. */
export function trailingReturn(candles, bars = 252) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const tail = candles.slice(-bars);
  const first = num(tail[0]?.c);
  const last = num(tail[tail.length - 1]?.c);
  if (first == null || last == null || first === 0) return null;
  return ((last - first) / first) * 100;
}

/**
 * Daily simple returns in % from candles, oldest first: [{t, r}].
 * Candles without a usable timestamp or close are skipped, so live gaps and
 * demo series line up on the same shape.
 */
export function dailyReturns(candles, bars = CORR_BARS) {
  if (!Array.isArray(candles) || candles.length < 2) return [];
  const close = new Map();
  candles.forEach((c, i) => {
    // `t` is present on every live/demo candle; the index is a safe stand-in
    // for hand-built series (see the tests) that only carry closes.
    const t = num(c?.t) ?? i;
    const px = num(c?.c);
    if (t == null || px == null || px <= 0) return;
    close.set(t, px);
  });
  const times = [...close.keys()].sort((a, b) => a - b).slice(-(bars + 1));
  const out = [];
  for (let i = 1; i < times.length; i += 1) {
    const prev = close.get(times[i - 1]);
    const cur = close.get(times[i]);
    if (!(prev > 0) || !(cur > 0)) continue;
    out.push({ t: times[i], r: (cur / prev - 1) * 100 });
  }
  return out;
}

/** Annualised volatility in % from a return series (sample stdev × √252). */
export function annualisedFromReturns(returns, barsPerYear = 252) {
  const xs = (returns || []).map((x) => (typeof x === 'number' ? x : num(x?.r))).filter((x) => x != null);
  if (xs.length < 2) return null;
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(Math.max(0, variance)) * Math.sqrt(barsPerYear);
}

/**
 * Pearson correlation of two return series aligned on timestamp.
 * Returns null when there are fewer than `minObs` overlapping observations or
 * either series is flat (correlation is undefined for a zero-variance leg).
 */
export function correlationOf(returnsA, returnsB, minObs = MIN_CORR_OBS) {
  const mapB = new Map((returnsB || []).map((x) => [x.t, x.r]));
  const xs = [];
  const ys = [];
  for (const x of returnsA || []) {
    const y = mapB.get(x.t);
    if (y == null) continue;
    xs.push(x.r);
    ys.push(y);
  }
  if (xs.length < minObs) return null;
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (!(vx > 0) || !(vy > 0)) return null;
  const rho = cov / Math.sqrt(vx * vy);
  return Math.max(-1, Math.min(1, rho));
}

/** Risk bucket for an annualised volatility figure (%). */
export function riskLabelFor(volatility) {
  if (volatility == null || !Number.isFinite(volatility)) return 'Unknown';
  if (volatility < 15) return 'Low';
  if (volatility < 25) return 'Moderate';
  if (volatility < 40) return 'High';
  return 'Very high';
}

/** 0-100 risk score derived from annualised volatility (60%+ maps to 100). */
export function riskScoreFor(volatility) {
  if (volatility == null || !Number.isFinite(volatility)) return null;
  return Math.round(Math.min(100, Math.max(0, (volatility / 60) * 100)));
}

/**
 * Covariance-based portfolio risk from daily returns.
 *
 * `rows`: [{ symbol, usd, series }] where `series` is `dailyReturns(q.candles)`.
 * Only rows with a long-enough return series take part; weights are normalised
 * over that covered subset (the same convention as the weighted-average path).
 *
 * Returns null when fewer than two holdings can be correlated.
 */
export function covarianceRisk(rows = [], { minObs = MIN_CORR_OBS } = {}) {
  const legs = [];
  for (const r of rows || []) {
    const usd = num(r?.usd);
    const series = Array.isArray(r?.series) ? r.series : [];
    if (usd == null || usd <= 0 || series.length < minObs) continue;
    const sigma = annualisedFromReturns(series);
    if (sigma == null || sigma <= 0) continue;
    legs.push({ symbol: r.symbol, usd, series, sigma });
  }
  if (legs.length < 2) return null;

  const total = legs.reduce((s, l) => s + l.usd, 0);
  if (!(total > 0)) return null;
  for (const l of legs) l.w = l.usd / total;

  const n = legs.length;
  const rho = Array.from({ length: n }, () => Array.from({ length: n }, () => 1));
  let complete = true;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const v = correlationOf(legs[i].series, legs[j].series, minObs);
      if (v == null) complete = false; // unknown ≠ uncorrelated: don't silently assume ρ = 0
      rho[i][j] = v;
      rho[j][i] = v;
    }
  }
  if (!complete) return null;

  // Covariance matrix in %²: σi·σj·ρij
  const cov = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const r = rho[i][j];
      return r == null ? 0 : legs[i].sigma * legs[j].sigma * r;
    })
  );

  // Portfolio variance = wᵀ Σ w
  let variance = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      variance += legs[i].w * legs[j].w * cov[i][j];
    }
  }
  const sigmaP = Math.sqrt(Math.max(0, variance));
  if (!(sigmaP > 0)) return null;

  // Marginal contributions (Euler allocation): w_i · (Σw)_i / σp — they sum to σp
  const contributions = legs.map((l, i) => {
    let row = 0;
    for (let j = 0; j < n; j += 1) row += legs[j].w * cov[i][j];
    // Euler allocation: w_i·(Σw)_i / σp²  — the shares sum to 100%
    return { symbol: l.symbol, weight: l.w * 100, vol: l.sigma, contributionPct: ((l.w * row) / (sigmaP * sigmaP)) * 100 };
  });

  const weightedVol = legs.reduce((s, l) => s + l.w * l.sigma, 0);
  const pairs = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      pairs.push({ a: legs[i].symbol, b: legs[j].symbol, rho: rho[i][j] });
    }
  }

  return {
    complete,
    symbols: legs.map((l) => l.symbol),
    values: rho,
    pairs,
    volatility: sigmaP,
    weightedVolatility: weightedVol,
    diversificationRatio: weightedVol / sigmaP,
    contributions,
  };
}

/**
 * rows: [{ symbol, usd, a, q }] where `a` is the per-symbol analysis
 * (`null`/`{insufficient:true}` when there is not enough history) and `q` is
 * the quote (used as a fallback for the 1-year return and for daily returns).
 *
 * Returns weighted risk figures, a covariance-based volatility when the candle
 * history allows it, and per-holding risk contributions.
 */
export function portfolioRisk(rows = [], { riskFreePct = RISK_FREE_PCT } = {}) {
  const usable = [];
  let totalUsd = 0;
  for (const r of rows || []) {
    const usd = num(r?.usd);
    if (usd == null || usd <= 0) continue;
    totalUsd += usd;
    usable.push({ ...r, usd });
  }

  const empty = {
    totalUsd: 0,
    coverage: 0,
    holdings: 0,
    volatility: null,
    volatilityMode: 'weighted',
    maxDrawdown: null,
    return1y: null,
    sharpe: null,
    effectiveHoldings: 0,
    diversificationRatio: null,
    correlation: null,
    riskLabel: 'Unknown',
    riskScore: null,
    contributions: [],
  };
  if (!usable.length) return empty;

  const withData = usable.filter((r) => r.a && !r.a.insufficient && num(r.a.indicators?.volatility) != null);
  const denom = withData.reduce((s, r) => s + r.usd, 0);

  let volWeighted = null;
  let maxDrawdown = null;
  let return1y = null;
  if (denom > 0) {
    let volAcc = 0;
    let ddAcc = 0;
    let retAcc = 0;
    let retW = 0;
    for (const r of withData) {
      const w = r.usd / denom;
      volAcc += w * r.a.indicators.volatility;
      const dd = num(r.a.indicators.maxDrawdown);
      if (dd != null) ddAcc += w * dd;
      const y1 = num(r.a.indicators.returns?.y1) ?? trailingReturn(r.q?.candles, 252);
      if (y1 != null) {
        retAcc += w * y1;
        retW += w;
      }
    }
    volWeighted = volAcc;
    maxDrawdown = ddAcc;
    return1y = retW > 0 ? retAcc / retW : null;
  }

  // Covariance-based figures (needs ≥2 holdings with overlapping daily history)
  const cov = covarianceRisk(
    usable.map((r) => ({ symbol: r.symbol, usd: r.usd, series: dailyReturns(r.q?.candles) }))
  );

  const volatility = cov ? cov.volatility : volWeighted;
  const volatilityMode = cov ? 'covariance' : 'weighted';

  const sharpe =
    volatility != null && volatility > 0 && return1y != null ? (return1y - riskFreePct) / volatility : null;

  // Effective number of holdings (inverse Herfindahl): 1 / Σ w²
  let hhi = 0;
  for (const r of usable) {
    const w = r.usd / totalUsd;
    hhi += w * w;
  }
  const effectiveHoldings = hhi > 0 ? 1 / hhi : 0;

  // Risk contributions: Euler allocation from the covariance matrix when it is
  // available, otherwise the USD-weighted share of each holding's own volatility.
  const contributions = cov
    ? cov.contributions.slice().sort((a, b) => b.contributionPct - a.contributionPct)
    : usable
        .map((r) => {
          const weight = (r.usd / totalUsd) * 100;
          const vol = num(r.a?.indicators?.volatility);
          const contributionPct =
            vol != null && denom > 0 && volWeighted > 0 ? ((r.usd / denom) * vol * 100) / volWeighted : 0;
          return { symbol: r.symbol, weight, vol, contributionPct };
        })
        .sort((a, b) => b.contributionPct - a.contributionPct);

  const correlation = cov
    ? {
        symbols: cov.symbols,
        values: cov.values,
        pairs: cov.pairs,
        covered: cov.symbols.length,
        minObs: MIN_CORR_OBS,
      }
    : null;

  return {
    totalUsd,
    coverage: withData.length,
    holdings: usable.length,
    volatility,
    volatilityMode,
    maxDrawdown,
    return1y,
    sharpe,
    effectiveHoldings,
    diversificationRatio: cov ? cov.diversificationRatio : null,
    correlation,
    riskLabel: riskLabelFor(volatility),
    riskScore: riskScoreFor(volatility),
    contributions,
  };
}
/**
 * Portfolio risk metrics — computed locally from each holding's own analysis.
 *
 * No external data, no API keys: volatility, max drawdown and 1-year return
 * come from the same indicators the AI engine already computes per symbol.
 *
 * The portfolio figures are *weighted averages* of the holdings' own figures
 * (correlation between holdings is not modelled — that would need a covariance
 * matrix this app does not have). They are an honest, quick risk read-out, not
 * a VaR model, and the UI says so.
 */

/** Rough long-run cash yield used for the Sharpe proxy (the user can't set it). */
export const RISK_FREE_PCT = 4.5;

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
 * rows: [{ symbol, usd, a, q }] where `a` is the per-symbol analysis
 * (`null`/`{insufficient:true}` when there is not enough history) and `q` is
 * the quote (used only as a fallback for the 1-year return).
 *
 * Returns weighted risk figures plus per-holding risk contributions.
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
    maxDrawdown: null,
    return1y: null,
    sharpe: null,
    effectiveHoldings: 0,
    riskLabel: 'Unknown',
    riskScore: null,
    contributions: [],
  };
  if (!usable.length) return empty;

  const withData = usable.filter((r) => r.a && !r.a.insufficient && num(r.a.indicators?.volatility) != null);
  const denom = withData.reduce((s, r) => s + r.usd, 0);

  let volatility = null;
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
    volatility = volAcc;
    maxDrawdown = ddAcc;
    return1y = retW > 0 ? retAcc / retW : null;
  }

  const sharpe =
    volatility != null && volatility > 0 && return1y != null ? (return1y - riskFreePct) / volatility : null;

  // Effective number of holdings (inverse Herfindahl): 1 / Σ w²
  let hhi = 0;
  for (const r of usable) {
    const w = r.usd / totalUsd;
    hhi += w * w;
  }
  const effectiveHoldings = hhi > 0 ? 1 / hhi : 0;

  const contributions = usable
    .map((r) => {
      const weight = (r.usd / totalUsd) * 100;
      const vol = num(r.a?.indicators?.volatility);
      const contributionPct =
        vol != null && denom > 0 && volatility > 0 ? ((r.usd / denom) * vol * 100) / volatility : 0;
      return { symbol: r.symbol, weight, vol, contributionPct };
    })
    .sort((a, b) => b.contributionPct - a.contributionPct);

  return {
    totalUsd,
    coverage: withData.length,
    holdings: usable.length,
    volatility,
    maxDrawdown,
    return1y,
    sharpe,
    effectiveHoldings,
    riskLabel: riskLabelFor(volatility),
    riskScore: riskScoreFor(volatility),
    contributions,
  };
}
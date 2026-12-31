/**
 * Number & currency formatting helpers (shared between browser and Node).
 *
 * Note on UK prices: Yahoo returns LSE quotes with currency "GBp" (pence),
 * e.g. BP.L = 575.70p. We display them in pence to stay true to the
 * exchange; toPounds() converts when a single-currency table is needed.
 */

const CURRENCY_SYMBOL = { USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', AUD: 'A$', CAD: 'C$' };
const CURRENCY_LOCALE = { INR: 'en-IN' };

/** True for pence quotes. Yahoo uses the mixed-case code "GBp" for LSE pence. */
export function isPence(currency) {
  const raw = String(currency || '');
  const up = raw.toUpperCase();
  return up === 'GBX' || raw === 'GBp' || raw === 'GBx';
}

export function priceDecimals(v) {
  const a = Math.abs(v);
  if (a === 0) return 2;
  if (a >= 1) return 2;
  if (a >= 0.01) return 4;
  if (a >= 0.0001) return 6;
  return 8;
}

function num(v, currency, decimals) {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const s = Number(v).toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  // trim noisy trailing zeros on very small prices (e.g. 0.00001420 -> 0.0000142)
  if (decimals >= 6) return s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return s;
}

function decimalsFor(value, currency) {
  if (isPence(currency)) return 2; // pence are quoted to 2 decimals (e.g. 575.70p)
  return priceDecimals(value);
}

/** Main price formatter. Handles pence (UK), rupee grouping (INR), tiny crypto prices. */
export function fmtPrice(value, currency = 'USD') {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const raw = String(currency || 'USD');
  const cur = raw.toUpperCase();
  const v = Number(value);
  const decimals = decimalsFor(v, raw);
  if (isPence(raw)) return `${num(v, cur, decimals)}p`;
  if (cur === 'GBP') return `£${num(v, cur, decimals)}`;
  const symbol = CURRENCY_SYMBOL[cur];
  return symbol ? `${symbol}${num(v, cur, decimals)}` : `${num(v, cur, decimals)} ${cur}`;
}

/** Signed absolute change: +2.40 / −12.50p / +₹37.95 */
export function fmtChange(value, currency = 'USD') {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const v = Number(value);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  const abs = Math.abs(v);
  const raw = String(currency || 'USD');
  const cur = raw.toUpperCase();
  const decimals = decimalsFor(abs, raw);
  const n = num(abs, cur, decimals);
  if (isPence(raw)) return `${sign}${n}p`;
  const symbol = CURRENCY_SYMBOL[cur];
  return symbol ? `${sign}${symbol}${n}` : `${sign}${n} ${cur}`.trim();
}

/** Signed percentage: +1.23% / −0.45% */
export function fmtPct(value, digits = 2) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const v = Number(value);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(digits)}%`;
}

/** Compact large numbers: 1.23T / 4.56B / 7.89M / 1.02K */
export function fmtCompact(value, prefix = '', digits = 2) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const v = Math.abs(Number(value));
  const sign = Number(value) < 0 ? '−' : '';
  let unit = '';
  let scaled = v;
  if (v >= 1e12) { unit = 'T'; scaled = v / 1e12; }
  else if (v >= 1e9) { unit = 'B'; scaled = v / 1e9; }
  else if (v >= 1e6) { unit = 'M'; scaled = v / 1e6; }
  else if (v >= 1e3) { unit = 'K'; scaled = v / 1e3; }
  const fixed = scaled >= 100 ? scaled.toFixed(1) : scaled.toFixed(digits);
  return `${sign}${prefix}${fixed}${unit}`;
}

export function fmtVolume(v) {
  return v == null ? '—' : fmtCompact(v, '', 2);
}

export function fmtDate(ts, timeZone = 'UTC') {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone });
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return `${date} · ${time} UTC`;
}

/** "2 min ago" style label. */
export function fmtRelative(ts) {
  if (!ts) return '—';
  const diff = Date.now() - ts;
  const s = Math.round(diff / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Normalise a Yahoo meta currency (GBp -> GBP) for aggregation. */
export function normCurrency(cur) {
  const c = String(cur || 'USD').toUpperCase();
  if (isPence(cur) || c === 'GBP') return 'GBP';
  if (c === 'ILA') return 'ILS';
  return c;
}

/** Convert a LSE pence price to pounds (for single-currency tables). */
export function toPounds(price, currency) {
  return isPence(currency) ? Number(price) / 100 : Number(price);
}

/**
 * Round a traded price without collapsing sub-cent coins to zero.
 *
 * Values >= $1 round to 4 decimals (same as before); smaller values keep
 * 4-5 significant digits (enough to render PEPE at $0.00001234 as
 * $0.00001234 instead of rounding it to 0). This must be used everywhere a
 * price/OHLC value is rounded: a zero price breaks `price > 0` checks, the
 * AI engine and the UI.
 */
export function roundPrice(v) {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const abs = Math.abs(n);
  if (abs === 0 || abs >= 1) return Math.round(n * 1e4) / 1e4;
  const decimals = Math.min(12, Math.ceil(-Math.log10(abs)) + 4);
  return Number(n.toFixed(decimals));
}

export function clamp(v, lo, hi) {
  // NaN must never leak into the UI: fall back to the midpoint of the range.
  if (Number.isNaN(v)) return (lo + hi) / 2;
  if (v === Infinity) return hi;
  if (v === -Infinity) return lo;
  return Math.min(hi, Math.max(lo, v));
}

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}
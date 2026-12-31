/**
 * StockPilot AI — price alerts (pure logic, no DOM, no network).
 *
 * Alerts live in the browser (localStorage) and are evaluated client-side
 * whenever a quote refreshes: no server, no keys, no accounts. Triggered
 * alerts are also written to a small local history, and the app can suggest
 * sensible alert levels from each symbol's own 52-week range, pivots and
 * support/resistance.
 */
import { roundPrice } from '../../shared/format.js';

export const ALERT_LS_KEY = 'sp_ai_alerts_v1';
export const ALERT_HISTORY_LS_KEY = 'sp_ai_alert_history_v1';
/** How many triggered alerts the local history keeps. */
export const HISTORY_LIMIT = 60;

export function createAlert({ symbol, direction = 'above', price, note = '' } = {}) {
  const s = String(symbol || '').trim().toUpperCase();
  const p = Number(price);
  const dir = direction === 'below' ? 'below' : 'above';
  if (!s) throw new Error('A symbol is required');
  if (!Number.isFinite(p) || p <= 0) throw new Error('A valid target price is required');
  return {
    id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: s,
    direction: dir,
    price: p,
    note: String(note || '').slice(0, 140),
    createdAt: Date.now(),
    triggeredAt: null,
  };
}

/** Has the alert's condition been met by this price? */
export function alertMet(alert, price) {
  if (price == null || !Number.isFinite(Number(price))) return false;
  return alert.direction === 'above' ? Number(price) >= Number(alert.price) : Number(price) <= Number(alert.price);
}

/**
 * Evaluate one quote against all alerts.
 * Returns { triggered: [...], updated: [...] } — `updated` is the same array
 * reference when nothing changed (cheap for React-less render loops).
 */
export function evaluateAlerts(alerts, quote) {
  const triggered = [];
  let changed = false;
  const symbol = String(quote?.symbol || '').toUpperCase();
  const updated = (alerts || []).map((alert) => {
    if (!alert || alert.triggeredAt) return alert;
    if (String(alert.symbol).toUpperCase() !== symbol) return alert;
    if (!alertMet(alert, quote.price)) return alert;
    changed = true;
    const next = { ...alert, triggeredAt: Date.now() };
    triggered.push(next);
    return next;
  });
  return { triggered, updated: changed ? updated : alerts };
}

/** Alerts that are still armed. */
export function activeAlerts(alerts) {
  return (alerts || []).filter((a) => a && !a.triggeredAt);
}

/** How far (%) the current price is from the alert target. Negative = target below price. */
export function distanceToTrigger(alert, price) {
  if (!alert || price == null || !Number.isFinite(Number(price)) || !price) return null;
  return ((Number(alert.price) - Number(price)) / Number(price)) * 100;
}

/** Human-readable condition: "above 1,250.00". */
export function describeAlert(alert) {
  if (!alert) return '';
  const price = Number(alert.price);
  const pretty = price >= 1 ? price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : price.toPrecision(4);
  return `${alert.direction} ${pretty}`;
}

/** Count of active alerts for tab badges. */
export function activeCount(alerts) {
  return activeAlerts(alerts).length;
}

/** Import sanitising (used when restoring a backup file). */
export function sanitizeAlerts(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw.symbol !== 'string') continue;
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      id: typeof raw.id === 'string' ? raw.id : `a_${Math.random().toString(36).slice(2, 10)}`,
      symbol: raw.symbol.trim().toUpperCase(),
      direction: raw.direction === 'below' ? 'below' : 'above',
      price,
      note: String(raw.note || '').slice(0, 140),
      createdAt: Number(raw.createdAt) || Date.now(),
      triggeredAt: Number(raw.triggeredAt) || null,
    });
  }
  return out;
}
/* ------------------------------------------------------------------ */
/* Suggested alert levels                                              */
/* ------------------------------------------------------------------ */

/**
 * Sensible alert levels for a symbol, from its own quote + analysis.
 * Returns [{ direction, price, reason }] sorted by distance from the current
 * price, deduplicated, at most `max` of them. Only levels on the correct side
 * of the current price are offered (an "above" alert must be above the price).
 */
export function suggestLevels(quote, analysis, { pct = 5, max = 4 } = {}) {
  const price = Number(quote?.price);
  if (!Number.isFinite(price) || price <= 0) return [];

  const levels = [];
  const add = (direction, rawPrice, reason) => {
    const p = Number(rawPrice);
    if (!Number.isFinite(p) || p <= 0) return;
    const onCorrectSide = direction === 'above' ? p > price * 1.001 : p < price * 0.999;
    if (!onCorrectSide) return;
    levels.push({ direction, price: roundPrice(p), reason });
  };

  add('above', quote?.week52High ?? analysis?.levels?.week52High, '52-week high');
  add('below', quote?.week52Low ?? analysis?.levels?.week52Low, '52-week low');

  const pivots = analysis?.levels?.pivots;
  if (pivots) {
    add('above', pivots.r1, 'pivot R1');
    add('below', pivots.s1, 'pivot S1');
  }
  for (const r of analysis?.levels?.resistance || []) add('above', r, 'resistance');
  for (const s of analysis?.levels?.support || []) add('below', s, 'support');

  add('above', price * (1 + pct / 100), `+${pct}% from here`);
  add('below', price * (1 - pct / 100), `−${pct}% from here`);

  // Named levels (52-week, pivots, support/resistance) beat the generic ±pct
  // ones at equal distance.
  const rank = (l) => Math.abs(l.price - price) + (l.reason.includes('from here') ? price * 0.03 : 0);
  const out = [];
  const sorted = levels.slice().sort((a, b) => rank(a) - rank(b));
  for (const level of sorted) {
    if (out.length >= max) break;
    const dup = out.find(
      (o) => o.direction === level.direction && Math.abs(o.price - level.price) / level.price < 0.0025
    );
    if (!dup) out.push(level);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Triggered-alert history                                             */
/* ------------------------------------------------------------------ */

/** Sanitise a history list read from localStorage or a backup file. */
export function sanitizeHistory(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw.symbol !== 'string') continue;
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : `h_${Math.random().toString(36).slice(2, 10)}`,
      symbol: raw.symbol.trim().toUpperCase(),
      direction: raw.direction === 'below' ? 'below' : 'above',
      price,
      hitPrice: Number.isFinite(Number(raw.hitPrice)) ? Number(raw.hitPrice) : null,
      triggeredAt: Number(raw.triggeredAt) || Date.now(),
    });
  }
  return out.sort((a, b) => b.triggeredAt - a.triggeredAt).slice(0, HISTORY_LIMIT);
}

/**
 * Prepend triggered alerts to the history (newest first, deduped by alert id,
 * capped at HISTORY_LIMIT). Returns the same array reference when nothing
 * changed.
 */
export function recordTriggers(history, entries = []) {
  const list = Array.isArray(history) ? history : [];
  const incoming = (Array.isArray(entries) ? entries : [entries]).filter(
    (e) => e && typeof e.symbol === 'string' && Number(e.price) > 0
  );
  if (!incoming.length) return list;
  const fresh = incoming.map((e) => ({
    id: e.id || `h_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: e.symbol,
    direction: e.direction,
    price: Number(e.price),
    hitPrice: e.hitPrice,
    triggeredAt: e.triggeredAt,
  }));
  const ids = new Set(fresh.map((e) => e.id));
  // an alert can only fire once per id — re-recording replaces the old row
  return sanitizeHistory([...fresh, ...list.filter((e) => e && !ids.has(e.id))]);
}

/** Empty history (used by the "Clear history" button). */
export function clearHistory() {
  return [];
}

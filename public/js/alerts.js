/**
 * StockPilot AI — price alerts (pure logic, no DOM, no network).
 *
 * Alerts live in the browser (localStorage) and are evaluated client-side
 * whenever a quote refreshes: no server, no keys, no accounts.
 */

export const ALERT_LS_KEY = 'sp_ai_alerts_v1';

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
/**
 * StockPilot AI — backup export / import (pure functions).
 * Watchlist + portfolio + cash + alerts in one JSON document.
 */

export const BACKUP_VERSION = 1;
export const BACKUP_APP_ID = 'stockpilot-ai';

/** Serialise the user's local data to a pretty JSON string. */
export function serializeBackup({ watchlist = [], portfolio = [], cash = 0, alerts = [], history = [] } = {}) {
  return JSON.stringify(
    {
      app: BACKUP_APP_ID,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      watchlist: [...watchlist],
      portfolio: portfolio.map((h) => ({ ...h })),
      cash: Number(cash) || 0,
      alerts: alerts.map((a) => ({ ...a })),
      history: history.map((h) => ({ ...h })),
    },
    null,
    2,
  );
}

/**
 * Parse + validate a backup document. Throws a friendly Error when the file
 * is not a StockPilot backup; silently drops malformed rows.
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(String(text));
  } catch {
    throw new Error('That file is not valid JSON');
  }
  if (!data || typeof data !== 'object' || data.app !== BACKUP_APP_ID) {
    throw new Error('That is not a StockPilot AI backup file');
  }

  const watchlist = Array.isArray(data.watchlist)
    ? [...new Set(data.watchlist.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().toUpperCase()))]
    : [];

  const portfolio = Array.isArray(data.portfolio)
    ? data.portfolio
        .filter((h) => h && typeof h.symbol === 'string' && Number(h.qty) > 0 && Number(h.avgCost) > 0)
        .map((h) => ({
          id: typeof h.id === 'string' ? h.id : `h_${Math.random().toString(36).slice(2, 10)}`,
          symbol: h.symbol.trim().toUpperCase(),
          qty: Number(h.qty),
          avgCost: Number(h.avgCost),
          addedAt: Number(h.addedAt) || Date.now(),
        }))
    : [];

  const alerts = Array.isArray(data.alerts)
    ? data.alerts
        .filter((a) => a && typeof a.symbol === 'string' && Number(a.price) > 0)
        .map((a) => ({
          id: typeof a.id === 'string' ? a.id : `a_${Math.random().toString(36).slice(2, 10)}`,
          symbol: a.symbol.trim().toUpperCase(),
          direction: a.direction === 'below' ? 'below' : 'above',
          price: Number(a.price),
          note: String(a.note || '').slice(0, 140),
          createdAt: Number(a.createdAt) || Date.now(),
          triggeredAt: Number(a.triggeredAt) || null,
        }))
    : [];

  const history = Array.isArray(data.history)
    ? data.history
        .filter((h) => h && typeof h.symbol === 'string' && Number(h.price) > 0)
        .slice(0, 60)
        .map((h) => ({
          id: typeof h.id === 'string' ? h.id : `h_${Math.random().toString(36).slice(2, 10)}`,
          symbol: h.symbol.trim().toUpperCase(),
          direction: h.direction === 'below' ? 'below' : 'above',
          price: Number(h.price),
          hitPrice: Number.isFinite(Number(h.hitPrice)) ? Number(h.hitPrice) : null,
          triggeredAt: Number(h.triggeredAt) || Date.now(),
        }))
    : [];

  return { watchlist, portfolio, alerts, history, cash: Math.max(0, Number(data.cash) || 0) };
}

/** Filename suggestion for the exported file. */
export function backupFilename(date = new Date()) {
  const iso = date.toISOString().slice(0, 10);
  return `stockpilot-backup-${iso}.json`;
}
/**
 * StockPilot AI — CSV export helpers (pure, no DOM).
 *
 * RFC-4180 style quoting plus a spreadsheet formula-injection guard: any
 * text cell starting with = + - @ is prefixed with an apostrophe (numbers are
 * left alone so negative values stay numeric).
 */

import { toUsd, marketOfSymbol } from './views.js';

const round = (value, digits = 4) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
};

/** Escape one cell. */
export function csvCell(value) {
  if (value == null) return '';
  const text = String(value);
  const isNumeric = value === '' || text.trim() === '' ? false : Number.isFinite(Number(value));
  if (typeof value === 'string' && !isNumeric && /^[=+\-@\t\r]/.test(value)) {
    return `"'${value.replace(/"/g, '""')}"`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build a CSV document from a header row and array rows. CRLF line endings. */
export function toCsv(header, rows) {
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows || []) lines.push(row.map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** One row per holding + a TOTAL row, values in local currency and USD. */
export function portfolioCsv(holdings, { quotes = new Map(), analyses = new Map(), fx = {} } = {}) {
  const header = [
    'Symbol', 'Name', 'Qty', 'Avg cost', 'Currency', 'Price',
    'Value (local)', 'Cost (local)', 'P&L (local)', 'P&L %',
    'Value (USD)', 'Cost (USD)', 'P&L (USD)', 'AI score', 'Signal', 'Weight %',
  ];
  const prepared = (holdings || []).map((h) => {
    const q = quotes.get(h.symbol);
    const a = analyses.get(h.symbol);
    const price = q?.price ?? h.avgCost;
    const currency = q?.currency || h.currency || 'USD';
    const value = price * h.qty;
    const cost = h.avgCost * h.qty;
    const pnl = value - cost;
    const pnlPct = cost ? (pnl / cost) * 100 : null;
    const usd = toUsd(value, currency, fx);
    const costUsd = toUsd(cost, currency, fx);
    return { h, q, a, price, currency, value, cost, pnl, pnlPct, usd, costUsd };
  });
  const totalUsd = prepared.reduce((s, r) => s + r.usd, 0);

  const rows = prepared.map((r) => [
    r.h.symbol,
    r.q?.name || '',
    r.h.qty,
    round(r.h.avgCost),
    r.currency,
    round(r.price),
    round(r.value),
    round(r.cost),
    round(r.pnl),
    r.pnlPct != null ? round(r.pnlPct, 2) : '',
    round(r.usd),
    round(r.costUsd),
    round(r.usd - r.costUsd),
    r.a && !r.a.insufficient ? r.a.score : '',
    r.a && !r.a.insufficient ? r.a.signal : '',
    totalUsd > 0 ? round((r.usd / totalUsd) * 100, 2) : '',
  ]);

  const totalCostUsd = prepared.reduce((s, r) => s + r.costUsd, 0);
  rows.push(['TOTAL', '', '', '', '', '', '', '', '', '', round(totalUsd), round(totalCostUsd), round(totalUsd - totalCostUsd), '', '', prepared.length ? 100 : '']);

  return toCsv(header, rows);
}

/** One row per watchlist symbol with quote + AI columns. */
export function watchlistCsv(symbols, { quotes = new Map(), analyses = new Map() } = {}) {
  const header = ['Symbol', 'Name', 'Market', 'Price', 'Currency', 'Change %', 'AI score', 'Signal'];
  const rows = (symbols || []).map((symbol) => {
    const q = quotes.get(symbol);
    const a = analyses.get(symbol);
    return [
      symbol,
      q?.name || '',
      marketOfSymbol(symbol),
      q?.price != null ? round(q.price) : '',
      q?.currency || '',
      q?.changePct != null ? round(q.changePct, 2) : '',
      a && !a.insufficient ? a.score : '',
      a && !a.insufficient ? a.signal : '',
    ];
  });
  return toCsv(header, rows);
}

/** Filename suggestion, e.g. stockpilot-portfolio-2026-12-31.csv */
export function csvFilename(kind = 'data', date = new Date()) {
  const safe = String(kind).replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'data';
  return `stockpilot-${safe}-${date.toISOString().slice(0, 10)}.csv`;
}
import test from 'node:test';
import assert from 'node:assert/strict';

import { csvCell, toCsv, portfolioCsv, watchlistCsv, csvFilename } from '../public/js/csv.js';

/* ------------------------------------------------------------------ */
/* csvCell + toCsv                                                     */
/* ------------------------------------------------------------------ */

test('csvCell quotes commas/quotes and guards against formula injection', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  // formula injection: text starting with = + - @ gets an apostrophe prefix
  assert.equal(csvCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
  assert.equal(csvCell('+cmd'), '"\'+cmd"');
  assert.equal(csvCell('@evil'), '"\'@evil"');
  assert.equal(csvCell('-cmd'), '"\'-cmd"');
  // but real negative numbers stay numeric
  assert.equal(csvCell(-5.25), '-5.25');
  assert.equal(csvCell('-5.25'), '-5.25');
  assert.equal(csvCell(12.5), '12.5');
  assert.equal(csvCell('plain'), 'plain');
});

test('toCsv writes a CRLF-terminated document', () => {
  const csv = toCsv(['a', 'b'], [[1, 'x,y'], [2, null]]);
  assert.equal(csv, 'a,b\r\n1,"x,y"\r\n2,\r\n');
  assert.equal(toCsv(['only'], []), 'only\r\n');
});

/* ------------------------------------------------------------------ */
/* portfolioCsv                                                        */
/* ------------------------------------------------------------------ */

const QUOTES = new Map([
  ['AAPL', { symbol: 'AAPL', price: 350, currency: 'USD', name: 'Apple Inc.' }],
  ['RELIANCE.NS', { symbol: 'RELIANCE.NS', price: 1200, currency: 'INR', name: 'Reliance Industries' }],
]);
const ANALYSES = new Map([['AAPL', { score: 71, signal: 'Buy', insufficient: false }]]);

test('portfolioCsv: rows, USD conversion, weights and a TOTAL row', () => {
  const holdings = [
    { symbol: 'AAPL', qty: 2, avgCost: 300 },
    { symbol: 'RELIANCE.NS', qty: 5, avgCost: 1000 },
  ];
  const csv = portfolioCsv(holdings, { quotes: QUOTES, analyses: ANALYSES, fx: { 'USDINR=X': 80 } });
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4, 'header + 2 holdings + TOTAL');
  assert.equal(lines[0], 'Symbol,Name,Qty,Avg cost,Currency,Price,Value (local),Cost (local),P&L (local),P&L %,Value (USD),Cost (USD),P&L (USD),AI score,Signal,Weight %');

  const aapl = lines[1].split(',');
  assert.equal(aapl[0], 'AAPL');
  assert.equal(aapl[2], '2');
  assert.equal(aapl[5], '350');
  assert.equal(aapl[6], '700'); // value local
  assert.equal(aapl[7], '600'); // cost local
  assert.equal(aapl[8], '100'); // pnl local
  assert.equal(aapl[9], '16.67'); // pnl %
  assert.equal(aapl[10], '700'); // value USD
  assert.equal(aapl[11], '600');
  assert.equal(aapl[12], '100');
  assert.equal(aapl[13], '71'); // AI score
  assert.equal(aapl[14], 'Buy'); // signal
  assert.equal(aapl[15], '90.32'); // weight: 700 / 775

  const reliance = lines[2].split(',');
  assert.equal(reliance[0], 'RELIANCE.NS');
  assert.equal(reliance[4], 'INR');
  assert.equal(reliance[6], '6000'); // 5 * 1200
  assert.equal(reliance[9], '20'); // pnl %
  assert.equal(reliance[10], '75'); // 6000 / 80
  assert.equal(reliance[11], '62.5');
  assert.equal(reliance[12], '12.5');
  assert.equal(reliance[13], ''); // no analysis
  assert.equal(reliance[15], '9.68');

  const total = lines[3].split(',');
  assert.equal(total[0], 'TOTAL');
  assert.equal(total[10], '775');
  assert.equal(total[11], '662.5');
  assert.equal(total[12], '112.5');
  assert.equal(total[15], '100');
});

test('portfolioCsv: falls back to avgCost when no quote is available', () => {
  const csv = portfolioCsv([{ symbol: 'NOPE.NS', qty: 3, avgCost: 100 }], { quotes: new Map(), analyses: new Map(), fx: {} });
  const row = csv.trim().split('\r\n')[1].split(',');
  assert.equal(row[0], 'NOPE.NS');
  assert.equal(row[5], '100', 'price falls back to avgCost');
  assert.equal(row[6], '300');
  assert.equal(row[8], '0', 'no P&L without a quote');
});

test('portfolioCsv: empty portfolio still returns a header + TOTAL row', () => {
  const lines = portfolioCsv([], {}).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].startsWith('TOTAL'));
});

/* ------------------------------------------------------------------ */
/* watchlistCsv                                                        */
/* ------------------------------------------------------------------ */

test('watchlistCsv: one row per symbol with market + quote + AI columns', () => {
  const quotes = new Map([
    ['AAPL', { symbol: 'AAPL', price: 350, currency: 'USD', name: 'Apple Inc.', changePct: 1.25 }],
    ['^NSEI', { symbol: '^NSEI', price: 25117, currency: 'INR', name: 'Nifty 50', changePct: -0.4 }],
  ]);
  const analyses = new Map([['AAPL', { score: 71, signal: 'Buy', insufficient: false }]]);
  const csv = watchlistCsv(['AAPL', '^NSEI', 'MISSING'], { quotes, analyses });
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.equal(lines[0], 'Symbol,Name,Market,Price,Currency,Change %,AI score,Signal');

  const aapl = lines[1].split(',');
  assert.equal(aapl[0], 'AAPL');
  assert.equal(aapl[2], 'us');
  assert.equal(aapl[3], '350');
  assert.equal(aapl[4], 'USD');
  assert.equal(aapl[5], '1.25');
  assert.equal(aapl[6], '71');

  const nifty = lines[2].split(',');
  assert.equal(nifty[0], '^NSEI');
  assert.equal(nifty[2], 'india');
  assert.equal(nifty[5], '-0.4');

  const missing = lines[3].split(',');
  assert.equal(missing[0], 'MISSING');
  assert.equal(missing[3], '');
  assert.equal(missing[5], '');
  assert.equal(missing[6], '');
});

test('watchlistCsv: empty list is just a header', () => {
  assert.equal(watchlistCsv([], {}).trim(), 'Symbol,Name,Market,Price,Currency,Change %,AI score,Signal');
});

test('csvFilename produces dated, sanitised names', () => {
  assert.equal(csvFilename('portfolio', new Date('2026-12-31T10:00:00Z')), 'stockpilot-portfolio-2026-12-31.csv');
  assert.equal(csvFilename('watchlist', new Date('2026-12-31T10:00:00Z')), 'stockpilot-watchlist-2026-12-31.csv');
  assert.equal(csvFilename('../../etc/passwd', new Date('2026-12-31T10:00:00Z')), 'stockpilot-etcpasswd-2026-12-31.csv');
  assert.equal(csvFilename('', new Date('2026-12-31T10:00:00Z')), 'stockpilot-data-2026-12-31.csv');
});

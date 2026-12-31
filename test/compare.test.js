/**
 * Watchlist comparison table — pure logic tests.
 *
 * `compareRows()` turns [{ symbol, quote, analysis }] into table rows plus the
 * best symbol per column. Everything here runs on demo quotes + the real AI
 * engine, so the numbers are realistic rather than hand-waved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { compareRows, comparableCount } from '../public/js/compare.js';
import { demoQuote } from '../lib/demo.js';
import { analyze } from '../public/js/ai-engine.js';

function item(symbol) {
  const quote = demoQuote(symbol, { range: '1y' });
  return { symbol, quote, analysis: analyze(quote) };
}

function bare(symbol, price = 100, currency = 'USD') {
  return { symbol, quote: { symbol, price, currency, name: `${symbol} Inc` } };
}

test('compareRows: sorts by AI score and flags the best value in each column', () => {
  const items = ['AAPL', 'RELIANCE.NS', 'BTC-USD'].map(item);
  const { rows, best } = compareRows(items);

  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.hasData), 'all demo symbols have analyses');
  // sorted by score, highest first
  const scores = rows.map((r) => r.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  // best.score is the row with the highest score
  assert.equal(best.score, rows[0].symbol);
  assert.equal(rows[0].score, Math.max(...scores));
  // best.volatility is the lowest volatility, best.return1y the highest return
  const vols = rows.map((r) => r.volatility);
  assert.equal(rows.find((r) => r.symbol === best.volatility).volatility, Math.min(...vols));
  const rets = rows.map((r) => r.return1y);
  assert.equal(rows.find((r) => r.symbol === best.return1y).return1y, Math.max(...rets));
  const rsis = rows.map((r) => r.rsi);
  assert.equal(rows.find((r) => r.symbol === best.rsi).rsi, Math.max(...rsis));
  // every row carries the columns the table renders
  for (const r of rows) {
    assert.ok(r.price > 0 && r.currency);
    assert.ok(r.signal && r.tone);
    assert.ok(Number.isFinite(r.volatility) && Number.isFinite(r.rsi));
    assert.ok(Number.isFinite(r.rangePos52));
    assert.ok(r.rangePos52 >= 0 && r.rangePos52 <= 100, `range position ${r.rangePos52}`);
  }
  assert.ok(!JSON.stringify({ rows, best }).includes('NaN'), 'no NaN leaks');
});

test('compareRows: symbols without an analysis are listed last and never win a column', () => {
  const { rows, best } = compareRows([bare('NOPE', 10), item('AAPL'), bare('ALSO_NOPE', 20)]);
  assert.deepEqual(rows.map((r) => r.symbol), ['AAPL', 'ALSO_NOPE', 'NOPE'], 'analysed first, then alphabetical');
  const nope = rows.find((r) => r.symbol === 'NOPE');
  assert.equal(nope.hasData, false);
  assert.equal(nope.score, null);
  assert.equal(nope.signal, null);
  assert.equal(nope.volatility, null);
  assert.equal(best.score, 'AAPL');
  assert.equal(best.volatility, 'AAPL');
  assert.equal(best.return1y, 'AAPL');
  assert.equal(best.rsi, 'AAPL');
  // ties on the same column keep the first (highest-ranked) symbol
  const tied = compareRows([item('AAPL'), item('AAPL')]);
  assert.equal(tied.best.score, 'AAPL');
  assert.equal(tied.rows.length, 2);
});

test('compareRows: empty / junk input returns an honest empty result', () => {
  for (const input of [[], null, undefined, 'nope']) {
    const { rows, best } = compareRows(input);
    assert.deepEqual(rows, []);
    assert.deepEqual(best, { score: null, volatility: null, return1y: null, rsi: null });
  }
  // rows with no symbol are dropped, not rendered as blanks
  const junk = compareRows([{ symbol: '' }, { symbol: null }, null, bare('AAPL')]);
  assert.deepEqual(junk.rows.map((r) => r.symbol), ['AAPL']);
  assert.equal(junk.rows[0].price, 100);
  assert.equal(junk.rows[0].currency, 'USD');
  // an insufficient analysis is treated as "no data"
  const insuf = compareRows([{ symbol: 'NEW', quote: { symbol: 'NEW', price: 5, currency: 'USD' }, analysis: { insufficient: true } }]);
  assert.equal(insuf.rows[0].hasData, false);
  assert.equal(insuf.rows[0].score, null);
});

test('comparableCount: only rows with an analysis count', () => {
  assert.equal(comparableCount(compareRows([]).rows), 0);
  assert.equal(comparableCount(compareRows([bare('A'), bare('B')]).rows), 0, 'quotes alone are not comparable');
  assert.equal(comparableCount(compareRows([bare('A'), item('AAPL')]).rows), 1);
  assert.equal(comparableCount(compareRows([item('AAPL'), item('MSFT')]).rows), 2);
  assert.equal(comparableCount(null), 0);
});
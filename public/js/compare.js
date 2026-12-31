/**
 * StockPilot AI — side-by-side comparison of watchlist / portfolio symbols.
 *
 * Pure: takes [{ symbol, quote, analysis }] and returns the rows for the
 * comparison table plus which symbol is best in each sortable column. No
 * network, no DOM, no keys.
 */

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Build comparison rows.
 *
 * @param {Array<{symbol: string, quote?: object, analysis?: object}>} items
 * @returns {{ rows: Array<object>, best: {score: ?string, volatility: ?string, return1y: ?string, rsi: ?string} }}
 *   `rows` are sorted by AI score (highest first), symbols without a usable
 *   analysis last; `best` holds the symbol with the highest score, the lowest
 *   volatility, the highest 1-year return and the highest RSI (null when no row
 *   has that metric).
 */
export function compareRows(items = []) {
  const rows = (Array.isArray(items) ? items : [])
    .map((item) => {
      const symbol = String(item?.symbol || '').toUpperCase();
      const quote = item?.quote || null;
      const a = item?.analysis && !item.analysis.insufficient ? item.analysis : null;
      const ind = a?.indicators || null;
      const price = num(quote?.price);
      const score = num(a?.score);
      const volatility = num(ind?.volatility);
      const return1y = num(ind?.returns?.y1);
      const drawdown = num(ind?.maxDrawdown);
      const rsi = num(ind?.rsi);
      const rangePos52 = num(ind?.rangePos52);
      const fromHigh52 = num(ind?.fromHigh52);
      return {
        symbol,
        name: String(quote?.name || symbol),
        price,
        currency: quote?.currency || null,
        score,
        signal: score != null ? a?.signal || null : null,
        tone: score != null ? a?.tone || null : null,
        confidence: num(a?.confidence),
        volatility,
        return1y,
        drawdown,
        rsi,
        rangePos52,
        fromHigh52,
        hasData: score != null,
      };
    })
    .filter((r) => r.symbol);

  rows.sort((a, b) => {
    if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
    if (a.score !== b.score) return (b.score ?? -Infinity) - (a.score ?? -Infinity);
    return a.symbol.localeCompare(b.symbol);
  });

  // best-in-column: highest score / return / RSI, lowest volatility
  const best = { score: null, volatility: null, return1y: null, rsi: null };
  const bestValue = { score: -Infinity, volatility: Infinity, return1y: -Infinity, rsi: -Infinity };
  for (const r of rows) {
    if (r.score != null && r.score > bestValue.score) {
      bestValue.score = r.score;
      best.score = r.symbol;
    }
    if (r.volatility != null && r.volatility < bestValue.volatility) {
      bestValue.volatility = r.volatility;
      best.volatility = r.symbol;
    }
    if (r.return1y != null && r.return1y > bestValue.return1y) {
      bestValue.return1y = r.return1y;
      best.return1y = r.symbol;
    }
    if (r.rsi != null && r.rsi > bestValue.rsi) {
      bestValue.rsi = r.rsi;
      best.rsi = r.symbol;
    }
  }

  return { rows, best };
}

/** How many rows have enough data to compare (used to decide whether to render). */
export function comparableCount(rows) {
  return (rows || []).filter((r) => r && r.hasData).length;
}
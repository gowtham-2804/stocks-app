/**
 * Yahoo Finance public chart + search endpoints — keyless.
 * Parsed identically on the server (Node fetch) and in the browser
 * (through a CORS-friendly proxy), so the data layer is shared.
 *
 * Docs (unofficial, keyless):
 *   chart : https://query1.finance.yahoo.com/v8/finance/chart/{SYMBOL}?range=1y&interval=1d
 *   search: https://query1.finance.yahoo.com/v1/finance/search?q=...&quotesCount=..&newsCount=0
 */

export const YAHOO_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

export const RANGES = ['1mo', '3mo', '6mo', '1y', '2y', '5y'];
export const RANGE_DAYS = { '1mo': 31, '3mo': 92, '6mo': 183, '1y': 366, '2y': 732, '5y': 1826 };

/** Daily candles for <=2y, weekly for 5y (keeps payloads small). */
export function intervalForRange(range) {
  return range === '5y' ? '1wk' : '1d';
}

export function buildYahooChartUrl(symbol, { range = '1y', interval, host } = {}) {
  const h = host || YAHOO_HOSTS[0];
  const s = encodeURIComponent(String(symbol).trim());
  const i = interval || intervalForRange(range);
  return `${h}/v8/finance/chart/${s}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(i)}&includePrePost=false&events=div%7Csplit`;
}

export function buildYahooSearchUrl(query, { quotesCount = 12, host } = {}) {
  const h = host || YAHOO_HOSTS[0];
  return `${h}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=${quotesCount}&newsCount=0&enableFuzzyQuery=false&quotesQueryId=tss_match_phrase_query`;
}

/** News headlines matched to a query (same keyless search endpoint, newsCount > 0). */
export function buildYahooNewsUrl(query, { newsCount = 8, host } = {}) {
  const h = host || YAHOO_HOSTS[0];
  return `${h}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=1&newsCount=${newsCount}&enableFuzzyQuery=false&quotesQueryId=tss_match_phrase_query`;
}

/** Parse the `news` array of a Yahoo search response. */
export function parseYahooNews(json, limit = 8) {
  const news = Array.isArray(json?.news) ? json.news : [];
  return news
    .filter((n) => n && n.title)
    .slice(0, limit)
    .map((n) => {
      const resolutions = n.thumbnail?.resolutions || [];
      const thumb =
        resolutions.find((r) => r.tag === '140x140')?.url ||
        resolutions.find((r) => r.tag === 'original')?.url ||
        resolutions[0]?.url ||
        null;
      return {
        title: String(n.title),
        publisher: n.publisher || 'Yahoo Finance',
        link: typeof n.link === 'string' ? n.link : null,
        publishedAt: n.providerPublishTime ? n.providerPublishTime * 1000 : null,
        type: n.type || 'STORY',
        thumbnail: thumb,
        relatedTickers: Array.isArray(n.relatedTickers) ? n.relatedTickers.slice(0, 8) : [],
      };
    });
}

function roundTo(v, decimals = 4) {
  if (v == null || Number.isNaN(v)) return null;
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

/**
 * Parse a Yahoo chart response into our normalised shape:
 * { symbol, name, currency, exchange, price, change, changePct, prevClose,
 *   dayHigh, dayLow, week52High, week52Low, volume, marketTime, candles:[{t,o,h,l,c,v}], range, interval }
 */
export function parseYahooChart(json, fallbackSymbol = '') {
  const result = json?.chart?.result?.[0];
  if (!result) {
    const err = json?.chart?.error;
    const e = new Error(err ? `Yahoo: ${err.description || err.code || 'unknown error'}` : 'Yahoo: empty response');
    e.status = 404;
    throw e;
  }
  const meta = result.meta || {};
  const ts = result.timestamp || [];
  const q = (result.indicators?.quote || [{}])[0] || {};

  const candles = [];
  for (let i = 0; i < ts.length; i += 1) {
    const c = q.close?.[i];
    if (c == null || Number.isNaN(c)) continue;
    candles.push({
      t: ts[i] * 1000,
      o: roundTo(q.open?.[i] ?? c),
      h: roundTo(q.high?.[i] ?? c),
      l: roundTo(q.low?.[i] ?? c),
      c: roundTo(c),
      v: Math.round(q.volume?.[i] ?? 0),
    });
  }
  if (!candles.length) {
    const e = new Error(`No price data for ${meta.symbol || fallbackSymbol}`);
    e.status = 404;
    throw e;
  }

  const price = meta.regularMarketPrice ?? candles[candles.length - 1].c;
  // Previous close: prefer the live meta change when available, else the
  // previous candle's close (works across the full day range).
  let prevClose = null;
  if (meta.regularMarketPrice != null && meta.regularMarketChange != null) {
    prevClose = meta.regularMarketPrice - meta.regularMarketChange;
  } else if (candles.length >= 2) {
    prevClose = candles[candles.length - 2].c;
  } else if (meta.chartPreviousClose != null) {
    prevClose = meta.chartPreviousClose;
  }

  let changePct = meta.regularMarketChangePercent;
  if (changePct == null && prevClose) changePct = ((price - prevClose) / prevClose) * 100;

  const last = candles[candles.length - 1];

  return {
    symbol: meta.symbol || fallbackSymbol,
    name: meta.longName || meta.shortName || meta.symbol || fallbackSymbol,
    shortName: meta.shortName || null,
    currency: meta.currency || 'USD',
    exchange: meta.fullExchangeName || meta.exchangeName || '',
    exchangeCode: meta.exchangeName || '',
    instrumentType: meta.instrumentType || 'EQUITY',
    timezone: meta.exchangeTimezoneName || meta.timezone || 'UTC',
    price: roundTo(price),
    change: meta.regularMarketChange ?? (prevClose != null ? roundTo(price - prevClose) : null),
    changePct: changePct != null ? roundTo(changePct, 3) : null,
    prevClose: prevClose != null ? roundTo(prevClose) : null,
    dayHigh: meta.regularMarketDayHigh ?? last.h,
    dayLow: meta.regularMarketDayLow ?? last.l,
    week52High: meta.fiftyTwoWeekHigh ?? null,
    week52Low: meta.fiftyTwoWeekLow ?? null,
    volume: meta.regularMarketVolume ?? last.v ?? 0,
    marketTime: (meta.regularMarketTime || ts[ts.length - 1]) * 1000,
    candles,
    range: meta.dataGranularity === '1wk' ? '5y' : meta.range || null,
    interval: meta.dataGranularity || null,
  };
}

/** Parse a Yahoo search response into our normalised result list. */
export function parseYahooSearch(json, limit = 12) {
  const quotes = json?.quotes || [];
  return quotes
    .filter((q) => q && q.symbol)
    .slice(0, limit)
    .map((q) => ({
      symbol: q.symbol,
      name: q.longname || q.shortname || q.symbol,
      exchange: q.exchDisp || q.exchange || '',
      exchangeCode: q.exchange || '',
      type: q.quoteType || 'EQUITY',
      typeDisp: q.typeDisp || q.quoteType || 'Equity',
      sector: q.sector || null,
      industry: q.industry || null,
    }));
}

/** Best-effort currency guess for symbols we have not fetched yet (search results). */
export function inferCurrency(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s.endsWith('.NS') || s.endsWith('.BO')) return 'INR';
  if (s.endsWith('.L') || s.endsWith('.IL')) return 'GBp';
  if (s.endsWith('-USD')) return 'USD';
  if (s.startsWith('^NSE') || s.startsWith('^BSE')) return 'INR';
  if (s.startsWith('^FTSE') || s.startsWith('^FTMC')) return 'GBP';
  if (s.endsWith('=X')) return 'USD';
  if (s.startsWith('^')) return 'USD';
  return 'USD';
}

/** Sanity check that a symbol string is safe to put in a URL path. */
export function isSafeSymbol(symbol) {
  return /^[A-Za-z0-9.^=_-]{1,24}$/.test(String(symbol || ''));
}
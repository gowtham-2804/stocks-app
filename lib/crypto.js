/**
 * Crypto providers — all keyless.
 *
 *   CoinGecko keyless API : https://api.coingecko.com/api/v3  (market caps, ranks, sparklines, history)
 *   Kraken public API     : https://api.kraken.com/0/public   (24h ticker fallback, no key, CORS)
 *
 * Candle history prefers Yahoo (BTC-USD etc.) via the yahoo provider.
 */
import { fetchJson, CircuitBreaker } from './http.js';
import { UNIVERSE } from '../shared/universe.js';
import { roundPrice } from '../shared/format.js';
import { yahooChart } from './yahoo.js';

export const coinGeckoBreaker = new CircuitBreaker({ name: 'coingecko', failThreshold: 3, cooldownMs: 60_000 });
export const krakenBreaker = new CircuitBreaker({ name: 'kraken', failThreshold: 3, cooldownMs: 60_000 });

const CG_BASE = 'https://api.coingecko.com/api/v3';
const KRAKEN_BASE = 'https://api.kraken.com/0/public';

const CG_TO_YAHOO = new Map(UNIVERSE.crypto.map((c) => [c.cg, c.symbol]));
const CG_TO_BASE = new Map(UNIVERSE.crypto.map((c) => [c.cg, c.base]));
const CG_ORDER = new Map(UNIVERSE.crypto.map((c, i) => [c.cg, i + 1]));

function round4(v) {
  if (v == null || Number.isNaN(Number(v))) return null;
  return Math.round(Number(v) * 1e4) / 1e4;
}

/** Normalise a CoinGecko market row into the trimmed shape the UI consumes. */
function normCoinGeckoCoin(c, idx) {
  const yahooSymbol = CG_TO_YAHOO.get(c.id) || `${String(c.symbol || '').toUpperCase()}-USD`;
  const base = CG_TO_BASE.get(c.id);
  const spark = Array.isArray(c.sparkline_in_7d?.price) ? c.sparkline_in_7d.price.map((p) => roundPrice(p)) : null;
  return {
    id: c.id,
    symbol: String(c.symbol || '').toLowerCase(),
    symbol_yahoo: yahooSymbol,
    name: c.name || c.id,
    image: c.image || null,
    rank: c.market_cap_rank ?? idx + 1,
    price: roundPrice(c.current_price ?? base ?? null),
    change24h: roundPrice(c.price_change_24h ?? null),
    changePct24h: round4(c.price_change_percentage_24h ?? null),
    changePct1h: round4(c.price_change_percentage_1h_in_currency ?? null),
    changePct7d: round4(c.price_change_percentage_7d_in_currency ?? null),
    marketCap: c.market_cap ?? null,
    volume24h: c.total_volume ?? null,
    high24h: c.high_24h ?? null,
    low24h: c.low_24h ?? null,
    ath: c.ath ?? null,
    sparkline: spark,
    live: true,
    source: 'CoinGecko (keyless)',
  };
}

/**
 * Top coins by market cap, with 7d sparkline.
 * Keyless CoinGecko is shared-IP rate limited (~5-30 req/min), so callers
 * MUST wrap this in the TTL cache.
 */
export async function coinGeckoMarkets() {
  if (!(await coinGeckoBreaker.probe())) {
    const err = new Error('CoinGecko keyless provider is cooling down');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  const url =
    `${CG_BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1` +
    `&sparkline=true&price_change_percentage=1h%2C24h%2C7d`;
  try {
    const json = await fetchJson(url, { timeoutMs: 9000 });
    if (!Array.isArray(json) || !json.length) throw new Error('CoinGecko returned an empty list');
    coinGeckoBreaker.success();
    return json.map(normCoinGeckoCoin);
  } catch (err) {
    coinGeckoBreaker.failure(err);
    throw err;
  }
}

/**
 * Kraken fallback: one call for the whole crypto universe.
 * Returns partial quotes (no market cap / sparkline) marked source 'Kraken'.
 */
const KRAKEN_PAIRS = [
  ['BTC-USD', 'XBTUSD'], ['ETH-USD', 'ETHUSD'], ['SOL-USD', 'SOLUSD'], ['XRP-USD', 'XRPUSD'],
  ['ADA-USD', 'ADAUSD'], ['DOGE-USD', 'XDGUSD'], ['LINK-USD', 'LINKUSD'], ['AVAX-USD', 'AVAXUSD'],
  ['DOT-USD', 'DOTUSD'], ['LTC-USD', 'LTCUSD'], ['BCH-USD', 'BCHUSD'], ['XLM-USD', 'XLMUSD'],
  ['TRX-USD', 'TRXUSD'], ['UNI-USD', 'UNIUSD'], ['NEAR-USD', 'NEARUSD'], ['APT-USD', 'APTUSD'],
  ['AAVE-USD', 'AAVEUSD'], ['SUI-USD', 'SUIUSD'], ['SHIB-USD', 'SHIBUSD'], ['PEPE-USD', 'PEPEUSD'],
  ['USDT-USD', 'USDTUSD'], ['USDC-USD', 'USDCUSD'], ['ALGO-USD', 'ALGOUSD'], ['ATOM-USD', 'ATOMUSD'],
];

/** Kraken normalises asset codes with a leading X (XBT -> XXBT). Try candidates. */
function krakenLookup(result, pair) {
  const asset = pair.slice(0, 3);
  const candidates = [pair, `${pair}Z`, `${pair}d`];
  if (asset.startsWith('X')) candidates.push(`X${pair}`, `X${pair}Z`);
  for (const key of candidates) {
    if (result[key]) return result[key];
  }
  // fuzzy: key ends with the quote currency and contains the asset code
  const needle = pair.slice(-3);
  for (const [key, val] of Object.entries(result)) {
    if (key.includes(asset) && key.includes(needle)) return val;
  }
  return null;
}

export async function krakenMarkets() {
  if (!(await krakenBreaker.probe())) {
    const err = new Error('Kraken provider is cooling down');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  const pairs = KRAKEN_PAIRS.map(([, p]) => p).join(',');
  let result;
  try {
    const json = await fetchJson(`${KRAKEN_BASE}/Ticker?pair=${encodeURIComponent(pairs)}`, { timeoutMs: 9000 });
    if (json?.error?.length) throw new Error(`Kraken error: ${JSON.stringify(json.error)}`);
    result = json?.result;
    if (!result) throw new Error('Kraken returned no result object');
    krakenBreaker.success();
  } catch (err) {
    krakenBreaker.failure(err);
    throw err;
  }

  const out = [];
  for (const [symbol, pair] of KRAKEN_PAIRS) {
    const row = krakenLookup(result, pair);
    if (!row || !row.c) continue;
    const entry = UNIVERSE.crypto.find((c) => c.symbol === symbol);
    const price = Number(row.c[0]);
    const open = Number(row.o);
    const changePct = open ? ((price - open) / open) * 100 : null;
    out.push({
      id: entry?.cg || symbol.toLowerCase().replace('-usd', ''),
      symbol: symbol.replace('-USD', '').toLowerCase(),
      symbol_yahoo: symbol,
      name: entry?.name || symbol,
      image: null,
      rank: CG_ORDER.get(entry?.cg) ?? out.length + 1,
      price: roundPrice(price),
      change24h: open ? roundPrice(price - open) : null,
      changePct24h: round4(changePct),
      changePct1h: null,
      changePct7d: null,
      marketCap: null,
      volume24h: row.v ? Number(row.v[1]) : null,
      high24h: row.h ? Number(row.h[1]) : null,
      low24h: row.l ? Number(row.l[1]) : null,
      ath: null,
      sparkline: null,
      live: true,
      source: 'Kraken (keyless)',
    });
  }
  if (!out.length) throw new Error('Kraken returned no usable tickers');
  return out;
}

/**
 * CoinGecko price history -> candle-like series (OHLC approximated from closes).
 * Used only as a fallback when Yahoo candles are unavailable.
 */
export async function coinGeckoHistory(coinId, { days = 365 } = {}) {
  if (!(await coinGeckoBreaker.probe())) {
    const err = new Error('CoinGecko keyless provider is cooling down');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  let prices;
  try {
    const json = await fetchJson(`${CG_BASE}/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}`, {
      timeoutMs: 9000,
    });
    prices = json?.prices;
    if (!Array.isArray(prices) || !prices.length) throw new Error('CoinGecko returned no price history');
    coinGeckoBreaker.success();
  } catch (err) {
    coinGeckoBreaker.failure(err);
    throw err;
  }
  const candles = [];
  let prev = null;
  for (const [ts, price] of prices) {
    const c = roundPrice(price);
    if (c == null) continue;
    const o = prev != null ? prev : c;
    candles.push({ t: ts, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 0 });
    prev = c;
  }
  return { symbol: `${coinId.toUpperCase()}-USD`, id: coinId, currency: 'USD', candles, live: true, source: 'CoinGecko (keyless)' };
}

/** Crypto candle history: CoinGecko market_chart, then Yahoo `SYMBOL-USD`, else throw. */
export async function cryptoHistory(coinId, { days = 365 } = {}) {
  let lastErr;
  try {
    const hist = await coinGeckoHistory(coinId, { days });
    return hist;
  } catch (err) {
    lastErr = err;
  }
  const yahooSymbol = CG_TO_YAHOO.get(coinId);
  if (yahooSymbol) {
    try {
      const range = days <= 31 ? '1mo' : days <= 92 ? '3mo' : days <= 183 ? '6mo' : days <= 732 ? '2y' : '5y';
      const quote = await yahooChart(yahooSymbol, { range });
      return { symbol: yahooSymbol, id: coinId, currency: quote.currency || 'USD', candles: quote.candles, live: true, source: 'Yahoo Finance' };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
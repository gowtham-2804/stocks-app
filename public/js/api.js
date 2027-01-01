/**
 * StockPilot AI — client data layer.
 *
 * Resolution order (always keyless):
 *   1. our own backend  /api/*   → live when the server has internet
 *   2. browser-direct live upgrade, used only when the backend answered with
 *      demo data (e.g. the app is running inside an egress-locked sandbox):
 *        stocks   → Yahoo chart/search through a public CORS proxy (allorigins)
 *        crypto   → CoinGecko keyless / Kraken public API directly (CORS-enabled)
 *   3. the demo generator already returned by the backend (deterministic, labelled DEMO)
 *
 * No API keys are used anywhere.
 */
import { buildYahooChartUrl, buildYahooSearchUrl, buildYahooNewsUrl, parseYahooChart, parseYahooSearch, parseYahooNews } from '../../shared/yahoo.js';
import { UNIVERSE } from '../../shared/universe.js';

const CG_TO_YAHOO = new Map(UNIVERSE.crypto.map((c) => [c.cg, c.symbol]));
const CG_TO_BASE = new Map(UNIVERSE.crypto.map((c) => [c.cg, c.base]));

export const NET = {
  browserLive: true,
  lastError: null,
  upgrades: 0,
  liveQuotes: 0,
  demoQuotes: 0,
};

export function isDemoPayload(payload) {
  return payload && (payload.live === false || payload.source === 'demo');
}

/** In-flight request controllers — aborted when the app is destroyed. */
const pending = new Set();

async function fetchWithTimeout(url, ms = 9000, opts = {}) {
  const controller = new AbortController();
  pending.add(controller);
  const timer = setTimeout(() => controller.abort(), ms);
  // Node: a pending timeout must not keep the event loop (and test runs) alive.
  if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    pending.delete(controller);
  }
}

/** Abort every in-flight client request (used by the app teardown hook). */
export function abortPendingRequests() {
  for (const controller of pending) {
    try {
      controller.abort();
    } catch {
      /* already aborted */
    }
  }
  pending.clear();
}

async function getJson(url, ms = 9000) {
  const res = await fetchWithTimeout(url, ms);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status}${text ? ` — ${text.slice(0, 120)}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/* ------------------------------------------------------------------ */
/* Backend                                                             */
/* ------------------------------------------------------------------ */

export async function backendQuote(symbol, { range = '1y', force = false } = {}) {
  const params = new URLSearchParams({ range });
  if (force) params.set('force', '1');
  const q = await getJson(`/api/quote/${encodeURIComponent(symbol)}?${params.toString()}`, 15000);
  if (q.live) NET.liveQuotes += 1;
  else NET.demoQuotes += 1;
  return q;
}

export async function backendQuotes(symbols, { range = '1y', force = false } = {}) {
  const params = new URLSearchParams({ symbols: symbols.join(','), range });
  if (force) params.set('force', '1');
  const data = await getJson(`/api/quotes?${params.toString()}`, 25000);
  data.quotes.forEach((q) => (q.live ? (NET.liveQuotes += 1) : (NET.demoQuotes += 1)));
  return data;
}

export async function backendCryptoMarkets({ force = false } = {}) {
  const params = force ? '?force=1' : '';
  return getJson(`/api/crypto/markets${params}`, 15000);
}

export async function backendCryptoHistory(id, { days = 365, force = false } = {}) {
  const params = new URLSearchParams({ days: String(days) });
  if (force) params.set('force', '1');
  return getJson(`/api/crypto/history/${encodeURIComponent(id)}?${params.toString()}`, 15000);
}

export async function backendSearch(q, { force = false } = {}) {
  const params = new URLSearchParams({ q });
  if (force) params.set('force', '1');
  return getJson(`/api/search?${params.toString()}`, 12000);
}

export async function backendHealth() {
  return getJson('/api/health', 6000);
}

export async function backendRefresh() {
  const res = await fetchWithTimeout('/api/refresh', 6000, { method: 'POST' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function backendNews(symbol, { force = false } = {}) {
  const params = force ? '?force=1' : '';
  return getJson(`/api/news/${encodeURIComponent(symbol)}${params}`, 15000);
}

/* ------------------------------------------------------------------ */
/* Browser-direct live upgrades (CORS-friendly public endpoints)       */
/* ------------------------------------------------------------------ */

const PROXIES = [
  {
    name: 'allorigins-raw',
    build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    parse: (text) => JSON.parse(text),
  },
  {
    name: 'allorigins-get',
    build: (url) => `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
    parse: (text) => JSON.parse(JSON.parse(text).contents),
  },
];

/** Fetch Yahoo chart data directly from the browser via a public CORS proxy. */
export async function yahooChartDirect(symbol, { range = '1y', interval } = {}, timeoutMs = 12000) {
  const target = buildYahooChartUrl(symbol, { range, interval });
  let lastErr;
  for (const proxy of PROXIES) {
    try {
      const res = await fetchWithTimeout(proxy.build(target), timeoutMs);
      if (!res.ok) throw new Error(`proxy HTTP ${res.status}`);
      const json = proxy.parse(await res.text());
      const parsed = parseYahooChart(json, symbol);
      return { ...parsed, live: true, source: 'Yahoo Finance · browser proxy' };
    } catch (err) {
      lastErr = err;
      NET.lastError = err.message;
    }
  }
  throw lastErr || new Error('browser proxy failed');
}

/** Yahoo search through the browser proxy. */
export async function searchDirect(query, { timeoutMs = 10000 } = {}) {
  const target = buildYahooSearchUrl(query, { quotesCount: 14 });
  let lastErr;
  for (const proxy of PROXIES) {
    try {
      const res = await fetchWithTimeout(proxy.build(target), timeoutMs);
      if (!res.ok) throw new Error(`proxy HTTP ${res.status}`);
      const json = proxy.parse(await res.text());
      const results = parseYahooSearch(json, 14).map((r) => ({ ...r, live: true, source: 'Yahoo Finance · browser proxy' }));
      return results;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('browser proxy failed');
}

/* ---------- crypto: CoinGecko keyless (CORS enabled) → Kraken ---------- */

function normCgCoin(c, idx) {
  const yahooSymbol = CG_TO_YAHOO.get(c.id) || `${String(c.symbol || '').toUpperCase()}-USD`;
  return {
    id: c.id,
    symbol: String(c.symbol || '').toLowerCase(),
    symbol_yahoo: yahooSymbol,
    name: c.name || c.id,
    image: c.image || null,
    rank: c.market_cap_rank ?? idx + 1,
    price: round4(c.current_price ?? CG_TO_BASE.get(c.id)),
    change24h: round4(c.price_change_24h),
    changePct24h: round4(c.price_change_percentage_24h),
    changePct1h: round4(c.price_change_percentage_1h_in_currency),
    changePct7d: round4(c.price_change_percentage_7d_in_currency),
    marketCap: c.market_cap ?? null,
    volume24h: c.total_volume ?? null,
    high24h: c.high_24h ?? null,
    low24h: c.low_24h ?? null,
    ath: c.ath ?? null,
    sparkline: Array.isArray(c.sparkline_in_7d?.price) ? c.sparkline_in_7d.price.map(round4) : null,
    live: true,
    source: 'CoinGecko · browser direct',
  };
}

const KRAKEN_PAIRS = [
  ['BTC-USD', 'XBTUSD'], ['ETH-USD', 'ETHUSD'], ['SOL-USD', 'SOLUSD'], ['XRP-USD', 'XRPUSD'],
  ['ADA-USD', 'ADAUSD'], ['DOGE-USD', 'XDGUSD'], ['LINK-USD', 'LINKUSD'], ['AVAX-USD', 'AVAXUSD'],
  ['DOT-USD', 'DOTUSD'], ['LTC-USD', 'LTCUSD'], ['BCH-USD', 'BCHUSD'], ['XLM-USD', 'XLMUSD'],
  ['TRX-USD', 'TRXUSD'], ['UNI-USD', 'UNIUSD'], ['NEAR-USD', 'NEARUSD'], ['APT-USD', 'APTUSD'],
  ['AAVE-USD', 'AAVEUSD'], ['SUI-USD', 'SUIUSD'], ['SHIB-USD', 'SHIBUSD'], ['PEPE-USD', 'PEPEUSD'],
  ['USDT-USD', 'USDTUSD'], ['USDC-USD', 'USDCUSD'], ['ALGO-USD', 'ALGOUSD'], ['ATOM-USD', 'ATOMUSD'],
];

function round4(v) {
  if (v == null || Number.isNaN(Number(v))) return null;
  return Math.round(Number(v) * 1e4) / 1e4;
}

export async function cryptoMarketsDirect({ timeoutMs = 10000 } = {}) {
  try {
    const json = await getJson(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=1h%2C24h%2C7d',
      timeoutMs,
    );
    if (Array.isArray(json) && json.length) return { coins: json.map(normCgCoin), live: true, source: 'CoinGecko · browser direct' };
    throw new Error('CoinGecko returned no coins');
  } catch (cgErr) {
    NET.lastError = cgErr.message;
  }
  // Kraken fallback (single call, CORS enabled)
  const pairs = KRAKEN_PAIRS.map(([, p]) => p).join(',');
  const json = await getJson(`https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pairs)}`, timeoutMs);
  const result = json?.result;
  if (!result || json?.error?.length) throw new Error('Kraken returned an error');
  const coins = [];
  for (const [symbol, pair] of KRAKEN_PAIRS) {
    const row = findKraken(result, pair);
    if (!row?.c) continue;
    const entry = UNIVERSE.crypto.find((c) => c.symbol === symbol);
    const price = Number(row.c[0]);
    const open = Number(row.o);
    coins.push({
      id: entry?.cg || symbol.toLowerCase().replace('-usd', ''),
      symbol: symbol.replace('-USD', '').toLowerCase(),
      symbol_yahoo: symbol,
      name: entry?.name || symbol,
      image: null,
      rank: entry ? UNIVERSE.crypto.indexOf(entry) + 1 : coins.length + 1,
      price: round4(price),
      change24h: round4(open ? price - open : null),
      changePct24h: round4(open ? ((price - open) / open) * 100 : null),
      changePct1h: null,
      changePct7d: null,
      marketCap: null,
      volume24h: row.v ? Number(row.v[1]) : null,
      high24h: row.h ? Number(row.h[1]) : null,
      low24h: row.l ? Number(row.l[1]) : null,
      ath: null,
      sparkline: null,
      live: true,
      source: 'Kraken · browser direct',
    });
  }
  if (!coins.length) throw new Error('Kraken returned no tickers');
  return { coins, live: true, source: 'Kraken · browser direct' };
}

function findKraken(result, pair) {
  const asset = pair.slice(0, 3);
  const candidates = [pair, `${pair}Z`, `${pair}d`];
  if (asset.startsWith('X')) candidates.push(`X${pair}`, `X${pair}Z`);
  for (const key of candidates) if (result[key]) return result[key];
  for (const [key, val] of Object.entries(result)) {
    if (key.includes(asset) && key.includes(pair.slice(-3))) return val;
  }
  return null;
}

/** Crypto candles via CoinGecko market_chart, else Yahoo `SYMBOL-USD` via proxy. */
export async function cryptoHistoryDirect(coinId, { days = 365, timeoutMs = 10000 } = {}) {
  try {
    const json = await getJson(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}`, timeoutMs);
    const prices = json?.prices;
    if (Array.isArray(prices) && prices.length) {
      const candles = [];
      let prev = null;
      for (const [ts, price] of prices) {
        const c = round4(price);
        if (c == null) continue;
        const o = prev ?? c;
        candles.push({ t: ts, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 0 });
        prev = c;
      }
      return { symbol: `${coinId.toUpperCase()}-USD`, id: coinId, candles, live: true, source: 'CoinGecko · browser direct' };
    }
    throw new Error('CoinGecko returned no history');
  } catch (err) {
    const yahooSymbol = CG_TO_YAHOO.get(coinId);
    if (yahooSymbol) {
      const range = days <= 31 ? '1mo' : days <= 92 ? '3mo' : days <= 183 ? '6mo' : days <= 366 ? '1y' : '2y';
      const q = await yahooChartDirect(yahooSymbol, { range }, timeoutMs);
      return { symbol: yahooSymbol, id: coinId, candles: q.candles, live: true, source: q.source };
    }
    throw err;
  }
}

/** Yahoo news through the browser proxy (CORS-friendly public endpoint). */
export async function newsDirect(symbol, { timeoutMs = 10000 } = {}) {
  const target = buildYahooNewsUrl(symbol, { newsCount: 8 });
  let lastErr;
  for (const proxy of PROXIES) {
    try {
      const res = await fetchWithTimeout(proxy.build(target), timeoutMs);
      if (!res.ok) throw new Error(`proxy HTTP ${res.status}`);
      const json = proxy.parse(await res.text());
      return { items: parseYahooNews(json, 8), live: true, source: 'Yahoo Finance · browser proxy' };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('browser proxy failed');
}

/** News: backend first, browser-direct Yahoo second, empty when offline. */
export async function loadNews(symbol, { force = false, onUpgrade } = {}) {
  const data = await backendNews(symbol, { force });
  if (!data.live) {
    newsDirect(symbol)
      .then((live) => {
        data.items = live.items;
        data.live = true;
        data.source = live.source;
        if (onUpgrade) onUpgrade(data);
      })
      .catch(() => {});
  }
  return data;
}

/**
 * Latest annual fundamentals from SEC EDGAR (US filers only, keyless).
 * Returns the server payload as-is, including `live: false` + `reason` when
 * the data is unavailable — the caller decides what to show.
 */
export async function loadFundamentals(symbol, { force = false } = {}) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return { symbol: '', live: false, reason: 'invalid', error: 'No symbol' };
  const data = await getJson(`/api/fundamentals/${encodeURIComponent(sym)}${force ? '?force=1' : ''}`, 10000);
  if (!data || typeof data !== 'object') return { symbol: sym, live: false, reason: 'unavailable', error: 'Empty response' };
  return data;
}

/* ------------------------------------------------------------------ */
/* High-level quote loaders with background live upgrades              */
/* ------------------------------------------------------------------ */

const upgradeInflight = new Set();

/* Global cap on concurrent browser-direct upgrades (one shared queue across
   all markets/tabs) so loading everything at once stays gentle on the
   public CORS proxy. */
const UPGRADE_SLOTS = 4;
let activeUpgrades = 0;
const upgradeQueue = [];

function runUpgrade(task) {
  return new Promise((resolve, reject) => {
    upgradeQueue.push({ task, resolve, reject });
    pumpUpgrades();
  });
}

function pumpUpgrades() {
  while (activeUpgrades < UPGRADE_SLOTS && upgradeQueue.length) {
    const item = upgradeQueue.shift();
    activeUpgrades += 1;
    Promise.resolve()
      .then(item.task)
      .then(item.resolve, item.reject)
      .finally(() => {
        activeUpgrades -= 1;
        pumpUpgrades();
      });
  }
}

function trackUpgrade(key) {
  if (upgradeInflight.has(key)) return false;
  upgradeInflight.add(key);
  return true;
}

/**
 * Fetch quotes for a list of symbols.
 * Returns immediately with whatever the backend has (live or demo), then
 * upgrades demo entries to live browser-direct data as they arrive.
 * `onUpgrade(quote)` is called for each upgraded symbol.
 */
export async function loadQuotes(symbols, { range = '1y', force = false, onUpgrade } = {}) {
  const data = await backendQuotes(symbols, { range, force });
  const quotes = data.quotes || [];
  if (quotes.some(isDemoPayload)) {
    NET.browserLive = true;
    upgradeQuotesInBackground(quotes.filter(isDemoPayload), { range, onUpgrade });
  }
  return { ...data, quotes };
}

function upgradeQuotesInBackground(quotes, { range, onUpgrade, concurrency = 4 }) {
  let index = 0;
  const worker = async () => {
    while (index < quotes.length) {
      const quote = quotes[index];
      index += 1;
      const key = `${quote.symbol}:${range}`;
      if (!trackUpgrade(key)) continue;
      try {
        const live = await runUpgrade(() => yahooChartDirect(quote.symbol, { range }));
        NET.upgrades += 1;
        Object.assign(quote, live);
        if (onUpgrade) onUpgrade(quote);
      } catch {
        // stays demo — that's fine, the UI already labels it
      } finally {
        upgradeInflight.delete(key);
      }
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(concurrency, quotes.length); i += 1) workers.push(worker());
  return Promise.all(workers);
}

/**
 * Load one quote (detail view). `onUpgrade` fires if the demo quote gets
 * replaced by a live one.
 */
export async function loadQuote(symbol, { range = '1y', force = false, onUpgrade } = {}) {
  const quote = await backendQuote(symbol, { range, force });
  if (isDemoPayload(quote)) {
    const key = `${quote.symbol}:${range}`;
    if (trackUpgrade(key)) {
      runUpgrade(() => yahooChartDirect(quote.symbol, { range }))
        .then((live) => {
          NET.upgrades += 1;
          Object.assign(quote, live);
          if (onUpgrade) onUpgrade(quote);
        })
        .catch(() => {})
        .finally(() => upgradeInflight.delete(key));
    }
  }
  return quote;
}

/** Crypto markets with browser-direct upgrade when the backend is on demo. */
export async function loadCryptoMarkets({ force = false, onUpgrade } = {}) {
  const data = await backendCryptoMarkets({ force });
  if (!data.live) {
    cryptoMarketsDirect()
      .then((live) => {
        data.coins = live.coins;
        data.live = true;
        data.source = live.source;
        NET.upgrades += 1;
        if (onUpgrade) onUpgrade(data);
      })
      .catch(() => {});
  }
  return data;
}

/** Crypto candle history with browser-direct upgrade. */
export async function loadCryptoHistory(coinId, { days = 365, force = false, onUpgrade } = {}) {
  const data = await backendCryptoHistory(coinId, { days, force });
  if (!data.live) {
    cryptoHistoryDirect(coinId, { days })
      .then((live) => {
        Object.assign(data, live);
        NET.upgrades += 1;
        if (onUpgrade) onUpgrade(data);
      })
      .catch(() => {});
  }
  return data;
}

/** Search: backend first, browser-direct Yahoo second, local fallback. */
export async function loadSearch(query, { onUpgrade } = {}) {
  if (!query || !query.trim()) return { results: [], live: false, source: 'local' };
  const data = await backendSearch(query);
  if (!data.live) {
    searchDirect(query)
      .then((results) => {
        data.results = results;
        data.live = true;
        data.source = 'Yahoo Finance · browser proxy';
        if (onUpgrade) onUpgrade(data);
      })
      .catch(() => {});
  }
  return data;
}
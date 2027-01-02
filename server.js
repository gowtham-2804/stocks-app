/**
 * StockPilot AI — server entrypoint.
 *
 * Zero API keys. Data chain (all keyless):
 *   Yahoo chart (server-side, no CORS)  ->  CoinGecko keyless / Kraken  ->  demo generator
 * The browser can additionally upgrade DEMO results to LIVE data through its
 * own connection (see public/js/api.js) — that is what makes the preview
 * work inside an egress-locked sandbox.
 *
 *   npm install && npm start   ->  http://localhost:3000
 */
import express from 'express';
import compression from 'compression';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TTLCache, RateLimiter } from './lib/cache.js';
import { createLimiter } from './lib/http.js';
import { yahooChart, yahooSearch, yahooNews, yahooChartBreaker, yahooSearchBreaker, yahooNewsBreaker } from './lib/yahoo.js';
import { coinGeckoMarkets, krakenMarkets, cryptoHistory, coinGeckoBreaker, krakenBreaker } from './lib/crypto.js';
import { demoQuote, demoCryptoMarkets } from './lib/demo.js';
import { isSafeSymbol, RANGES } from './shared/yahoo.js';
import { secFundamentals, deriveValuation, clearSecCache } from './lib/sec.js';
import { localSearch, UNIVERSE, MARKETS, BENCHMARKS, COMMODITIES } from './shared/universe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '64kb' }));

// The app is also served through preview proxies and from arbitrary hosts,
// so the API accepts cross-origin GET requests (it only returns public data).
app.use((req, res, next) => {
  // Safe-by-default headers. No X-Frame-Options/CSP: the app is designed to be
  // embedded in preview iframes and loads news thumbnails from arbitrary hosts.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // The app is also served through preview proxies and from arbitrary hosts,
  // so the API accepts cross-origin GET requests (it only returns public data).
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

/* ------------------------------------------------------------------ */
/* Caches & limits                                                     */
/* ------------------------------------------------------------------ */

const chartCache = new TTLCache({ ttl: 90_000, max: 1200 }); // per-symbol quotes (1y candles)
const searchCache = new TTLCache({ ttl: 10 * 60_000, max: 300 });
const newsCache = new TTLCache({ ttl: 90_000, max: 120 }); // news changes often; short TTL
const cryptoMarketsCache = new TTLCache({ ttl: 150_000, max: 4 });
const cryptoHistoryCache = new TTLCache({ ttl: 10 * 60_000, max: 80 });

const limitUpstream = createLimiter(6); // max concurrent upstream fetches
const rateLimiter = new RateLimiter({ windowMs: 60_000, max: 300 });
setInterval(() => rateLimiter.prune(), 60_000).unref();

/* ------------------------------------------------------------------ */
/* Data accessors (live first, demo fallback)                          */
/* ------------------------------------------------------------------ */

function normalizeRange(range) {
  return RANGES.includes(range) ? range : '1y';
}

/**
 * One ticker, live if possible, demo otherwise.
 * The returned object always has `live` (bool) and `source`.
 */
async function quoteFor(symbol, { range = '1y', interval, force = false } = {}) {
  const r = normalizeRange(range);
  const key = `chart:${symbol}:${r}:${interval || 'auto'}`;
  if (force) chartCache.invalidate(key);

  return chartCache.remember(key, async () => {
    try {
      return await limitUpstream(() => yahooChart(symbol, { range: r, interval }));
    } catch (err) {
      const demo = demoQuote(symbol, { range: r, interval });
      demo.providerError = err?.message || 'provider unavailable';
      return demo;
    }
  });
}

async function cryptoMarketsFor(force = false) {
  const key = 'cg:markets';
  if (force) cryptoMarketsCache.invalidate(key);
  return cryptoMarketsCache.remember(key, async () => {
    try {
      const coins = await coinGeckoMarkets();
      return { coins, live: true, source: 'CoinGecko (keyless)' };
    } catch (cgErr) {
      try {
        const coins = await krakenMarkets();
        return { coins, live: true, source: 'Kraken (keyless)' };
      } catch (krakenErr) {
        const coins = demoCryptoMarkets();
        coins[0].providerError = `CoinGecko: ${cgErr?.message} · Kraken: ${krakenErr?.message}`;
        return { coins, live: false, source: 'demo' };
      }
    }
  });
}

async function cryptoHistoryFor(coinId, { days = 365, force = false } = {}) {
  const key = `cgh:${coinId}:${days}`;
  if (force) cryptoHistoryCache.invalidate(key);
  return cryptoHistoryCache.remember(key, async () => {
    try {
      const hist = await cryptoHistory(coinId, { days });
      return { ...hist, live: true };
    } catch (err) {
      const entry = UNIVERSE.crypto.find((c) => c.cg === coinId);
      const symbol = entry?.symbol || `${coinId.toUpperCase()}-USD`;
      const range = days <= 31 ? '1mo' : days <= 92 ? '3mo' : days <= 183 ? '6mo' : days <= 366 ? '1y' : '2y';
      const demo = demoQuote(symbol, { range });
      return {
        symbol,
        id: coinId,
        name: entry?.name || coinId,
        currency: 'USD',
        price: demo.price,
        candles: demo.candles,
        live: false,
        source: 'demo',
        providerError: err?.message || 'provider unavailable',
      };
    }
  });
}

/* ------------------------------------------------------------------ */
/* API routes                                                          */
/* ------------------------------------------------------------------ */

const api = express.Router();

api.use((req, res, next) => {
  const ip = req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'local';
  if (!rateLimiter.allow(ip)) {
    res.status(429).json({ error: 'Too many requests — slow down a little.' });
    return;
  }
  next();
});

/** Service + provider health. Powers the UI data-source badge. */
api.get('/health', (req, res) => {
  const yahoo = yahooChartBreaker.status();
  const cg = coinGeckoBreaker.status();
  const kr = krakenBreaker.status();
  const all = [yahoo, cg, kr];
  const allDown = all.every((p) => p.state === 'down');
  const anyProbed = all.some((p) => p.lastCheckedAt != null);
  const anyUp = all.some((p) => p.lastCheckedAt != null && p.state === 'up');
  const anySuccess = all.some((p) => p.lastSuccessAt != null);
  const mode = allDown ? 'demo-offline' : !anyProbed ? 'probing' : anyUp ? 'live' : anySuccess ? 'degraded' : 'demo-offline';
  res.json({
    ok: true,
    time: Date.now(),
    mode,
    providers: { yahoo, yahooSearch: yahooSearchBreaker.status(), yahooNews: yahooNewsBreaker.status(), coingecko: cg, kraken: kr },
    caches: { charts: chartCache.size(), searches: searchCache.size(), news: newsCache.size(), cryptoMarkets: cryptoMarketsCache.size(), cryptoHistory: cryptoHistoryCache.size() },
  });
});

/** One ticker quote + candles (range 1mo..5y, default 1y). */
api.get('/quote/:symbol', async (req, res, next) => {
  try {
    const symbol = String(req.params.symbol || '').toUpperCase();
    if (!isSafeSymbol(symbol)) return res.status(400).json({ error: 'Invalid symbol' });
    const range = normalizeRange(req.query.range);
    const force = req.query.force === '1' || req.query.force === 'true';
    const quote = await quoteFor(symbol, { range, force });
    res.json(quote);
  } catch (err) {
    next(err);
  }
});

/** Batch quotes (comma separated symbols). Used for market tabs + dashboard. */
api.get('/quotes', async (req, res, next) => {
  try {
    const symbols = String(req.query.symbols || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => isSafeSymbol(s))
      .slice(0, 100);
    if (!symbols.length) return res.status(400).json({ error: 'Pass ?symbols=AAPL,MSFT' });
    const range = normalizeRange(req.query.range);
    const force = req.query.force === '1' || req.query.force === 'true';
    const unique = [...new Set(symbols)];
    const quotes = await Promise.all(unique.map((s) => quoteFor(s, { range, force })));
    const liveCount = quotes.filter((q) => q.live).length;
    res.json({
      quotes,
      count: quotes.length,
      liveCount,
      live: liveCount === quotes.length,
      source: liveCount === quotes.length ? 'Yahoo Finance' : liveCount > 0 ? 'mixed' : 'demo',
      time: Date.now(),
    });
  } catch (err) {
    next(err);
  }
});

/** Ticker search across Yahoo; falls back to the local universe when offline. */
api.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 1) return res.json({ results: [], live: false, source: 'local' });
    const key = `search:${q.toLowerCase()}`;
    const force = req.query.force === '1' || req.query.force === 'true';
    if (force) searchCache.invalidate(key);

    const cached = searchCache.get(key);
    if (cached) return res.json(cached);

    let results = [];
    let live = false;
    let source = 'local';
    try {
      results = await limitUpstream(() => yahooSearch(q, { quotesCount: 14 }));
      live = true;
      source = 'Yahoo Finance';
    } catch {
      results = localSearch(q, 14).map((r) => ({ ...r, live: false, source: 'local' }));
    }
    const payload = { results, live, source, query: q };
    searchCache.set(key, payload);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/** Keyless news headlines for a symbol (Yahoo search news). Offline -> empty list. */
api.get('/news/:symbol', async (req, res, next) => {
  try {
    const symbol = String(req.params.symbol || '').toUpperCase();
    if (!isSafeSymbol(symbol)) return res.status(400).json({ error: 'Invalid symbol' });
    const key = `news:${symbol}`;
    if (req.query.force === '1' || req.query.force === 'true') newsCache.invalidate(key);
    const payload = await newsCache.remember(key, async () => {
      try {
        const items = await limitUpstream(() => yahooNews(symbol));
        return { items, live: true, source: 'Yahoo Finance', query: symbol, time: Date.now() };
      } catch (err) {
        return { items: [], live: false, source: 'offline', query: symbol, time: Date.now(), providerError: err?.message || 'provider unavailable' };
      }
    });
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/** Crypto market list: CoinGecko keyless -> Kraken -> demo. */
api.get('/crypto/markets', async (req, res, next) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const payload = await cryptoMarketsFor(force);
    res.json({ ...payload, time: Date.now() });
  } catch (err) {
    next(err);
  }
});

/** Crypto price history by CoinGecko id (or any symbol): CoinGecko -> Yahoo -> demo. */
api.get('/crypto/history/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id || '').toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,40}$/.test(id)) return res.status(400).json({ error: 'Invalid coin id' });
    const days = Math.min(1826, Math.max(7, Number(req.query.days) || 365));
    const force = req.query.force === '1' || req.query.force === 'true';
    const payload = await cryptoHistoryFor(id, { days, force });
    res.json({ ...payload, time: Date.now() });
  } catch (err) {
    next(err);
  }
});

/**
 * Latest annual fundamentals from SEC EDGAR (keyless, US filers only).
 * Always answers 200 with `live: false` + a reason when the data is not
 * available, so the UI can say so instead of guessing.
 */
api.get('/fundamentals/:symbol', async (req, res) => {
  const symbol = String(req.params.symbol || '').trim().toUpperCase();
  if (!isSafeSymbol(symbol)) return res.status(400).json({ error: 'Invalid symbol' });
  try {
    const data = await secFundamentals(symbol);

    // Valuation needs a price, and only a *live* one is trustworthy — the
    // offline demo quote is never used to fake a P/E or a market cap.
    let price = null;
    let priceLive = false;
    try {
      const quote = await quoteFor(symbol, { range: '1y' });
      const p = Number(quote?.price);
      if (quote?.live && Number.isFinite(p) && p > 0) {
        price = p;
        priceLive = true;
      }
    } catch {
      /* price unavailable — valuation stays null */
    }
    const valuation = priceLive ? deriveValuation(data.facts, price) : null;

    res.json({
      ...data,
      price,
      priceLive,
      valuation,
      valuationNote: priceLive ? null : 'needs-live-price',
      time: Date.now(),
    });
  } catch (err) {
    const status = err?.status === 404 ? 404 : 0;
    res.json({
      symbol,
      live: false,
      source: 'SEC EDGAR (keyless)',
      reason: status === 404 ? 'not-us-listed' : 'unavailable',
      error: err?.message || 'SEC EDGAR unavailable',
      time: Date.now(),
    });
  }
});

/** Reference data used by the AI engine / regime meter. */
api.get('/reference', (req, res) => {
  res.json({ markets: MARKETS, benchmarks: BENCHMARKS, commodities: COMMODITIES });
});

/** Manual cache flush (Refresh button). */
api.post('/refresh', (req, res) => {
  chartCache.clear();
  searchCache.clear();
  newsCache.clear();
  cryptoMarketsCache.clear();
  cryptoHistoryCache.clear();
  clearSecCache();
  res.json({ ok: true, time: Date.now() });
});

/** Unknown API routes get JSON, never the HTML shell. */
api.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use('/api', api);

/* ------------------------------------------------------------------ */
/* Static assets + SPA fallback                                        */
/* ------------------------------------------------------------------ */

app.use('/shared', express.static(path.join(__dirname, 'shared'), { maxAge: '1h', etag: true }));
app.use(express.static(path.join(__dirname, 'public'), { etag: true, maxAge: 0 }));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err?.status || err?.statusCode || 500;
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  const isProd = process.env.NODE_ENV === 'production';
  const message = status >= 500 && isProd ? 'Internal server error' : err?.message || 'Internal server error';
  console.error(`[error] ${req.method} ${req.path}:`, err?.message || err);
  res.status(status).json({ error: message });
});

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

export function startServer(port = PORT, host = HOST) {
  const server = app.listen(port, host, () => {
    const addr = server.address();
    const actualPort = addr && typeof addr === 'object' ? addr.port : port;
    console.log(`\n  StockPilot AI is running`);
    console.log(`  → Local:   http://localhost:${actualPort}`);
    console.log(`  → Network: http://${host}:${actualPort}`);
    console.log(`  No API keys needed. Market data: Yahoo Finance / CoinGecko keyless, with offline demo fallback.\n`);
  });
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = startServer();
  const shutdown = (signal) => {
    console.log(`\n[shutdown] ${signal} received — closing server`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

export default app;
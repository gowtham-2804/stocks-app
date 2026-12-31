# Browser research — what this project needs, and what works without API keys

Researched and **live-tested on 2026-12-31** (requests made from outside the app's sandbox, i.e. the same internet your browser has). The app only uses the keyless endpoints below.

## 1. Verified keyless endpoints

| Need | Endpoint (no key) | Result | Details |
|---|---|---|---|
| US stock quotes + history | `https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5d&interval=1d` | ✅ **works, no key** | Returned `meta.regularMarketPrice` 339.98, 52-week high/low, volume, OHLC candles |
| India (NSE) | `…/chart/RELIANCE.NS?range=5d&interval=1d` | ✅ **works, no key** | INR, `exchangeName: NSI`, name "Reliance Industries Limited" |
| India index | `…/chart/%5ENSEI?range=5d&interval=1d` (URL-encoded `^NSEI`) | ✅ **works, no key** | NIFTY 50, INR |
| UK (LSE) | `…/chart/BP.L?range=5d&interval=1d` | ✅ **works, no key** | ⚠️ currency is **`GBp`** (pence!) — 575.70 means **575.70p**, not £575.70 |
| Crypto | `…/chart/BTC-USD?range=5d&interval=1d` | ✅ **works, no key** | Bitcoin USD, `instrumentType: CRYPTOCURRENCY` |
| Ticker search | `…/v1/finance/search?q=reliance&quotesCount=6&newsCount=0` | ✅ **works, no key** | Returns `symbol, longname, exchDisp, quoteType, sector, industry` |
| Crypto market data | `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=5&page=1&price_change_percentage=24h` | ✅ **works, no key** | Price, 24h %, market cap, rank, ATH, image URL |
| Crypto fallback quotes | `https://api.kraken.com/0/public/Ticker?pair=XBTUSD` | ✅ **works, no key** | 24h open/high/low/volume per pair, one call for many pairs |
| Crypto fallback (2nd) | `https://api.exchange.coinbase.com/products/BTC-USD/ticker` | ✅ **works, no key** | Spot ticker, CORS-enabled |
| Browser CORS fallback | `https://api.allorigins.win/raw?url=<encoded>` | ✅ **works, no key** | Fetched Yahoo chart JSON through the proxy (needed because Yahoo sends **no CORS headers**) |

### News headlines (added in round 2 — verified 2026-12-31)

`GET https://query1.finance.yahoo.com/v1/finance/search?q=AAPL&quotesCount=1&newsCount=4&enableFuzzyQuery=false&quotesQueryId=tss_match_phrase_query`

Returns a `news[]` array alongside quotes, with no key and no cookie:

| Field | Meaning |
|---|---|
| `uuid`, `type` | story id and type (`STORY`, `VIDEO`, …) |
| `title`, `publisher`, `link` | headline, outlet, external URL |
| `providerPublishTime` | epoch **seconds** → multiply by 1000 for ms |
| `thumbnail.resolutions[]` | array of `{ url, width, height, tag }`; tags like `original`, `140x140` (prefer `140x140`, then `original`) |
| `relatedTickers[]` | symbols the story mentions (used as extra context in the drawer) |

Design notes:
- The server calls this through `lib/yahoo.js → yahooNews()` (own circuit breaker `yahooNewsBreaker`, 3 failures → 60 s cooldown) and caches for **90 s** (`newsCache`, max 120 entries).
- `GET /api/news/:symbol` returns `{ items, live, source, query, time }`. When the provider is unreachable it returns `{ items: [], live: false, source: "offline", providerError }` — an honest empty state, never fake headlines.
- If the server is offline (like the sandboxed preview), the browser retries the same URL through the allorigins proxy and labels the source `Yahoo Finance · browser proxy`; if that fails too the drawer shows a plain "news needs live data" note.
- Links are validated client-side (`^https?://`) and opened with `target="_blank" rel="noopener noreferrer"`.

### Market hours & news sentiment (round 3 — no API needed)

- **Market sessions**: instead of hunting for a keyless exchange-calendar API, the app uses the host's `Intl` timezone database with fixed regular sessions — NSE/BSE 09:15–15:30 `Asia/Kolkata`, NYSE/NASDAQ 09:30–16:00 `America/New_York`, LSE 08:00–16:30 `Europe/London`, crypto 24/7. DST is handled automatically by `Intl`; exchange holidays are not modelled (weekends only) and the UI says so.
- **News sentiment**: a local keyword lexicon (`public/js/sentiment.js`) with negation handling ("did not surge" flips the sign) and multi-word phrases ("profit warning", "record high", "beat expectations"). No model, no key, fully deterministic and unit-tested.

### Offline app shell & CSV (round 4 — still zero keys)

- **Service worker** (`public/sw.js`): precaches the app shell (HTML, CSS, every JS module, shared modules, manifest, icons) and uses a **network-first** strategy for same-origin GETs, falling back to the cache when offline. `/api/*` is explicitly excluded so market data is never stale. Registration is guarded to `http(s)` origins and skipped silently where `navigator.serviceWorker` is missing (e.g. jsdom tests).
- **CSV export** is generated client-side from the same normalised quotes/analyses used by the UI; no server endpoint, no key. FX conversion reuses the app's `toUsd` (live FX or static fallback rates).

### Endpoints that do NOT work keyless (excluded on purpose)

| Endpoint | Why it's out |
|---|---|
| Yahoo `v7/finance/quote?symbols=` | Now returns `{"finance":{"result":null,"error":{"code":"Unauthorized"}}}` — needs Yahoo cookie + crumb |
| `stooq.com/q/l/?s=aapl.us&f=sd2t2ohlcv&h&e=csv` | No CORS, and unreachable from a datacenter IP (failed to fetch during research) |
| Alpha Vantage, Twelve Data, Finnhub, FMP, Polygon, FRED, Marketstack, Twelve Data | All require an API key (free or paid). The user asked for **no API keys**, so none are used |
| `api.codetabs.com/v1/proxy` | Failed to fetch during research — not relied upon |

## 2. CORS findings (what matters in the browser)

- **Yahoo Finance chart/search send no `Access-Control-Allow-Origin` header** → browser `fetch()` is blocked. That's why the app has a **server-side proxy** (`/api/quote`, `/api/search`). When the server itself is offline (sandbox), the browser falls back to Yahoo **through the public allorigins proxy** — verified working.
- **CoinGecko keyless** works from a browser page (sends `*`) but is shared-IP rate limited: **~5–30 calls/min**, and it is documented as "not suitable for production/polling". The app makes **1 call per ~2.5 min** (TTL cache) and backoff via circuit breaker.
- **Kraken public API** works from a browser (`*`), no key, one call can cover the whole crypto universe — used as the crypto fallback.
- **Coinbase Exchange public API** works keyless and CORS-enabled.

## 3. What the app therefore needs (the short answer)

1. **A tiny backend** to proxy Yahoo (no CORS) and cache aggressively against CoinGecko's shared rate limits → `server.js` (Express, ~250 lines).
2. **Keyless provider chain** with fallbacks + circuit breaker → `lib/yahoo.js`, `lib/crypto.js`.
3. **A deterministic offline demo generator** so the app still works when *nothing* is reachable (the sandbox preview) → `lib/demo.js`, always badged `DEMO`.
4. **A browser-direct upgrade path** so a preview inside an offline sandbox can still show live data through the user's own connection → `public/js/api.js`.
5. **A local AI engine** (indicators → weighted factors → score/verdict/trade plan) so "AI" doesn't need an LLM API key → `public/js/ai-engine.js`.
6. **Curated keyless symbol lists** per market with correct Yahoo suffixes (`.NS`, `.L`, `-USD`, `^NSEI` …) and **pence handling for LSE** → `shared/universe.js`, `shared/format.js`.

## 4. Rate limits & caching strategy

| Provider | Keyless limit | App behaviour |
|---|---|---|
| Yahoo chart | ~2000 req/hr (unofficial, per IP) | 90 s TTL per symbol, single-flight dedupe, concurrency 6, circuit breaker 3 fails → 60 s cooldown |
| Yahoo search | same pool | 10 min TTL, local index fallback |
| CoinGecko keyless | ~5–30 req/min shared per IP | 150 s TTL for markets, 10 min TTL for history, breaker with cooldown, browser-direct retry only when the server is offline |
| Kraken | generous public limits | 24h ticker fallback, only when CoinGecko fails |

## 5. Reproduce the checks

Any of these work in a browser tab or `curl` today (no key):

```bash
curl -s "https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5d&interval=1d"
curl -s "https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS?range=5d&interval=1d"
curl -s "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=5d&interval=1d"
curl -s "https://query1.finance.yahoo.com/v8/finance/chart/BP.L?range=5d&interval=1d"
curl -s "https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?range=5d&interval=1d"
curl -s "https://query1.finance.yahoo.com/v1/finance/search?q=tata&quotesCount=5&newsCount=0"
curl -s "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=5&page=1"
curl -s "https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD"
```

After `npm start`, the app's own endpoints mirror these (and never send an API key):

```bash
curl -s "http://localhost:3000/api/quotes?symbols=RELIANCE.NS,AAPL,BP.L,BTC-USD&range=1y"
curl -s "http://localhost:3000/api/crypto/markets"
curl -s "http://localhost:3000/api/search?q=tata"
```

## 6. Fine print

- Yahoo's endpoints are **unofficial**; data is for personal use, delayed/indicative, and can be throttled or changed without notice.
- CoinGecko keyless data requires attribution when displayed — this project credits the source in the UI.
- No credentials, tokens or API keys are requested, stored or shipped by this project.
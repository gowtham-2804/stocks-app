# StockPilot AI 📈

**AI stock & crypto assistant for India, United States, United Kingdom and Crypto — built so it needs *zero API keys*.**

A full-stack app (Node/Express + a zero-dependency vanilla-JS frontend) that:

- shows **live-ish market data** for **NSE/BSE (India)**, **NYSE/NASDAQ (US)**, **LSE (UK)** and **crypto**,
- **scores every symbol with a local "AI" engine** — 10 weighted technical factors → a 0–100 score, a **Strong Buy → Strong Sell** verdict, a confidence level and a plain-English explanation,
- gives you an actionable **trade plan** (entry zone, ATR-based stop loss, targets, risk:reward, position size),
- tracks a **watchlist** and a **portfolio** (live P&L in USD, AI portfolio review),
- includes an **AI Picks screener** that ranks everything across all four markets,
- shows **top movers + market breadth** on every market tab (and crypto breadth),
- pulls **keyless related news headlines** for any ticker in the detail drawer,
- adds **SEC EDGAR fundamentals** (revenue, EPS, cash flow, balance sheet, **derived ratios**, **valuation** and **recent SEC filings** — all keyless, US filers) inside the detail drawer,
- has **price alerts** (browser-side, no accounts, optional desktop notifications, **suggested levels** from each symbol's own 52-week range/pivots/support-resistance, and a local **trigger history**) and one-click **backup export/import** of your watchlist, portfolio, cash, alerts and alert history,
- shows **market session clocks** (open/closed per exchange, with countdowns, **exchange holidays and early closes** for 2026–2027) and a **news mood** score computed from headlines with a tiny local sentiment lexicon,
- installs as a **PWA** with an **offline app shell** (service worker) and needs no build step,
- exports your **portfolio and watchlist as CSV** (spreadsheet-safe, USD + local currency) and can **chime** on triggered alerts (opt-in),
- and keeps working **fully offline** with clearly-labelled deterministic demo data.

> ⚠️ Educational tool — **not financial advice**. Data is delayed/indicative, from keyless public endpoints.

---

## Changelog

Every release is documented in [`CHANGELOG.md`](CHANGELOG.md) (semantic versioning, newest first).

## Manager review brief

A one-page review document lives at [`docs/REVIEW.md`](docs/REVIEW.md): what the app does, architecture diagram, the zero-key data sources, security/privacy posture, **quality evidence (186 tests · 25-step UI audit · 100× soak · CI · Docker · health endpoint)**, how to run, and an honest limitations list.

---

## Quick start

```bash
npm install
npm start
# → http://localhost:3000
```

That's it. **No `.env`, no API keys, no sign-ups, no build step.** Node 18.17+ (uses the built-in `fetch`).

```bash
npm test        # 186 tests: AI engine math, data layer, API integration, jsdom UI smoke test
npm run soak    # 30x soak: full tests + UI audit each run, 340-request API burst, static assets, memory
npm run audit   # 25-step UI audit: boots the real app in jsdom and walks every tab + interaction
npm run lint    # syntax-check every JS file
npm run live-smoke  # one real round-trip to Yahoo · CoinGecko · SEC EDGAR (skips offline)
npm run dev     # auto-restart on file changes
```

Run it on your own machine (with internet) and every tab is **live** immediately — the server fetches Yahoo Finance / CoinGecko / Kraken directly (they don't allow browser CORS for Yahoo, so the server is the proxy).

---

## What you get (screens)

| Tab | What's inside |
|---|---|
| **Dashboard** | AI Market Mood gauge (risk-on/risk-off), **market session strip** (India/US/UK open-closed + countdowns, holiday-aware), AI Top Picks, global benchmarks, commodities & FX, "how the AI works" |
| **India** | NSE/BSE session badge + Nifty 50 / Sensex / Nifty Bank + 34 AI-scored NSE stocks (RELIANCE, TCS, HDFCBANK, INFY, …) |
| **United States** | NYSE/NASDAQ session badge + S&P 500 / Nasdaq / Dow / Russell 2000 + 50 AI-scored stocks (AAPL, MSFT, NVDA, TSLA, …) — each US ticker also has **SEC EDGAR fundamentals** in its drawer: annual revenue/EPS/cash flow/assets/debt, **key ratios** (margins, YoY growth, ROE, debt/equity, book value/share), **valuation** (market cap, P/E, P/B, P/S, FCF & dividend yield — only from a *live* price) and the **recent SEC filing list**, all keyless |
| **United Kingdom** | LSE session badge + FTSE 100 / FTSE 250 + 24 LSE stocks (SHEL, AZN, HSBA, BP, …) — priced in pence like the LSE |
| **Crypto** | “Trades 24/7” badge + top 24 coins (CoinGecko keyless): price, 1h/24h/7d, market cap, volume, 7d sparkline + AI signal |
| **AI Picks** | Every analysed symbol ranked by AI score — filter by market, signal, min score, risk, R:R |
| **Watchlist** | ★ any asset from anywhere; stored in your browser (`localStorage`); **⬇ Export CSV** |
| **Alerts** | 🔔 price alerts (above/below a target) with distance-to-trigger, status pills, in-app toasts, optional **desktop notifications**, an opt-in **chime**, **suggested levels** (52-week high/low, pivots R1/S1, nearest support/resistance, ±5%) that fill the form on click, and a **trigger history** of what fired and at what price |
| **Portfolio** | Add holdings (qty + avg cost) → live P&L in USD, day move, weights, **portfolio risk** (covariance-based volatility from daily returns, max drawdown, Sharpe proxy, effective holdings, diversification ratio, **correlation heatmap**, per-holding share of risk), **AI portfolio review**, **backup export/import** and **⬇ Export CSV** (local + USD columns, TOTAL row) |

Tip: press **`/`** anywhere to jump to the search box, and `Esc` to close the search results or the detail drawer.

Every stock tab also shows a **market-stats strip**: market breadth (% of stocks above their 50-day average), the average AI score, and the top gainers / losers of the day (click a chip to open it). Crypto has the equivalent strip with 24h breadth, average move and top gainer/loser.

Every stock/index/coin card opens a **detail drawer**: interactive candlestick/line chart (1M–5Y) with SMA20/50, Bollinger Bands, volume, crosshair tooltip, **AI verdict** with factor breakdown, indicator tiles, support/resistance/pivots, the trade plan, and **related news headlines** (keyless Yahoo search, live-upgraded in your browser) with a **news mood** line (bullish / bearish / neutral counts, local lexicon sentiment) and per-headline tone dots.

---

## Zero API keys — how the data works

Every data source in this project is **keyless**. Verified working on 2026-12-31 (see [`docs/RESEARCH.md`](docs/RESEARCH.md) for the full browser research):

| What | Source | Key needed? | Notes |
|---|---|---|---|
| US / UK / India stocks, indices, crypto candles + quotes | **Yahoo Finance** `v8/finance/chart` | ❌ none | Works for `AAPL`, `BP.L` (GBp), `RELIANCE.NS` (INR), `^NSEI`, `BTC-USD`. No CORS → server-side proxy |
| Ticker search | **Yahoo Finance** `v1/finance/search` | ❌ none | Falls back to a local index of every known symbol |
| News headlines | **Yahoo Finance** `v1/finance/search` with `newsCount>0` | ❌ none | Same keyless endpoint; title, publisher, link, thumbnail, relative time |
| Crypto market caps, ranks, sparklines, history | **CoinGecko** keyless API | ❌ none | Shared-IP rate limit (~5–30 req/min) → cached 150 s |
| Crypto fallback quotes | **Kraken** public API | ❌ none | One batch call for the whole crypto universe, CORS-enabled |
| Browser-side live upgrade (when the server has no internet) | Yahoo via the **allorigins** public CORS proxy; CoinGecko/Kraken direct | ❌ none | Only used to replace demo data; all failed gracefully |

The old Yahoo `v7/finance/quote` endpoint now requires a cookie + crumb and is **not used** — only the keyless chart endpoint.

### Data resolution chain (per symbol)

```
1. GET /api/quote/:symbol          → live (Yahoo) when the server has internet
2. if that returns demo  → browser-direct live upgrade (Yahoo via allorigins / CoinGecko / Kraken)
3. if everything fails   → deterministic demo generator (labelled DEMO everywhere)
```

When the app runs inside an **egress-locked sandbox** (like the Arena preview), the server can't reach the internet, so it answers instantly with **clearly-labelled demo data**, and your browser upgrades the rows it can reach to live data in the background. The top-right badge always shows the truth: `LIVE`, `LIVE · browser proxy` or `DEMO data`.

---

## The AI engine (local · deterministic · explainable)

No LLM API key is required: `public/js/ai-engine.js` is a quantitative engine you can read end-to-end.

**Indicators** — SMA20/50/200, EMA12/26, RSI(14), MACD(12,26,9), Bollinger Bands(20,2), ATR(14), volume trend, annualised volatility, max drawdown, 1w/1m/3m/6m/1y returns, swing support/resistance, floor-trader pivots.

**10 weighted factors** (each scored −1…+1, total weight 100):

| Factor | Weight |
|---|---|
| Short-term trend (price vs 20-day, EMA12/26) | 18 |
| Medium-term trend (price vs 50-day, 60-bar slope) | 16 |
| Long-term trend (price vs 200-day) | 12 |
| RSI(14) momentum | 12 |
| Price momentum (3m & 6m) | 10 |
| MACD(12,26,9) | 8 |
| Volume trend | 8 |
| Volatility regime | 6 |
| Drawdown & recovery | 6 |
| Structure (support/resistance) | 6 |

**Score** = 50 + ½·Σ(weight × factor) → 0–100. **Signal**: ≥72 Strong Buy · ≥58 Buy · ≥43 Hold · ≥30 Sell · <30 Strong Sell. **Confidence** combines factor agreement, trend consistency and history depth. Missing data (e.g. <200 bars for SMA200) re-spreads the weight instead of failing.

**Trade plan**: entry zone around the nearest support / current price, stop loss 1.3–1.4×ATR away, targets at resistance / ATR extensions, risk:reward, max position size for a 1% portfolio risk, and a horizon. **Market Mood**: breadth (% of analysed names above their 50-day) + average score → Risk-On / Cautious / Risk-Off.

Every number in the verdict is computed from the candles — nothing is invented, and the factor breakdown shows the exact reading behind each score.

---

## Project structure

```
stocks-app/
├── server.js                 Express API: /api/quote, /api/quotes, /api/search, /api/news,
│                             /api/crypto/markets, /api/crypto/history, /api/health, /api/refresh
├── Dockerfile                production image (node:22-alpine, non-root, healthcheck)
├── LICENSE                   MIT
├── CHANGELOG.md              release history (1.0.0 → 1.5.0)
├── .nvmrc                    Node 22 (local development)
├── .github/workflows/ci.yml  CI: syntax check + tests on Node 20/22/24 + docker build
├── lib/
│   ├── cache.js              TTL cache + single-flight + rate limiter
│   ├── http.js               timeout fetch, concurrency limiter, circuit breaker
│   ├── yahoo.js              Yahoo chart, search + news provider (keyless)
│   ├── sec.js                SEC EDGAR company facts (keyless XBRL: revenue, EPS, cash, debt…)
│   ├── crypto.js             CoinGecko keyless → Kraken fallback provider
│   └── demo.js               deterministic demo market-data generator (offline fallback)
├── shared/                   ESM modules shared by server AND browser
│   ├── universe.js           curated tickers: India/US/UK/crypto, benchmarks, commodities
│   ├── yahoo.js              URL builders + response parsers (chart, search, news)
│   ├── session.js            market session clock (timezone-aware open/closed + countdowns)
│   ├── holidays.js           exchange holiday + early-close calendars (NSE/BSE, NYSE/Nasdaq, LSE; 2026–2027)
│   └── format.js             currency/percent/compact formatters (handles GBp pence!)
├── public/
│   ├── index.html            app shell (links the PWA manifest)
│   ├── manifest.webmanifest  PWA manifest (standalone, dark theme, SVG icons)
│   ├── icon.svg / icon-maskable.svg   app icons
│   ├── sw.js                 service worker: network-first app shell, /api never cached
│   ├── css/styles.css        dark trading-terminal theme, responsive
│   └── js/
│       ├── app.js            state, routing, data loading, events, polling
│       ├── api.js            data layer: backend → browser-direct upgrade → demo
│       ├── ai-engine.js      the local AI: indicators → factors → verdict → trade plan → regime
│       ├── chart.js          zero-dependency SVG candlestick chart with crosshair
│       ├── risk.js           portfolio risk: covariance vol, correlation matrix, drawdown, Sharpe, effective holdings
│       ├── drawer.js         detail drawer: chart + AI verdict + plan + levels + news
│       ├── alerts.js         price alerts: evaluate, distance, suggested levels, trigger history, sanitise
│       ├── sentiment.js      tiny local news-sentiment lexicon (scores headlines -1..1)
│       ├── csv.js            portfolio/watchlist CSV export (quoting + formula-injection guard)
│       ├── chime.js          opt-in WebAudio alert chime (two notes, no files)
│       ├── compare.js        watchlist comparison rows + best-in-column flags
│       ├── backup.js         backup serialise/parse/validate
│       └── views.js          HTML templates for every tab (+ market/crypto stats)
├── test/                     186 node:test suites (engine, data, API, live-path, SEC, SEC drawer UI, session, holidays, csv, risk, compare, jsdom UI smoke, features)
├── scripts/audit.js          25-step end-to-end UI audit (jsdom walk of every tab + interaction)
├── scripts/live-smoke.js     one real round-trip to Yahoo · CoinGecko · SEC EDGAR (skips offline, required in CI)
├── scripts/soak.js           soak runner: N× tests + audit, API concurrency burst, static assets, memory
├── docs/RESEARCH.md          browser research: which keyless APIs work, which don't
└── docs/REVIEW.md            manager review brief: features, architecture, quality evidence, limits
```

## Adding more tickers

Everything lives in **`shared/universe.js`**: add `[symbol, name, sector, demoBase]` to the relevant `*_RAW` list (India → `.NS`, UK → `.L`, US → plain ticker, crypto → `{ symbol, cg, name, sector, base }` with the CoinGecko id). The demo generator, search fallback, AI Picks and the API all pick it up automatically.

## Tests

```bash
npm test
```

- **AI engine**: SMA/EMA/RSI/MACD/Bollinger/ATR math, signal thresholds, bullish vs bearish scoring, plan invariants (stop below entry for longs, above for shorts, R:R > 0), determinism, market regime.
- **Data layer**: demo generator (OHLC consistency, weekends, weekly bars, determinism), Yahoo parser (meta + candles + null bars + errors), formatters (₹ grouping, pence, tiny crypto), chart geometry/SVG, all views render without `undefined`/`NaN`.
- **API**: every endpoint against a live ephemeral server, batch dedupe, bad-input rejection, caching, static assets, CORS.
- **UI smoke**: boots the real `app.js` in jsdom against the real API — dashboard, all tabs, AI Picks, portfolio form, detail drawer (chart + AI verdict + trade plan + news panel), search, watchlist persistence, alerts (add → trigger → toast → delete) and backup export/import through the UI.
- **Features** (`test/features.test.js`): news parsing from a Yahoo search fixture, sentiment scoring (positive/negative/negated headlines, summary labels), alert validation/threshold/one-shot triggering/distance/sanitising, suggested alert levels (correct side, deduped, capped), trigger history (dedupe/cap/sanitise), backup round-trip and rejection of non-backup files, top-mover ordering, movers excluding indices, market/crypto stat strips, session badges on every view, alerts view (active + triggered + empty states), backup controls on the portfolio view.
- **Server hardening**: security headers (`nosniff`, referrer policy), JSON 404 for unknown API routes (SPA fallback preserved for the app shell), friendly `400 Invalid JSON body` on malformed JSON, real port logging, graceful SIGINT/SIGTERM shutdown.
- **CSV** (`test/csv.test.js`): cell quoting, formula-injection guard (text `-cmd` prefixed, negative numbers left numeric), CRLF output, portfolio rows with FX conversion + weights + TOTAL row, avgCost fallback, watchlist rows/markets, dated filename sanitisation.
- **Sessions & holidays** (`test/session.test.js`): timezone-aware open/closed status and countdowns for NSE/BSE (IST), NYSE/NASDAQ (ET, incl. DST), LSE (GMT/BST), weekend rollover, 24/7 crypto, duration formatting, invalid input; **holiday calendars** — NSE/BSE 2026 (16 closures) & 2027 (10), NYSE/Nasdaq 2026/2027 (10 each, observed-date rules), LSE 2026/2027 (8 each, Christmas/Boxing Day substitutes), half days (LSE 12:30, NYSE 13:00), next-open skipping weekends *and* holidays, and the weekends-only fallback outside the covered years.
- **PWA**: manifest + both SVG icons are served and linked from the app shell; `/sw.js` is served and every one of its 22 precache URLs returns 200 (and every browser module is in the list).
- **Robustness** (`test/ai-engine.test.js`, `test/data.test.js`): `clamp()` is NaN-safe, `annualizedVolatility()` skips zero-price returns, `analyze()` stays finite with zero/missing volume or all-zero prices, and `renderChartSVG()` renders an empty state for empty candles and treats missing volume as 0 — hostile inputs can no longer leak `NaN` into the UI.
- **Sub-cent coin precision**: `roundPrice()` (in `shared/format.js`) keeps 4 significant digits below $1, so PEPE/SHIB prices, 24h ranges, ATHs and 168-point sparklines never round to `0` — covered on the demo generator (`test/data.test.js`), the CoinGecko normaliser and the live `/api/crypto/markets` payload (`test/live-path.test.js`).
- **Live provider paths** (`test/live-path.test.js`): stubs `fetch` with realistic Yahoo chart/search/news, CoinGecko markets/history and Kraken payloads and drives the real API end-to-end — live quote/batch/search/news/crypto/history, `mode: live` health, CoinGecko 429 → Kraken fallback, all-providers-down demo fallback, and breaker opening after 3 failures. This covers the code path the offline sandbox soak cannot reach.
- **Portfolio risk** (`test/risk.test.js`): `portfolioRisk()` weighted volatility / max drawdown / 1-year return / Sharpe proxy, inverse-Herfindahl effective holdings, per-holding share of risk (sums to 100), holdings without history excluded from the weighted figures, `trailingReturn()`, risk-label and score thresholds, and an end-to-end run over real demo quotes + analyses.
- **SEC EDGAR derived metrics + filings** (`test/sec.test.js`): previous-year annual figures drive YoY growth (10-Q quarters never do), margins/ROE/debt-to-equity/book-value maths, valuation only from a live price (`P/E = price / EPS`, market cap = shares × price, negative EPS → no P/E, missing shares → no market cap), the columnar `filings.recent` → rows parser (10-K and 10-Q always kept, sec.gov links, garbage in → `null`), and the route returning metrics + filings even without a live price.
- **SEC drawer UI** (`test/sec-ui.test.js`, jsdom): the panel renders facts, key ratios, valuation tiles, filing links (`https://www.sec.gov/…`, `rel=noopener`), shows no valuation when the price is not live, and shows the honest note when the SEC is unreachable — with no `NaN`/`undefined` anywhere.
- **SEC EDGAR fundamentals** (`test/sec.test.js`, stubbed `fetch`): latest 10-K annual figures are picked over the 10-Q quarter, free cash flow = operating cash flow − capex, `dei` share counts, missing concepts stay `null` (never `NaN`), CIK resolution + caching, unknown/non-US tickers and network failure throw honestly, and the `/api/fundamentals/:symbol` route answers `live:false` + a reason instead of a 5xx.
- **Watchlist comparison** (`test/compare.test.js`): `compareRows()` sorts by AI score, flags best-in-column (highest score/return/RSI, lowest volatility), keeps symbols without analysis last and out of every "best", drops junk rows, and `comparableCount()` decides whether the table renders.
- **Correlation & covariance risk** (`test/risk.test.js`): `dailyReturns()` / `annualisedFromReturns()` / `correlationOf()` (Pearson on timestamp-aligned daily returns, `null` below 30 overlapping sessions or for a flat leg) and `covarianceRisk()` — covariance volatility σ = √(wᵀΣw), Euler risk contributions that sum to 100, diversification ratio, and a strict fallback to the weighted average whenever any pair cannot be measured or fewer than two holdings have history.
- **Soak** (`npm run soak`, 30× locally / 3× in CI): repeats the full test suite + UI audit, checks every `index.html` ref and manifest icon returns 200, bursts 340 API requests at 24-way concurrency (all statuses correct, 0 5xx, p50 ≈ 35 ms), and samples server memory.
- **UI audit** (`npm run audit`, also in CI): boots the real `app.js` in jsdom against the real API and walks every tab plus search (incl. empty-symbol Enter and the `/` shortcut), card click, keyboard activation, sort, picks filter, star toggle, holdings, cash, alerts (add/trigger/toast/chime/remove, suggested-level chips filling the form, trigger history + clear), SEC EDGAR fundamentals in the drawer, backup reject + restore, CSV + backup downloads and refresh — failing on any leaked `undefined`/`NaN`, timeout or collected error.

## Notes & limits (honest fine print)

- Yahoo Finance's endpoints are **unofficial** and meant for personal use — they can throttle (429) or change without notice; the app caches aggressively and falls back gracefully.
- CoinGecko's keyless tier is shared-IP rate limited (~5–30 calls/min); the app makes 1 call per ~2.5 min for the crypto list.
- Quotes are **delayed/indicative**, not real-time exchange data.
- LSE stocks are quoted in **pence** (`GBp`, e.g. `BP.L` = 575.70p) — the UI shows them as pence and converts to pounds only for USD portfolio totals.
- Portfolio values are converted to USD with live FX (Yahoo) or static fallback rates; mixing currencies is approximate by nature.
- **Price alerts run in your open browser tab** (polled every 60s with the other quotes) — they are a convenience, not a guaranteed notification service. Keep the tab open; optional desktop notifications need your browser's permission. The trigger history is local to this browser and capped at 60 entries.
- **Market sessions** are the regular exchange hours (India 09:15–15:30 IST, US 09:30–16:00 ET, UK 08:00–16:30 local, crypto 24/7), computed from your device's timezone database, **plus exchange holidays and early closes from hard-coded 2026–2027 calendars** (NSE/BSE, NYSE/Nasdaq, LSE — sources in `shared/holidays.js`). Exchanges can add a closure at short notice (NSE did in January 2026), and dates beyond 2027 fall back to weekends only — the session strip says which of the two applies.
- **Offline shell**: the service worker is **network-first** for same-origin files (fresh code when online, cached shell when offline) and **never caches `/api/*`** — market data must always be live. Bump `VERSION` in `public/sw.js` when the shell changes. It only registers on `https:`/`http:` origins.
- **CSV export** runs fully in the browser; text cells starting with `= + - @` get an apostrophe prefix so a malicious name can't execute as a spreadsheet formula (numeric cells are left numeric).
- **Alert chime** is off by default; the two-note WebAudio blip only plays after you toggle it on and after a user gesture (browser autoplay rules).
- **News mood** is a transparent keyword lexicon with simple negation handling — not an LLM and not a prediction. It scores the headline text, nothing else.
- **News** comes from Yahoo Finance's keyless search endpoint. It opens in a new tab; StockPilot does not endorse third-party content. If the server can't reach Yahoo, the browser retries through the public allorigins proxy and labels the source accordingly.
- This is an educational tool, **not financial advice**.
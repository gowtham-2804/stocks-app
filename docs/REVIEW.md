# StockPilot AI — Manager Review Brief

**One-liner:** a full-stack AI stock & crypto assistant covering **India, US, UK and crypto** that runs with **zero API keys**, works offline, and is covered by **186 automated tests** plus a **25-step end-to-end UI audit** and a **100× soak run**.

---

## 1. What it does

| Area | What you get |
|---|---|
| **Markets** | India (NSE/BSE), United States (NYSE/NASDAQ), United Kingdom (LSE, priced in pence), Crypto (top 24 coins) |
| **AI engine** | 10 weighted technical factors (SMA/EMA/RSI/MACD/Bollinger/ATR/volatility/momentum/52-week range/volume trend) → 0–100 score, Strong Buy → Strong Sell verdict, confidence, plain-English explanation, trade plan (entry/stop/targets/R:R/position size) and a market-regime meter |
| **Detail drawer** | SVG candlestick/line chart (1M–5Y, SMA20/50, Bollinger, volume, crosshair), indicator tiles, support/resistance/pivots, trade plan, **keyless related news** with a local sentiment "news mood" |
| **Market tabs** | Breadth, average AI score, top gainers/losers, and **live session clocks** (open/closed + countdowns, timezone-aware) |
| **Tools** | AI Picks screener, watchlist, portfolio (P&L in USD, AI review), **price alerts** (toasts + optional desktop notifications + opt-in chime), **backup export/import**, **CSV export** (portfolio & watchlist) |
| **Platform** | PWA (installable, **offline app shell**), responsive dark UI, keyboard-accessible cards, no build step, no CDN, no inline scripts |

> Educational tool — **not financial advice**. All data is delayed/indicative and sourced from keyless public endpoints.

## 2. Architecture

```
Browser (vanilla ES modules, no framework, no build step)
 ├─ public/js/app.js        state, routing, 60s polling, events, toasts, persistence
 ├─ public/js/api.js        backend → browser-direct live upgrade → demo (all labelled)
 ├─ public/js/ai-engine.js  indicators → factors → verdict → trade plan → regime
 ├─ public/js/views.js      HTML templates for all 9 tabs
 ├─ public/js/risk.js       portfolio risk: covariance vol + correlation matrix, drawdown, Sharpe, effective holdings
├─ public/js/compare.js    watchlist comparison rows + best-in-column flags
├─ lib/sec.js              SEC EDGAR company facts + submissions (keyless XBRL: revenue, EPS, cash flow, debt, shares, derived ratios, filings)
├─ scripts/live-smoke.js   one real round-trip to Yahoo · CoinGecko · SEC EDGAR (skips offline, required in CI)
├─ shared/holidays.js      exchange holiday + early-close calendars (NSE/BSE, NYSE/Nasdaq, LSE; 2026–2027)
 ├─ public/js/drawer.js     detail drawer (chart + verdict + plan + news)
 └─ shared/*.js             universe, format, yahoo parsers, session clock (server + browser)
            │  fetch /api/*  (relative URLs)
            ▼
Express server (server.js)
 ├─ lib/yahoo.js      Yahoo v8 chart · v1 search · news (keyless, circuit breakers)
 ├─ lib/crypto.js     CoinGecko keyless → Kraken fallback
 ├─ lib/demo.js       deterministic demo generator (offline fallback, labelled)
 ├─ lib/cache.js      TTL caches + single-flight + rate limiter
 └─ /api/*            quote, quotes, search, news, crypto markets/history, health, refresh
```

**Data resolution chain (every symbol):** `server live` → `browser-direct live upgrade` (public CORS proxy / CoinGecko / Kraken) → `deterministic demo`. Every quote carries `live` and `source`; the UI shows a banner and per-row badges.

## 3. Zero API keys — verified

- **Yahoo Finance** `v8/finance/chart`, `v1/finance/search`, `v1/finance/search?newsCount>0` — all keyless.
- **CoinGecko** keyless market data + history; **Kraken** public ticker API as fallback.
- **allorigins** public CORS proxy used *only* to upgrade demo data in sandboxed previews.
- Yahoo `v7/finance/quote` (needs cookie + crumb), stooq CSV and codetabs were tested and **excluded** (see `docs/RESEARCH.md`).

## 4. Quality evidence

| Check | How | Result |
|---|---|---|
| Unit + integration tests | `npm test` (Node's built-in runner, Node 20 / 22 / 24) | **186 pass, 0 fail** |
| End-to-end UI audit | `npm run audit` (boots the real app in jsdom against the real API, walks all 9 tabs + search/drawer/keyboard/holdings/alerts/backup/CSV/refresh + the `/` search shortcut) | **23/23 steps, 0 errors** |
| Soak (100×) | `npm run soak` — full tests + audit per run, 340-request burst @ 24 concurrency, static-asset check, memory sampling | **100/100 clean, 0 5xx, p50 ≈ 26 ms, RSS delta ≈ 33 MB** |
| Live provider paths | `test/live-path.test.js` — stubbed Yahoo/CoinGecko/Kraken payloads through the real endpoints (incl. 429 → Kraken fallback and breaker opening) | **9/9 pass** |
| Syntax check | `npm run lint` | every JS file parses |
| CI | `.github/workflows/ci.yml` — Node 20 / 22 / 24: syntax, tests, audit, docker build | green |
| Container | `Dockerfile` (node:22-alpine, non-root, healthcheck) | builds |
| Runtime health | `GET /api/health` — mode + per-provider circuit-breaker state + cache sizes | served |

Test suites: engine math · data parsers/formatters · CSV · sessions · sentiment · API endpoints · jsdom UI smoke · feature views.

## 5. Security & privacy posture

- **No accounts, no cookies, no analytics, no third-party scripts.** User data (watchlist, portfolio, cash, alerts, sound preference) lives in `localStorage` only; backup/CSV files are generated and read **in the browser**.
- Server sets `X-Content-Type-Options: nosniff` and `Referrer-Policy`, disables `x-powered-by`, validates every symbol (`isSafeSymbol`) and coin id, caps JSON bodies at 64 KB, rate-limits the API (300 req/min/IP), and returns **JSON 404s** for unknown API routes.
- Client escapes all interpolated text (`esc()`), news links are restricted to `http(s)` and opened with `noopener noreferrer`, CSV cells are quoted and guarded against formula injection, backups are validated/sanitised on import.
- Error containment: views fall back to the dashboard if one fails to render; unexpected errors surface as toasts instead of a blank page; the server sanitises 5xx messages in production.

## 6. How to run

```bash
npm install
npm start            # http://localhost:3000  (no .env, no keys)
npm test             # 186 tests
npm run audit        # 25-step UI audit (jsdom walk)
npm run soak         # 30× soak: tests + audit, API burst, static assets, memory (CI runs 3×)
npm run lint         # syntax check
npm run live-smoke   # real Yahoo / CoinGecko / SEC EDGAR round-trip (skips when offline; CI requires it)
docker build -t stockpilot-ai . && docker run -p 3000:3000 stockpilot-ai
```

## 7. Known limitations (honest fine print)

- **Data** is delayed/indicative from unofficial keyless endpoints; Yahoo may throttle (429) — the app caches aggressively and falls back to labelled demo data.
- **Market sessions** use regular exchange hours plus hard-coded **holiday and early-close calendars for 2026–2027** (NSE/BSE, NYSE/Nasdaq, LSE). Exchanges can add closures at short notice, and years beyond the covered window fall back to weekends only — the UI labels which applies.
- **News sentiment** is a transparent keyword lexicon with negation handling — not an LLM, not a prediction.
- **Price alerts** are evaluated in the open browser tab (every 60s); notifications require permission; alerts are a convenience, not a guaranteed service. **Suggested levels** come from the symbol's own technical levels (not a forecast), and the trigger history is local to the browser (capped at 60 entries).
- **Fundamentals** come from SEC EDGAR XBRL company facts — **US filers only**, latest **10-K** annual figures as filed (not restated or adjusted); ratios are plain arithmetic on those figures and **valuation needs a live price** (never the offline demo quote). Non-US tickers and SEC outages get an honest note instead of numbers.
- **Portfolio FX** uses live rates when available, static fallbacks otherwise; mixing currencies is approximate.
- **Portfolio risk** volatility/correlation come from daily closes only (no dividends, no FX hedging, no interest rates), estimated over the last ~1 year of overlapping sessions; when any pair cannot be measured the panel falls back to the USD-weighted average and says so. It is a read-out, not a VaR/stress model.
- **Browser-direct upgrade** relies on a public CORS proxy (allorigins) when the server itself is offline — a privacy caveat, clearly labelled in the UI.

## 8. Suggested next steps

1. ✅ Exchange-holiday calendar (hard-coded per-market lists, still keyless) — **shipped in v1.9.0**.
2. ✅ Alert history log + per-symbol alert suggestions from support/resistance levels — **shipped in v1.8.0**.
3. ✅ Watchlist comparison table (score/volatility/RSI side-by-side) — **shipped in v1.9.0**.
4. Optional LLM summariser behind a user-supplied key (feature-flagged, never required).
5. Playwright end-to-end suite against a real browser (the jsdom audit is the current substitute).
6. Extend the holiday calendar to 2028+ (NYSE already publishes 2028; NSE/BSE publish each December).
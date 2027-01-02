# Changelog

All notable changes to **StockPilot AI** are recorded here. The project follows
[semantic versioning](https://semver.org): **MAJOR.MINOR.PATCH**.

---

## [1.11.0] — 2026-12-31

### Added — derived ratios, valuation and recent SEC filings

Search result: the SEC's `submissions` endpoint
(`data.sec.gov/submissions/CIK##########.json`) is the same keyless, public
contract as companyfacts, and every free "fundamentals API" that publishes
valuation ratios says the same thing — **the SEC has no prices, so market cap
and P/E are missing**. Both gaps are now closed, still with zero API keys.

- **Year-on-year growth** — `parseCompanyFacts` now also picks the *previous*
  annual period (same 10-K preference and 300–400 day window, deduplicated by
  period end, rejected if it is not 200–500 days earlier), so
  `revenueGrowth`, `netIncomeGrowth`, `epsGrowth` and `freeCashFlowGrowth` are
  real YoY numbers. Growth off a negative or zero base is `null`, not a
  nonsense percentage.
- **`deriveMetrics(facts, previous)`** — gross / operating / net / FCF margins,
  ROE, debt-to-equity and book value per share. Missing inputs are `null`.
- **`deriveValuation(facts, price)`** — market cap (shares × price), P/E
  (price / diluted EPS), price-to-book, price-to-sales, FCF yield and dividend
  yield (from `CommonStockDividendsPerShareDeclared`). The route only calls it
  when the quote is **live**; with a demo price it returns `valuation: null`
  and `valuationNote: 'needs-live-price'`, so a P/E is never faked.
- **`secFilings(cik)` + `parseSubmissions()`** — the columnar
  `filings.recent` block (parallel arrays) is zipped into rows, the newest
  10-K and 10-Q are always kept, the rest is filled with the most recent other
  filings, and each row links to `sec.gov/Archives/edgar/data/<cik>/<accession>/<document>`.
  Cached 30 min; if that endpoint hiccups the fundamentals still load and the
  panel says the filing list could not be loaded.
- **Drawer** — the Fundamentals panel now shows the annual table, a *Key
  ratios* tile grid (vs the prior fiscal year), a *Valuation* tile grid (with
  the live price and the SEC inputs it used), and a *Recent SEC filings* list.
- **Drawer UX** — non-US symbols show the "not a US-listed company" note
  directly, with no button that could only fail.

### Fixed

- **Flaky test found by running** — `suggestLevels` asserted "at least one ±pct
  anchor", but the demo quote is seeded by the day, so on 2026-12-31 the named
  levels (52-week low 0.6% below the price, pivot S1, R1, resistance) filled
  all four slots and the anchors never survived the cap. The app behaviour is
  correct (named levels beat generic ones), so the test now checks the anchors
  on a bare quote (`{ price: 100 }` → exactly `95` and `105`) and only requires
  the capped list to be drawn from the generated set.

### Added — live provider smoke

- **`scripts/live-smoke.js`** (`npm run live-smoke`) — the one place that makes
  real requests: SEC ticker map, companyfacts + filings for AAPL, the
  non-US 404 path, a live Yahoo chart, CoinGecko markets, and the
  `/api/fundamentals/AAPL` route with its valuation cross-checked against
  `deriveValuation`. Offline it prints `LIVE SMOKE SKIPPED` and exits 0;
  CI runs it with `LIVE_SMOKE_REQUIRED=1` in a new `live-smoke` job, so a
  broken upstream is caught there rather than in a stub.
- **Tests** — `test/sec.test.js` grew from 6 to **11** tests (previous-year
  growth, metrics maths, valuation maths, submissions parsing, route with and
  without a live price) and new **`test/sec-ui.test.js`** (3 jsdom tests) drives
  the real drawer with a full SEC payload: ratios, valuation tiles, filing
  links, no-valuation note and the unreachable-SEC note, asserting no
  `NaN`/`undefined` leaks.

### Verified

- **186 tests** (Node 22 and Node 24), UI audit **25/25**, lint clean,
  service worker cache `sp-shell-v6 → sp-shell-v7`.

---

## [1.10.0] — 2026-12-31

### Added — SEC EDGAR fundamentals (keyless, US filers)

The app had **no fundamentals at all**. The SEC publishes XBRL company facts
for every US filer and asks only for a declared `User-Agent` — no key, no
account — so that gap is now filled.

- **`lib/sec.js`** — `secTickerMap()` (ticker → CIK from
  `sec.gov/files/company_tickers.json`, cached 12 h), `secCompanyFacts` fetch +
  `parseCompanyFacts()` and `secFundamentals(symbol)`. Picks the **latest annual
  10-K** figures for revenue, gross profit, operating income, net income, EPS
  (diluted/basic), operating cash flow, capex, total assets, cash, equity,
  long-term debt and shares outstanding (`dei` namespace), plus **free cash
  flow = operating cash flow − capex** when both cover the same period.
  Quarterly 10-Q periods never win over the annual 10-K; missing concepts stay
  `null` (never `NaN`).
- **`GET /api/fundamentals/:symbol`** — always answers 200: live data when the
  SEC is reachable, otherwise `{ live: false, reason: 'not-us-listed' | 'unavailable', error }`
  so the UI can be honest instead of inventing numbers. `POST /api/refresh`
  clears the cache.
- **Detail drawer** — a *Fundamentals* panel with a **Load fundamentals** button
  (fetched on demand, so nothing heavy runs unless asked), showing the latest
  annual figures with form/fiscal-year/filed date, and an honest note for non-US
  tickers or SEC outages.
- **Tests** — new `test/sec.test.js` (6 tests, stubbed `fetch` with realistic
  SEC payloads): 10-K vs 10-Q selection, FCF arithmetic, `dei` shares, missing
  concepts, CIK resolution + caching, unknown ticker / network failure, and the
  route's live / not-us-listed / SEC-down / invalid-symbol behaviour.
- **UI audit** — two new steps: opens a US drawer, clicks *Load fundamentals*,
  and accepts either the live table (with ≥4 rows and a revenue row when the SEC
  answers) or the honest unavailable note, asserting the source is named and
  nothing leaks `NaN` — verified it fails (23/24) when the button is disabled;
  plus a non-US drawer check that explains the SEC limitation and offers no
  button. A cold SEC round-trip is covered by the audit's 25 s wait (SEC calls
  time out after 6 s for the ticker map and 9 s for company facts, client 10 s),
  and every failed audit step / captured soak failure now emits a `::error::`
  workflow command so CI failures stay readable through the API.
- **UX** — non-US symbols (NSE/BSE/LSE/crypto/commodities) show the "not a
  US-listed company" note directly instead of a button that could only fail.

Total: **178 tests**, 25 audit steps, service worker cache `sp-shell-v5` → `sp-shell-v6`.

---

## [1.9.0] — 2026-12-31

### Added — exchange holiday calendar (removes the "holidays not modelled" caveat)

`shared/holidays.js` holds hard-coded, keyless calendars for **NSE/BSE, NYSE/Nasdaq
and LSE**, covering **2026 and 2027**, sourced from the exchanges' own notices
(NSE circulars 172/2025 + 72260/2026 and 173/2026 + 179/2026, BSE notice
20261222-8, NYSE *Holidays & Trading Hours*, LSE business-days calendar):

- **Full-day closures**: India 16 (2026) / 10 (2027, incl. Diwali Laxmi Pujan
  Muhurat trading), US 10 / 10 (with observed-date rules: Juneteenth and
  Christmas move to the Friday before, Independence Day to the Monday after),
  UK 8 / 8 (Christmas/Boxing Day substitutes on 27–28 Dec 2027).
- **Half days**: LSE 12:30 (24 & 31 Dec), NYSE/Nasdaq 13:00 (day after
  Thanksgiving, Christmas Eve) — the session now says
  `early close 13:00 · 3h left` and labels the market `open (early close)`.
- `sessionStatus()` gained `holiday`, `earlyClose`, `earlyCloseName` and
  `calendarCovered`; the **next-open calculation skips weekends *and*
  holidays** (e.g. after the 31 Dec 2026 US close the next open is Mon 4 Jan,
  not Fri 1 Jan), and the dashboard strip shows the holiday name + whether the
  calendar covers the year. Outside 2026–2027 it falls back to weekends only
  and says so.
- `holidayFor` / `halfDayFor` / `nextHoliday` / `localDateStr` / `addDays`
  exported for reuse and tests.

### Added — watchlist comparison table

`public/js/compare.js` + a **Side-by-side comparison** panel on the Watchlist
tab: every saved symbol in one table (price, AI score, verdict chip, RSI,
volatility, 1-year return, 52-week range position) with the **best value in
each column highlighted** (★). Symbols without an analysis are listed last and
can never win a column; the panel only renders when at least two symbols have
data.

### Tests & guard rails

- `test/session.test.js` 11 → 16 tests: calendar completeness (counts, unique
  real dates, observed-date rules), `holidayFor`/`halfDayFor`/`nextHoliday`,
  India holidays + next-open skipping a three-day cluster, US holidays + 13:00
  early close, UK bank holidays + 12:30 half days, and the weekends-only
  fallback outside the covered years.
- **`test/compare.test.js`** (4 tests): score ordering, best-in-column flags,
  symbols without analysis sorted last and never best, empty/junk input,
  `comparableCount()`.
- UI audit: the watchlist step now opens the Watchlist tab and asserts the
  comparison table renders with highlights and no `NaN`/`undefined` — verified
  it fails (22/23) when the panel is disabled.
- Service worker precaches the two new modules, cache `sp-shell-v4` → `sp-shell-v5`.

Total: **172 tests**, 23 audit steps.

---

## [1.8.0] — 2026-12-31

### Added — suggested alert levels + trigger history

The Alerts tab was a bare "type a price" form. It now suggests sensible levels
from the symbol's own data and remembers what fired.

- **`suggestLevels(quote, analysis, { pct = 5, max = 4 })`** (`public/js/alerts.js`)
  — candidate alerts from the **52-week high/low**, **pivot R1/S1**, the nearest
  **support/resistance** and **±5%** from the current price. Only levels on the
  correct side of the price are offered (an "above" alert must be above the
  price), near-duplicates on the same side are dropped, named levels outrank the
  generic ±pct ones at equal distance, and the result is capped at 4.
- **Suggestion chips** in the alert form: typing a symbol fills a strip of
  `▲/▼ price · reason` chips; clicking one fills the form's direction + price.
  Updates in place (no re-render while typing).
- **Trigger history**: every fired alert is appended (newest first, deduped by
  alert id, capped at 60) with the **price when it hit**; the Alerts tab shows
  the last 12 in a *Trigger history* table with a **Clear history** button, and
  *Your alerts* gained a **Clear triggered** button.
- **Backup** now includes alert history (optional field, old backups still
  import cleanly).
- **Tests** (`test/features.test.js`, 24 → 32): suggestion sides/dedupe/cap,
  52-week levels, `max` + missing-quote handling, history dedupe/cap/junk,
  `sanitizeHistory`, backup round-trip with history, and the alerts view
  (suggestion strip, history table capped at 12 rows, clear buttons absent when
  there is nothing to clear).
- **UI audit** now types a symbol, clicks a suggested chip, checks the form was
  filled, finds the trigger in the history panel, clears the history and checks
  the clear persisted — verified it fails (22/23) when the suggestion strip is
  disabled.

Total: **162 tests**, 23 audit steps, service worker cache `sp-shell-v3` → `sp-shell-v4`.

---

## [1.7.0] — 2026-12-31

### Added — covariance-based portfolio risk (removes the "correlation not modelled" caveat)

The risk panel previously said *"correlation between holdings is not modelled"* —
now it is, from data the app already has: each holding's own daily closes.

- **`dailyReturns(candles)`** — daily simple returns from candles (falls back to
  the candle index when `t` is missing), **`annualisedFromReturns()`** — σ from a
  return series, **`correlationOf(a, b)`** — Pearson correlation on
  timestamp-aligned returns, `null` below 30 overlapping sessions or for a flat
  leg (unknown is never treated as "uncorrelated").
- **`covarianceRisk(rows)`** — covariance matrix from each leg's σ and ρ,
  portfolio volatility `σp = √(wᵀΣw)`, **Euler risk contributions** (they sum to
  100), and a **diversification ratio** (`Σwᵢσᵢ / σp`). Returns `null` when any
  pair cannot be measured or fewer than two holdings have history.
- **`portfolioRisk()`** now reports `volatilityMode` (`'covariance' | 'weighted'`),
  `diversificationRatio` and a `correlation` matrix; the headline volatility,
  risk label, Sharpe and risk shares use the covariance figures when available
  and fall back to the previous weighted average otherwise.
- **UI**: the Portfolio risk panel gains a 5th tile (diversification ratio), a
  **correlation heatmap** (red = move together, green = move against, `—` where
  there is not enough overlap) and an updated disclaimer describing what is and
  isn't modelled; the AI review flags any pair with ρ ≥ 0.75.
- **Tests**: `test/risk.test.js` grows 11 → 20 tests (`dailyReturns`,
  `annualisedFromReturns`, `correlationOf` ±1 / ~0 / undefined cases, covariance
  volatility vs the closed-form two-asset formula, Euler contributions summing to
  100, insufficient/non-overlapping histories, and the weighted fallback).
- **UI audit** now adds a second holding and asserts the diversification tile,
  the correlation matrix and the `covariance-based` label — verified it fails
  (22/23) when the heatmap is removed.

Total: **155 tests**, 23 audit steps, service worker cache `sp-shell-v2` → `sp-shell-v3`.

---

## [1.6.1] — 2026-12-31

### Fixed — CI-only flake in the smoke test (`main` went red after the v1.6.0 merge)

The soak step of `test (20)` failed once on `main` while the same commit passed
on the PR run. The cause was **not** a product bug: the smoke test asserted
*demo-specific* values, which only hold while Yahoo is unreachable — and GitHub
runners do have internet, so Yahoo is intermittently reachable there.

- **`575.70p`** — the UK view test asserted the literal demo price of BP.L. With a
  live Yahoo quote the price differs, so the assertion failed at random. It now
  asserts what actually matters: the BP.L card renders its price in **pence**
  (`/^\d+(\.\d+)?p$/`), which holds for demo *and* live quotes.
- **`'Nifty 50'`** — the benchmark name comes from Yahoo live (`NIFTY 50`) and
  from the demo universe (`Nifty 50`); the dashboard wait now matches case-
  insensitively.
- **Search ordering** — `/api/search?q=reliance` asserted `RELIANCE.NS` is the
  *first* hit, which only holds for the local index; it now asserts the symbol is
  present, whatever the live ranking.
- **Timing** — the smoke test's `waitFor` default went 8 s → 15 s and the 100+
  symbol equity preload wait 8 s → 30 s: against live Yahoo the preload is
  genuinely slower (100+ upstream calls through the 6-slot limiter).

### Added — the soak failure is now readable from CI

- `scripts/soak.js` mirrors its report (including the captured first failures)
  into `$GITHUB_STEP_SUMMARY`, so the failing step's text shows up on the
  check-run even when raw job logs are unreachable through the API.
- CI pipes the soak through `tee soak.log` with `pipefail` (so a failure can't
  be masked) and uploads `soak.log` as an artifact on failure.

---

## [1.6.0] — 2026-12-31

### Added — portfolio risk panel

- **Portfolio risk** (`public/js/risk.js` + a new panel on the Portfolio tab):
  - **Volatility (annualised)** — USD-weighted average of each holding's own
    volatility, with a Low / Moderate / High / Very high label and a 0–100 risk score.
  - **Max drawdown** — weighted average of each holding's trailing 12-month drawdown.
  - **Sharpe (1y proxy)** — `(weighted 1-year return − 4.5% cash) ÷ volatility`,
    with the 1-year return taken from each holding's own analysis (falling back to
    its candles).
  - **Effective holdings** — inverse Herfindahl (`1 / Σ w²`), so a concentrated
    book shows up as a small number of "real" positions.
  - **Share of risk** — per-holding contribution to portfolio volatility (sums to 100).
  - Two new AI-review bullets: high portfolio volatility (with the biggest risk
    contributor) and low effective holdings.
- The panel states its own limit: these are weighted averages, **correlation
  between holdings is not modelled** — a quick read-out, not a VaR model.
- **`test/risk.test.js`** (11 tests): empty portfolio, single holding, USD weighting,
  inverse-Herfindahl, holdings without history, zero/negative USD rows, Sharpe edge
  cases, candle fallback, risk labels/scores, `trailingReturn()`, and an
  end-to-end run over real demo quotes + analyses.
- **UI audit** now asserts the risk panel renders (tiles + no `NaN`/`undefined`).
- **100× soak on the release commit** (`node scripts/soak.js 100`): **SOAK PASSED** —
  100/100 clean test runs (145 tests, avg 5715 ms) and 100/100 clean UI audits
  (avg 4076 ms); all `index.html` refs + manifest icons returned 200; API burst of
  340 requests @ 24 concurrent had correct statuses with 0 5xx (p50 26 ms · p95
  90 ms · max 185 ms); server RSS delta over the burst 32.9 MB.
- **Service worker** precaches `/js/risk.js` (`sp-shell-v1` → `sp-shell-v2`), and the
  SW test now enumerates *every* file in `public/js` so a new module can never be
  forgotten again.

---

## [1.5.0] — 2026-12-31

### Fixed — robustness against degenerate market data

A hostile-input sweep of the pure modules (zero volume, missing volume, all-zero
prices, flat series, empty candle lists) found three ways a bad data point could
poison the UI with `NaN`:

- **`analyze()` returned `NaN` when volume was 0 or missing** — the volume-trend
  factor computed `avgVol20 / avgVol50` = `0 / 0`, and `clamp(NaN, …)` happily
  propagated it into the composite 0–100 score. The app is built to survive any
  keyless provider response, so every factor is now guaranteed finite.
- **`annualizedVolatility()` returned `NaN` on zero prices** — `0 / 0` returns
  were included in the standard deviation. Non-finite returns are skipped and
  the function returns `null` when fewer than two usable returns remain.
- **`renderChartSVG()` threw on an empty candle list and leaked `NaN` when
  candles had no `v` (volume) field** — empty data now renders a friendly
  "No chart data" SVG, and missing volume is treated as `0`.

### Fixed — test runner reliability (false-green risk)

- **`--test-force-exit` dropped tests intermittently.** With the flag, Node's
  test runner exits as soon as the *fast* child processes finish, while slower
  files (notably `app-smoke.test.js`) are still running — the suite reported
  **126 tests instead of 134** on some runs (8 tests silently missing, so a
  failure in those files could have gone unnoticed). The flag is now removed
  from `npm test`, CI and the soak runner, and every test file exits cleanly on
  its own:
  - `test/app-smoke.test.js` closed the server *before* force-closing its
    keep-alive sockets and never stopped the app's one-shot timers.
  - `public/js/app.js` now tracks every one-shot timer (toasts, download
    object-URL revokes, refresh spinners) in a `tempTimers` set that
    `destroy()` cancels, and `destroy()` also aborts in-flight client requests.
  - `public/js/api.js` tracks pending `AbortController`s (`abortPendingRequests()`)
    and `unref()`s its timeout timers so a pending timeout can never keep the
    Node event loop (or a test run) alive.
- **Soak guard**: `scripts/soak.js` now fails if any pass runs a different
  number of tests than the first — a dropped test can never look like a pass.
- Smoke test now exits in ~3.8 s instead of ~12.5 s; the full suite runs in
  ~6 s.

- **Soak on Node 24**: the soak runner now forces `--test-reporter=tap` —
  Node 24's default test reporter is the spec reporter (`ℹ tests 134`) instead
  of TAP (`# tests 134`), which the soak's parsing relied on.

### Added

- **`/` keyboard shortcut** — press `/` anywhere to jump to the search box
  (ignored while typing in a field). Verified by a new UI-audit step.
- **`CHANGELOG.md`** (this file).
- **Unit tests for `roundPrice()`** — sub-cent prices keep 4–5 significant digits,
  `null`/`NaN`/`Infinity` return `null`, idempotent.
- **Robustness tests** — `clamp()` NaN/Infinity handling, zero-volume and
  all-zero-price `analyze()` results, empty-chart and missing-volume SVGs.

### Changed

- **CI modernised**: `actions/checkout@v7` + `actions/setup-node@v7` (Node 24
  runtime, removes the Node 20 deprecation warning) and the test matrix is now
  **Node 20 / 22 / 24** — the suite passes on all three (134 tests).
- **Dockerfile**: reproducible `npm ci --omit=dev` instead of `npm install`.
- **`.nvmrc`** pins Node 22 for local development.
- README / docs updated: test count **134**, UI audit **23 steps**, CI matrix.

---

## [1.4.1] — 2026-12-31

### Fixed

- **Sub-cent coin prices rounded to zero** (`price: 0` for PEPE/SHIB) — the
  fixed 4-decimal `round4()` collapsed `$0.00001234` to `0`, which broke
  `price > 0` checks, the AI engine and the UI. This was the cause of the
  failing `test (20)` / `test (22)` CI job (live CoinGecko path only; the
  offline demo path never rounded `price`).
- New shared **`roundPrice()`** (`shared/format.js`): 4 decimals for values
  ≥ $1, 4–5 significant digits below $1. Applied to live CoinGecko prices,
  sparklines and 24h change, Kraken prices, crypto history candles and the
  demo generator (prices, OHLC, 24h range, ATH, sparklines, quotes).
- Regression tests on the demo markets and the live CoinGecko fixture.

---

## [1.4.0] — 2026-12-31

### Added

- **30× soak runner** (`npm run soak`) — repeats the full test suite and UI
  audit, checks every `index.html` reference and manifest icon returns 200,
  bursts 340 API requests at 24-way concurrency (all statuses correct, 0 5xx),
  sweeps 8000 requests and samples server RSS.
- **Live-provider integration tests** (`test/live-path.test.js`) — stub `fetch`
  with realistic Yahoo chart/search/news, CoinGecko markets/history and Kraken
  payloads and drive the real API end-to-end: live quote/batch/search/news/
  crypto/history, `mode: live` health, CoinGecko 429 → Kraken fallback,
  all-providers-down demo fallback, breaker opening after 3 failures.
- Soak step in CI (`node scripts/soak.js 3`).

### Fixed

- `/api/crypto/history/:id` now always returns `currency` (previously missing
  on the CoinGecko path).

---

## [1.3.0] — 2026-12-30

### Added

- **22-step UI audit script** (`npm run audit`) — boots the real `app.js` in
  jsdom against the real Express API and walks every tab plus search, drawer,
  sorting, holdings, alerts, backup, CSV and refresh; fails on any leaked
  `undefined`/`NaN`, timeout or collected error.
- **Manager review brief** (`docs/REVIEW.md`) — architecture, data sources,
  security/privacy posture, quality evidence and honest limitations.

### Changed

- **Server hardening** — security headers (`nosniff`, referrer policy), JSON 404
  for unknown API routes (SPA fallback preserved for the app shell), friendly
  `400 Invalid JSON body` on malformed JSON, real port logging, graceful
  SIGINT/SIGTERM shutdown.

---

## [1.2.0] — 2026-12-30

### Added

- **Offline app shell** — service worker (`public/sw.js`): network-first
  same-origin GETs, `/api/*` never cached, navigation falls back to
  `/index.html`, versioned precache list (`sp-shell-v1`, 21 assets) with
  automatic cleanup of old caches.
- **CSV export** — portfolio and watchlist exports (`csv.js`): RFC-4180
  quoting, formula-injection guard (`' ` prefix for cells starting
  `= + - @ \t \r`), CRLF output, USD + local currency columns, weights and a
  `TOTAL` row; dated `stockpilot-<kind>-<YYYY-MM-DD>.csv` filenames.
- **Alert chime** — opt-in WebAudio two-note chime (`chime.js`), no audio files,
  remembered in `localStorage`.

---

## [1.1.0] — 2026-12-30

### Added

- **Market session clocks** — timezone-aware open/closed state + countdowns
  for NSE/BSE (IST), NYSE/NASDAQ (ET, incl. DST), LSE (GMT/BST), 24/7 crypto;
  "exchange holidays not modelled" is stated in the UI.
- **News sentiment** — local lexicon scoring of headlines
  (`sentiment.js`), labelled "local lexicon, not AI-generated"; bullish /
  bearish / neutral counts and per-headline tone dots.
- **Browser notifications** — optional, only when
  `Notification.permission === 'granted'`; no push server.
- **PWA installability** — manifest (`standalone`, dark theme, SVG icons),
  maskable icon, theme-color, service worker registration.

---

## [1.0.0] — 2026-12-30

### Added

- **StockPilot AI** — full-stack keyless app covering **India (NSE/BSE), US
  (NYSE/NASDAQ), UK (LSE) and crypto**:
  - Express server (`server.js`) with `/api/quote`, `/api/quotes`, `/api/search`,
    `/api/news/:symbol`, `/api/crypto/markets`, `/api/crypto/history/:id`,
    `/api/reference`, `/api/health`, `/api/refresh`.
  - Zero-dependency vanilla-JS frontend: dashboard, India, US, UK, Crypto,
    AI Picks, Watchlist, Alerts, Portfolio; detail drawer with candlestick
    chart, AI verdict, trade plan, levels and news.
  - **Local AI engine** (`ai-engine.js`): SMA/EMA, RSI, MACD, Bollinger Bands,
    ATR, volatility, momentum, 52-week position, volume trend, drawdown and
    structure → 10 weighted factors → 0–100 score → Strong Buy … Strong Sell
    with confidence, risk, trend, bullets, summary and an ATR-based trade plan;
    plus a market-regime breadth meter.
  - **Keyless data chain**: Yahoo `v8/finance/chart` + `v1/finance/search`
    (quotes, search, news), CoinGecko keyless markets/history, Kraken fallback,
    allorigins CORS proxy for browser-direct upgrades — and a deterministic,
    clearly-labelled **demo generator** so the app works fully offline.
  - Watchlist, portfolio (live P&L in USD with FX via `USDINR=X`, `GBPUSD=X`,
    `EURUSD=X`), price alerts, news headlines, top movers + market breadth.
  - CI workflow, Dockerfile, MIT `LICENSE`, README, `docs/RESEARCH.md`.

---

[1.11.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.11.0
[1.10.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.10.0
[1.9.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.9.0
[1.8.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.8.0
[1.7.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.7.0
[1.6.1]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.6.1
[1.6.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.6.0
[1.5.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.5.0
[1.4.1]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.4.1
[1.4.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.4.0
[1.3.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.3.0
[1.2.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.2.0
[1.1.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.1.0
[1.0.0]: https://github.com/gowtham-2804/stocks-app/releases/tag/v1.0.0
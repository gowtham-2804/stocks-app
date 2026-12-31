/**
 * StockPilot AI — app bootstrap.
 * State, routing, data loading (backend → browser-direct upgrade → demo),
 * watchlist/portfolio persistence (localStorage) and global event handling.
 */
import { MARKETS, UNIVERSE, BENCHMARKS, COMMODITIES, DEFAULT_WATCHLIST, localSearch } from '../../shared/universe.js';
import { analyze, marketRegime } from './ai-engine.js';
import {
  loadQuotes, loadQuote, loadCryptoMarkets, loadSearch, backendHealth, backendRefresh, abortPendingRequests, NET,
} from './api.js';
import {
  renderDashboard, renderMarketView, renderCryptoView, renderPicksView, renderWatchlistView, renderPortfolioView,
  renderAlertsView, esc, fmtPrice, marketOfSymbol,
} from './views.js';
import {
  createAlert, evaluateAlerts, activeCount, ALERT_LS_KEY,
  ALERT_HISTORY_LS_KEY, suggestLevels, recordTriggers, sanitizeHistory,
} from './alerts.js';
import { serializeBackup, parseBackup, backupFilename } from './backup.js';
import { portfolioCsv, watchlistCsv, csvFilename } from './csv.js';
import { playChime, ALERT_SOUND_LS_KEY } from './chime.js';
import { initDrawer, openDrawer, closeDrawer, onQuoteUpgrade } from './drawer.js';

const LS_KEYS = {
  watchlist: 'sp_ai_watchlist_v1',
  portfolio: 'sp_ai_portfolio_v1',
  cash: 'sp_ai_cash_v1',
  alerts: ALERT_LS_KEY,
  history: ALERT_HISTORY_LS_KEY,
  sound: ALERT_SOUND_LS_KEY,
};

const TABS = [
  ['dashboard', '📊', 'Dashboard'],
  ['india', '🇮🇳', 'India'],
  ['us', '🇺🇸', 'US'],
  ['uk', '🇬🇧', 'UK'],
  ['crypto', '₿', 'Crypto'],
  ['picks', '🤖', 'AI Picks'],
  ['watchlist', '⭐', 'Watchlist'],
  ['alerts', '🔔', 'Alerts'],
  ['portfolio', '💼', 'Portfolio'],
];

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable in private mode — ignore */
  }
}

const state = {
  view: 'dashboard',
  quotes: new Map(), // symbol -> quote
  analyses: new Map(), // symbol -> analysis
  markets: { india: { quotes: {} }, us: { quotes: {} }, uk: { quotes: {} } },
  crypto: { coins: [], live: false, source: '', time: 0, loading: false, error: null },
  watchlist: loadJson(LS_KEYS.watchlist, DEFAULT_WATCHLIST.slice()),
  portfolio: loadJson(LS_KEYS.portfolio, []),
  cash: Number(loadJson(LS_KEYS.cash, 0)) || 0,
  alerts: loadJson(LS_KEYS.alerts, []),
  history: sanitizeHistory(loadJson(LS_KEYS.history, [])),
  sound: loadJson(LS_KEYS.sound, false) === true,
  fx: { rates: {}, live: false, source: 'static' },
  regime: null,
  sort: { india: 'score', us: 'score', uk: 'score', crypto: 'score' },
  picksFilter: { market: 'all', signal: 'all', minScore: '' },
  search: { results: [], live: false, source: '', query: '', open: false },
  banner: null,
  lastUpdated: 0,
  loadedMarkets: new Set(),
  loadingMarkets: new Set(),
  health: null,
};

let renderTimer = null;
const tempTimers = new Set(); // one-shot timers (toasts, downloads, spinners) — cleared on destroy()
let lastRenderAt = 0;
let pendingHolding = null;
const timers = [];

/* ------------------------------------------------------------------ */
/* Data plumbing                                                       */
/* ------------------------------------------------------------------ */

function storeQuote(quote) {
  if (!quote?.symbol) return;
  state.quotes.set(quote.symbol, quote);
  try {
    state.analyses.set(quote.symbol, analyze(quote));
  } catch {
    /* keep previous analysis if the new quote is malformed */
  }
  const market = marketOfSymbol(quote.symbol);
  if (MARKETS[market]) state.markets[market].quotes[quote.symbol] = quote;
  state.lastUpdated = Date.now();
  recomputeRegime();
  updateBanner();
  checkAlerts(quote);
  scheduleRender();
}

function recomputeRegime() {
  state.regime = marketRegime([...state.analyses.values()]);
}

function onAnyQuoteUpgrade(quote) {
  storeQuote(quote);
  onQuoteUpgrade(quote); // drawer refreshes itself if it is showing this symbol
}

async function loadMarket(marketKey, { force = false } = {}) {
  const market = MARKETS[marketKey];
  if (!market || state.loadingMarkets.has(marketKey)) return;
  state.loadingMarkets.add(marketKey);
  const symbols = [...new Set([...UNIVERSE[marketKey].map((e) => e.symbol), ...market.indices])];
  try {
    const data = await loadQuotes(symbols, { range: '1y', force, onUpgrade: onAnyQuoteUpgrade });
    data.quotes.forEach(storeQuote);
  } catch (err) {
    state.banner = { tone: 'error', html: `<b>Local API unavailable:</b> ${esc(err.message)}. Is the server running (<code>npm start</code>)?` };
    scheduleRender();
  } finally {
    state.loadingMarkets.delete(marketKey);
    state.loadedMarkets.add(marketKey);
    scheduleRender();
  }
}

async function loadCrypto({ force = false } = {}) {
  if (state.crypto.loading && !force) return;
  state.crypto.loading = true;
  state.crypto.error = null;
  scheduleRender();
  try {
    const data = await loadCryptoMarkets({
      force,
      onUpgrade: (live) => {
        state.crypto = { ...state.crypto, coins: live.coins, live: true, source: live.source, time: live.time || Date.now() };
        loadCryptoQuotes();
        updateBanner();
        scheduleRender();
      },
    });
    state.crypto = { coins: data.coins || [], live: !!data.live, source: data.source || '', time: data.time || Date.now(), loading: false, error: null };
    loadCryptoQuotes();
  } catch (err) {
    state.crypto = { ...state.crypto, loading: false, error: err.message };
  }
  scheduleRender();
}

function loadCryptoQuotes() {
  const symbols = (state.crypto.coins || []).map((c) => c.symbol_yahoo).filter(Boolean);
  if (!symbols.length) return;
  loadQuotes(symbols, { range: '1y', onUpgrade: onAnyQuoteUpgrade })
    .then((d) => d.quotes.forEach(storeQuote))
    .catch(() => {});
}

async function loadDashboard({ force = false } = {}) {
  const symbols = [
    ...BENCHMARKS.map((b) => b.symbol),
    ...COMMODITIES.map((c) => c.symbol),
    'BTC-USD',
    'ETH-USD',
  ];
  try {
    const data = await loadQuotes([...new Set(symbols)], { range: '1y', force, onUpgrade: onAnyQuoteUpgrade });
    data.quotes.forEach(storeQuote);
  } catch {
    /* banner already set by loadMarket errors */
  }
  loadFx();
  scheduleRender();
}

async function loadFx() {
  try {
    const data = await loadQuotes(['USDINR=X', 'GBPUSD=X', 'EURUSD=X'], { range: '1mo', onUpgrade: () => {} });
    const rates = {};
    let anyLive = false;
    for (const q of data.quotes) {
      if (q?.price) rates[q.symbol] = q.price;
      if (q.live) anyLive = true;
    }
    state.fx = { rates, live: anyLive, source: data.source };
    scheduleRender();
  } catch {
    /* static rates are used as fallback */
  }
}

async function loadWatchlistQuotes({ force = false } = {}) {
  if (!state.watchlist.length) return;
  try {
    const data = await loadQuotes(state.watchlist, { range: '1y', force, onUpgrade: onAnyQuoteUpgrade });
    data.quotes.forEach(storeQuote);
  } catch {
    /* ignore */
  }
}

async function loadPortfolioQuotes({ force = false } = {}) {
  const symbols = [...new Set((state.portfolio || []).map((h) => h.symbol))];
  if (symbols.length) {
    try {
      const data = await loadQuotes(symbols, { range: '1y', force, onUpgrade: onAnyQuoteUpgrade });
      data.quotes.forEach(storeQuote);
    } catch {
      /* ignore */
    }
  }
  loadFx();
}

function ensureViewData(view, { force = false } = {}) {
  if (view === 'dashboard') {
    loadDashboard({ force });
    // Warm the equity universes + crypto in the background so the dashboard's
    // AI Top Picks fill in with real stocks (and switching tabs is instant).
    ['india', 'us', 'uk'].forEach((m) => loadMarket(m, { force }));
    loadCrypto({ force });
  }
  else if (view === 'india' || view === 'us' || view === 'uk') loadMarket(view, { force });
  else if (view === 'crypto') loadCrypto({ force });
  else if (view === 'picks') {
    ['india', 'us', 'uk'].forEach((m) => loadMarket(m, { force }));
    loadCrypto({ force });
  } else if (view === 'watchlist') loadWatchlistQuotes({ force });
  else if (view === 'alerts') loadAlertsQuotes({ force });
  else if (view === 'portfolio') loadPortfolioQuotes({ force });
}

/* ------------------------------------------------------------------ */
/* Banner + source badge                                               */
/* ------------------------------------------------------------------ */

function updateBanner() {
  const quotes = [...state.quotes.values()];
  const liveCount = quotes.filter((q) => q && q.live !== false).length;
  const demoCount = quotes.filter((q) => q && q.live === false).length;
  // "offline" = the server told us so, or every quote so far is demo data
  const offline = (state.health && state.health.mode === 'demo-offline') || (demoCount > 0 && liveCount === 0);

  if (!offline && liveCount > 0 && demoCount === 0) {
    state.banner = null;
    return;
  }
  if (offline) {
    if (NET.upgrades > 0) {
      state.banner = {
        tone: 'info',
        html: `<b>Live data via your browser:</b> this sandbox has no direct internet, so the server served demo data and your browser upgraded it to live quotes through a public CORS proxy (Yahoo Finance). Demo rows are labelled <span class="src src-demo">Demo</span>.`,
      };
    } else if (NET.upgrades === 0 && demoCount > 0) {
      state.banner = {
        tone: 'warn',
        html: `<b>Connecting…</b> the sandbox has no direct internet, so quotes start as clearly-labelled demo data and are upgraded to live market data through your browser as soon as it can reach Yahoo Finance. Running <code>npm start</code> on your own machine serves live data directly.`,
      };
    } else {
      state.banner = {
        tone: 'warn',
        html: `<b>Offline preview:</b> this environment cannot reach market data providers. Showing deterministic demo data — everything else (charts, AI scoring, portfolio) works exactly the same. Run locally for live data.`,
      };
    }
    return;
  }
  if (demoCount > 0 && liveCount === 0) {
    state.banner = {
      tone: 'warn',
      html: `<b>Demo data:</b> market providers are unreachable right now — showing clearly-labelled demo data while retrying in the background.`,
    };
  } else if (demoCount > 0) {
    state.banner = {
      tone: 'info',
      html: `Some symbols are still on <span class="src src-demo">Demo</span> data — live quotes are being upgraded automatically in the background.`,
    };
  }
}

function updateSourceBadge() {
  const el = document.getElementById('source-badge');
  if (!el) return;
  const quotes = [...state.quotes.values()];
  const liveCount = quotes.filter((q) => q && q.live !== false).length;
  const demoCount = quotes.length - liveCount;
  const browserLive = quotes.some((q) => q && q.live && String(q.source).includes('browser'));

  el.className = 'badge';
  if (!quotes.length) {
    el.classList.add('badge-wait');
    el.textContent = 'connecting…';
  } else if (liveCount === 0) {
    el.classList.add('badge-demo');
    el.textContent = 'DEMO data';
    el.title = 'No live provider reachable — deterministic demo data in use';
  } else if (browserLive && demoCount === 0) {
    el.classList.add('badge-browser');
    el.textContent = 'LIVE · browser proxy';
    el.title = 'Server is offline; browser fetched live quotes through a public CORS proxy';
  } else {
    el.classList.add('badge-live');
    el.textContent = 'LIVE';
    el.title = `Live data (${liveCount} live${demoCount ? `, ${demoCount} demo` : ''}) · ${new Date().toLocaleTimeString()}`;
  }
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderTabs() {
  const nav = document.getElementById('tabs');
  if (!nav) return;
  nav.innerHTML = TABS.map(([key, icon, label]) => {
    let badge = '';
    if (key === 'watchlist' && state.watchlist.length) badge = `<span class="tab-count">${state.watchlist.length}</span>`;
    if (key === 'alerts') {
      const n = activeCount(state.alerts);
      if (n) badge = `<span class="tab-count tab-count-alert">${n}</span>`;
    }
    if (key === 'portfolio' && state.portfolio.length) badge = `<span class="tab-count">${state.portfolio.length}</span>`;
    return `<button class="tab ${state.view === key ? 'active' : ''}" data-action="view" data-view="${key}">
      <span class="tab-ico">${icon}</span><span class="tab-lbl">${label}</span>${badge}
    </button>`;
  }).join('');
}

function render() {
  lastRenderAt = Date.now();
  const main = document.getElementById('main');
  if (!main) return;
  let html = '';
  let view = state.view;
  try {
    switch (view) {
      case 'dashboard': html = renderDashboard(state); break;
      case 'india': html = renderMarketView(state, 'india'); break;
      case 'us': html = renderMarketView(state, 'us'); break;
      case 'uk': html = renderMarketView(state, 'uk'); break;
      case 'crypto': html = renderCryptoView(state); break;
      case 'picks': html = renderPicksView(state); break;
      case 'watchlist': html = renderWatchlistView(state); break;
      case 'alerts': html = renderAlertsView(state); break;
      case 'portfolio': html = renderPortfolioView(state); break;
      default: html = renderDashboard(state);
    }
  } catch (err) {
    // A single broken view must never blank the whole app.
    console.error('[render]', view, err);
    state.view = 'dashboard';
    try {
      html = renderDashboard(state);
    } catch {
      html = `<section class="panel empty-panel"><div class="empty-emoji">⚠️</div><h3>Something went wrong</h3><p class="muted">${esc(err?.message || 'The view failed to render.')}</p><button class="btn primary" data-action="refresh">Reload data</button></section>`;
    }
    state.banner = { tone: 'error', html: `<b>View error:</b> ${esc(err?.message || 'failed to render')} — fell back to the dashboard.` };
    showToast({ title: 'View failed to render', body: err?.message || 'fell back to the dashboard', tone: 'error' });
  }
  main.innerHTML = html;
  renderTabs();
  updateSourceBadge();
  if (state.view === 'portfolio' && pendingHolding) {
    const form = document.querySelector('form[data-form="add-holding"]');
    if (form) {
      form.symbol.value = pendingHolding.symbol;
      if (pendingHolding.price) form.avgCost.value = pendingHolding.price;
      form.qty.focus();
    }
    pendingHolding = null;
  }
}

function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    render();
  }, 220);
}

function setView(view) {
  if (!TABS.some(([k]) => k === view)) view = 'dashboard';
  if (state.view === view) return;
  state.view = view;
  closeSearch();
  render();
  ensureViewData(view);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

/** setTimeout that is tracked so destroy() can cancel every pending one-shot. */
function later(fn, ms) {
  const id = setTimeout(() => {
    tempTimers.delete(id);
    fn();
  }, ms);
  tempTimers.add(id);
  return id;
}

function showToast({ title, body = '', tone = 'info', timeout = 6000 }) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  el.innerHTML = `<b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}`;
  host.appendChild(el);
  later(() => {
    el.classList.add('out');
    later(() => el.remove(), 320);
  }, timeout);
}

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

/** Evaluate the user's alerts against one fresh quote; fire toasts on triggers. */
function checkAlerts(quote) {
  if (!state.alerts?.length || !quote) return;
  const { triggered, updated } = evaluateAlerts(state.alerts, quote);
  if (!triggered.length) return;
  state.alerts = updated;
  saveJson(LS_KEYS.alerts, state.alerts);
  // remember what fired and at what price — the history panel is local-only
  state.history = recordTriggers(
    state.history,
    triggered.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      direction: a.direction,
      price: a.price,
      hitPrice: quote.price,
      triggeredAt: a.triggeredAt || Date.now(),
    }))
  );
  saveJson(LS_KEYS.history, state.history);
  if (state.sound) playChime();
  for (const a of triggered) {
    const title = `🔔 Alert triggered · ${a.symbol}`;
    const body = `${a.direction === 'above' ? 'Rose above' : 'Fell below'} ${a.price} · now ${quote.price}`;
    showToast({ title, body, tone: 'alert', timeout: 9000 });
    notifyAlert(a, quote, { title, body });
  }
  scheduleRender();
}

/** Optional system notification for a triggered alert (only if the user opted in). */
function notifyAlert(alert, quote, { title, body } = {}) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    new Notification(title || `Alert · ${alert.symbol}`, {
      body: body || `Now ${quote?.price ?? ''}`,
      tag: `sp-alert-${alert.id}`,
    });
  } catch {
    /* notifications are a nice-to-have; never let them break alert handling */
  }
}

/** Ask for notification permission from the Alerts tab button. */
function enableNotifications() {
  try {
    if (typeof Notification === 'undefined') {
      showToast({ title: 'Notifications unavailable', body: 'This browser does not support the Notifications API.', tone: 'error' });
      return;
    }
    if (Notification.permission === 'granted') {
      showToast({ title: 'Notifications already on', tone: 'info' });
      return;
    }
    const result = Notification.requestPermission();
    const done = (permission) => {
      showToast({
        title: permission === 'granted' ? 'Notifications enabled' : 'Notifications not enabled',
        body: permission === 'granted' ? 'StockPilot can now alert you even when the tab is in the background.' : 'You can still rely on in-app toasts.',
        tone: permission === 'granted' ? 'success' : 'info',
      });
      scheduleRender();
    };
    if (result && typeof result.then === 'function') result.then(done).catch(() => {});
    else done(Notification.permission);
  } catch (err) {
    showToast({ title: 'Could not enable notifications', body: err?.message || 'request failed', tone: 'error' });
  }
}

function addAlert({ symbol, direction, price, note }) {
  let alert;
  try {
    alert = createAlert({ symbol, direction, price, note });
  } catch (err) {
    showToast({ title: 'Could not add alert', body: err.message, tone: 'error' });
    return false;
  }
  state.alerts.push(alert);
  saveJson(LS_KEYS.alerts, state.alerts);
  showToast({ title: 'Alert added', body: `${alert.symbol} ${alert.direction} ${alert.price}`, tone: 'success' });
  // make sure we have a quote to evaluate against right away
  const q = state.quotes.get(alert.symbol);
  if (q) checkAlerts(q);
  else loadAlertsQuotes();
  scheduleRender();
  return true;
}

/** Wipe the triggered-alert history (local only). */
function clearAlertHistory() {
  state.history = [];
  saveJson(LS_KEYS.history, state.history);
  showToast({ title: 'Alert history cleared', tone: 'info' });
  scheduleRender();
}

/** Remove every alert that has already fired, keeping the armed ones. */
function clearTriggeredAlerts() {
  const before = (state.alerts || []).length;
  state.alerts = (state.alerts || []).filter((a) => !a.triggeredAt);
  saveJson(LS_KEYS.alerts, state.alerts);
  showToast({
    title: 'Triggered alerts cleared',
    body: `${before - state.alerts.length} removed`,
    tone: 'info',
  });
  scheduleRender();
}

/** Fill the alert form from a suggested level chip. */
function applySuggestedLevel({ direction, price }) {
  const form = document.querySelector('form[data-form="add-alert"]');
  if (!form) return;
  const dir = form.querySelector('[name="direction"]');
  const priceInput = form.querySelector('[name="price"]');
  if (dir) dir.value = direction === 'below' ? 'below' : 'above';
  if (priceInput) {
    priceInput.value = String(price);
    priceInput.focus();
  }
}

/**
 * Suggested levels for whatever symbol is typed in the alert form. Updates the
 * `#alert-suggestions` strip in place — no full re-render while typing.
 */
function updateAlertSuggestions(symbolRaw) {
  const box = document.getElementById('alert-suggestions');
  if (!box) return;
  const symbol = String(symbolRaw || '').trim().toUpperCase();
  if (!symbol) {
    box.innerHTML = '<span class="muted small">Type a symbol to see suggested levels (52-week range, pivots, support/resistance, ±5%).</span>';
    return;
  }
  const quote = state.quotes.get(symbol);
  const levels = quote ? suggestLevels(quote, state.analyses.get(symbol)) : [];
  if (!levels.length) {
    box.innerHTML = `<span class="muted small">No suggested levels for ${esc(symbol)} yet — the quote has to load first (try the watchlist or a market tab).</span>`;
    return;
  }
  box.innerHTML = levels
    .map(
      (l) => `<button type="button" class="suggest-chip" data-action="suggest-alert" data-direction="${l.direction}" data-price="${l.price}" title="Use this level">${l.direction === 'above' ? '▲' : '▼'} ${fmtPrice(l.price, quote.currency)} <small>${esc(l.reason)}</small></button>`
    )
    .join('');
}

function removeAlert(id) {
  state.alerts = (state.alerts || []).filter((a) => a.id !== id);
  saveJson(LS_KEYS.alerts, state.alerts);
  scheduleRender();
}

async function loadAlertsQuotes({ force = false } = {}) {
  const symbols = [...new Set((state.alerts || []).map((a) => a.symbol))];
  if (!symbols.length) return;
  try {
    const data = await loadQuotes(symbols, { range: '1y', force, onUpgrade: onAnyQuoteUpgrade });
    data.quotes.forEach(storeQuote);
  } catch {
    /* alerts stay pending until data arrives */
  }
}

/* ------------------------------------------------------------------ */
/* Backup export / import                                              */
/* ------------------------------------------------------------------ */

/** Trigger a browser download of an in-memory text file. */
function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  try {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('Downloads are not supported in this environment');
    }
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    later(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch (err) {
    showToast({ title: 'Download failed', body: err.message, tone: 'error' });
    return false;
  }
}

function exportBackup() {
  const json = serializeBackup({ watchlist: state.watchlist, portfolio: state.portfolio, cash: state.cash, alerts: state.alerts, history: state.history });
  if (downloadText(backupFilename(), json, 'application/json')) {
    showToast({ title: 'Backup exported', body: backupFilename(), tone: 'success' });
  }
}

/** Portfolio CSV: one row per holding + a TOTAL row, local currency and USD. */
function exportPortfolioCsv() {
  const fx = state.fx?.rates || {};
  const csv = portfolioCsv(state.portfolio, { quotes: state.quotes, analyses: state.analyses, fx });
  const name = csvFilename('portfolio');
  if (downloadText(name, csv, 'text/csv;charset=utf-8')) {
    showToast({ title: 'Portfolio CSV exported', body: `${state.portfolio.length} holdings · ${name}`, tone: 'success' });
  }
}

/** Watchlist CSV: one row per symbol with quote + AI columns. */
function exportWatchlistCsv() {
  const csv = watchlistCsv(state.watchlist, { quotes: state.quotes, analyses: state.analyses });
  const name = csvFilename('watchlist');
  if (downloadText(name, csv, 'text/csv;charset=utf-8')) {
    showToast({ title: 'Watchlist CSV exported', body: `${state.watchlist.length} symbols · ${name}`, tone: 'success' });
  }
}

/** Opt-in alert chime toggle (stored locally). */
function toggleSound() {
  state.sound = !state.sound;
  saveJson(LS_KEYS.sound, state.sound);
  if (state.sound) playChime();
  showToast({ title: state.sound ? 'Alert chime on' : 'Alert chime off', body: state.sound ? 'A short two-note chime plays when an alert triggers.' : 'Toasts and notifications still work.', tone: 'info' });
  scheduleRender();
}

/** Read a File as text: File.text() in modern browsers, FileReader elsewhere. */
function readFileText(file) {
  if (file && typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Could not read that file'));
      reader.readAsText(file);
    } catch (err) {
      reject(err);
    }
  });
}

async function importBackupFile(file) {
  if (!file) return;
  try {
    const text = await readFileText(file);
    const data = parseBackup(text);
    state.watchlist = data.watchlist;
    state.portfolio = data.portfolio;
    state.cash = data.cash;
    state.alerts = data.alerts;
    if (Array.isArray(data.history)) {
      state.history = sanitizeHistory(data.history);
      saveJson(LS_KEYS.history, state.history);
    }
    saveJson(LS_KEYS.watchlist, state.watchlist);
    saveJson(LS_KEYS.portfolio, state.portfolio);
    saveJson(LS_KEYS.cash, state.cash);
    saveJson(LS_KEYS.alerts, state.alerts);
    render();
    loadPortfolioQuotes();
    loadWatchlistQuotes();
    loadAlertsQuotes();
    showToast({
      title: 'Backup restored',
      body: `${data.watchlist.length} watchlist · ${data.portfolio.length} holdings · ${data.alerts.length} alerts`,
      tone: 'success',
    });
  } catch (err) {
    showToast({ title: 'Import failed', body: err.message, tone: 'error' });
  }
}

/* ------------------------------------------------------------------ */
/* Watchlist / portfolio                                               */
/* ------------------------------------------------------------------ */

function toggleWatchlist(symbol) {
  const i = state.watchlist.indexOf(symbol);
  if (i >= 0) state.watchlist.splice(i, 1);
  else state.watchlist.push(symbol);
  saveJson(LS_KEYS.watchlist, state.watchlist);
  scheduleRender();
  return state.watchlist.includes(symbol);
}

function isStarred(symbol) {
  return state.watchlist.includes(symbol);
}

function addHolding({ symbol, qty, avgCost, currency }) {
  const s = String(symbol || '').trim().toUpperCase();
  if (!s || !(qty > 0) || !(avgCost > 0)) return false;
  state.portfolio.push({
    id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: s,
    qty: Number(qty),
    avgCost: Number(avgCost),
    currency: currency || null,
    addedAt: Date.now(),
  });
  saveJson(LS_KEYS.portfolio, state.portfolio);
  loadPortfolioQuotes();
  scheduleRender();
  return true;
}

function removeHolding(id) {
  state.portfolio = state.portfolio.filter((h) => h.id !== id);
  saveJson(LS_KEYS.portfolio, state.portfolio);
  scheduleRender();
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

let searchTimer = null;
let searchSeq = 0;

function closeSearch() {
  state.search.open = false;
  const box = document.getElementById('search-results');
  if (box) box.hidden = true;
}

function renderSearch() {
  const box = document.getElementById('search-results');
  if (!box) return;
  if (!state.search.open || !state.search.query.trim()) {
    box.hidden = true;
    return;
  }
  const results = state.search.results || [];
  const source = state.search.live ? 'Live · Yahoo Finance' : state.search.results.length ? 'Local index' : '';
  box.hidden = false;
  box.innerHTML = `
    <div class="sr-head"><span>Search “${esc(state.search.query)}”</span><span class="src ${state.search.live ? 'src-live' : 'src-demo'}">${esc(source || 'searching…')}</span></div>
    ${results.length
      ? results.map((r, i) => `<button class="sr-item" data-action="search-open" data-symbol="${esc(r.symbol)}" data-idx="${i}">
          <span class="sr-sym">${esc(r.symbol)}</span>
          <span class="sr-name">${esc(r.name)}</span>
          <span class="sr-meta">${esc(r.exchange || '')}${r.typeDisp ? ` · ${esc(r.typeDisp)}` : ''}</span>
        </button>`).join('')
      : `<div class="sr-empty">No matches yet — keep typing or press Enter to analyse the raw symbol.</div>`}
    <div class="sr-foot">Enter → open first result · Esc → close</div>
  `;
}

function onSearchInput(value) {
  const q = value.trim();
  state.search.query = q;
  state.search.open = q.length > 0;
  if (!q) {
    state.search.results = [];
    renderSearch();
    return;
  }
  // Instant local matches while the remote search loads
  state.search.results = localSearch(q, 8).map((r) => ({ ...r, live: false }));
  state.search.live = false;
  renderSearch();

  clearTimeout(searchTimer);
  const seq = ++searchSeq;
  searchTimer = setTimeout(async () => {
    try {
      const data = await loadSearch(q, {
        onUpgrade: (d) => {
          if (seq !== searchSeq) return;
          state.search.results = d.results;
          state.search.live = true;
          state.search.source = d.source;
          renderSearch();
        },
      });
      if (seq !== searchSeq) return;
      if (data.results?.length) state.search.results = data.results;
      state.search.live = data.live;
      state.search.source = data.source;
      renderSearch();
    } catch {
      /* keep local results */
    }
  }, 280);
}

function openSearchResult(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  closeSearch();
  const input = document.getElementById('search-input');
  if (input) input.value = '';
  if (!sym) return;
  openDrawer(sym);
}

/* ------------------------------------------------------------------ */
/* Global events                                                       */
/* ------------------------------------------------------------------ */

function onGlobalClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'view') return setView(el.dataset.view);
  if (action === 'open') return openDrawer(el.dataset.symbol);
  if (action === 'star') {
    e.stopPropagation();
    toggleWatchlist(el.dataset.symbol);
    return;
  }
  if (action === 'search-open') return openSearchResult(el.dataset.symbol);
  if (action === 'refresh') return refreshAll();
  if (action === 'drawer-close') return closeDrawer();
  if (action === 'remove-holding') return removeHolding(el.dataset.id);
  if (action === 'remove-alert') return removeAlert(el.dataset.id);
  if (action === 'clear-triggered-alerts') return clearTriggeredAlerts();
  if (action === 'clear-alert-history') return clearAlertHistory();
  if (action === 'suggest-alert') return applySuggestedLevel({ direction: el.dataset.direction, price: Number(el.dataset.price) });
  if (action === 'backup-export') return exportBackup();
  if (action === 'enable-notifications') return enableNotifications();
  if (action === 'export-portfolio-csv') return exportPortfolioCsv();
  if (action === 'export-watchlist-csv') return exportWatchlistCsv();
  if (action === 'toggle-sound') return toggleSound();

  if (action === 'sort') {
    const market = el.dataset.market;
    state.sort[market] = el.value;
    render();
    return;
  }
  if (action === 'picks-filter') {
    state.picksFilter[el.dataset.key] = el.value;
    render();
    return;
  }
}

function onGlobalChange(e) {
  const el = e.target.closest('select[data-action="sort"], select[data-action="picks-filter"]');
  if (!el) return;
  if (el.dataset.action === 'sort') {
    state.sort[el.dataset.market] = el.value;
    render();
  } else if (el.dataset.action === 'picks-filter') {
    state.picksFilter[el.dataset.key] = el.value;
    render();
  }
}

function onGlobalSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === 'add-holding') {
    const fd = new FormData(form);
    const ok = addHolding({
      symbol: fd.get('symbol'),
      qty: fd.get('qty'),
      avgCost: fd.get('avgCost'),
    });
    if (ok) form.reset();
    render();
  } else if (form.dataset.form === 'set-cash') {
    const fd = new FormData(form);
    state.cash = Math.max(0, Number(fd.get('cash')) || 0);
    saveJson(LS_KEYS.cash, state.cash);
    render();
  } else if (form.dataset.form === 'add-alert') {
    const fd = new FormData(form);
    const ok = addAlert({
      symbol: fd.get('symbol'),
      direction: fd.get('direction'),
      price: fd.get('price'),
      note: fd.get('note'),
    });
    if (ok) form.reset();
    render();
  }
}

/** Handle the backup import file input (change event). */
function onFilePicked(e) {
  const input = e.target.closest('input[data-action="backup-import"]');
  if (!input) return;
  const file = input.files && input.files[0];
  if (file) importBackupFile(file);
  input.value = '';
}

let refreshing = false;

async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  const btn = document.getElementById('refresh-btn');
  if (btn) btn.classList.add('spinning');
  try {
    await backendRefresh();
  } catch {
    /* server may be unreachable — local refresh still works */
  }
  state.quotes.clear();
  state.analyses.clear();
  state.markets = { india: { quotes: {} }, us: { quotes: {} }, uk: { quotes: {} } };
  state.crypto = { coins: [], live: false, source: '', time: 0, loading: false, error: null };
  render();
  ensureViewData(state.view, { force: true });
  if (btn) later(() => btn.classList.remove('spinning'), 600);
  later(() => {
    refreshing = false;
  }, 400);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

/** Register the offline app-shell service worker (progressive enhancement). */
function registerServiceWorker() {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  } catch {
    /* offline shell is optional */
  }
}

async function boot() {
  try {
    await bootInner();
  } catch (err) {
    console.error('[boot]', err);
    const main = document.getElementById('main');
    if (main) {
      main.innerHTML = `<section class="panel empty-panel"><div class="empty-emoji">⚠️</div><h3>StockPilot could not start</h3><p class="muted">${esc(err?.message || 'Unknown startup error')}</p><p class="muted">Reload the page to try again. If it keeps failing, run <code>npm test</code> and check the console.</p></section>`;
    }
  }
}

async function bootInner() {
  render();
  renderTabs();
  updateSourceBadge();

  // Wire events
  document.addEventListener('click', onGlobalClick);
  document.addEventListener('change', (e) => {
    onGlobalChange(e);
    onFilePicked(e);
  });
  document.addEventListener('submit', onGlobalSubmit);
  // suggested alert levels follow whatever symbol is typed in the alert form
  document.addEventListener('input', (e) => {
    const form = e.target.closest?.('form[data-form="add-alert"]');
    if (!form || e.target.name !== 'symbol') return;
    updateAlertSuggestions(e.target.value);
  });
  // keyboard accessibility for card-like elements (role="button" + tabindex)
  registerServiceWorker();
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('[role="button"][data-action]');
    if (!el) return;
    if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(e.target.tagName)) return;
    e.preventDefault();
    el.click();
  });
  // "/" jumps to the search box from anywhere (ignored while typing in a field)
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
    const input = document.getElementById('search-input');
    if (!input) return;
    e.preventDefault();
    input.focus();
    input.select();
  });
  document.addEventListener('sp:add-holding', (e) => {
    pendingHolding = e.detail;
    setView('portfolio');
  });

  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => onSearchInput(e.target.value));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const q = e.target.value.trim();
        const first = state.search.results?.[0];
        openSearchResult(first?.symbol || q);
      } else if (e.key === 'Escape') {
        closeSearch();
        searchInput.blur();
      }
    });
    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim()) {
        state.search.open = true;
        renderSearch();
      }
    });
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search')) closeSearch();
  });

  const refreshBtn = document.getElementById('refresh-btn');
  if (refreshBtn) refreshBtn.addEventListener('click', refreshAll);

  // Surface unexpected errors instead of failing silently (deduped to avoid spam)
  const reported = new Set();
  const report = (message) => {
    const key = String(message || 'unknown error').slice(0, 200);
    if (reported.has(key)) return;
    reported.add(key);
    showToast({ title: 'Something went wrong', body: key, tone: 'error' });
  };
  window.addEventListener('error', (e) => report(e?.message || 'Script error'));
  window.addEventListener('unhandledrejection', (e) => report(e?.reason?.message || e?.reason || 'Promise rejection'));

  initDrawer({
    onToggleWatchlist: toggleWatchlist,
    isStarred,
  });

  // Initial data + health
  try {
    state.health = await backendHealth();
  } catch {
    state.health = { mode: 'demo-offline', providers: {} };
  }
  updateBanner();
  ensureViewData(state.view);

  // Refresh the current view every 60s; force a full refresh every 10 min
  timers.push(
    setInterval(() => {
      if (document.hidden) return;
      ensureViewData(state.view);
    }, 60_000),
  );
  timers.push(
    setInterval(() => {
      if (document.hidden) return;
      ensureViewData(state.view, { force: true });
    }, 600_000),
  );

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastRenderAt > 90_000) ensureViewData(state.view);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

// expose for debugging / tests
window.StockPilot = {
  state,
  setView,
  refreshAll,
  openDrawer,
  closeDrawer,
  addAlert,
  removeAlert,
  exportBackup,
  importBackupFile,
  exportPortfolioCsv,
  exportWatchlistCsv,
  toggleSound,
  showToast,
  enableNotifications,
  destroy() {
    timers.forEach((t) => clearInterval(t));
    if (renderTimer) clearTimeout(renderTimer);
    if (searchTimer) clearTimeout(searchTimer);
    tempTimers.forEach((t) => clearTimeout(t));
    tempTimers.clear();
    abortPendingRequests();
  },
};
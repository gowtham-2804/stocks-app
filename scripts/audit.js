/**
 * StockPilot AI — UI audit script.
 *
 * Boots the real app.js in jsdom against the real Express API and walks every
 * tab and the core interactions (search, drawer, sorting, holdings, alerts,
 * backup import/export, CSV, refresh, keyboard activation), collecting any
 * app-side error. Exits non-zero if anything fails.
 *
 *   npm run audit
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import app from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

const errors = [];
const checks = [];
const realFetch = globalThis.fetch;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, label, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function step(label, fn) {
  checks.push({ label, ok: true, error: null });
  return Promise.resolve()
    .then(fn)
    .catch((err) => {
      const last = checks[checks.length - 1];
      last.ok = false;
      last.error = err?.message || String(err);
      errors.push(`${label}: ${err?.message || err}`);
      // `::error::` becomes a check-run annotation, readable through the API
      // even when the CI raw log is not reachable.
      console.log(`::error::audit step failed — ${label}: ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
    });
}

process.on('unhandledRejection', (reason) => {
  errors.push(`unhandledRejection: ${reason?.message || reason}`);
});

/* ------------------------------------------------------------------ */
/* Server + jsdom boot                                                 */
/* ------------------------------------------------------------------ */

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => {
  const msg = String(e?.message || e);
  // jsdom itself cannot parse modern CSS and does not implement navigation for
  // downloads — neither is an application error.
  if (/Could not parse CSS|Not implemented: navigation/.test(msg)) return;
  errors.push(`jsdomError: ${msg}`);
});

const dom = new JSDOM(html, {
  url: 'http://localhost:3000/',
  pretendToBeVisual: true,
  virtualConsole,
  runScripts: 'outside-only',
});
const win = dom.window;
win.scrollTo = () => {};
win.HTMLElement.prototype.scrollIntoView = () => {};
win.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
win.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${e.reason?.message || e.reason}`));
win.console.error = (...args) => errors.push(`console.error: ${args.map(String).join(' ')}`);

Object.assign(globalThis, {
  window: win,
  document: win.document,
  localStorage: win.localStorage,
  CustomEvent: win.CustomEvent,
  Event: win.Event,
  HTMLElement: win.HTMLElement,
  FormData: win.FormData,
  FileReader: win.FileReader,
  requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 16),
  cancelAnimationFrame: (id) => clearTimeout(id),
});
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : String(input?.url || input);
  if (url.startsWith('/')) return realFetch(base + url, init);
  return Promise.reject(new Error('offline'));
};

await import('../public/js/app.js');

const main = () => win.document.getElementById('main').innerHTML;
const drawer = () => win.document.getElementById('drawer').innerHTML;
const tab = (view) => win.document.querySelector(`#tabs .tab[data-view="${view}"]`).click();
const fire = (el, type, init = {}) => el.dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true, ...init }));
/** jsdom does not implement HTMLFormElement named access, so look fields up by name. */
const field = (form, name) => {
  const el = form.querySelector(`[name="${name}"]`);
  if (!el) throw new Error(`form field "${name}" missing`);
  return el;
};
const key = (el, keyName, type = 'keydown') => el.dispatchEvent(new win.KeyboardEvent(type, { key: keyName, bubbles: true, cancelable: true }));
const assertNoLeaks = (label, text) => {
  if (text.includes('undefined') || text.includes('NaN')) throw new Error(`${label} leaked undefined/NaN`);
};

/* ------------------------------------------------------------------ */
/* Walk                                                              */
/* ------------------------------------------------------------------ */

const MARKERS = {
  dashboard: 'Market Dashboard',
  india: 'AI-scored stocks',
  us: 'AI-scored stocks',
  uk: 'AI-scored stocks',
  crypto: 'Top coins',
  picks: 'AI Picks',
  watchlist: 'Watchlist',
  alerts: 'Price Alerts',
  portfolio: 'Portfolio',
};

await step('dashboard renders', async () => {
  await waitFor(() => main().includes('Market Dashboard'), 'dashboard');
  await waitFor(() => main().includes('Market sessions'), 'session strip');
  assertNoLeaks('dashboard', main());
});

for (const view of Object.keys(MARKERS)) {
  if (view === 'dashboard') continue;
  await step(`tab: ${view}`, async () => {
    tab(view);
    await waitFor(() => main().includes(MARKERS[view]), `${view} view`);
    assertNoLeaks(`view ${view}`, main());
  });
}

await step('market stats + movers render', async () => {
  tab('india');
  await waitFor(() => main().includes('Market breadth'), 'market stats');
  assertNoLeaks('india stats', main());
});

await step('sort select works', async () => {
  const select = win.document.querySelector('select[data-action="sort"]');
  select.value = 'change';
  fire(select, 'change');
  await sleep(100);
  assertNoLeaks('sorted india', main());
});

await step('picks filter works', async () => {
  tab('picks');
  await waitFor(() => main().includes('AI Picks'), 'picks view');
  const select = win.document.querySelector('select[data-action="picks-filter"]');
  if (select) {
    select.value = 'Strong Buy';
    fire(select, 'change');
    await sleep(100);
  }
  assertNoLeaks('filtered picks', main());
});

await step('search: local results, Enter opens a drawer', async () => {
  const input = win.document.getElementById('search-input');
  input.value = 'tata';
  fire(input, 'input');
  await waitFor(() => !win.document.getElementById('search-results').hidden, 'search box');
  const boxText = win.document.getElementById('search-results').textContent;
  if (!boxText.includes('TATA')) throw new Error(`search box empty: ${boxText.slice(0, 120)}`);
  key(input, 'Enter');
  await waitFor(() => drawer().includes('AI Verdict'), 'drawer from search');
  assertNoLeaks('drawer from search', drawer());
  win.StockPilot.closeDrawer();
});

await step('"/" focuses the search box from anywhere (ignored while typing)', async () => {
  const input = win.document.getElementById('search-input');
  input.blur();
  if (win.document.activeElement === input) throw new Error('search was still focused before the shortcut');
  win.document.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
  await sleep(60);
  if (win.document.activeElement !== input) throw new Error('"/" did not focus the search box');
  // pressing "/" while already typing in the field must not steal focus or swallow the character
  const before = input.value;
  input.dispatchEvent(new win.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
  if (win.document.activeElement !== input) throw new Error('search lost focus while typing');
  if (input.value !== before) throw new Error('"/" modified the input value while typing');
});

await step('empty search + Enter does not open an error drawer', async () => {
  const input = win.document.getElementById('search-input');
  input.value = '';
  fire(input, 'input');
  key(input, 'Enter');
  await sleep(150);
  if (!win.document.getElementById('drawer').hidden) throw new Error('drawer opened for an empty symbol');
});

await step('card click opens the detail drawer', async () => {
  tab('india');
  await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'india cards');
  win.document.querySelector('#main [data-action="open"][data-symbol]').click();
  await waitFor(() => drawer().includes('AI Verdict'), 'drawer');
  assertNoLeaks('drawer', drawer());
  win.StockPilot.closeDrawer();
  await sleep(80);
  if (!win.document.getElementById('drawer').hidden) throw new Error('drawer did not close');
});

await step('drawer: SEC EDGAR fundamentals load on demand', async () => {
  tab('us');
  await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'us cards');
  win.document.querySelector('#main [data-action="open"][data-symbol]').click();
  await waitFor(() => drawer().includes('AI Verdict'), 'drawer with verdict');
  await waitFor(() => win.document.querySelector('#drawer [data-action="drawer-fundamentals"]'), 'fundamentals button');
  win.document.querySelector('#drawer [data-action="drawer-fundamentals"]').click();
  // either the live table (SEC reachable) or the honest "unavailable" note — both are valid
  await waitFor(
    () => drawer().includes('fundamentals-table') || drawer().includes('SEC EDGAR could not be reached') || drawer().includes('Not a US-listed company'),
    'fundamentals panel',
    25000,
  );
  const d = drawer();
  const panel = d.slice(Math.max(0, d.indexOf('Fundamentals') - 40), d.indexOf('Fundamentals') + 2500);
  if (/NaN|undefined/.test(panel)) throw new Error('fundamentals panel leaked NaN/undefined');
  if (!d.includes('SEC EDGAR')) throw new Error('fundamentals panel does not name its source');
  if (d.includes('fundamentals-table')) {
    // If the SEC answers (it does on a machine with outbound internet), the
    // panel must be complete: the annual table, the derived ratios, a
    // valuation block and the filing list.
    const rows = (panel.match(/<tr>/g) || []).length;
    if (rows < 4) throw new Error(`fundamentals table is suspiciously thin (${rows} rows)`);
    if (!/Revenue/i.test(panel)) throw new Error('fundamentals table has no revenue row');
    if (!/Key ratios/i.test(panel)) throw new Error('key ratios block missing');
    if (!/Valuation/i.test(panel)) throw new Error('valuation block missing');
    if (!/Recent SEC filings/i.test(panel)) throw new Error('recent filings block missing');
    const links = [...win.document.querySelectorAll('.filing-list a.filing-link')].map((a) => a.getAttribute('href') || '');
    if (!links.length || !links.every((h) => /^https:\/\/www\.sec\.gov\//.test(h))) throw new Error(`filing links must be sec.gov: ${links.join(', ')}`);
  }
  win.StockPilot.closeDrawer();
  await sleep(80);
});

await step('drawer: non-US symbols explain why there are no SEC fundamentals', async () => {
  tab('india');
  await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'india cards');
  const sym = win.document.querySelector('#main [data-action="open"][data-symbol]').dataset.symbol;
  win.document.querySelector('#main [data-action="open"][data-symbol]').click();
  await waitFor(() => drawer().includes('AI Verdict'), 'india drawer');
  const d = drawer();
  if (!/not a US-listed company/.test(d)) throw new Error('non-US drawer does not explain the SEC limitation');
  if (win.document.querySelector('#drawer [data-action="drawer-fundamentals"]')) {
    throw new Error(`fundamentals button still offered for ${sym}`);
  }
  if (/NaN|undefined/.test(d.slice(Math.max(0, d.indexOf('Fundamentals') - 40), d.indexOf('Fundamentals') + 900))) {
    throw new Error('fundamentals note leaked NaN/undefined');
  }
  win.StockPilot.closeDrawer();
  await sleep(80);
});

await step('keyboard Enter activates a card', async () => {
  tab('us');
  await waitFor(() => win.document.querySelector('#main [data-action="open"][data-symbol]'), 'us cards');
  await sleep(450); // let the debounced re-render settle so the card node is stable
  let opened = false;
  for (let attempt = 0; attempt < 5 && !opened; attempt += 1) {
    const card = win.document.querySelector('#main [data-action="open"][data-symbol]');
    if (!card) {
      await sleep(200);
      continue;
    }
    card.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await sleep(250);
    opened = drawer().includes('AI Verdict');
  }
  if (!opened) throw new Error('drawer did not open via keyboard');
  win.StockPilot.closeDrawer();
});

await step('watchlist star toggle persists', async () => {
  tab('india');
  await waitFor(() => win.document.querySelector('#main .star[data-symbol]'), 'star button');
  const star = win.document.querySelector('#main .star[data-symbol]');
  const symbol = star.dataset.symbol;
  const before = win.StockPilot.state.watchlist.includes(symbol);
  star.click();
  await sleep(120);
  const after = win.StockPilot.state.watchlist.includes(symbol);
  if (before === after) throw new Error('watchlist did not toggle');
  if (after !== JSON.parse(win.localStorage.getItem('sp_ai_watchlist_v1')).includes(symbol)) throw new Error('watchlist not persisted');
  // restore
  win.document.querySelector(`#main .star[data-symbol="${symbol}"]`).click();
  await sleep(80);

  // the watchlist tab compares every saved symbol side by side
  tab('watchlist');
  await waitFor(() => main().includes('Side-by-side comparison'), 'watchlist comparison table');
  const cmp = main().slice(main().indexOf('Side-by-side comparison'));
  if (!cmp.includes('compare-table')) throw new Error('comparison table markup missing');
  if (!cmp.includes('cmp-best')) throw new Error('no best-in-column highlight');
  if (!/AI score/.test(cmp) || !/Volatility/.test(cmp)) throw new Error('comparison columns missing');
  if (/NaN|undefined/.test(cmp.slice(0, 1200))) throw new Error('comparison table leaked NaN/undefined');
});

await step('portfolio: add holding + set cash', async () => {
  tab('portfolio');
  await waitFor(() => win.document.querySelector('form[data-form="add-holding"]'), 'holding form');
  const form = win.document.querySelector('form[data-form="add-holding"]');
  field(form, 'symbol').value = 'RELIANCE.NS';
  field(form, 'qty').value = '3';
  field(form, 'avgCost').value = '1100';
  fire(form, 'submit');
  await waitFor(() => win.StockPilot.state.portfolio.some((h) => h.symbol === 'RELIANCE.NS'), 'holding added');
  assertNoLeaks('portfolio after holding', main());

  // portfolio risk panel: renders from the holding's own analysis, no NaN
  await waitFor(() => main().includes('Portfolio risk'), 'portfolio risk panel');
  const riskPanel = main().slice(main().indexOf('Portfolio risk'));
  if (!riskPanel.includes('Volatility (annualised)') || !riskPanel.includes('Effective holdings')) {
    throw new Error('portfolio risk panel is missing its stat tiles');
  }
  if (!riskPanel.includes('Sharpe (1y proxy)')) throw new Error('portfolio risk panel is missing the Sharpe tile');
  if (/NaN|undefined/.test(riskPanel.slice(0, 1200))) throw new Error('portfolio risk panel leaked NaN/undefined');

  // a second holding switches the panel to covariance risk + the correlation heatmap
  const form2 = win.document.querySelector('form[data-form="add-holding"]');
  field(form2, 'symbol').value = 'TCS.NS';
  field(form2, 'qty').value = '2';
  field(form2, 'avgCost').value = '3500';
  fire(form2, 'submit');
  await waitFor(() => win.StockPilot.state.portfolio.some((h) => h.symbol === 'TCS.NS'), 'second holding added');
  await waitFor(() => main().includes('Diversification ratio'), 'diversification tile');
  await waitFor(() => main().includes('corr-table'), 'correlation matrix');
  const corr = main().slice(main().indexOf('corr-table'));
  if (!corr.includes('Correlation') || !/RELIA/.test(corr) || !/TCS\.NS/.test(corr)) {
    throw new Error('correlation matrix is missing its holdings');
  }
  if (/NaN|undefined/.test(corr.slice(0, 900))) throw new Error('correlation matrix leaked NaN/undefined');
  if (!main().includes('covariance-based')) throw new Error('volatility tile should say covariance-based');

  const cashForm = win.document.querySelector('form[data-form="set-cash"]');
  if (cashForm) {
    field(cashForm, 'cash').value = '5000';
    fire(cashForm, 'submit');
    await sleep(80);
    if (win.StockPilot.state.cash !== 5000) throw new Error('cash not saved');
  }
});

await step('alerts: add, trigger, toast, chime toggle, remove', async () => {
  tab('alerts');
  await waitFor(() => win.document.querySelector('form[data-form="add-alert"]'), 'alert form');
  const form = win.document.querySelector('form[data-form="add-alert"]');
  field(form, 'symbol').value = 'AAPL';
  field(form, 'direction').value = 'above';
  field(form, 'price').value = '999999';
  fire(form, 'submit');
  await waitFor(() => win.StockPilot.state.alerts.some((a) => a.symbol === 'AAPL'), 'alert added');

  const quote = win.StockPilot.state.quotes.get('AAPL');
  if (!quote) throw new Error('no AAPL quote to trigger against');
  win.StockPilot.addAlert({ symbol: 'AAPL', direction: 'below', price: quote.price + 1 });
  await waitFor(() => win.StockPilot.state.alerts.filter((a) => a.triggeredAt).length >= 1, 'alert triggered');
  await waitFor(() => win.document.querySelector('.toast'), 'alert toast');

  const toggle = win.document.querySelector('[data-action="toggle-sound"]');
  toggle.click();
  await waitFor(() => win.StockPilot.state.sound === true, 'chime toggled');
  win.document.querySelector('[data-action="toggle-sound"]').click();
  await waitFor(() => win.StockPilot.state.sound === false, 'chime toggled back');

  const notifBtn = win.document.querySelector('[data-action="enable-notifications"]');
  if (notifBtn) {
    notifBtn.click();
    await sleep(80);
  }

  // suggested levels follow the typed symbol and fill the form when clicked
  const symInput = win.document.querySelector('form[data-form="add-alert"] [name="symbol"]');
  symInput.value = 'AAPL';
  symInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  await waitFor(() => win.document.querySelector('#alert-suggestions .suggest-chip'), 'suggested levels');
  const chips = [...win.document.querySelectorAll('#alert-suggestions .suggest-chip')];
  if (chips.length < 2) throw new Error(`expected suggested levels, got ${chips.length}`);
  const firstChip = chips[0];
  const priceInput = win.document.querySelector('form[data-form="add-alert"] [name="price"]');
  const dirSelect = win.document.querySelector('form[data-form="add-alert"] [name="direction"]');
  firstChip.click();
  if (!priceInput.value) throw new Error('suggested level did not fill the price field');
  if (!['above', 'below'].includes(dirSelect.value)) throw new Error('suggested level did not set the direction');
  const filledPrice = Number(priceInput.value);
  if (!(filledPrice > 0)) throw new Error(`suggested price is not a number: ${priceInput.value}`);

  // the trigger above is recorded in the local history panel
  await waitFor(() => main().includes('Trigger history'), 'alert history panel');
  const history = main().slice(main().indexOf('Trigger history'));
  if (!/AAPL/.test(history)) throw new Error('trigger history is missing the fired alert');
  if (/NaN|undefined/.test(history.slice(0, 600))) throw new Error('trigger history leaked NaN/undefined');
  if (!win.StockPilot.state.history.length) throw new Error('state.history is empty after a trigger');

  for (const a of [...win.StockPilot.state.alerts]) win.StockPilot.removeAlert(a.id);
  await waitFor(() => win.StockPilot.state.alerts.length === 0, 'alerts cleared');
  // clearing the history works and persists
  const clearHistoryBtn = win.document.querySelector('[data-action="clear-alert-history"]');
  if (clearHistoryBtn) {
    clearHistoryBtn.click();
    await waitFor(() => win.StockPilot.state.history.length === 0, 'history cleared');
    if (win.localStorage.getItem('sp_ai_alert_history_v1') !== '[]') throw new Error('history clear not persisted');
  }
  assertNoLeaks('alerts view', main());
});

await step('backup: bad file rejected, good file restored', async () => {
  tab('portfolio');
  await waitFor(() => win.document.getElementById('backup-file'), 'backup panel');
  const bad = new win.File(['{"hello":"world"}'], 'bad.json', { type: 'application/json' });
  const input = win.document.getElementById('backup-file');
  if (!input) throw new Error('backup input missing on portfolio view');
  Object.defineProperty(input, 'files', { value: [bad], configurable: true });
  fire(input, 'change');
  await waitFor(() => win.document.getElementById('toasts').textContent.includes('Import failed'), 'bad import rejected');

  const good = new win.File(
    [JSON.stringify({ app: 'stockpilot-ai', version: 1, watchlist: ['BTC-USD'], portfolio: [{ id: 'h1', symbol: 'TCS.NS', qty: 2, avgCost: 4000 }], cash: 1000, alerts: [] })],
    'good.json',
    { type: 'application/json' },
  );
  Object.defineProperty(input, 'files', { value: [good], configurable: true });
  fire(input, 'change');
  await waitFor(() => win.StockPilot.state.watchlist.includes('BTC-USD'), 'backup restored');
  assertNoLeaks('portfolio after restore', main());
});

await step('CSV exports and backup export run without throwing', async () => {
  const origCreate = typeof URL.createObjectURL === 'function' ? URL.createObjectURL.bind(URL) : null;
  if (typeof URL.createObjectURL !== 'function') URL.createObjectURL = () => 'blob:fake';
  if (typeof URL.revokeObjectURL !== 'function') URL.revokeObjectURL = () => {};
  const origClick = win.HTMLAnchorElement.prototype.click;
  let downloads = 0;
  win.HTMLAnchorElement.prototype.click = function () { downloads += 1; };
  try {
    win.StockPilot.exportWatchlistCsv();
    win.StockPilot.exportPortfolioCsv();
    win.StockPilot.exportBackup();
    await sleep(80);
    if (downloads < 3) throw new Error(`expected 3 downloads, got ${downloads}`);
  } finally {
    win.HTMLAnchorElement.prototype.click = origClick;
    if (origCreate) URL.createObjectURL = origCreate;
  }
});

await step('refresh button reloads data', async () => {
  const btn = win.document.getElementById('refresh-btn');
  btn.click();
  await waitFor(() => !win.document.getElementById('refresh-btn').classList.contains('spinning'), 'refresh done', 10000);
  assertNoLeaks('after refresh', main());
});

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

let failed = 0;
for (const c of checks) {
  if (c.ok) {
    console.log(`  ✓ ${c.label}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${c.label} — ${c.error}`);
  }
}

const uniqueErrors = [...new Set(errors)];
if (uniqueErrors.length) {
  console.log('\nErrors collected during the walk:');
  for (const e of uniqueErrors) console.log(`  • ${e}`);
  failed += 1;
}

console.log(`\n${checks.length - (checks.filter((c) => !c.ok).length)}/${checks.length} steps passed · ${uniqueErrors.length} error(s)`);

win.StockPilot.destroy();
await new Promise((resolve) => server.close(resolve));
process.exit(failed ? 1 : 0);
/**
 * StockPilot AI — detail drawer (chart + AI verdict + trade plan).
 * Self-contained: it loads its own quote via the shared data layer and
 * re-renders when the demo quote gets upgraded to live data.
 */
import {
  loadQuote, loadCryptoHistory, loadNews, loadFundamentals,
} from './api.js';
import { analyze, smaSeries, bollingerSeries } from './ai-engine.js';
import { mountChart } from './chart.js';
import { UNIVERSE } from '../../shared/universe.js';
import {
  fmtPrice, fmtChange, fmtPct, fmtVolume, fmtDate, fmtRelative,
} from '../../shared/format.js';
import { esc, scoreRing, signalChip, sourceTag, marketOfSymbol } from './views.js';
import { sentimentSummary } from './sentiment.js';

const RANGE_OPTIONS = [
  ['1mo', '1M'], ['3mo', '3M'], ['6mo', '6M'], ['1y', '1Y'], ['5y', '5Y'],
];

const ds = {
  open: false,
  symbol: null,
  baseQuote: null, // 1y quote used for the AI analysis
  chartQuote: null, // quote for the selected range (candles for the chart)
  analysis: null,
  range: '1y',
  chartMode: 'candle',
  showSma: true,
  showBb: false,
  showVol: true,
  loading: true,
  error: null,
  news: { items: [], loading: true, live: false, source: '', error: null },
  fundamentals: { state: 'idle', data: null, error: null }, // SEC EDGAR, loaded on demand
  chart: null,
  onToggleWatchlist: null,
  isStarred: () => false,
  scrollPos: 0,
};

export function initDrawer({ onToggleWatchlist, isStarred }) {
  ds.onToggleWatchlist = onToggleWatchlist;
  ds.isStarred = isStarred;
  const el = document.getElementById('drawer');
  if (el) {
    el.addEventListener('click', handleClick);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ds.open) closeDrawer();
    });
  }
}

export function isDrawerOpen() {
  return ds.open;
}

export function drawerSymbol() {
  return ds.symbol;
}

export function openDrawer(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return; // nothing to open (e.g. Enter pressed on an empty search)
  ds.open = true;
  ds.symbol = sym;
  ds.range = '1y';
  ds.chartMode = 'candle';
  ds.showSma = true;
  ds.showBb = false;
  ds.showVol = true;
  ds.loading = true;
  ds.error = null;
  ds.news = { items: [], loading: true, live: false, source: '', error: null };
  ds.fundamentals = { state: 'idle', data: null, error: null };
  ds.baseQuote = null;
  ds.chartQuote = null;
  ds.analysis = null;
  renderDrawer();
  loadBase(symbol);
}

export function closeDrawer() {
  ds.open = false;
  ds.symbol = null;
  ds.baseQuote = null;
  ds.chartQuote = null;
  ds.analysis = null;
  ds.news = { items: [], loading: true, live: false, source: '', error: null };
  ds.fundamentals = { state: 'idle', data: null, error: null };
  const el = document.getElementById('drawer');
  if (el) {
    el.classList.remove('open');
    el.hidden = true;
    el.innerHTML = '';
  }
  document.body.classList.remove('drawer-open');
  if (ds.chart) {
    ds.chart.destroy();
    ds.chart = null;
  }
}

/** Called by app.js whenever any quote upgrades to live data. */
export function onQuoteUpgrade(quote) {
  if (!ds.open || !quote || quote.symbol !== ds.symbol) return;
  const isBase = quote.range === '1y' || quote.range == null;
  if (isBase) {
    ds.baseQuote = quote;
    ds.analysis = analyze(quote);
  }
  if (quote.range === ds.range) ds.chartQuote = quote;
  renderDrawer();
}

async function loadBase(symbol) {
  try {
    const quote = await loadQuote(symbol, { range: '1y', onUpgrade: onQuoteUpgrade });
    ds.baseQuote = quote;
    ds.chartQuote = quote;
    ds.analysis = analyze(quote);
    ds.loading = false;

    // crypto: try to upgrade demo candles through CoinGecko's keyless history
    if (quote.live === false) {
      const cg = UNIVERSE.crypto.find((c) => c.symbol === symbol);
      if (cg) {
        loadCryptoHistory(cg.cg, { days: 365, onUpgrade: (hist) => {
          if (ds.symbol !== symbol) return;
          ds.baseQuote = {
            ...ds.baseQuote,
            candles: hist.candles,
            live: true,
            source: hist.source,
          };
          ds.analysis = analyze(ds.baseQuote);
          if (ds.range === '1y') ds.chartQuote = ds.baseQuote;
          renderDrawer();
        } });
      }
    }
    renderDrawer();
  } catch (err) {
    ds.loading = false;
    ds.error = err?.message || 'Failed to load quote';
    renderDrawer();
  }
  loadNewsPanel(symbol);
}

/** Keyless related-news headlines (Yahoo search); upgrades to live in the browser. */
/** SEC EDGAR fundamentals, fetched only when the user asks for them. */
async function loadFundamentalsPanel(symbol) {
  ds.fundamentals = { state: 'loading', data: null, error: null };
  renderDrawer();
  try {
    const data = await loadFundamentals(symbol);
    if (!ds.open || ds.symbol !== symbol) return; // drawer moved on
    if (data?.live) ds.fundamentals = { state: 'ready', data, error: null };
    else ds.fundamentals = { state: 'error', data: null, error: data?.error || data?.reason || 'unavailable' };
  } catch (err) {
    if (!ds.open || ds.symbol !== symbol) return;
    ds.fundamentals = { state: 'error', data: null, error: err?.message || 'fundamentals unavailable' };
  }
  renderDrawer();
}

async function loadNewsPanel(symbol) {
  try {
    const data = await loadNews(symbol, {
      onUpgrade: (live) => {
        if (ds.symbol !== symbol) return;
        ds.news = { items: live.items || [], loading: false, live: true, source: live.source || '', error: null };
        renderDrawer();
      },
    });
    if (ds.symbol !== symbol) return;
    ds.news = { items: data.items || [], loading: false, live: !!data.live, source: data.source || '', error: data.providerError || null };
    renderDrawer();
  } catch (err) {
    if (ds.symbol !== symbol) return;
    ds.news = { items: [], loading: false, live: false, source: '', error: err?.message || 'news unavailable' };
    renderDrawer();
  }
}

async function selectRange(range) {
  if (!ds.symbol || range === ds.range) return;
  ds.range = range;
  ds.scrollPos = window.scrollY;
  renderDrawer();
  try {
    const q = await loadQuote(ds.symbol, { range, onUpgrade: (quote) => {
      if (ds.symbol === quote.symbol && quote.range === range) {
        ds.chartQuote = quote;
        renderDrawer();
      }
    } });
    if (ds.symbol && ds.range === range) {
      ds.chartQuote = q;
      renderDrawer();
    }
  } catch {
    // keep whatever candles we had
  }
}

async function refreshQuote() {
  if (!ds.symbol) return;
  const symbol = ds.symbol;
  try {
    const quote = await loadQuote(symbol, { range: '1y', force: true, onUpgrade: onQuoteUpgrade });
    if (ds.symbol !== symbol) return;
    ds.baseQuote = quote;
    ds.chartQuote = quote;
    ds.analysis = analyze(quote);
    loadNewsPanel(symbol);
    renderDrawer();
  } catch {
    /* keep the previous quote */
  }
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderDrawer() {
  const el = document.getElementById('drawer');
  if (!el) return;
  el.hidden = false;
  el.classList.add('open');
  document.body.classList.add('drawer-open');
  el.innerHTML = ds.loading ? loadingHtml() : ds.error ? errorHtml() : contentHtml();

  if (!ds.loading && !ds.error) mountDrawerChart();
}

function loadingHtml() {
  return `<div class="drawer-head"><div class="sk sk-title"></div><button class="icon-btn" data-action="drawer-close" aria-label="Close">✕</button></div>
    <div class="drawer-body"><div class="sk sk-chart-lg"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
}

function errorHtml() {
  return `<div class="drawer-head"><div class="drawer-title"><h3>Could not load</h3><small>${esc(ds.symbol || '')}</small></div><button class="icon-btn" data-action="drawer-close">✕</button></div>
    <div class="drawer-body"><div class="banner error">${esc(ds.error)}</div><button class="btn" data-action="drawer-refresh">Try again</button></div>`;
}

function rangeBarHtml(q) {
  const pos = q.dayHigh && q.dayLow && q.dayHigh > q.dayLow ? ((q.price - q.dayLow) / (q.dayHigh - q.dayLow)) * 100 : null;
  return `
    <div class="range-bar">
      <div class="range-track">
        <span class="range-lbl">Day low ${fmtPrice(q.dayLow, q.currency)}</span>
        <div class="range-fill"><i style="width:${pos == null ? 50 : Math.max(0, Math.min(100, pos))}%"></i></div>
        <span class="range-lbl">Day high ${fmtPrice(q.dayHigh, q.currency)}</span>
      </div>
      <div class="range-track">
        <span class="range-lbl">52w low ${fmtPrice(q.week52Low, q.currency)}</span>
        <div class="range-fill"><i style="width:${q.week52High && q.week52Low && q.week52High > q.week52Low ? Math.max(0, Math.min(100, ((q.price - q.week52Low) / (q.week52High - q.week52Low)) * 100)) : 50}%"></i></div>
        <span class="range-lbl">52w high ${fmtPrice(q.week52High, q.currency)}</span>
      </div>
    </div>`;
}

function contentHtml() {
  const q = ds.baseQuote;
  const a = ds.analysis;
  const starred = ds.isStarred ? ds.isStarred(q.symbol) : false;
  const plan = a.plan || {};
  const ind = a.indicators || {};
  const chartQ = ds.chartQuote || q;

  return `
    <div class="drawer-head">
      <div class="drawer-title">
        <h3>${esc(q.name)} <button class="star ${starred ? 'star-on' : ''}" data-action="drawer-star" title="Toggle watchlist" aria-label="Toggle watchlist">${starred ? '★' : '☆'}</button></h3>
        <small>${esc(q.symbol)} · ${esc(q.exchange || '')} · ${esc(q.currency)} · ${sourceTag(q)} · ${esc(fmtRelative(q.marketTime))}</small>
      </div>
      <button class="icon-btn" data-action="drawer-close" aria-label="Close details">✕</button>
    </div>

    <div class="drawer-price-row">
      <div class="drawer-price">${fmtPrice(q.price, q.currency)}</div>
      <div class="drawer-change ${(q.changePct ?? 0) >= 0 ? 'up' : 'down'}">${fmtChange(q.change, q.currency)} <b>${fmtPct(q.changePct)}</b></div>
      <div class="drawer-head-right">
        ${a && !a.insufficient ? scoreRing(a.score, { size: 54, stroke: 6 }) + signalChip(a) : ''}
      </div>
    </div>

    <div class="drawer-body">
      ${rangeBarHtml(q)}

      <div class="chart-toolbar">
        <div class="seg">${RANGE_OPTIONS.map(([r, lbl]) => `<button class="${ds.range === r ? 'active' : ''}" data-action="drawer-range" data-range="${r}">${lbl}</button>`).join('')}</div>
        <div class="seg">
          <button class="${ds.chartMode === 'candle' ? 'active' : ''}" data-action="drawer-mode" data-mode="candle">Candles</button>
          <button class="${ds.chartMode === 'line' ? 'active' : ''}" data-action="drawer-mode" data-mode="line">Line</button>
        </div>
        <div class="seg">
          <button class="${ds.showSma ? 'active' : ''}" data-action="drawer-toggle" data-key="showSma">SMA 20/50</button>
          <button class="${ds.showBb ? 'active' : ''}" data-action="drawer-toggle" data-key="showBb">Bollinger</button>
          <button class="${ds.showVol ? 'active' : ''}" data-action="drawer-toggle" data-key="showVol">Volume</button>
        </div>
        <button class="icon-btn" data-action="drawer-refresh" title="Refresh this quote">⟳</button>
      </div>
      <div id="drawer-chart" class="drawer-chart"></div>
      <div class="chart-legend">
        <span><i class="lg up"></i> Up close</span><span><i class="lg down"></i> Down close</span>
        ${ds.showSma ? `<span><i class="lg sma20"></i> SMA20</span><span><i class="lg sma50"></i> SMA50</span>` : ''}
        ${ds.showBb ? `<span><i class="lg bb"></i> Bollinger(20,2)</span>` : ''}
        <span class="muted">${chartQ.candles?.length || 0} candles · ${esc(chartQ.source || '')}</span>
      </div>

      ${a.insufficient ? `<div class="banner warn">${esc(a.reason || 'Not enough data for AI analysis')}</div>` : `
      <div class="drawer-grid">
        <section class="panel ai-verdict">
          <div class="panel-head"><h3>🤖 AI Verdict</h3><span class="muted">local engine · ${a.indicators.bars} candles</span></div>
          <p class="verdict-summary">${esc(a.summary)}</p>
          <ul class="bullet-list">
            ${a.bullets.map((b) => `<li class="tone-${b.tone}"><span class="dot"></span>${esc(b.text)}</li>`).join('')}
          </ul>
          <div class="verdict-meta">
            <span class="chip chip-${a.tone}">${esc(a.signal)}</span>
            <span class="meta-pill">Confidence ${Math.round(a.confidence)}%</span>
            <span class="meta-pill risk-${String(a.risk).toLowerCase().replace(' ', '-')}">Risk ${esc(a.risk)}</span>
            <span class="meta-pill">${a.trend.short} → ${a.trend.medium} → ${a.trend.long}</span>
          </div>
        </section>

        <section class="panel trade-plan">
          <div class="panel-head"><h3>📋 Trade plan</h3><span class="muted">ATR-based · educational</span></div>
          <div class="plan-grid">
            <div><span>Entry zone</span><b>${fmtPrice(plan.entryZone[0], q.currency)} – ${fmtPrice(plan.entryZone[1], q.currency)}</b></div>
            <div><span>Stop loss</span><b class="down">${fmtPrice(plan.stopLoss, q.currency)} <small>(−${plan.stopPct}%)</small></b></div>
            <div><span>Target 1</span><b class="up">${fmtPrice(plan.targets[0], q.currency)}</b></div>
            <div><span>Target 2</span><b class="up">${fmtPrice(plan.targets[1], q.currency)}</b></div>
            <div><span>Risk : Reward</span><b>${plan.rr ? `1 : ${plan.rr.toFixed(2)}` : '—'}</b></div>
            <div><span>Max position (1% risk)</span><b>${plan.maxPositionPct}% of portfolio</b></div>
            <div><span>Horizon</span><b>${esc(plan.horizon)}</b></div>
            <div><span>ATR(14)</span><b>${fmtPrice(plan.atr, q.currency)} <small>(${plan.atrPct}% of price)</small></b></div>
          </div>
          <p class="plan-note">${esc(plan.note || '')}</p>
        </section>
      </div>

      <section class="panel indicators-panel">
        <div class="panel-head"><h3>Indicators</h3><span class="muted">computed from daily candles</span></div>
        <div class="ind-grid">
          ${indTile('RSI (14)', ind.rsi, rsiLabel(ind.rsi))}
          ${indTile('SMA 20', fmtPrice(ind.sma20, q.currency))}
          ${indTile('SMA 50', fmtPrice(ind.sma50, q.currency))}
          ${indTile('SMA 200', ind.sma200 != null ? fmtPrice(ind.sma200, q.currency) : 'needs 200+ bars')}
          ${indTile('MACD hist', ind.macd?.hist != null ? ind.macd.hist.toFixed(3) : '—')}
          ${indTile('Bollinger %B', ind.bollinger?.pctB != null ? ind.bollinger.pctB.toFixed(2) : '—', ind.bollinger?.pctB > 1 ? 'above upper band' : ind.bollinger?.pctB < 0 ? 'below lower band' : 'inside bands')}
          ${indTile('ATR (14)', `${fmtPrice(ind.atr, q.currency)} · ${ind.atrPct}%`)}
          ${indTile('Volatility (ann.)', ind.volatility != null ? `${ind.volatility}%` : '—')}
          ${indTile('Max drawdown (1y)', ind.maxDrawdown != null ? `${ind.maxDrawdown}%` : '—')}
          ${indTile('1M return', fmtPct(ind.returns?.m1), '', (ind.returns?.m1 ?? 0) >= 0 ? 'up' : 'down')}
          ${indTile('3M return', fmtPct(ind.returns?.m3), '', (ind.returns?.m3 ?? 0) >= 0 ? 'up' : 'down')}
          ${indTile('6M return', fmtPct(ind.returns?.m6), '', (ind.returns?.m6 ?? 0) >= 0 ? 'up' : 'down')}
          ${indTile('1Y return', fmtPct(ind.returns?.y1), '', (ind.returns?.y1 ?? 0) >= 0 ? 'up' : 'down')}
          ${indTile('From 52w high', fmtPct(ind.fromHigh52))}
          ${indTile('Volume vs 20d avg', ind.volumeRatio != null ? `${ind.volumeRatio.toFixed(2)}×` : '—')}
          ${indTile('Avg volume (20d)', fmtVolume(ind.avgVol20))}
        </div>
      </section>

      <div class="drawer-grid two">
        <section class="panel levels-panel">
          <div class="panel-head"><h3>Levels</h3><span class="muted">swing highs/lows · 90-day lookback</span></div>
          <div class="levels-cols">
            <div>
              <h4 class="up">Resistance</h4>
              ${(a.levels.resistance.length ? a.levels.resistance : ['—']).map((v) => `<span class="lvl lvl-res">${v === '—' ? v : fmtPrice(v, q.currency)}</span>`).join('')}
            </div>
            <div>
              <h4 class="down">Support</h4>
              ${(a.levels.support.length ? a.levels.support : ['—']).map((v) => `<span class="lvl lvl-sup">${v === '—' ? v : fmtPrice(v, q.currency)}</span>`).join('')}
            </div>
            <div>
              <h4>Pivots (daily)</h4>
              <div class="pivots">
                <span>R2 ${fmtPrice(a.levels.pivots.r2, q.currency)}</span>
                <span>R1 ${fmtPrice(a.levels.pivots.r1, q.currency)}</span>
                <span>P ${fmtPrice(a.levels.pivots.p, q.currency)}</span>
                <span>S1 ${fmtPrice(a.levels.pivots.s1, q.currency)}</span>
                <span>S2 ${fmtPrice(a.levels.pivots.s2, q.currency)}</span>
              </div>
            </div>
          </div>
        </section>

        <section class="panel factor-panel">
          <div class="panel-head"><h3>AI factor breakdown</h3><span class="muted">weighted −1 … +1</span></div>
          ${a.factors.map((f) => {
            const pct = Math.round(((f.score + 1) / 2) * 100);
            const cls = f.score >= 0.15 ? 'pos' : f.score <= -0.15 ? 'neg' : 'neu';
            return `<div class="factor-row" title="${esc(f.reading)}">
              <div class="factor-top"><span>${esc(f.label)}</span><b class="${cls}">${f.score >= 0 ? '+' : ''}${f.score.toFixed(2)}</b></div>
              <div class="factor-bar"><i class="${cls}" style="width:${pct}%"></i></div>
              <div class="factor-read">${esc(f.reading)}</div>
            </div>`;
          }).join('')}
        </section>
      </div>

      ${newsHtml()}

      ${fundamentalsHtml()}

      <div class="drawer-foot">
        <button class="btn primary" data-action="drawer-add-portfolio" data-symbol="${esc(q.symbol)}" data-price="${q.price}">＋ Add to portfolio</button>
        <button class="btn" data-action="drawer-star">${ds.isStarred(q.symbol) ? '★ In watchlist' : '☆ Add to watchlist'}</button>
        <button class="btn" data-action="drawer-refresh">⟳ Refresh data</button>
      </div>
      <p class="disclaimer">AI analysis is generated locally from price/volume history — it is not a prediction and not investment advice. Verify everything before acting.</p>
      </div>`}
    </div>
  `;
}

/** Only allow http(s) links from news items. */
function safeLink(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

function newsHtml() {
  const news = ds.news || { items: [], loading: true, live: false, source: '' };
  const items = news.items || [];
  const mood = sentimentSummary(items);
  return `<section class="panel news-panel">
    <div class="panel-head">
      <h3>📰 Related news</h3>
      <span class="muted">${news.live ? `${esc(news.source || 'live')} · ${esc(fmtRelative(Date.now()))}` : 'keyless · Yahoo search'}</span>
    </div>
    ${items.length ? `<div class="news-mood">
        <span class="mood-dot ${mood.tone}"></span>
        <b>News mood: ${esc(mood.label)}</b>
        <span class="muted">· ${mood.positive} bullish · ${mood.negative} bearish · ${mood.neutral} neutral</span>
        <span class="muted news-mood-note">(local lexicon, not AI-generated)</span>
      </div>` : ''}
    ${items.length
      ? `<div class="news-list">
          ${mood.items.map((n) => {
            const link = safeLink(n.link);
            const inner = `${n.thumbnail ? `<img class="news-thumb" src="${esc(n.thumbnail)}" alt="" width="46" height="46" loading="lazy" referrerpolicy="no-referrer" />` : ''}
              <div class="news-body">
                <div class="news-title"><span class="sent-dot ${n.tone}" title="${esc(n.tone)} tone"></span>${esc(n.title)}</div>
                <div class="news-meta">${esc(n.publisher || '')}${n.publishedAt ? ` · ${esc(fmtRelative(n.publishedAt))}` : ''}${n.relatedTickers?.length ? ` · ${esc(n.relatedTickers.slice(0, 4).join(', '))}` : ''}</div>
              </div>`;
            return link
              ? `<a class="news-item" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
              : `<div class="news-item">${inner}</div>`;
          }).join('')}
        </div>`
      : news.loading
        ? `<div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div>`
        : `<p class="muted news-empty">News is only available with live data — this environment is offline. Run the app locally (<code>npm start</code>) to see headlines.</p>`}
    <p class="disclaimer small">Headlines come from Yahoo Finance's keyless search endpoint and open in a new tab. StockPilot does not endorse third-party content.</p>
  </section>`;
}

/** Latest annual fundamentals from SEC EDGAR (US filers, keyless). */
function fundamentalsHtml() {
  const f = ds.fundamentals || { state: 'idle', data: null, error: null };
  const head = (note) => `<div class="panel-head"><h3>📊 Fundamentals</h3><span class="muted">${note}</span></div>`;

  if (f.state === 'idle') {
    const note = `<p class="muted small">Latest annual (10-K) figures straight from the SEC's public XBRL company facts — no API key. Only US-listed companies file with the SEC, so this is available for US tickers.</p>`;
    if (marketOfSymbol(ds.symbol) !== 'us') {
      // no pointless request for NSE/BSE/LSE/crypto/commodity symbols
      return `<section class="panel fundamentals-panel">
        ${head('SEC EDGAR · US filers only · keyless')}
        <p class="muted small">${esc(ds.symbol)} is not a US-listed company, and only US filers report to the SEC — so there are no SEC fundamentals for it here. Prices, news, the AI verdict and the trade plan are unaffected.</p>
      </section>`;
    }
    return `<section class="panel fundamentals-panel">
      ${head('SEC EDGAR · US filers only · keyless')}
      ${note}
      <button class="btn" data-action="drawer-fundamentals">Load fundamentals</button>
    </section>`;
  }
  if (f.state === 'loading') {
    return `<section class="panel fundamentals-panel">
      ${head('loading…')}
      <div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div>
    </section>`;
  }
  if (f.state === 'error' || !f.data) {
    const reason = f.error === 'not-us-listed'
      ? 'Not a US-listed company — SEC EDGAR only covers US filers.'
      : 'SEC EDGAR could not be reached from this environment.';
    return `<section class="panel fundamentals-panel">
      ${head('unavailable')}
      <p class="muted small">${esc(reason)}${f.error && f.error !== 'not-us-listed' ? ` <span class="muted">(${esc(String(f.error).slice(0, 120))})</span>` : ''}</p>
      <button class="btn" data-action="drawer-fundamentals">Try again</button>
    </section>`;
  }

  const d = f.data;
  const rows = [
    ['Revenue', d.facts?.revenue],
    ['Gross profit', d.facts?.grossProfit],
    ['Operating income', d.facts?.operatingIncome],
    ['Net income', d.facts?.netIncome],
    ['EPS (diluted)', d.facts?.epsDiluted],
    ['Free cash flow', d.facts?.freeCashFlow],
    ['Total assets', d.facts?.totalAssets],
    ['Cash', d.facts?.cash],
    ['Equity', d.facts?.equity],
    ['Long-term debt', d.facts?.debt],
    ['Shares out', d.facts?.shares],
  ].filter(([, v]) => v && Number.isFinite(v.value));

  const fmtMoney = (v) => {
    if (!Number.isFinite(v)) return '—';
    const abs = Math.abs(v);
    const sign = v < 0 ? '−' : '';
    if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
    if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
    return `${sign}$${abs.toFixed(2)}`;
  };

  const fmtRatio = (v, digits = 2) => (Number.isFinite(v) ? `${v.toFixed(digits)}×` : '—');
  const fmtPct = (v, digits = 1) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(digits)}%` : '—');
  const m = d.metrics || {};

  const pct = (v) => fmtPct(v);
  const multiple = (v) => fmtRatio(v);
  const money = (v) => `$${Number(v).toFixed(2)}`;
  // [label, value, formatter, toneUp, toneDown]
  const metricTiles = [
    ['Revenue growth', m.revenueGrowth, pct, 'up', 'down'],
    ['Net income growth', m.netIncomeGrowth, pct, 'up', 'down'],
    ['EPS growth', m.epsGrowth, pct, 'up', 'down'],
    ['FCF growth', m.freeCashFlowGrowth, pct, 'up', 'down'],
    ['Gross margin', m.grossMargin, pct, null, null],
    ['Operating margin', m.operatingMargin, pct, null, null],
    ['Net margin', m.netMargin, pct, null, null],
    ['FCF margin', m.fcfMargin, pct, null, null],
    ['ROE', m.roe, pct, null, null],
    ['Debt / equity', m.debtToEquity, multiple, null, null],
    ['Book value / share', m.bookValuePerShare, money, null, null],
  ];
  const metricsHtml = metricTiles.some(([, v]) => Number.isFinite(v))
    ? `<h4 class="subhead">Key ratios <small>${m.priorPeriodEnd ? `vs FY ending ${esc(m.priorPeriodEnd)}` : 'from the SEC figures'}</small></h4>
      <div class="ind-grid">${metricTiles
        .filter(([, v]) => Number.isFinite(v))
        .map(([label, v, fmt, upTone, downTone]) => {
          const tone = upTone && downTone ? (v > 0 ? upTone : v < 0 ? downTone : '') : '';
          return indTile(label, fmt(v), upTone ? 'year on year' : '', tone);
        }).join('')}</div>`
    : '';

  const val = d.valuation;
  const valuationHtml = (() => {
    if (!val) {
      return `<h4 class="subhead">Valuation <small>needs a live price</small></h4>
        <p class="muted small">Market cap, P/E, P/B, P/S and FCF yield need a live price. This session has no live quote for ${esc(d.symbol)}, so no valuation ratios are shown — they are never computed from the offline demo price.</p>`;
    }
    const tiles = [
      ['Market cap', fmtMoney(val.marketCap)],
      ['P/E', fmtRatio(val.pe)],
      ['Price / book', fmtRatio(val.priceToBook)],
      ['Price / sales', fmtRatio(val.priceToSales)],
      ['FCF yield', Number.isFinite(val.fcfYield) ? `${val.fcfYield.toFixed(2)}%` : '—'],
      ['Dividend yield', Number.isFinite(val.dividendYield) ? `${val.dividendYield.toFixed(2)}%` : '—'],
    ];
    return `<h4 class="subhead">Valuation <small>live price $${Number(val.price).toFixed(2)} · SEC shares / EPS / equity</small></h4>
      <div class="ind-grid">${tiles.map(([label, text]) => indTile(label, text, '', '')).join('')}</div>`;
  })();

  const filings = d.filings?.filings || [];
  const filingsHtml = filings.length
    ? `<h4 class="subhead">Recent SEC filings <small>${esc(d.filings?.sicDescription || '')}</small></h4>
      <ul class="filing-list">${filings.map((f) => `<li>
        <span class="filing-form">${esc(f.form)}</span>
        <a class="filing-link" href="${esc(safeLink(f.url) || '#')}" target="_blank" rel="noopener noreferrer">${esc(f.primaryDocument || 'filing')}</a>
        <span class="filing-date">${esc(f.filingDate)}${f.reportDate ? ` · period ${esc(f.reportDate)}` : ''}</span>
        ${f.description ? `<span class="filing-desc">${esc(f.description)}</span>` : ''}
      </li>`).join('')}</ul>`
    : `<h4 class="subhead">Recent SEC filings</h4>
      <p class="muted small">The filing list could not be loaded${d.filingsError ? ` (${esc(String(d.filingsError).slice(0, 100))})` : ''}.</p>`;

  return `<section class="panel fundamentals-panel">
    ${head(`${esc(d.source || 'SEC EDGAR')}${d.fiscalYear ? ` · FY${d.fiscalYear}` : ''}${d.periodEnd ? ` · to ${esc(d.periodEnd)}` : ''}`)}
    ${rows.length
      ? `<div class="table-wrap"><table class="data-table fundamentals-table">
          <thead><tr><th>Metric</th><th class="num">Latest annual</th><th>Period</th></tr></thead>
          <tbody>${rows.map(([label, v]) => `<tr>
            <td>${esc(label)}</td>
            <td class="num">${label.startsWith('EPS') ? `$${Number(v.value).toFixed(2)}` : fmtMoney(v.value)}</td>
            <td class="muted">${esc(v.form || '')}${v.fy ? ` · FY${v.fy}` : ''}${v.filed ? ` · filed ${esc(String(v.filed))}` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>`
      : '<p class="muted small">No annual facts were found for this filer.</p>'}
    ${metricsHtml}
    ${valuationHtml}
    ${filingsHtml}
    <p class="disclaimer small">Figures are as reported by the company to the SEC (XBRL company facts) for the latest 10-K; StockPilot does not adjust or restate them, and the ratios are simple arithmetic on those figures. Not investment advice.</p>
  </section>`;
}

function indTile(label, value, sub = '', tone = '') {
  return `<div class="ind-tile ${tone}">
    <span>${esc(label)}</span>
    <b>${value}</b>
    ${sub ? `<small>${esc(sub)}</small>` : ''}
  </div>`;
}

function rsiLabel(rsi) {
  if (rsi == null) return '';
  if (rsi > 72) return 'overbought';
  if (rsi < 28) return 'oversold';
  if (rsi >= 55) return 'healthy';
  if (rsi <= 45) return 'soft';
  return 'neutral';
}

/* ------------------------------------------------------------------ */
/* Chart mounting                                                      */
/* ------------------------------------------------------------------ */

function mountDrawerChart() {
  const host = document.getElementById('drawer-chart');
  if (!host) return;
  const chartQ = ds.chartQuote || ds.baseQuote;
  if (!chartQ?.candles?.length) {
    host.innerHTML = `<div class="chart-empty">No candles for this range</div>`;
    return;
  }
  const closes = chartQ.candles.map((c) => c.c);
  const overlays = {};
  if (ds.showSma) {
    overlays.sma20 = smaSeries(closes, 20);
    overlays.sma50 = smaSeries(closes, 50);
  }
  if (ds.showBb) {
    const bb = bollingerSeries(closes, 20, 2);
    overlays.bollinger = { upper: bb.upper, lower: bb.lower };
  }
  const fmtP = (v) => fmtPrice(v, chartQ.currency);
  const fmtD = (t) => fmtDate(t);

  if (ds.chart) ds.chart.destroy();
  ds.chart = mountChart(host, {
    candles: chartQ.candles,
    overlays,
    mode: ds.chartMode,
    showVolume: ds.showVol,
    fmtPrice: fmtP,
    fmtDate: fmtD,
  });
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function handleClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'drawer-close') return closeDrawer();
  if (action === 'drawer-range') return selectRange(btn.dataset.range);
  if (action === 'drawer-mode') {
    ds.chartMode = btn.dataset.mode;
    renderDrawer();
    return;
  }
  if (action === 'drawer-toggle') {
    const key = btn.dataset.key;
    ds[key] = !ds[key];
    renderDrawer();
    return;
  }
  if (action === 'drawer-refresh') return refreshQuote();
  if (action === 'drawer-fundamentals') return loadFundamentalsPanel(ds.symbol);
  if (action === 'drawer-star') {
    if (ds.symbol && ds.onToggleWatchlist) ds.onToggleWatchlist(ds.symbol);
    renderDrawer();
    return;
  }
  if (action === 'drawer-add-portfolio') {
    const ev = new CustomEvent('sp:add-holding', {
      detail: { symbol: btn.dataset.symbol, price: Number(btn.dataset.price) },
    });
    document.dispatchEvent(ev);
  }
}
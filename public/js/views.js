/**
 * StockPilot AI — view templates.
 * Pure HTML-string builders; state is passed in, events are delegated by app.js.
 */
import { MARKETS, UNIVERSE, BENCHMARKS, COMMODITIES, getBenchmarks } from '../../shared/universe.js';
import { distanceToTrigger, describeAlert } from './alerts.js';
import { portfolioRisk, RISK_FREE_PCT } from './risk.js';
import { compareRows, comparableCount } from './compare.js';
import { sessionStatus } from '../../shared/session.js';
import {
  fmtPrice, fmtChange, fmtPct, fmtCompact, fmtVolume, fmtDateTime, fmtRelative, clamp, cx,
} from '../../shared/format.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------------------------------------------ */
/* Small visual primitives                                             */
/* ------------------------------------------------------------------ */

/** Tiny SVG sparkline from a number array. */
export function sparklineSVG(values, { width = 110, height = 34, strokeWidth = 1.6, area = true, tone = null } = {}) {
  const pts = (values || []).filter((v) => v != null && Number.isFinite(v));
  if (pts.length < 2) return `<svg width="${width}" height="${height}" class="spark-empty"><line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" stroke="#2a3441" stroke-width="1.5" stroke-dasharray="3 3"/></svg>`;
  let min = Math.min(...pts);
  let max = Math.max(...pts);
  if (max === min) {
    max += 1;
    min -= 1;
  }
  const pad = 2;
  const step = (width - pad * 2) / (pts.length - 1);
  const coords = pts.map((v, i) => [pad + i * step, pad + ((max - v) / (max - min)) * (height - pad * 2)]);
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const up = pts[pts.length - 1] >= pts[0];
  const color = tone || (up ? '#16c784' : '#ea3943');
  const areaPath = area ? `<path d="M ${pad},${height - pad} L ${coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L ')} L ${width - pad},${height - pad} Z" fill="${color}" opacity="0.10"/>` : '';
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" class="spark" aria-hidden="true">${areaPath}<polyline points="${line}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** Circular score ring (SVG donut). */
export function scoreRing(score, { size = 44, stroke = 5 } = {}) {
  const s = clamp(Number(score) || 0, 0, 100);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (s / 100) * c;
  const color = s >= 58 ? '#16c784' : s >= 43 ? '#f0b90b' : '#ea3943';
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="score-ring" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#1e2833" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle" font-size="${Math.round(size * 0.3)}" font-weight="700" fill="#e6edf3" font-family="ui-monospace, monospace">${Math.round(s)}</text>
  </svg>`;
}

/** Signal pill. */
export function signalChip(analysis) {
  const a = analysis || {};
  const label = a.signal || 'Analysing…';
  const tone = a.tone || 'hold';
  return `<span class="chip chip-${tone}">${esc(label)}${a.confidence != null ? ` <span class="chip-conf">${Math.round(a.confidence)}%</span>` : ''}</span>`;
}

function trendPill(trend) {
  const t = (trend || '').medium || 'n/a';
  const cls = t === 'uptrend' ? 'up' : t === 'downtrend' ? 'down' : 'flat';
  const icon = t === 'uptrend' ? '▲' : t === 'downtrend' ? '▼' : '▬';
  return `<span class="trend trend-${cls}" title="Medium-term trend">${icon} ${t === 'uptrend' ? 'Up' : t === 'downtrend' ? 'Down' : 'Flat'}</span>`;
}

/** Data-source label for a quote object. */
export function sourceTag(quote) {
  if (!quote) return '';
  const live = quote.live !== false && quote.source !== 'demo';
  const label = live ? (String(quote.source).includes('browser') ? 'Live · browser proxy' : 'Live') : 'Demo';
  return `<span class="src ${live ? 'src-live' : 'src-demo'}" title="${esc(quote.source || '')} · ${esc(fmtRelative(quote.marketTime))}">${label}</span>`;
}

function changeSpan(quote) {
  const pct = quote.changePct;
  const cls = pct == null ? '' : pct > 0 ? 'up' : pct < 0 ? 'down' : '';
  return `<span class="chg ${cls}">${fmtPct(pct)}</span>`;
}

export function marketOfSymbol(symbol) {
  const s = String(symbol || '');
  if (s.endsWith('.NS') || s.endsWith('.BO')) return 'india';
  if (s.endsWith('.L')) return 'uk';
  if (s.endsWith('-USD')) return 'crypto';
  if (s.startsWith('^NSE') || s.startsWith('^BSE')) return 'india';
  if (s.startsWith('^FTSE') || s.startsWith('^FTMC')) return 'uk';
  if (s.startsWith('^')) return 'us';
  if (s.endsWith('=F') || s.endsWith('=X')) return 'global';
  return 'us';
}

/**
 * Top movers from a list of quotes.
 * Returns { gainers: [...], losers: [...] } sorted by changePct.
 */
export function topMovers(quotes, n = 3) {
  const withChange = (quotes || []).filter((q) => q && q.changePct != null && Number.isFinite(Number(q.changePct)));
  const sorted = withChange.slice().sort((a, b) => b.changePct - a.changePct);
  const gainers = sorted.filter((q) => q.changePct > 0).slice(0, n);
  const losers = sorted
    .filter((q) => q.changePct < 0)
    .slice()
    .sort((a, b) => a.changePct - b.changePct)
    .slice(0, n);
  return { gainers, losers };
}

/** True for tradeable assets we show in AI Picks (stocks + crypto, not indices/FX). */
export function isPickable(symbol) {
  const s = String(symbol || '');
  if (s.startsWith('^') || s.endsWith('=F') || s.endsWith('=X')) return false; // indices, commodities, FX
  const m = marketOfSymbol(s);
  return m === 'india' || m === 'us' || m === 'uk' || m === 'crypto';
}

export function marketLabelOf(symbol) {
  const m = marketOfSymbol(symbol);
  return MARKETS[m]?.label || (m === 'global' ? 'Commodities / FX' : m);
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

function sparkFromQuote(quote, n = 40) {
  const closes = (quote?.candles || []).map((c) => c.c);
  if (closes.length <= n) return closes;
  const step = closes.length / n;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(closes[Math.floor(i * step)]);
  out[out.length - 1] = closes[closes.length - 1];
  return out;
}

/** Stock / index card used on market tabs and watchlist. */
export function assetCard(quote, analysis, state) {
  if (!quote) {
    return `<article class="card skeleton-card"><div class="sk sk-name"></div><div class="sk sk-price"></div><div class="sk sk-chart"></div></article>`;
  }
  const starred = state.watchlist.includes(quote.symbol);
  const a = analysis && !analysis.insufficient ? analysis : null;
  return `<article class="card asset-card" data-action="open" data-symbol="${esc(quote.symbol)}" role="button" tabindex="0" aria-label="Open ${esc(quote.name)}">
    <div class="card-top">
      <div class="card-id">
        <div class="sym">${esc(quote.symbol)}</div>
        <div class="name" title="${esc(quote.name)}">${esc(quote.name)}</div>
      </div>
      <button class="star ${starred ? 'star-on' : ''}" data-action="star" data-symbol="${esc(quote.symbol)}" title="${starred ? 'Remove from watchlist' : 'Add to watchlist'}" aria-label="Toggle watchlist">${starred ? '★' : '☆'}</button>
    </div>
    <div class="card-mid">
      <div class="price-block">
        <div class="price">${fmtPrice(quote.price, quote.currency)}</div>
        <div class="chg-line">${changeSpan(quote)} <span class="chg-abs">${fmtChange(quote.change, quote.currency)}</span></div>
      </div>
      <div class="spark-wrap">${sparklineSVG(sparkFromQuote(quote), { width: 108, height: 38 })}</div>
    </div>
    <div class="card-bot">
      ${a ? `${scoreRing(a.score, { size: 40 })}<div class="card-ai"><div class="ai-signal">${signalChip(a)}</div><div class="ai-meta">${trendPill(a.trend)} · RSI ${a.indicators.rsi ?? '—'}</div></div>` : `<div class="card-ai"><span class="chip chip-hold">analysing…</span></div>`}
    </div>
    <div class="card-foot">${sourceTag(quote)} <span class="muted">${esc(fmtRelative(quote.marketTime))}</span></div>
  </article>`;
}

/** Compact index / benchmark card. */
export function indexCard(quote, analysis) {
  if (!quote) return `<div class="index-card skeleton-card"><div class="sk sk-name"></div><div class="sk sk-price"></div></div>`;
  const a = analysis && !analysis.insufficient ? analysis : null;
  return `<div class="index-card" data-action="open" data-symbol="${esc(quote.symbol)}" role="button" tabindex="0">
    <div class="idx-top">
      <span class="idx-name">${esc(quote.name)}</span>
      ${a ? scoreRing(a.score, { size: 34, stroke: 4 }) : ''}
    </div>
    <div class="idx-price">${fmtPrice(quote.price, quote.currency)}</div>
    <div class="idx-bottom">${changeSpan(quote)} ${sparklineSVG(sparkFromQuote(quote, 30), { width: 72, height: 26, strokeWidth: 1.4 })}</div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Market tabs                                                         */
/* ------------------------------------------------------------------ */

export function renderMarketView(state, marketKey) {
  const market = MARKETS[marketKey];
  if (!market) return '';
  const entries = UNIVERSE[marketKey] || [];
  const mstate = state.markets[marketKey] || {};
  const quotes = mstate.quotes || {};
  const indices = getBenchmarks(marketKey);

  const items = entries.map((e) => {
    const quote = quotes[e.symbol];
    return { entry: e, quote, analysis: quote ? state.analyses.get(e.symbol) : null };
  });

  const sortKey = state.sort[marketKey] || 'score';
  const sorters = {
    score: (a, b) => (b.analysis?.score ?? -1) - (a.analysis?.score ?? -1),
    change: (a, b) => (b.quote?.changePct ?? -999) - (a.quote?.changePct ?? -999),
    price: (a, b) => (b.quote?.price ?? 0) - (a.quote?.price ?? 0),
    name: (a, b) => a.entry.name.localeCompare(b.entry.name),
  };
  items.sort(sorters[sortKey] || sorters.score);

  const liveCount = Object.values(quotes).filter((q) => q && q.live !== false).length;
  const total = entries.length;
  const sourceLabel = liveCount === total && total > 0 ? 'Live data' : liveCount > 0 ? 'Live + upgrading' : 'Demo data — upgrading…';

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">${market.flag}</span>
        <div>
          <h2>${esc(market.label)} <span class="count">${total} tickers · ${esc(market.exchanges)}</span></h2>
          <p class="view-sub">AI-scored with the local StockPilot engine — trend, momentum, volume, volatility &amp; structure. No API keys.</p>
        </div>
      </div>
      <div class="view-tools">
        ${sessionBadge(marketKey)}
        <span class="src ${liveCount === total ? 'src-live' : 'src-demo'}" title="Data source">${sourceLabel}</span>
        <label class="sort-label">Sort
          <select data-action="sort" data-market="${marketKey}">
            <option value="score" ${sortKey === 'score' ? 'selected' : ''}>AI score</option>
            <option value="change" ${sortKey === 'change' ? 'selected' : ''}>Today's move</option>
            <option value="price" ${sortKey === 'price' ? 'selected' : ''}>Price</option>
            <option value="name" ${sortKey === 'name' ? 'selected' : ''}>Name</option>
          </select>
        </label>
      </div>
    </div>

    <div class="index-row">
      ${indices.map((b) => {
        const q = quotes[b.symbol];
        return indexCard(q, q ? state.analyses.get(b.symbol) : null);
      }).join('')}
    </div>

    ${renderMarketStats(state, marketKey)}

    <div class="section-head">
      <h3>AI-scored stocks</h3>
      <span class="muted">Click any card for the chart, full AI analysis and trade plan</span>
    </div>
    <div class="grid-cards">
      ${items.map(({ quote, analysis }) => assetCard(quote, analysis, state)).join('')}
    </div>
  `;
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export function renderDashboard(state) {
  const benchmarks = BENCHMARKS.map((b) => ({ ...b, quote: state.quotes.get(b.symbol) }));
  const commodities = COMMODITIES.map((c) => ({ ...c, quote: state.quotes.get(c.symbol) }));

  // Top AI picks across everything we have analysed so far (stocks + crypto only)
  const analysed = [...state.analyses.values()].filter((a) => a && !a.insufficient && state.quotes.get(a.symbol) && isPickable(a.symbol));
  const picks = analysed
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  const regime = state.regime;
  const liveCount = [...state.quotes.values()].filter((q) => q && q.live !== false).length;
  const demoCount = [...state.quotes.values()].filter((q) => q && q.live === false).length;

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">🌍</span>
        <div>
          <h2>Market Dashboard</h2>
          <p class="view-sub">India · United States · United Kingdom · Crypto — one AI lens, zero API keys.</p>
        </div>
      </div>
      <div class="view-tools">
        <span class="src ${liveCount > 0 ? 'src-live' : 'src-demo'}">${liveCount} live${demoCount ? ` · ${demoCount} demo` : ''}</span>
      </div>
    </div>

    ${state.banner ? `<div class="banner ${state.banner.tone || 'info'}">${state.banner.html}</div>` : ''}

    ${renderSessionStrip()}

    <div class="dash-grid">
      <section class="panel regime-panel">
        <h3>AI Market Mood</h3>
        ${regime && regime.breadth != null ? `
          <div class="regime-body">
            ${scoreRing(regime.mood, { size: 96, stroke: 9 })}
            <div class="regime-info">
              <div class="regime-label ${regime.riskOn ? 'risk-on' : regime.mood >= 45 ? '' : 'risk-off'}">${esc(regime.label)}</div>
              <div class="regime-sub">${regime.breadth.toFixed(0)}% of analysed names are above their 50-day average</div>
              <div class="regime-sub muted">Average AI score ${regime.avgScore.toFixed(0)}/100 across ${state.analyses.size} symbols</div>
            </div>
          </div>
        ` : `<p class="muted">Loading market mood…</p>`}
        <div class="regime-scale"><span>Risk-off</span><div class="scale-bar"><i style="width:${regime ? regime.mood : 50}%"></i></div><span>Risk-on</span></div>
      </section>

      <section class="panel picks-panel">
        <div class="panel-head">
          <h3>AI Top Picks <span class="muted">· right now</span></h3>
          <button class="link-btn" data-action="view" data-view="picks">See all →</button>
        </div>
        ${picks.length ? `<div class="picks-list">
          ${picks.map((a, i) => {
            const q = state.quotes.get(a.symbol);
            return `<button class="pick-row" data-action="open" data-symbol="${esc(a.symbol)}">
              <span class="pick-rank">${i + 1}</span>
              <span class="pick-id"><b>${esc(a.symbol)}</b><small>${esc(a.name || '')}</small></span>
              <span class="pick-price">${fmtPrice(q.price, q.currency)} ${changeSpan(q)}</span>
              <span class="pick-score">${scoreRing(a.score, { size: 34, stroke: 4 })} ${signalChip(a)}</span>
            </button>`;
          }).join('')}
        </div>` : `<p class="muted">Analysing market data…</p>`}
      </section>
    </div>

    <div class="section-head"><h3>Global benchmarks</h3><span class="muted">Click an index to open its AI analysis</span></div>
    <div class="index-row">${benchmarks.map((b) => indexCard(b.quote, b.quote ? state.analyses.get(b.symbol) : null)).join('')}</div>

    <div class="section-head"><h3>Commodities &amp; FX</h3><span class="muted">Gold, oil, silver and major currency pairs</span></div>
    <div class="commodity-row">
      ${commodities.map((c) => {
        const q = c.quote;
        if (!q) return `<div class="mini-card skeleton-card"><div class="sk sk-name"></div></div>`;
        return `<button class="mini-card" data-action="open" data-symbol="${esc(c.symbol)}">
          <div class="mini-top"><span class="mini-name">${esc(c.name)}</span>${sourceTag(q)}</div>
          <div class="mini-mid"><b>${fmtPrice(q.price, q.currency)}</b> ${changeSpan(q)}</div>
          <div class="mini-spark">${sparklineSVG(sparkFromQuote(q, 30), { width: 120, height: 28, strokeWidth: 1.4 })}</div>
        </button>`;
      }).join('')}
    </div>

    <section class="panel how-panel">
      <h3>How the AI engine works <span class="muted">(local · deterministic · no API keys)</span></h3>
      <div class="how-grid">
        <div><b>1 · Indicators</b><p>SMA20/50/200, EMA12/26, RSI(14), MACD(12,26,9), Bollinger Bands(20,2), ATR(14), volume trend, annualised volatility, max drawdown, swing support/resistance, pivot points.</p></div>
        <div><b>2 · Weighted factors</b><p>Ten signals scored −1…+1: trend (short/medium/long), RSI momentum, price momentum, MACD, volume, volatility regime, drawdown recovery and market structure.</p></div>
        <div><b>3 · Verdict</b><p>Composite score 0–100 → Strong Buy / Buy / Hold / Sell / Strong Sell, with a confidence score from factor agreement, trend consistency and history depth.</p></div>
        <div><b>4 · Trade plan</b><p>Entry zone, ATR-based stop loss, resistance targets, risk:reward and a suggested position size — plus a plain-English summary and risk level.</p></div>
      </div>
      <p class="disclaimer">Educational tool, not investment advice. Market data is delayed and sourced from keyless public endpoints (Yahoo Finance, CoinGecko, Kraken) with a deterministic demo fallback when offline.</p>
    </section>
  `;
}

/* ------------------------------------------------------------------ */
/* Crypto tab                                                          */
/* ------------------------------------------------------------------ */

export function renderCryptoView(state) {
  const crypto = state.crypto || {};
  const coins = crypto.coins || [];
  const loading = crypto.loading && !coins.length;
  const live = crypto.live;

  const rows = coins.map((c) => {
    const quote = state.quotes.get(c.symbol_yahoo);
    const analysis = quote ? state.analyses.get(c.symbol_yahoo) : null;
    const spark = c.sparkline ? c.sparkline : quote ? sparkFromQuote(quote, 40) : null;
    return `<tr data-action="open" data-symbol="${esc(c.symbol_yahoo)}" class="coin-row">
      <td class="rank">${c.rank ?? '—'}</td>
      <td>
        <div class="coin-id">
          ${c.image ? `<img src="${esc(c.image)}" alt="" width="26" height="26" loading="lazy">` : `<span class="coin-avatar">${esc(c.name.slice(0, 1))}</span>`}
          <div><b>${esc(c.name)}</b><small>${esc(String(c.symbol).toUpperCase())}</small></div>
        </div>
      </td>
      <td class="num">${fmtPrice(c.price, 'USD')}</td>
      <td class="num ${(c.changePct1h ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(c.changePct1h)}</td>
      <td class="num ${(c.changePct24h ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(c.changePct24h)}</td>
      <td class="num ${(c.changePct7d ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(c.changePct7d)}</td>
      <td class="num">${fmtCompact(c.marketCap, '$')}</td>
      <td class="num">${fmtCompact(c.volume24h, '$')}</td>
      <td class="spark-cell">${spark ? sparklineSVG(spark, { width: 96, height: 30, strokeWidth: 1.4 }) : '<span class="muted">—</span>'}</td>
      <td class="ai-cell">${analysis && !analysis.insufficient ? `${scoreRing(analysis.score, { size: 34, stroke: 4 })}<span class="chip chip-${analysis.tone}">${esc(analysis.signal)}</span>` : `<span class="muted">analysing…</span>`}</td>
      <td class="src-cell">${sourceTag(quote || { live, source: crypto.source })}</td>
    </tr>`;
  }).join('');

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">₿</span>
        <div>
          <h2>Crypto Market <span class="count">24/7 · top ${coins.length} coins by market cap</span></h2>
          <p class="view-sub">Live prices, 1h/24h/7d moves, market cap &amp; the AI score from daily candle history.</p>
        </div>
      </div>
      <div class="view-tools">
        ${sessionBadge('crypto')}
        <span class="src ${live ? 'src-live' : 'src-demo'}" title="${esc(crypto.source || '')}">${live ? `Live · ${esc(crypto.source || '')}` : 'Demo · upgrading…'}</span>
      </div>
    </div>

    ${renderCryptoStats(state)}

    <section class="panel">
      <div class="panel-head">
        <h3>Top coins</h3>
        <span class="muted">Source: ${esc(crypto.source || '—')} · ${esc(fmtRelative(crypto.time || Date.now()))}</span>
      </div>
      ${loading
        ? `<div class="sk-table">${'<div class="sk sk-row"></div>'.repeat(8)}</div>`
        : `<div class="table-wrap"><table class="data-table coin-table">
            <thead><tr>
              <th>#</th><th>Coin</th><th class="num">Price</th><th class="num">1h</th><th class="num">24h</th><th class="num">7d</th>
              <th class="num">Mkt cap</th><th class="num">Volume</th><th>7d trend</th><th>AI signal</th><th>Data</th>
            </tr></thead>
            <tbody>${rows || `<tr><td colspan="11" class="empty">No crypto data available yet.</td></tr>`}</tbody>
          </table></div>`}
    </section>

    <div class="banner info">
      <b>No API keys:</b> crypto market data comes from CoinGecko's keyless public API (with a Kraken fallback), and candle history for the AI engine comes from Yahoo Finance. If the network blocks those, the app keeps working with deterministic demo data and labels it clearly.
    </div>
  `;
}

/* ------------------------------------------------------------------ */
/* AI Picks / screener                                                 */
/* ------------------------------------------------------------------ */

export function renderPicksView(state) {
  const filter = state.picksFilter;
  const all = [...state.analyses.values()].filter((a) => a && !a.insufficient && isPickable(a.symbol));
  let rows = all.slice();
  if (filter.market !== 'all') rows = rows.filter((a) => marketOfSymbol(a.symbol) === filter.market);
  if (filter.signal !== 'all') {
    rows = rows.filter((a) => {
      const s = a.score;
      if (filter.signal === 'buy') return s >= 58;
      if (filter.signal === 'hold') return s >= 43 && s < 58;
      if (filter.signal === 'sell') return s < 43;
      return true;
    });
  }
  if (filter.minScore) rows = rows.filter((a) => a.score >= Number(filter.minScore));
  rows.sort((a, b) => b.score - a.score);

  const body = rows.map((a, i) => {
    const q = state.quotes.get(a.symbol);
    const ind = a.indicators || {};
    const plan = a.plan || {};
    return `<tr data-action="open" data-symbol="${esc(a.symbol)}">
      <td class="rank">${i + 1}</td>
      <td>
        <div class="coin-id"><div><b>${esc(a.symbol)}</b><small>${esc(a.name || '')} · ${esc(marketLabelOf(a.symbol))}</small></div></div>
      </td>
      <td class="num">${q ? fmtPrice(q.price, q.currency) : '—'}</td>
      <td class="num ${(q?.changePct ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(q?.changePct)}</td>
      <td class="num ${(ind.returns?.m1 ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(ind.returns?.m1)}</td>
      <td class="num ${(ind.returns?.m6 ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(ind.returns?.m6)}</td>
      <td class="num">${ind.rsi ?? '—'}</td>
      <td>${trendPill(a.trend)}</td>
      <td class="score-cell">
        <div class="score-bar"><i style="width:${a.score}%" class="${a.score >= 58 ? 'sb-good' : a.score >= 43 ? 'sb-mid' : 'sb-bad'}"></i></div>
        <b>${a.score}</b>
      </td>
      <td>${signalChip(a)}</td>
      <td class="num">${a.confidence}%</td>
      <td><span class="risk risk-${(a.risk || 'moderate').toLowerCase().replace(' ', '-')}">${esc(a.risk || '—')}</span></td>
      <td class="num">${plan.rr ? `${plan.rr.toFixed(1)}R` : '—'}</td>
      <td><button class="star ${state.watchlist.includes(a.symbol) ? 'star-on' : ''}" data-action="star" data-symbol="${esc(a.symbol)}" aria-label="Toggle watchlist">${state.watchlist.includes(a.symbol) ? '★' : '☆'}</button></td>
    </tr>`;
  }).join('');

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">🤖</span>
        <div>
          <h2>AI Picks <span class="count">${rows.length} of ${all.length} analysed symbols</span></h2>
          <p class="view-sub">Everything ranked by the local AI score. Higher score = stronger technical setup, not a guarantee.</p>
        </div>
      </div>
      <div class="view-tools filters">
        <label>Market
          <select data-action="picks-filter" data-key="market">
            <option value="all" ${filter.market === 'all' ? 'selected' : ''}>All markets</option>
            <option value="india" ${filter.market === 'india' ? 'selected' : ''}>India</option>
            <option value="us" ${filter.market === 'us' ? 'selected' : ''}>United States</option>
            <option value="uk" ${filter.market === 'uk' ? 'selected' : ''}>United Kingdom</option>
            <option value="crypto" ${filter.market === 'crypto' ? 'selected' : ''}>Crypto</option>
          </select>
        </label>
        <label>Signal
          <select data-action="picks-filter" data-key="signal">
            <option value="all" ${filter.signal === 'all' ? 'selected' : ''}>All signals</option>
            <option value="buy" ${filter.signal === 'buy' ? 'selected' : ''}>Buy / Strong Buy</option>
            <option value="hold" ${filter.signal === 'hold' ? 'selected' : ''}>Hold</option>
            <option value="sell" ${filter.signal === 'sell' ? 'selected' : ''}>Sell / Strong Sell</option>
          </select>
        </label>
        <label>Min score
          <select data-action="picks-filter" data-key="minScore">
            <option value="0" ${!filter.minScore ? 'selected' : ''}>Any</option>
            <option value="50" ${filter.minScore === '50' ? 'selected' : ''}>50+</option>
            <option value="58" ${filter.minScore === '58' ? 'selected' : ''}>58+ (Buy)</option>
            <option value="72" ${filter.minScore === '72' ? 'selected' : ''}>72+ (Strong Buy)</option>
          </select>
        </label>
      </div>
    </div>

    <section class="panel">
      ${all.length < 6 ? `<div class="banner info">Loading and analysing symbols — this table fills in as each market's data arrives. Open a market tab to speed that up.</div>` : ''}
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>
            <th>#</th><th>Asset</th><th class="num">Price</th><th class="num">Today</th><th class="num">1M</th><th class="num">6M</th>
            <th class="num">RSI</th><th>Trend</th><th>AI score</th><th>Signal</th><th class="num">Conf.</th><th>Risk</th><th class="num">R:R</th><th></th>
          </tr></thead>
          <tbody>${body || `<tr><td colspan="14" class="empty">No symbols match these filters yet — try widening them.</td></tr>`}</tbody>
        </table>
      </div>
    </section>
    <p class="disclaimer">Scores are generated locally from technical indicators on daily candles — no API keys, no external AI service. Educational use only; not financial advice.</p>
  `;
}

/* ------------------------------------------------------------------ */
/* Watchlist                                                           */
/* ------------------------------------------------------------------ */

/** Side-by-side comparison of the watchlist: best-in-column cells are highlighted. */
function watchlistComparison(state) {
  const items = (state.watchlist || []).map((symbol) => ({
    symbol,
    quote: state.quotes.get(symbol),
    analysis: state.analyses.get(symbol),
  }));
  const { rows, best } = compareRows(items);
  if (comparableCount(rows) < 2) return '';
  const cell = (value, symbol, key, text) => {
    const isBest = symbol != null && best[key] === symbol;
    return `<td class="num${isBest ? ' cmp-best' : ''}"${isBest ? ' title="best in this column"' : ''}>${text}</td>`;
  };
  return `<section class="panel compare-panel">
        <div class="panel-head"><h3>Side-by-side comparison</h3><span class="muted">watchlist · best value in each column highlighted</span></div>
        <div class="table-wrap">
          <table class="data-table compare-table">
            <thead><tr><th>Symbol</th><th class="num">Price</th><th class="num">AI score</th><th>Verdict</th><th class="num">RSI</th><th class="num">Volatility</th><th class="num">1y return</th><th class="num">52w range</th></tr></thead>
            <tbody>${rows.map((r) => `<tr data-action="open" data-symbol="${esc(r.symbol)}">
              <td><b>${esc(r.symbol)}</b><small class="muted"> ${esc(r.name)}</small></td>
              <td class="num">${r.price != null ? fmtPrice(r.price, r.currency) : '—'}</td>
              ${cell(r.score, r.score != null ? r.symbol : null, 'score', r.score != null ? r.score : '—')}
              <td>${r.signal ? `<span class="chip chip-${esc(r.tone || 'hold')}">${esc(r.signal)}</span>` : '<span class="muted">—</span>'}</td>
              ${cell(r.rsi, r.rsi != null ? r.symbol : null, 'rsi', r.rsi != null ? r.rsi.toFixed(0) : '—')}
              ${cell(r.volatility, r.volatility != null ? r.symbol : null, 'volatility', r.volatility != null ? `${r.volatility.toFixed(1)}%` : '—')}
              ${cell(r.return1y, r.return1y != null ? r.symbol : null, 'return1y', r.return1y != null ? `${r.return1y >= 0 ? '+' : '−'}${Math.abs(r.return1y).toFixed(1)}%` : '—')}
              <td class="num">${r.rangePos52 != null ? `${r.rangePos52.toFixed(0)}%` : '—'}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="disclaimer">Scores, RSI, volatility, 1-year return and 52-week range position come from the same local AI engine as the cards. A high RSI is not automatically "better" — the highlight simply marks the highest value in the column.</p>
      </section>`;
}

export function renderWatchlistView(state) {
  const list = state.watchlist;
  const items = list.map((symbol) => ({ symbol, quote: state.quotes.get(symbol), analysis: state.analyses.get(symbol) }));

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">⭐</span>
        <div>
          <h2>Watchlist <span class="count">${list.length} symbols</span></h2>
          <p class="view-sub">Saved in this browser. Click a card to open its full AI analysis.</p>
        </div>
      </div>
      <div class="view-tools">
        <span class="muted">Stored locally (localStorage)</span>
        ${list.length ? `<button class="btn" data-action="export-watchlist-csv" title="Download this watchlist as a CSV file">⬇ Export CSV</button>` : ''}
      </div>
    </div>
    ${items.length
      ? `<div class="grid-cards">${items.map(({ quote, analysis }) => assetCard(quote, analysis, state)).join('')}</div>
      ${watchlistComparison(state)}`
      : `<section class="panel empty-panel">
          <div class="empty-emoji">☆</div>
          <h3>Your watchlist is empty</h3>
          <p class="muted">Tap the ☆ on any stock, index or coin card to track it here. You can also search any ticker from the top bar.</p>
          <button class="btn primary" data-action="view" data-view="india">Browse Indian stocks</button>
          <button class="btn" data-action="view" data-view="crypto">Browse crypto</button>
        </section>`}
  `;
}

/* ------------------------------------------------------------------ */
/* Portfolio                                                           */
/* ------------------------------------------------------------------ */

/** "32%", "0%", "−4%" — a negative share means the holding hedges the rest. */
export function riskShare(pct) {
  const v = Number(pct);
  if (!Number.isFinite(v) || Math.abs(v) < 0.5) return '0%';
  return `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}%`;
}

/** Correlation heatmap for the portfolio risk panel (red = together, green = apart). */
function correlationBlock(risk) {
  const c = risk.correlation;
  if (!c || c.symbols.length < 2) return '';
  const cell = (v, i, j) => {
    if (v == null) return '<td class="num corr-cell corr-na" title="not enough overlapping history">—</td>';
    const alpha = Math.min(0.8, Math.abs(v) * 0.8);
    const bg = v >= 0 ? `rgba(226, 90, 90, ${alpha.toFixed(2)})` : `rgba(64, 190, 130, ${alpha.toFixed(2)})`;
    const label = i === j ? '' : ` title="ρ ${v.toFixed(2)} between ${esc(c.symbols[i])} and ${esc(c.symbols[j])}"`;
    return `<td class="num corr-cell${i === j ? ' corr-self' : ''}" style="background:${bg}"${label}>${v.toFixed(2)}</td>`;
  };
  return `<div class="table-wrap corr-wrap">
        <table class="data-table corr-table">
          <thead><tr><th>Correlation</th>${c.symbols.map((sym) => `<th class="num">${esc(sym)}</th>`).join('')}</tr></thead>
          <tbody>${c.symbols.map((sym, i) => `<tr><td><b>${esc(sym)}</b></td>${c.values[i].map((v, j) => cell(v, i, j)).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="corr-legend"><span class="corr-chip corr-pos"></span> moves together <span class="corr-chip corr-neg"></span> moves against · daily returns, last ${c.minObs}+ sessions</p>`;
}

export function renderPortfolioView(state) {
  const holdings = state.portfolio || [];
  const fx = state.fx?.rates || {};
  const rows = holdings.map((h) => {
    const q = state.quotes.get(h.symbol);
    const a = state.analyses.get(h.symbol);
    const price = q?.price ?? h.avgCost;
    const currency = q?.currency || h.currency || 'USD';
    const value = price * h.qty;
    const cost = h.avgCost * h.qty;
    const pnl = value - cost;
    const pnlPct = cost ? (pnl / cost) * 100 : null;
    const usd = toUsd(value, currency, fx);
    return { ...h, q, a, price, currency, value, cost, pnl, pnlPct, usd };
  });

  const totalUsd = rows.reduce((s, r) => s + r.usd, 0);
  const totalCostUsd = rows.reduce((s, r) => s + toUsd(r.cost, r.currency, fx), 0);
  const totalPnl = totalUsd - totalCostUsd;
  const totalPnlPct = totalCostUsd ? (totalPnl / totalCostUsd) * 100 : null;
  const dayPnl = rows.reduce((s, r) => s + (r.q?.changePct ? r.usd * (r.q.changePct / 100) : 0), 0);
  const scored = rows.filter((r) => r.a && !r.a.insufficient);
  const aiScore = scored.length ? Math.round(scored.reduce((s, r) => s + r.a.score * r.usd, 0) / scored.reduce((s, r) => s + r.usd, 0)) : null;

  const maxRow = rows.slice().sort((a, b) => b.usd - a.usd)[0];
  const concentration = maxRow && totalUsd ? (maxRow.usd / totalUsd) * 100 : 0;
  const sellRows = rows.filter((r) => r.a && r.a.score < 43);
  const buyRows = rows.filter((r) => r.a && r.a.score >= 58);
  const cash = Number(state.cash) || 0;
  const risk = portfolioRisk(rows.map((r) => ({ symbol: r.symbol, usd: r.usd, a: r.a, q: r.q })));

  const review = [];
  if (!rows.length) review.push('Add a holding to see your portfolio\'s AI review.');
  else {
    if (aiScore != null) review.push(`Portfolio AI score is ${aiScore}/100 — ${aiScore >= 58 ? 'the holdings are in constructive technical shape.' : aiScore >= 43 ? 'mixed technical picture; tighten stops on weaker names.' : 'several positions are in downtrends; consider reducing exposure.'}`);
    if (concentration > 35) review.push(`Concentration risk: ${concentration.toFixed(0)}% of the portfolio sits in ${maxRow.symbol}. Trimming single-name risk is usually sensible.`);
    if (sellRows.length) review.push(`AI says review/reduce: ${sellRows.slice(0, 4).map((r) => `${r.symbol} (${r.a.score})`).join(', ')}.`);
    if (buyRows.length) review.push(`AI momentum favours keeping: ${buyRows.slice(0, 4).map((r) => `${r.symbol} (${r.a.score})`).join(', ')}.`);
    const avgVol = scored.length ? scored.reduce((s, r) => s + (r.a.indicators.volatility || 0), 0) / scored.length : null;
    if (avgVol != null && avgVol > 30) review.push(`Average annualised volatility is ${avgVol.toFixed(0)}% — consider adding lower-volatility or defensive exposure.`);
    if (cash > 0 && state.regime?.riskOn) review.push(`Market mood is ${state.regime.label}; you have $${cash.toLocaleString()} idle — top Buy setups are listed in AI Picks.`);
    if (risk.volatility != null && risk.volatility > 30) {
      const how = risk.volatilityMode === 'covariance' ? 'from their daily returns' : 'weighted';
      review.push(`Portfolio volatility is ${risk.volatility.toFixed(0)}% annualised (${how}) — ${risk.riskLabel.toLowerCase()} risk; the biggest contributor is ${risk.contributions[0]?.symbol || 'n/a'} at ${(risk.contributions[0]?.contributionPct || 0).toFixed(0)}% of it.`);
    }
    const tightPair = (risk.correlation?.pairs || []).filter((p) => p.rho != null && p.rho >= 0.75).sort((a, b) => b.rho - a.rho)[0];
    if (tightPair) {
      review.push(`${tightPair.a} and ${tightPair.b} move together (ρ ${tightPair.rho.toFixed(2)} over the last year) — they add less diversification than two separate positions suggest.`);
    }
    if (risk.holdings >= 3 && risk.effectiveHoldings < 3) {
      review.push(`Effective holdings is only ${risk.effectiveHoldings.toFixed(1)} across ${risk.holdings} positions — the portfolio behaves like fewer, more concentrated bets.`);
    }
  }

  const options = ['india', 'us', 'uk', 'crypto']
    .flatMap((m) => UNIVERSE[m].map((e) => ({ symbol: e.symbol, name: e.name, market: m })))
    .concat(BENCHMARKS.map((b) => ({ symbol: b.symbol, name: b.name, market: b.market })));

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">💼</span>
        <div>
          <h2>Portfolio <span class="count">${holdings.length} holdings · ≈ $${fmtCompact(totalUsd, '', 2)} USD</span></h2>
          <p class="view-sub">Track what you own, see live P&amp;L in USD, and get an AI review of each position. Stored locally in this browser.</p>
        </div>
      </div>
      <div class="view-tools">
        <span class="muted">FX: ${fx.live ? 'live' : 'static'} ${esc(fx.source || '')}</span>
        ${holdings.length ? `<button class="btn" data-action="export-portfolio-csv" title="Download holdings as a CSV file">⬇ Export CSV</button>` : ''}
      </div>
    </div>

    <div class="summary-grid">
      <div class="panel stat"><span>Total value</span><b>$${fmtCompact(totalUsd, '', 2)}</b><small>${holdings.length ? `≈ ${esc(fmtRelative(state.lastUpdated))}` : 'no holdings yet'}</small></div>
      <div class="panel stat"><span>Total P&amp;L</span><b class="${totalPnl >= 0 ? 'up' : 'down'}">${totalPnl >= 0 ? '+' : '−'}$${fmtCompact(Math.abs(totalPnl), '', 2)}</b><small>${fmtPct(totalPnlPct)} on cost</small></div>
      <div class="panel stat"><span>Today's move</span><b class="${dayPnl >= 0 ? 'up' : 'down'}">${dayPnl >= 0 ? '+' : '−'}$${fmtCompact(Math.abs(dayPnl), '', 2)}</b><small>mark-to-market</small></div>
      <div class="panel stat"><span>Portfolio AI score</span><b>${aiScore != null ? `${aiScore}/100` : '—'}</b><small>${aiScore != null ? (aiScore >= 58 ? 'Buy' : aiScore >= 43 ? 'Hold' : 'Sell') + ' zone' : 'analyse a holding first'}</small></div>
    </div>

    <section class="panel backup-panel">
      <div class="panel-head">
        <h3>Backup &amp; restore</h3>
        <span class="muted">watchlist · portfolio · cash · alerts — one JSON file</span>
      </div>
      <div class="backup-row">
        <button class="btn" data-action="backup-export">⬇ Export backup</button>
        <label class="btn file-btn">⬆ Import backup
          <input type="file" id="backup-file" accept="application/json,.json" data-action="backup-import" hidden />
        </label>
        <span class="muted small">Nothing leaves your browser — the file is created and read locally.</span>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>Add a holding</h3>
        <span class="muted">Search any ticker — India (.NS), US, UK (.L), crypto (-USD)</span>
      </div>
      <form class="holding-form" data-form="add-holding">
        <input type="text" name="symbol" list="holding-symbols" placeholder="Symbol, e.g. RELIANCE.NS" required autocomplete="off" />
        <datalist id="holding-symbols">${options.map((o) => `<option value="${esc(o.symbol)}">${esc(o.name)} · ${esc(o.market)}</option>`).join('')}</datalist>
        <input type="number" name="qty" step="any" min="0" placeholder="Quantity" required />
        <input type="number" name="avgCost" step="any" min="0" placeholder="Avg buy price" required />
        <button class="btn primary" type="submit">Add holding</button>
      </form>
      <form class="holding-form cash-form" data-form="set-cash">
        <input type="number" name="cash" step="any" min="0" placeholder="Cash balance (USD)" value="${cash || ''}" />
        <button class="btn" type="submit">Save cash</button>
      </form>
    </section>

    ${rows.length ? `
    <section class="panel">
      <div class="panel-head"><h3>Holdings</h3><span class="muted">Click a row to open the full AI analysis</span></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>
            <th>Asset</th><th class="num">Qty</th><th class="num">Avg cost</th><th class="num">Price</th><th class="num">Value</th>
            <th class="num">P&amp;L</th><th class="num">Day</th><th>Weight</th><th>AI</th><th></th>
          </tr></thead>
          <tbody>
            ${rows.map((r) => {
              const weight = totalUsd ? (r.usd / totalUsd) * 100 : 0;
              return `<tr data-action="open" data-symbol="${esc(r.symbol)}">
                <td><div class="coin-id"><div><b>${esc(r.symbol)}</b><small>${esc(r.q?.name || r.name || '')}</small></div></div></td>
                <td class="num">${r.qty}</td>
                <td class="num">${fmtPrice(r.avgCost, r.currency)}</td>
                <td class="num">${fmtPrice(r.price, r.currency)} ${sourceTag(r.q)}</td>
                <td class="num"><b>${fmtPrice(r.value, r.currency)}</b><small class="usd">≈ $${fmtCompact(r.usd, '', 2)}</small></td>
                <td class="num ${r.pnl >= 0 ? 'up' : 'down'}">${r.pnl >= 0 ? '+' : '−'}${fmtCompact(Math.abs(r.pnl), '', 2)}<br><small>${fmtPct(r.pnlPct)}</small></td>
                <td class="num ${(r.q?.changePct ?? 0) >= 0 ? 'up' : 'down'}">${fmtPct(r.q?.changePct)}</td>
                <td><div class="weight-cell"><div class="score-bar"><i style="width:${Math.min(100, weight)}%" class="sb-good"></i></div><small>${weight.toFixed(0)}%</small></div></td>
                <td>${r.a && !r.a.insufficient ? `${scoreRing(r.a.score, { size: 30, stroke: 4 })} ${signalChip(r.a)}` : '<span class="muted">—</span>'}</td>
                <td><button class="icon-btn danger" data-action="remove-holding" data-id="${esc(r.id)}" title="Remove holding">✕</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
    <section class="panel risk-panel">
      <div class="panel-head"><h3>Portfolio risk</h3><span class="muted">${risk.volatilityMode === 'covariance' ? 'covariance from daily returns' : "weighted from each holding's own analysis"} · ${risk.coverage}/${risk.holdings} holdings with data</span></div>
      <div class="summary-grid">
        <div class="panel stat"><span>Volatility (annualised)</span><b>${risk.volatility != null ? `${risk.volatility.toFixed(1)}%` : '—'}</b><small>${esc(risk.riskLabel)} risk · ${risk.volatilityMode === 'covariance' ? 'covariance-based' : 'weighted average'}</small></div>
        <div class="panel stat"><span>Max drawdown</span><b>${risk.maxDrawdown != null ? `−${risk.maxDrawdown.toFixed(1)}%` : '—'}</b><small>weighted, trailing 12m</small></div>
        <div class="panel stat"><span>Sharpe (1y proxy)</span><b>${risk.sharpe != null ? risk.sharpe.toFixed(2) : '—'}</b><small>${risk.return1y != null ? `${risk.return1y >= 0 ? '+' : '−'}${Math.abs(risk.return1y).toFixed(1)}% return` : 'need 1y of history'} − ${RISK_FREE_PCT}% cash ÷ vol</small></div>
        <div class="panel stat"><span>Effective holdings</span><b>${risk.effectiveHoldings ? risk.effectiveHoldings.toFixed(1) : '—'}</b><small>of ${risk.holdings} · concentration</small></div>
        <div class="panel stat"><span>Diversification ratio</span><b>${risk.diversificationRatio != null ? `${risk.diversificationRatio.toFixed(2)}×` : '—'}</b><small>${risk.diversificationRatio != null ? `own vols avg vs portfolio` : 'needs 2+ holdings with history'}</small></div>
      </div>
      ${correlationBlock(risk)}
      ${risk.contributions.some((c) => c.contributionPct > 0) ? `<div class="table-wrap">
        <table class="data-table risk-table">
          <thead><tr><th>Holding</th><th class="num">Weight</th><th class="num">Volatility</th><th class="num">Share of risk</th></tr></thead>
          <tbody>${risk.contributions.map((c) => `<tr>
            <td><b>${esc(c.symbol)}</b></td>
            <td class="num">${c.weight.toFixed(1)}%</td>
            <td class="num">${c.vol != null ? `${c.vol.toFixed(1)}%` : '—'}</td>
            <td><div class="weight-cell"><div class="score-bar"><i style="width:${Math.max(0, Math.min(100, c.contributionPct))}%" class="${c.contributionPct > 50 ? 'sb-bad' : c.contributionPct > 30 ? 'sb-mid' : 'sb-good'}"></i></div><small title="${c.contributionPct < 0 ? 'negative share: this holding hedges the rest of the portfolio' : ''}">${riskShare(c.contributionPct)}</small></div></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>` : ''}
      <p class="disclaimer">${risk.volatilityMode === 'covariance'
    ? `Portfolio volatility is the covariance-based σ of the holdings' daily returns over the last ${risk.correlation.minObs}+ overlapping sessions (weights from your position sizes); each holding's share of risk is its Euler contribution.`
    : 'Volatility, drawdown and return are USD-weighted averages of the holdings\' own figures.'} Correlation is estimated from price history only — no dividends, no FX between markets — so treat this as a quick risk read-out, not a VaR model.</p>
    </section>

    <section class="panel">
      <div class="panel-head"><h3>AI Portfolio Review</h3><span class="muted">generated locally from each holding's technical analysis</span></div>
      <ul class="review-list">${review.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <p class="disclaimer">Educational only — not personalised investment advice. Values in USD use ${fx.live ? 'live' : 'static'} FX rates${fx.live ? '' : ' (≈ ' + esc(JSON.stringify(fx.rates)) + ')'}.</p>
    </section>
    ` : ''}
  `;
}

/* ------------------------------------------------------------------ */
/* Market session badges                                               */
/* ------------------------------------------------------------------ */

/** "🟢 Market open · closes in 5h 48m" pill for one market. */
export function sessionBadge(marketKey, now = Date.now()) {
  const s = sessionStatus(marketKey, new Date(now));
  if (!s) return '';
  const holiday = s.holiday ? ` · holiday: ${s.holiday}` : '';
  const early = s.earlyClose ? ` · early close ${s.earlyCloseName || ''}` : '';
  const title = `${s.label} · local time ${s.localTime} ${s.localDay} (${s.tzLabel})${holiday}${early}${s.calendarCovered ? '' : ' · holiday calendar not published for this year'}`;
  return `<span class="session-badge ${s.open ? 'open' : 'closed'}${s.holiday ? ' holiday' : ''}" title="${esc(title)}">${s.open ? '🟢' : '🔴'} ${esc(s.label)} · ${esc(s.detail)}</span>`;
}

/** Strip of session pills for every market (dashboard). */
export function renderSessionStrip(now = Date.now()) {
  const keys = ['india', 'us', 'uk', 'crypto'];
  const open = keys.filter((k) => sessionStatus(k, new Date(now))?.open).length;
  const holidays = keys
    .map((k) => sessionStatus(k, new Date(now)))
    .filter((s) => s && s.holiday)
    .map((s) => `${s.market}: ${s.holiday}`);
  const covered = keys.every((k) => sessionStatus(k, new Date(now))?.calendarCovered !== false);
  return `<div class="session-strip">
    <span class="session-strip-label">Market sessions</span>
    ${keys.map((k) => sessionBadge(k, now)).join('')}
    <span class="muted small">${open} of ${keys.length} open now · exchange holidays ${covered ? 'included (2026–2027 calendar)' : 'only partially covered'}${holidays.length ? ` · ${esc(holidays.join(' · '))}` : ''}</span>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Market stats: breadth, avg AI score, top movers                     */
/* ------------------------------------------------------------------ */

export function renderMarketStats(state, marketKey) {
  const entries = UNIVERSE[marketKey] || [];
  const mstate = state.markets[marketKey] || {};
  const quotes = Object.values(mstate.quotes || {}).filter((q) => entries.some((e) => e.symbol === q.symbol));
  const analysed = entries.map((e) => state.analyses.get(e.symbol)).filter((a) => a && !a.insufficient);
  const above = analysed.filter((a) => a.trend.medium === 'uptrend').length;
  const breadth = analysed.length ? (above / analysed.length) * 100 : null;
  const avgScore = analysed.length ? analysed.reduce((sum, a) => sum + a.score, 0) / analysed.length : null;
  const movers = topMovers(quotes, 3);

  const chip = (q) => `<button class="mover-chip" data-action="open" data-symbol="${esc(q.symbol)}" title="${esc(q.name || '')} · ${esc(fmtPrice(q.price, q.currency))}">
      <b>${esc(q.symbol)}</b><span class="${q.changePct >= 0 ? 'up' : 'down'}">${fmtPct(q.changePct)}</span>
    </button>`;

  return `
    <div class="market-stats">
      <div class="ms-card">
        <span>Market breadth</span>
        <b>${breadth != null ? `${Math.round(breadth)}%` : '—'}</b>
        <small>above their 50-day average</small>
      </div>
      <div class="ms-card">
        <span>Avg AI score</span>
        <b>${avgScore != null ? `${Math.round(avgScore)} / 100` : '—'}</b>
        <small>across ${analysed.length} analysed stocks</small>
      </div>
      <div class="ms-card ms-movers">
        <span>Top gainers today</span>
        <div class="mover-list">${movers.gainers.length ? movers.gainers.map(chip).join('') : '<span class="muted">—</span>'}</div>
      </div>
      <div class="ms-card ms-movers">
        <span>Top losers today</span>
        <div class="mover-list">${movers.losers.length ? movers.losers.map(chip).join('') : '<span class="muted">—</span>'}</div>
      </div>
    </div>
  `;
}

/* ------------------------------------------------------------------ */
/* Crypto stats: breadth of 24h moves + top movers                     */
/* ------------------------------------------------------------------ */

export function renderCryptoStats(state) {
  const coins = (state.crypto && state.crypto.coins) || [];
  if (!coins.length) return '';
  const withChange = coins.filter((c) => Number.isFinite(Number(c.changePct24h)));
  const up = withChange.filter((c) => c.changePct24h > 0).length;
  const avg = withChange.length ? withChange.reduce((sum, c) => sum + c.changePct24h, 0) / withChange.length : null;
  const sorted = withChange.slice().sort((a, b) => b.changePct24h - a.changePct24h);
  const top = sorted[0];
  const bottom = sorted[sorted.length - 1];

  const chip = (c) => `<button class="mover-chip" data-action="open" data-symbol="${esc(c.symbol_yahoo || c.symbol)}" title="${esc(c.name || '')}">
      <b>${esc(String(c.symbol).toUpperCase())}</b><span class="${c.changePct24h >= 0 ? 'up' : 'down'}">${fmtPct(c.changePct24h)}</span>
    </button>`;

  return `
    <div class="market-stats">
      <div class="ms-card">
        <span>Crypto breadth</span>
        <b>${withChange.length ? `${Math.round((up / withChange.length) * 100)}%` : '—'}</b>
        <small>${up} of ${withChange.length} coins green over 24h</small>
      </div>
      <div class="ms-card">
        <span>Avg 24h move</span>
        <b>${avg != null ? fmtPct(avg) : '—'}</b>
        <small>across the tracked top ${coins.length}</small>
      </div>
      <div class="ms-card ms-movers">
        <span>Top gainer 24h</span>
        <div class="mover-list">${top ? chip(top) : '<span class="muted">—</span>'}</div>
      </div>
      <div class="ms-card ms-movers">
        <span>Top loser 24h</span>
        <div class="mover-list">${bottom && bottom !== top ? chip(bottom) : '<span class="muted">—</span>'}</div>
      </div>
    </div>
  `;
}

/* ------------------------------------------------------------------ */
/* Alerts tab                                                          */
/* ------------------------------------------------------------------ */

export function renderAlertsView(state) {
  const alerts = state.alerts || [];
  const active = alerts.filter((a) => !a.triggeredAt);
  const triggered = alerts.filter((a) => a.triggeredAt);
  const options = [
    ...state.watchlist.map((symbol) => ({ symbol, name: state.quotes.get(symbol)?.name || '' })),
    ...UNIVERSE.india.slice(0, 12).map((e) => ({ symbol: e.symbol, name: e.name })),
    ...UNIVERSE.us.slice(0, 12).map((e) => ({ symbol: e.symbol, name: e.name })),
    ...UNIVERSE.crypto.slice(0, 8).map((e) => ({ symbol: e.symbol, name: e.name })),
  ];
  const seen = new Set();
  const opts = options.filter((o) => (seen.has(o.symbol) ? false : seen.add(o.symbol)));

  const row = (a) => {
    const q = state.quotes.get(a.symbol);
    const price = q?.price ?? null;
    const currency = q?.currency || null;
    const dist = price != null ? distanceToTrigger(a, price) : null;
    const isTriggered = !!a.triggeredAt;
    return `<tr class="${isTriggered ? 'alert-done' : ''}" data-action="open" data-symbol="${esc(a.symbol)}">
      <td><div class="coin-id"><div><b>${esc(a.symbol)}</b><small>${esc(q?.name || a.note || 'Watchlist symbol')}</small></div></div></td>
      <td><span class="alert-cond">${a.direction === 'above' ? '▲' : '▼'} ${esc(describeAlert(a))}${currency ? ` ${esc(currency)}` : ''}</span></td>
      <td class="num">${price != null ? fmtPrice(price, currency) : '<span class="muted">—</span>'}</td>
      <td class="num">${dist != null && !isTriggered ? `${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%` : '—'}</td>
      <td><span class="status-pill ${isTriggered ? 'done' : 'active'}">${isTriggered ? 'Triggered' : 'Active'}</span></td>
      <td class="muted">${fmtDateTime(a.createdAt)}</td>
      <td><button class="icon-btn danger" data-action="remove-alert" data-id="${esc(a.id)}" title="Delete alert" aria-label="Delete alert">✕</button></td>
    </tr>`;
  };

  return `
    <div class="view-head">
      <div class="view-title">
        <span class="flag">🔔</span>
        <div>
          <h2>Price Alerts <span class="count">${active.length} active · ${triggered.length} triggered</span></h2>
          <p class="view-sub">Set a target price and get notified when it is hit. Alerts run entirely in your browser and are checked every time prices refresh (every 60s while the app is open). No account, no server, no keys.</p>
        </div>
      </div>
      <div class="view-tools">
        <span class="muted">Stored locally (localStorage)</span>
        <button class="btn" data-action="toggle-sound" aria-pressed="${state.sound ? 'true' : 'false'}">${state.sound ? '🔔 Chime on' : '🔕 Chime off'}</button>
        ${typeof Notification !== 'undefined'
          ? `<button class="btn" data-action="enable-notifications" ${Notification.permission === 'denied' ? 'disabled title="Notifications are blocked in this browser"' : ''}>${Notification.permission === 'granted' ? '🔔 Notifications on' : '🔔 Enable browser notifications'}</button>`
          : `<span class="muted small">Browser notifications not available here — in-app toasts still fire while the tab is open</span>`}
      </div>
    </div>

    <section class="panel">
      <div class="panel-head"><h3>Add an alert</h3><span class="muted">Any ticker — stocks, indices or crypto</span></div>
      <form class="alert-form" data-form="add-alert">
        <input type="text" name="symbol" list="alert-symbols" placeholder="Symbol, e.g. RELIANCE.NS" required autocomplete="off" />
        <datalist id="alert-symbols">${opts.map((o) => `<option value="${esc(o.symbol)}">${esc(o.name)}</option>`).join('')}</datalist>
        <select name="direction" aria-label="Direction">
          <option value="above">Price rises above</option>
          <option value="below">Price falls below</option>
        </select>
        <input type="number" name="price" step="any" min="0" placeholder="Target price" required />
        <input type="text" name="note" placeholder="Note (optional)" maxlength="140" />
        <button class="btn primary" type="submit">Add alert</button>
      </form>
      <div class="suggest-row" id="alert-suggestions"><span class="muted small">Type a symbol to see suggested levels (52-week range, pivots, support/resistance, ±5%).</span></div>
      <p class="muted small">Tip: pick a suggested level to fill the form, or open any symbol and note its price. Triggered alerts stay in the list so you can see when they fired.</p>
    </section>

    ${alerts.length
      ? `<section class="panel">
          <div class="panel-head"><h3>Your alerts</h3><span class="muted">Click a row to open the symbol</span>${triggered.length ? '<button class="btn small" data-action="clear-triggered-alerts">Clear triggered</button>' : ''}</div>
          <div class="table-wrap">
            <table class="data-table alert-table">
              <thead><tr><th>Symbol</th><th>Condition</th><th class="num">Current price</th><th class="num">Distance</th><th>Status</th><th>Created</th><th></th></tr></thead>
              <tbody>${[...active, ...triggered].map(row).join('')}</tbody>
            </table>
          </div>
        </section>`
      : `<section class="panel empty-panel">
          <div class="empty-emoji">🔔</div>
          <h3>No alerts yet</h3>
          <p class="muted">Add a target price above and StockPilot will flag it the moment the quote crosses it.</p>
          <button class="btn primary" data-action="view" data-view="watchlist">Pick from your watchlist</button>
        </section>`}

    ${(state.history || []).length ? `<section class="panel">
        <div class="panel-head"><h3>Trigger history</h3><span class="muted">last ${Math.min((state.history || []).length, 12)} of ${(state.history || []).length} · stored in this browser</span><button class="btn small" data-action="clear-alert-history">Clear history</button></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>When</th><th>Symbol</th><th>Condition</th><th class="num">Price when hit</th></tr></thead>
            <tbody>${(state.history || []).slice(0, 12).map((h) => {
              const q = state.quotes.get(h.symbol);
              const currency = q?.currency || null;
              return `<tr data-action="open" data-symbol="${esc(h.symbol)}">
                <td class="muted">${fmtDateTime(h.triggeredAt)}</td>
                <td><b>${esc(h.symbol)}</b></td>
                <td><span class="alert-cond">${h.direction === 'above' ? '▲' : '▼'} ${esc(describeAlert({ direction: h.direction, price: h.price }))}${currency ? ` ${esc(currency)}` : ''}</span></td>
                <td class="num">${h.hitPrice != null ? fmtPrice(h.hitPrice, currency) : '—'}</td>
              </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </section>` : ''}

    <p class="disclaimer">Alerts are evaluated in this browser tab only — keep it open for checks to run. This is a convenience feature, not a guaranteed notification service.</p>
  `;
}

/* ------------------------------------------------------------------ */
/* FX helpers                                                          */
/* ------------------------------------------------------------------ */

const STATIC_FX = { USDINR: 89.5, GBPUSD: 1.24, EURUSD: 1.05 };

/** Convert a value in `currency` to USD using live FX rates when available. */
export function toUsd(value, currency, fxRates = {}) {
  const v = Number(value) || 0;
  const raw = String(currency || 'USD');
  const cur = raw.toUpperCase();
  if (cur === 'USD' || cur === 'USDT' || cur === 'USDC') return v;
  if (cur === 'INR') {
    const rate = fxRates['USDINR=X'] ?? fxRates.USDINR ?? STATIC_FX.USDINR;
    return v / (Number(rate) || STATIC_FX.USDINR);
  }
  // LSE quotes arrive as "GBp" (pence) — check the raw string, not the uppercased one
  if (cur === 'GBX' || raw === 'GBp' || raw === 'GBx') {
    const rate = fxRates['GBPUSD=X'] ?? fxRates.GBPUSD ?? STATIC_FX.GBPUSD;
    return (v / 100) * (Number(rate) || STATIC_FX.GBPUSD);
  }
  if (cur === 'GBP') {
    const rate = fxRates['GBPUSD=X'] ?? fxRates.GBPUSD ?? STATIC_FX.GBPUSD;
    return v * (Number(rate) || STATIC_FX.GBPUSD);
  }
  if (cur === 'EUR') {
    const rate = fxRates['EURUSD=X'] ?? fxRates.EURUSD ?? STATIC_FX.EURUSD;
    return v * (Number(rate) || STATIC_FX.EURUSD);
  }
  return v;
}

export { fmtCompact, fmtPct, fmtPrice, clamp, cx };
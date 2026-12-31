/**
 * StockPilot AI — lightweight SVG price chart (zero dependencies).
 *
 * Pure helpers (niceTicks, computeLayout, renderChartSVG) are testable in
 * Node; mountChart() adds the crosshair + tooltip interactivity in the DOM.
 */

export function niceTicks(min, max, count = 5) {
  if (!(max > min)) return [min];
  const span = max - min;
  const rawStep = span / count;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
  return ticks;
}

/**
 * Compute pixel geometry for the chart.
 * Returns { xs, yPrice, yVol, min, max, maxVol, plot, ticks, barWidth }.
 */
export function computeLayout(candles, { width = 1000, height = 420 } = {}) {
  const padL = 10;
  const padR = 64; // price axis on the right
  const padT = 14;
  const padB = 26;
  const volH = Math.round(height * 0.17);
  const gap = 12;
  const plot = {
    left: padL,
    right: width - padR,
    top: padT,
    bottom: height - padB - volH - gap,
    width: width - padL - padR,
    height: height - padB - volH - gap - padT,
  };
  const volTop = plot.bottom + gap;
  const n = Math.max(1, candles.length);

  let min = Infinity;
  let max = -Infinity;
  let maxVol = 0;
  for (const c of candles) {
    if (c.l < min) min = c.l;
    if (c.h > max) max = c.h;
    const v = Number(c.v) || 0; // missing volume must not become NaN
    if (v > maxVol) maxVol = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }
  const pad = (max - min) * 0.06 || max * 0.02 || 1;
  min -= pad;
  max += pad;

  const xs = candles.map((_, i) => plot.left + (n === 1 ? plot.width / 2 : (i / (n - 1)) * plot.width));
  const yPrice = (v) => plot.top + ((max - v) / (max - min)) * plot.height;
  const yVol = (v) => (height - padB) - ((Number(v) || 0) / (maxVol || 1)) * volH;
  const barWidth = Math.max(1.2, Math.min(11, (plot.width / n) * 0.62));

  return { xs, yPrice, yVol, min, max, maxVol, plot, volTop, volH, barWidth, width, height, padB };
}

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

/**
 * Build the static SVG for a set of candles + optional overlays.
 * opts: { width, height, overlays: { sma20: number[], sma50: number[], bollinger: {upper, lower} },
 *         mode: 'candle'|'line', fmtPrice: fn, fmtDate: fn, upColor, downColor }
 */
export function renderChartSVG(candles, opts = {}) {
  const { width = 1000, height = 420, mode = 'candle', fmtPrice = (v) => String(v), fmtDate = (t) => new Date(t).toISOString().slice(0, 10) } = opts;
  const up = opts.upColor || '#16c784';
  const down = opts.downColor || '#ea3943';
  const grid = '#1d2530';
  const axisText = '#7b8794';
  if (!Array.isArray(candles) || candles.length === 0) {
    return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" class="chart-svg chart-empty" role="img" aria-label="No chart data"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="#7b8794" font-size="14" font-family="ui-sans-serif, system-ui">No chart data</text></svg>`;
  }
  const L = computeLayout(candles, { width, height });
  const n = candles.length;
  const parts = [];

  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="transparent"/>`);

  // horizontal grid + price axis ticks
  const pTicks = niceTicks(L.min, L.max, 5);
  for (const t of pTicks) {
    const y = L.yPrice(t).toFixed(1);
    parts.push(`<line x1="${L.plot.left}" y1="${y}" x2="${L.plot.right}" y2="${y}" stroke="${grid}" stroke-width="1"/>`);
    parts.push(`<text x="${L.plot.right + 8}" y="${Number(y) + 4}" fill="${axisText}" font-size="12" font-family="ui-monospace, monospace">${escapeXml(fmtPrice(t))}</text>`);
  }

  // date axis ticks (~5 evenly spaced)
  if (n > 1) {
    const tickCount = Math.min(5, n);
    for (let k = 0; k < tickCount; k += 1) {
      const i = Math.round((k / (tickCount - 1)) * (n - 1));
      const x = L.xs[i];
      parts.push(`<text x="${x.toFixed(1)}" y="${height - 8}" fill="${axisText}" font-size="11" text-anchor="${k === 0 ? 'start' : k === tickCount - 1 ? 'end' : 'middle'}">${escapeXml(fmtDate(candles[i].t))}</text>`);
    }
  }

  // volume bars
  if (opts.showVolume !== false) {
    for (let i = 0; i < n; i += 1) {
      const c = candles[i];
      const y = L.yVol(Number(c.v) || 0);
      const h = Math.max(1, height - L.padB - y);
      parts.push(`<rect x="${(L.xs[i] - L.barWidth / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${L.barWidth.toFixed(1)}" height="${h.toFixed(1)}" fill="${c.c >= c.o ? up : down}" opacity="0.28"/>`);
    }
  }

  // bollinger band
  if (opts.overlays?.bollinger?.upper?.length === n) {
    const { upper, lower } = opts.overlays.bollinger;
    const upPts = upper.map((v, i) => (v == null ? null : `${L.xs[i].toFixed(1)},${L.yPrice(v).toFixed(1)}`)).filter(Boolean);
    const loPts = lower.map((v, i) => (v == null ? null : `${L.xs[i].toFixed(1)},${L.yPrice(v).toFixed(1)}`)).filter(Boolean);
    if (upPts.length > 1 && loPts.length === upPts.length) {
      const band = `M ${upPts.join(' L ')} L ${[...loPts].reverse().join(' L ')} Z`;
      parts.push(`<path d="${band}" fill="#5b8def" opacity="0.07"/>`);
      parts.push(`<polyline points="${upPts.join(' ')}" fill="none" stroke="#5b8def" stroke-width="1" opacity="0.5"/>`);
      parts.push(`<polyline points="${loPts.join(' ')}" fill="none" stroke="#5b8def" stroke-width="1" opacity="0.5"/>`);
    }
  }

  // price series: line mode
  if (mode === 'line') {
    const pts = candles.map((c, i) => `${L.xs[i].toFixed(1)},${L.yPrice(c.c).toFixed(1)}`).join(' ');
    const area = `M ${L.xs[0].toFixed(1)},${(L.plot.bottom).toFixed(1)} L ${pts.replace(/ /g, ' L ')} L ${L.xs[n - 1].toFixed(1)},${L.plot.bottom.toFixed(1)} Z`;
    const lastClose = candles[n - 1].c;
    const firstClose = candles[0].c;
    const lineColor = lastClose >= firstClose ? up : down;
    parts.push(`<path d="${area}" fill="${lineColor}" opacity="0.08"/>`);
    parts.push(`<polyline points="${pts}" fill="none" stroke="${lineColor}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`);
  } else {
    // candlesticks
    for (let i = 0; i < n; i += 1) {
      const c = candles[i];
      const x = L.xs[i];
      const color = c.c >= c.o ? up : down;
      const yO = L.yPrice(c.o);
      const yC = L.yPrice(c.c);
      const yH = L.yPrice(c.h);
      const yL = L.yPrice(c.l);
      parts.push(`<line x1="${x.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${color}" stroke-width="${Math.max(1, L.barWidth * 0.16).toFixed(1)}"/>`);
      const top = Math.min(yO, yC);
      const bodyH = Math.max(1, Math.abs(yC - yO));
      parts.push(`<rect x="${(x - L.barWidth / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${L.barWidth.toFixed(1)}" height="${bodyH.toFixed(1)}" fill="${color}" opacity="0.95"/>`);
    }
  }

  // moving averages
  if (opts.overlays?.sma20?.length === n) {
    const pts = opts.overlays.sma20.map((v, i) => (v == null ? null : `${L.xs[i].toFixed(1)},${L.yPrice(v).toFixed(1)}`)).filter(Boolean);
    if (pts.length > 1) parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="#f0b90b" stroke-width="1.5" opacity="0.9"/>`);
  }
  if (opts.overlays?.sma50?.length === n) {
    const pts = opts.overlays.sma50.map((v, i) => (v == null ? null : `${L.xs[i].toFixed(1)},${L.yPrice(v).toFixed(1)}`)).filter(Boolean);
    if (pts.length > 1) parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="#e879f9" stroke-width="1.5" opacity="0.85"/>`);
  }

  // last price marker line
  const lastC = candles[n - 1];
  const yLast = L.yPrice(lastC.c).toFixed(1);
  parts.push(`<line x1="${L.plot.left}" y1="${yLast}" x2="${L.plot.right}" y2="${yLast}" stroke="${lastC.c >= lastC.o ? up : down}" stroke-width="1" stroke-dasharray="4 4" opacity="0.55"/>`);

  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" class="chart-svg" role="img" aria-label="Price chart">${parts.join('')}</svg>`;
}

/**
 * Mount an interactive chart inside `el`.
 * Returns { destroy, setData } — setData swaps the candles + overlays.
 */
export function mountChart(el, { candles, overlays, mode = 'candle', showVolume = true, fmtPrice, fmtDate, onHover } = {}) {
  let data = candles;
  let ov = overlays;
  let modeState = mode;
  let volumeState = showVolume;
  const fmtP = fmtPrice || ((v) => String(v));
  const fmtD = fmtDate || ((t) => new Date(t).toISOString().slice(0, 10));

  const wrapper = document.createElement('div');
  wrapper.className = 'chart-wrap';
  wrapper.style.position = 'relative';
  wrapper.style.width = '100%';

  const svgHost = document.createElement('div');
  svgHost.className = 'chart-host';
  wrapper.appendChild(svgHost);

  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.style.display = 'none';
  wrapper.appendChild(tip);

  const cross = document.createElement('div');
  cross.className = 'chart-cross';
  cross.style.display = 'none';
  wrapper.appendChild(cross);

  function redraw() {
    if (!data || !data.length) {
      svgHost.innerHTML = `<div class="chart-empty">No chart data</div>`;
      return;
    }
    svgHost.innerHTML = renderChartSVG(data, {
      overlays: ov,
      mode: modeState,
      showVolume: volumeState,
      fmtPrice: fmtP,
      fmtDate: fmtD,
    });
  }

  function indexFromEvent(evt) {
    const rect = svgHost.getBoundingClientRect();
    const x = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
    const layout = computeLayout(data);
    // invert: x = plot.left + i/(n-1) * plot.width
    const rel = (x - layout.plot.left) / layout.plot.width;
    const i = Math.round(rel * (data.length - 1));
    return Math.max(0, Math.min(data.length - 1, i));
  }

  function handleMove(evt) {
    if (!data?.length) return;
    const rect = svgHost.getBoundingClientRect();
    const i = indexFromEvent(evt);
    const c = data[i];
    const layout = computeLayout(data);
    const px = (layout.xs[i] / layout.width) * rect.width;
    const py = (layout.yPrice(c.c) / layout.height) * rect.height;

    cross.style.display = 'block';
    cross.style.left = `${px}px`;
    cross.style.top = '0';
    cross.style.height = '100%';

    tip.style.display = 'block';
    tip.innerHTML = `
      <div class="tip-date">${fmtD(c.t)}</div>
      <div class="tip-row"><span>O</span><b>${fmtP(c.o)}</b></div>
      <div class="tip-row"><span>H</span><b>${fmtP(c.h)}</b></div>
      <div class="tip-row"><span>L</span><b>${fmtP(c.l)}</b></div>
      <div class="tip-row"><span>C</span><b style="color:${c.c >= c.o ? '#16c784' : '#ea3943'}">${fmtP(c.c)}</b></div>
      ${c.v ? `<div class="tip-row"><span>V</span><b>${Math.round(c.v / 1000)}K</b></div>` : ''}
    `;
    const tw = 130;
    const left = px + 12 + tw > rect.width ? px - tw - 12 : px + 12;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${Math.max(4, Math.min(py - 20, rect.height - 110))}px`;
    if (onHover) onHover(i, c);
  }

  function handleLeave() {
    cross.style.display = 'none';
    tip.style.display = 'none';
  }

  wrapper.addEventListener('mousemove', handleMove);
  wrapper.addEventListener('mouseleave', handleLeave);
  wrapper.addEventListener('touchstart', handleMove, { passive: true });
  wrapper.addEventListener('touchmove', handleMove, { passive: true });
  wrapper.addEventListener('touchend', handleLeave);

  el.innerHTML = '';
  el.appendChild(wrapper);
  redraw();

  return {
    setData(newCandles, newOverlays) {
      if (newCandles) data = newCandles;
      if (newOverlays !== undefined) ov = newOverlays;
      redraw();
    },
    setMode(m) {
      modeState = m;
      redraw();
    },
    setVolume(v) {
      volumeState = v;
      redraw();
    },
    destroy() {
      wrapper.remove();
    },
  };
}
/**
 * Deterministic demo market-data generator.
 *
 * The app is built to run fully keyless — and sometimes fully offline (e.g.
 * an egress-locked preview sandbox). When no live provider can be reached
 * the API answers with `live: false, source: 'demo'` and this module
 * synthesises realistic OHLCV series seeded by symbol + calendar day, so
 * the same symbol always shows the same numbers within a day.
 *
 * DEMO DATA IS NOT A REAL MARKET QUOTE. The UI always badges it as DEMO.
 */
import { findEntry, UNIVERSE, ALL_ENTRIES } from '../shared/universe.js';
import { roundPrice } from '../shared/format.js';
import { RANGE_DAYS } from '../shared/yahoo.js';

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  // Box-Muller
  const u = Math.max(1e-9, rand());
  const v = Math.max(1e-9, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const DAY = 86_400_000;

function volatilityFor(symbol, kind) {
  const s = String(symbol || '');
  if (kind === 'crypto' || s.endsWith('-USD')) {
    // small caps are wilder than BTC/ETH
    const major = /^(BTC|ETH|BNB|SOL|XRP|ADA|DOGE|TRX|LINK|AVAX|BNB)-USD$/i.test(s);
    return major ? 0.028 : 0.042;
  }
  if (kind === 'index' || s.startsWith('^')) return 0.007;
  if (kind === 'commodity' || s.endsWith('=F')) return 0.014;
  if (s.endsWith('=X')) return 0.004;
  const base = findEntry(s)?.base || 100;
  const small = base < 300 ? 1.25 : 1;
  return 0.013 * small;
}

function basePriceFor(symbol, kind) {
  const entry = findEntry(symbol);
  if (entry?.base) return entry.base;
  if (UNIVERSE.crypto.some((c) => c.symbol === symbol)) {
    const c = UNIVERSE.crypto.find((x) => x.symbol === symbol);
    if (c?.base) return c.base;
  }
  const h = hashSeed(String(symbol));
  const range = kind === 'crypto' ? [0.5, 60] : kind === 'index' ? [3000, 30000] : [20, 900];
  return range[0] + ((h % 10000) / 10000) * (range[1] - range[0]);
}

function baseVolumeFor(symbol, kind, price) {
  if (kind === 'crypto' || String(symbol).endsWith('-USD')) {
    const h = hashSeed(String(symbol));
    return Math.round(2e9 + (h % 1000) * 4e7);
  }
  if (kind === 'index' || String(symbol).startsWith('^')) return 250_000;
  const h = hashSeed(String(symbol));
  const perShare = Math.max(50, 2.5e7 / Math.max(price, 1));
  return Math.round(perShare * (0.6 + (h % 100) / 100));
}

/** True when the symbol trades on weekends (crypto / FX). */
export function tradesOnWeekends(symbol) {
  const s = String(symbol || '');
  return s.endsWith('-USD') || s.endsWith('=X');
}

function resolveKind(symbol) {
  const entry = findEntry(symbol);
  if (entry?.kind) return entry.kind;
  if (String(symbol).endsWith('-USD')) return 'crypto';
  if (String(symbol).startsWith('^')) return 'index';
  if (String(symbol).endsWith('=F') || String(symbol).endsWith('=X')) return 'commodity';
  return 'equity';
}

/**
 * Generate `days` calendar days of daily candles ending today.
 * Returns candles in chronological order: {t,o,h,l,c,v}.
 */
export function demoCandles(symbol, days = 250, endDate = Date.now(), interval = '1d') {
  const kind = resolveKind(symbol);
  const vol = volatilityFor(symbol, kind);
  const base = basePriceFor(symbol, kind);
  const baseVol = baseVolumeFor(symbol, kind, base);
  const dayKey = new Date(endDate).toISOString().slice(0, 10);
  const seed = hashSeed(`${symbol}|${dayKey}|${interval}`);
  const rand = mulberry32(seed);

  const weekly = interval === '1wk';
  const stepMs = weekly ? 7 * DAY : DAY;
  const weekends = tradesOnWeekends(symbol);
  const endDay = Math.floor(endDate / DAY) * DAY;

  // Build the list of trading days backwards from today.
  const dates = [];
  let cursor = endDay;
  while (dates.length < days && cursor > endDay - days * stepMs * 1.8) {
    const dow = new Date(cursor).getUTCDay();
    if (weekly || weekends || (dow !== 0 && dow !== 6)) dates.push(cursor);
    cursor -= stepMs;
  }
  dates.reverse();

  // A slow regime cycle + drift makes trends realistic (up/overbought or down/oversold).
  const phase = rand() * Math.PI * 2;
  const drift = (rand() - 0.45) * 0.0009;
  const raw = [];
  let price = 100;
  for (let i = 0; i < dates.length; i += 1) {
    const cycle = Math.sin((i / dates.length) * Math.PI * 2.2 + phase) * vol * 0.55;
    const ret = drift + cycle + vol * gaussian(rand);
    price *= Math.exp(ret);
    raw.push(price);
  }

  // Rescale so the latest close lands on the symbol's base price.
  const scale = base / raw[raw.length - 1];
  const candles = [];
  let prev = null;
  for (let i = 0; i < dates.length; i += 1) {
    const close = raw[i] * scale;
    const open = prev != null ? prev * (1 + gaussian(rand) * vol * 0.25) : close * (1 - gaussian(rand) * vol * 0.3);
    const hi = Math.max(open, close) * (1 + Math.abs(gaussian(rand)) * vol * 0.45);
    const lo = Math.min(open, close) * (1 - Math.abs(gaussian(rand)) * vol * 0.45);
    const volume = Math.max(1, baseVol * (0.55 + rand() * 1.1));
    candles.push({
      t: dates[i],
      o: roundPrice(open),
      h: roundPrice(hi),
      l: roundPrice(lo),
      c: roundPrice(close),
      v: Math.round(volume),
    });
    prev = close;
  }
  // Pin the last candle's close exactly to base (so demo prices are stable).
  if (candles.length) {
    const last = candles[candles.length - 1];
    const factor = base / last.c;
    last.c = roundPrice(base);
    last.o = roundPrice(last.o * factor);
    last.h = roundPrice(Math.max(last.h * factor, base));
    last.l = roundPrice(Math.min(last.l * factor, base));
  }
  return candles;
}

function round4(v) {
  return Math.round(v * 1e4) / 1e4;
}

/**
 * Normalised demo quote — same shape as parseYahooChart() output.
 */
export function demoQuote(symbol, { range = '1y', interval } = {}) {
  const kind = resolveKind(symbol);
  const days = RANGE_DAYS[range] || 366;
  const endDate = Date.now();
  const effInterval = interval || (range === '5y' ? '1wk' : '1d');
  const barCount = effInterval === '1wk' ? Math.ceil(days / 7) : days;
  const candles = demoCandles(symbol, barCount, endDate, effInterval);
  const closes = candles.map((c) => c.c);
  const price = closes[closes.length - 1];
  const prevClose = closes.length > 1 ? closes[closes.length - 2] : price;
  const last = candles[candles.length - 1];
  const yearSlice = candles.slice(effInterval === '1wk' ? -52 : -252);
  const week52High = Math.max(...yearSlice.map((c) => c.h));
  const week52Low = Math.min(...yearSlice.map((c) => c.l));
  const entry = findEntry(symbol);
  const currency = entry?.currency || inferDemoCurrency(symbol);
  const marketTime = endDate - (endDate % 60_000);

  return {
    symbol,
    name: entry?.name || String(symbol),
    shortName: entry?.name || null,
    currency,
    exchange: entry?.market === 'india' ? 'NSE' : entry?.market === 'uk' ? 'LSE' : entry?.market === 'us' ? 'NASDAQ / NYSE' : kind === 'crypto' ? 'CRYPTO' : kind === 'index' ? 'INDEX' : 'GLOBAL',
    exchangeCode: '',
    instrumentType: kind === 'crypto' ? 'CRYPTOCURRENCY' : kind === 'index' ? 'INDEX' : 'EQUITY',
    timezone: 'UTC',
    price: roundPrice(price),
    change: roundPrice(price - prevClose),
    changePct: round4(((price - prevClose) / prevClose) * 100),
    prevClose: roundPrice(prevClose),
    dayHigh: roundPrice(last.h),
    dayLow: roundPrice(last.l),
    week52High: roundPrice(week52High),
    week52Low: roundPrice(week52Low),
    volume: last.v,
    marketTime,
    candles,
    range,
    interval: effInterval,
    live: false,
    source: 'demo',
  };
}

function inferDemoCurrency(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s.endsWith('.NS') || s.endsWith('.BO') || s.startsWith('^NSE') || s.startsWith('^BSE')) return 'INR';
  if (s.endsWith('.L') || s.endsWith('.IL') || s.startsWith('^FTSE') || s.startsWith('^FTMC')) return 'GBp';
  return 'USD';
}

/** Supply table (approx circulating supply) for demo market caps. */
const SUPPLY = {
  bitcoin: 19_800_000,
  ethereum: 120_500_000,
  tether: 174_000_000_000,
  binancecoin: 131_500_000,
  solana: 540_000_000,
  ripple: 59_000_000_000,
  'usd-coin': 69_000_000_000,
  dogecoin: 148_000_000_000,
  cardano: 35_800_000_000,
  tron: 86_500_000_000,
  'avalanche-2': 420_000_000,
  chainlink: 626_000_000,
  'the-open-network': 2_500_000_000,
  'shiba-inu': 589_000_000_000_000,
  stellar: 31_000_000_000,
  polkadot: 1_550_000_000,
  sui: 3_400_000_000,
  'bitcoin-cash': 19_900_000,
  litecoin: 75_500_000,
  pepe: 420_700_000_000_000,
  uniswap: 600_000_000,
  near: 1_200_000_000,
  aptos: 620_000_000,
  aave: 14_900_000,
};

/**
 * Demo CoinGecko-style markets list for the crypto tab.
 * Mirrors the trimmed shape served by /api/crypto/markets.
 */
export function demoCryptoMarkets() {
  const now = Date.now();
  return UNIVERSE.crypto.map((c, idx) => {
    const seed = hashSeed(`cg:${c.cg}:${new Date(now).toISOString().slice(0, 10)}`);
    const rand = mulberry32(seed);
    const price = c.base;
    const change24h = (rand() - 0.45) * 9;
    const change1h = (rand() - 0.5) * 1.6;
    const change7d = (rand() - 0.42) * 22;
    const high24h = price * (1 + Math.abs(rand()) * 0.03);
    const low24h = price * (1 - Math.abs(rand()) * 0.03);
    const supply = SUPPLY[c.cg] || Math.round(price * 1e6);
    const marketCap = price * supply;
    const volume24h = marketCap * (0.02 + rand() * 0.09);
    // 7d hourly sparkline (168 points) seeded per coin.
    const spark = [];
    let p = price / (1 + change7d / 100);
    for (let i = 0; i < 168; i += 1) {
      const wobble = (rand() - 0.5) * 0.012;
      p *= 1 + wobble;
      spark.push(roundPrice(p));
    }
    // pin the end of the sparkline to the current price
    const factor = price / spark[spark.length - 1];
    for (let i = 0; i < spark.length; i += 1) spark[i] = roundPrice(spark[i] * factor);
    return {
      id: c.cg,
      symbol: c.symbol.replace('-USD', '').toLowerCase(),
      symbol_yahoo: c.symbol,
      name: c.name,
      image: null,
      rank: idx + 1,
      price: roundPrice(price),
      change24h: roundPrice(price * (change24h / 100)),
      changePct24h: round4(change24h),
      changePct1h: round4(change1h),
      changePct7d: round4(change7d),
      marketCap: Math.round(marketCap),
      volume24h: Math.round(volume24h),
      high24h: roundPrice(high24h),
      low24h: roundPrice(low24h),
      ath: roundPrice(price * (2.2 + rand() * 1.5)),
      sparkline: spark,
      live: false,
      source: 'demo',
    };
  });
}

export const DEMO_ENTRIES = ALL_ENTRIES;
/**
 * StockPilot AI — curated market universes.
 * Single source of truth shared by the Node server and the browser app.
 *
 * Everything here is keyless data: symbols are Yahoo Finance tickers
 * (India: .NS / .BO, UK: .L, crypto: BTC-USD, indices: ^NSEI etc.).
 */

/** Market definitions shown as tabs / sections in the UI. */
export const MARKETS = {
  india: {
    key: 'india',
    label: 'India',
    flag: '🇮🇳',
    exchanges: 'NSE · BSE',
    currency: 'INR',
    session: 'IST',
    accent: '#ff9933',
    indices: ['^NSEI', '^BSESN', '^NSEBANK'],
  },
  us: {
    key: 'us',
    label: 'United States',
    flag: '🇺🇸',
    exchanges: 'NYSE · NASDAQ',
    currency: 'USD',
    session: 'ET',
    accent: '#3b82f6',
    indices: ['^GSPC', '^IXIC', '^DJI', '^RUT'],
  },
  uk: {
    key: 'uk',
    label: 'United Kingdom',
    flag: '🇬🇧',
    exchanges: 'LSE',
    currency: 'GBp',
    session: 'GMT/BST',
    accent: '#c0392b',
    indices: ['^FTSE', '^FTMC'],
  },
  crypto: {
    key: 'crypto',
    label: 'Crypto',
    flag: '₿',
    exchanges: '24/7 · global',
    currency: 'USD',
    session: 'UTC',
    accent: '#f7931a',
    indices: ['BTC-USD', 'ETH-USD'],
  },
};

/** Index / benchmark symbols with friendly names (used for dashboard cards & regime). */
export const BENCHMARKS = [
  { symbol: '^NSEI', name: 'Nifty 50', market: 'india', currency: 'INR', base: 25117 },
  { symbol: '^BSESN', name: 'Sensex', market: 'india', currency: 'INR', base: 82200 },
  { symbol: '^NSEBANK', name: 'Nifty Bank', market: 'india', currency: 'INR', base: 58900 },
  { symbol: '^GSPC', name: 'S&P 500', market: 'us', currency: 'USD', base: 6850 },
  { symbol: '^IXIC', name: 'Nasdaq Composite', market: 'us', currency: 'USD', base: 23800 },
  { symbol: '^DJI', name: 'Dow Jones', market: 'us', currency: 'USD', base: 47500 },
  { symbol: '^RUT', name: 'Russell 2000', market: 'us', currency: 'USD', base: 2480 },
  { symbol: '^FTSE', name: 'FTSE 100', market: 'uk', currency: 'GBP', base: 9450 },
  { symbol: '^FTMC', name: 'FTSE 250', market: 'uk', currency: 'GBP', base: 21500 },
];

/** Commodities & FX shown on the dashboard. */
export const COMMODITIES = [
  { symbol: 'GC=F', name: 'Gold Futures', base: 4250 },
  { symbol: 'SI=F', name: 'Silver Futures', base: 52 },
  { symbol: 'CL=F', name: 'WTI Crude Oil', base: 78 },
  { symbol: 'EURUSD=X', name: 'EUR / USD', base: 1.05 },
  { symbol: 'GBPUSD=X', name: 'GBP / USD', base: 1.24 },
  { symbol: 'USDINR=X', name: 'USD / INR', base: 89.5 },
];

/**
 * Equity universes.
 * [symbol, name, sector, demoBasePrice]
 * `b` is ONLY used by the offline demo generator (never for live quotes).
 */
const INDIA_RAW = [
  ['RELIANCE.NS', 'Reliance Industries', 'Energy', 1223],
  ['TCS.NS', 'Tata Consultancy Services', 'Information Technology', 4150],
  ['HDFCBANK.NS', 'HDFC Bank', 'Financial Services', 985],
  ['ICICIBANK.NS', 'ICICI Bank', 'Financial Services', 1420],
  ['INFY.NS', 'Infosys', 'Information Technology', 1580],
  ['ITC.NS', 'ITC Ltd', 'Consumer Defensive', 415],
  ['SBIN.NS', 'State Bank of India', 'Financial Services', 890],
  ['BHARTIARTL.NS', 'Bharti Airtel', 'Communication Services', 2050],
  ['LT.NS', 'Larsen & Toubro', 'Industrials', 3950],
  ['HINDUNILVR.NS', 'Hindustan Unilever', 'Consumer Defensive', 2420],
  ['AXISBANK.NS', 'Axis Bank', 'Financial Services', 1180],
  ['KOTAKBANK.NS', 'Kotak Mahindra Bank', 'Financial Services', 2120],
  ['MARUTI.NS', 'Maruti Suzuki', 'Consumer Cyclical', 12800],
  ['SUNPHARMA.NS', 'Sun Pharmaceutical', 'Healthcare', 1680],
  ['TITAN.NS', 'Titan Company', 'Consumer Cyclical', 3450],
  ['BAJFINANCE.NS', 'Bajaj Finance', 'Financial Services', 8950],
  ['WIPRO.NS', 'Wipro', 'Information Technology', 255],
  ['HCLTECH.NS', 'HCL Technologies', 'Information Technology', 1560],
  ['NTPC.NS', 'NTPC Ltd', 'Utilities', 335],
  ['ONGC.NS', 'Oil & Natural Gas Corp', 'Energy', 245],
  ['TATAMOTORS.NS', 'Tata Motors', 'Consumer Cyclical', 395],
  ['TATASTEEL.NS', 'Tata Steel', 'Materials', 165],
  ['ADANIENT.NS', 'Adani Enterprises', 'Industrials', 2380],
  ['ADANIPORTS.NS', 'Adani Ports & SEZ', 'Industrials', 1420],
  ['COALINDIA.NS', 'Coal India', 'Energy', 385],
  ['JSWSTEEL.NS', 'JSW Steel', 'Materials', 1090],
  ['NESTLEIND.NS', 'Nestle India', 'Consumer Defensive', 2250],
  ['DRREDDY.NS', "Dr. Reddy's Laboratories", 'Healthcare', 1260],
  ['CIPLA.NS', 'Cipla', 'Healthcare', 1580],
  ['EICHERMOT.NS', 'Eicher Motors', 'Consumer Cyclical', 5150],
  ['INDUSINDBK.NS', 'IndusInd Bank', 'Financial Services', 980],
  ['TECHM.NS', 'Tech Mahindra', 'Information Technology', 1580],
  ['GRASIM.NS', 'Grasim Industries', 'Materials', 2650],
  ['APOLLOHOSP.NS', 'Apollo Hospitals', 'Healthcare', 6900],
];

const US_RAW = [
  ['AAPL', 'Apple Inc.', 'Technology', 339.98],
  ['MSFT', 'Microsoft Corporation', 'Technology', 485],
  ['NVDA', 'NVIDIA Corporation', 'Technology', 182],
  ['AMZN', 'Amazon.com Inc.', 'Consumer Cyclical', 228],
  ['GOOGL', 'Alphabet Inc.', 'Communication Services', 305],
  ['META', 'Meta Platforms Inc.', 'Communication Services', 655],
  ['TSLA', 'Tesla Inc.', 'Consumer Cyclical', 425],
  ['AVGO', 'Broadcom Inc.', 'Technology', 355],
  ['BRK-B', 'Berkshire Hathaway', 'Financial Services', 495],
  ['JPM', 'JPMorgan Chase', 'Financial Services', 285],
  ['LLY', 'Eli Lilly and Company', 'Healthcare', 1020],
  ['V', 'Visa Inc.', 'Financial Services', 342],
  ['XOM', 'Exxon Mobil Corporation', 'Energy', 118],
  ['MA', 'Mastercard Inc.', 'Financial Services', 545],
  ['UNH', 'UnitedHealth Group', 'Healthcare', 318],
  ['JNJ', 'Johnson & Johnson', 'Healthcare', 196],
  ['WMT', 'Walmart Inc.', 'Consumer Defensive', 112],
  ['PG', 'Procter & Gamble', 'Consumer Defensive', 158],
  ['COST', 'Costco Wholesale', 'Consumer Defensive', 930],
  ['HD', 'Home Depot Inc.', 'Consumer Cyclical', 372],
  ['ORCL', 'Oracle Corporation', 'Technology', 218],
  ['MRK', 'Merck & Co.', 'Healthcare', 88],
  ['ABBV', 'AbbVie Inc.', 'Healthcare', 214],
  ['CRM', 'Salesforce Inc.', 'Technology', 268],
  ['AMD', 'Advanced Micro Devices', 'Technology', 172],
  ['NFLX', 'Netflix Inc.', 'Communication Services', 412],
  ['DIS', 'Walt Disney Company', 'Communication Services', 118],
  ['KO', 'Coca-Cola Company', 'Consumer Defensive', 71],
  ['PEP', 'PepsiCo Inc.', 'Consumer Defensive', 152],
  ['CSCO', 'Cisco Systems', 'Technology', 72],
  ['ADBE', 'Adobe Inc.', 'Technology', 355],
  ['NOW', 'ServiceNow Inc.', 'Technology', 985],
  ['ISRG', 'Intuitive Surgical', 'Healthcare', 512],
  ['IBM', 'IBM Corp.', 'Technology', 268],
  ['CAT', 'Caterpillar Inc.', 'Industrials', 452],
  ['GS', 'Goldman Sachs', 'Financial Services', 610],
  ['NKE', 'NIKE Inc.', 'Consumer Cyclical', 72],
  ['MCD', "McDonald's Corporation", 'Consumer Cyclical', 308],
  ['AMGN', 'Amgen Inc.', 'Healthcare', 292],
  ['INTC', 'Intel Corporation', 'Technology', 42],
  ['PLTR', 'Palantir Technologies', 'Technology', 178],
  ['COIN', 'Coinbase Global', 'Financial Services', 268],
  ['SHOP', 'Shopify Inc.', 'Technology', 162],
  ['UBER', 'Uber Technologies', 'Industrials', 92],
  ['LMT', 'Lockheed Martin', 'Industrials', 468],
  ['RTX', 'RTX Corporation', 'Industrials', 148],
  ['T', 'AT&T Inc.', 'Communication Services', 28],
  ['PFE', 'Pfizer Inc.', 'Healthcare', 26],
  ['TMO', 'Thermo Fisher Scientific', 'Healthcare', 428],
  ['LIN', 'Linde plc', 'Materials', 468],
  ['TXN', 'Texas Instruments', 'Technology', 196],
];

const UK_RAW = [
  ['SHEL.L', 'Shell plc', 'Energy', 2870],
  ['AZN.L', 'AstraZeneca plc', 'Healthcare', 10850],
  ['HSBA.L', 'HSBC Holdings plc', 'Financial Services', 962],
  ['BP.L', 'BP plc', 'Energy', 575.7],
  ['ULVR.L', 'Unilever plc', 'Consumer Defensive', 4320],
  ['RIO.L', 'Rio Tinto plc', 'Materials', 4860],
  ['GSK.L', 'GSK plc', 'Healthcare', 1480],
  ['VOD.L', 'Vodafone Group plc', 'Communication Services', 112],
  ['BATS.L', 'British American Tobacco', 'Consumer Defensive', 2680],
  ['LLOY.L', 'Lloyds Banking Group', 'Financial Services', 88],
  ['BARC.L', 'Barclays plc', 'Financial Services', 372],
  ['NG.L', 'National Grid plc', 'Utilities', 1015],
  ['PRU.L', 'Prudential plc', 'Financial Services', 1010],
  ['IMB.L', 'Imperial Brands plc', 'Consumer Defensive', 2680],
  ['TSCO.L', 'Tesco plc', 'Consumer Defensive', 372],
  ['SBRY.L', 'J Sainsbury plc', 'Consumer Defensive', 285],
  ['AAL.L', 'Anglo American plc', 'Materials', 2480],
  ['IAG.L', 'Intl Consolidated Airlines', 'Industrials', 405],
  ['SSE.L', 'SSE plc', 'Utilities', 1560],
  ['CNA.L', 'Centrica plc', 'Utilities', 158],
  ['RELX.L', 'RELX plc', 'Industrials', 3720],
  ['LSEG.L', 'London Stock Exchange Group', 'Financial Services', 10400],
  ['DGE.L', 'Diageo plc', 'Consumer Defensive', 1870],
  ['AV.L', 'Aviva plc', 'Financial Services', 660],
];

/**
 * Crypto universe. `cg` is the CoinGecko id used for market-cap metadata,
 * `s` is the Yahoo-style ticker used for candle history.
 */
const CRYPTO_RAW = [
  ['BTC-USD', 'bitcoin', 'Bitcoin', 'Layer 1', 51157],
  ['ETH-USD', 'ethereum', 'Ethereum', 'Smart Contracts', 1642.88],
  ['USDT-USD', 'tether', 'Tether', 'Stablecoin', 1.0],
  ['BNB-USD', 'binancecoin', 'BNB', 'Exchange Token', 475.58],
  ['SOL-USD', 'solana', 'Solana', 'Layer 1', 132.4],
  ['XRP-USD', 'ripple', 'XRP', 'Payments', 2.15],
  ['USDC-USD', 'usd-coin', 'USDC', 'Stablecoin', 1.0],
  ['DOGE-USD', 'dogecoin', 'Dogecoin', 'Meme', 0.162],
  ['ADA-USD', 'cardano', 'Cardano', 'Layer 1', 0.48],
  ['TRX-USD', 'tron', 'TRON', 'Layer 1', 0.29],
  ['AVAX-USD', 'avalanche-2', 'Avalanche', 'Layer 1', 21.5],
  ['LINK-USD', 'chainlink', 'Chainlink', 'Oracle', 14.8],
  ['TON-USD', 'the-open-network', 'Toncoin', 'Layer 1', 3.42],
  ['SHIB-USD', 'shiba-inu', 'Shiba Inu', 'Meme', 0.0000142],
  ['XLM-USD', 'stellar', 'Stellar', 'Payments', 0.285],
  ['DOT-USD', 'polkadot', 'Polkadot', 'Layer 0', 4.85],
  ['SUI-USD', 'sui', 'Sui', 'Layer 1', 2.92],
  ['BCH-USD', 'bitcoin-cash', 'Bitcoin Cash', 'Payments', 512],
  ['LTC-USD', 'litecoin', 'Litecoin', 'Payments', 108.5],
  ['PEPE-USD', 'pepe', 'Pepe', 'Meme', 0.0000082],
  ['UNI-USD', 'uniswap', 'Uniswap', 'DeFi', 7.6],
  ['NEAR-USD', 'near', 'NEAR Protocol', 'Layer 1', 3.15],
  ['APT-USD', 'aptos', 'Aptos', 'Layer 1', 6.4],
  ['AAVE-USD', 'aave', 'Aave', 'DeFi', 168],
];

const toEquity = (raw, market) =>
  raw.map(([symbol, name, sector, base]) => ({ symbol, name, sector, base, market, kind: 'equity' }));

export const UNIVERSE = {
  india: toEquity(INDIA_RAW, 'india'),
  us: toEquity(US_RAW, 'us'),
  uk: toEquity(UK_RAW, 'uk'),
  crypto: CRYPTO_RAW.map(([symbol, cg, name, sector, base]) => ({
    symbol,
    cg,
    name,
    sector,
    base,
    market: 'crypto',
    kind: 'crypto',
  })),
};

/** Every symbol we know about, for search fallback + demo lookups. */
export const ALL_ENTRIES = [
  ...UNIVERSE.india,
  ...UNIVERSE.us,
  ...UNIVERSE.uk,
  ...UNIVERSE.crypto,
  ...BENCHMARKS.map((b) => ({
    symbol: b.symbol,
    name: b.name,
    sector: 'Index',
    base: b.base,
    market: b.market,
    kind: 'index',
    currency: b.currency,
  })),
  ...COMMODITIES.map((c) => ({
    symbol: c.symbol,
    name: c.name,
    sector: 'Commodity / FX',
    base: c.base,
    market: 'global',
    kind: 'commodity',
  })),
];

const BY_SYMBOL = new Map(ALL_ENTRIES.map((e) => [e.symbol.toUpperCase(), e]));

export function findEntry(symbol) {
  return BY_SYMBOL.get(String(symbol || '').trim().toUpperCase()) || null;
}

export function getUniverse(market) {
  return UNIVERSE[market] || [];
}

export function getBenchmarks(market) {
  return BENCHMARKS.filter((b) => b.market === market);
}

/** Total ticker count for the dashboard header. */
export const UNIVERSE_STATS = {
  india: UNIVERSE.india.length,
  us: UNIVERSE.us.length,
  uk: UNIVERSE.uk.length,
  crypto: UNIVERSE.crypto.length,
};

/**
 * Offline search fallback: matches names, symbols and sectors across
 * every market we know about. Also used to suggest tickers before typing.
 */
export function localSearch(query, limit = 12) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const e of ALL_ENTRIES) {
    const sym = e.symbol.toLowerCase();
    const name = e.name.toLowerCase();
    let score = -1;
    if (sym === q) score = 100;
    else if (name === q) score = 95;
    else if (sym.startsWith(q)) score = 80;
    else if (name.startsWith(q)) score = 75;
    else if (sym.includes(q)) score = 60;
    else if (name.includes(q)) score = 55;
    else if ((e.sector || '').toLowerCase().includes(q)) score = 30;
    if (score >= 0) {
      scored.push({
        symbol: e.symbol,
        name: e.name,
        exchange: e.market ? MARKETS[e.market]?.label || e.market : 'Global',
        exchangeCode: e.market || '',
        type: e.kind || 'EQUITY',
        typeDisp: e.kind === 'crypto' ? 'Crypto' : e.kind === 'index' ? 'Index' : e.kind === 'commodity' ? 'Commodity/FX' : 'Equity',
        score,
        demo: true,
      });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export const DEFAULT_WATCHLIST = [
  'RELIANCE.NS',
  'TCS.NS',
  'HDFCBANK.NS',
  'NVDA',
  'AAPL',
  'MSFT',
  'SHEL.L',
  'AZN.L',
  'BTC-USD',
  'ETH-USD',
  'SOL-USD',
  'XRP-USD',
];
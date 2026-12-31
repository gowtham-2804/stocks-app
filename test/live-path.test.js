/**
 * Live-provider integration tests.
 *
 * The sandbox has no outbound internet, so the 30x soak only exercises the
 * offline/demo path. This suite stubs `globalThis.fetch` with realistic
 * Yahoo / CoinGecko / Kraken payloads and drives the REAL Express endpoints,
 * covering the live code path end-to-end: parsing, caching, crypto fallback
 * and circuit-breaker behaviour.
 *
 * NOTE: module-level breakers are shared inside this file, so test order
 * matters — success paths run first, failure paths last.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import app from '../server.js';

const realFetch = globalThis.fetch;
let server;
let base;
let restoreFetch = () => {};

/* ------------------------------------------------------------------ */
/* Fixtures (realistic upstream shapes)                                */
/* ------------------------------------------------------------------ */

function yahooChartFixture(symbol, price = 250) {
  const now = Math.floor(Date.now() / 1000);
  const n = 40;
  const timestamps = Array.from({ length: n }, (_, i) => now - (n - i) * 86400);
  const closes = timestamps.map((_, i) => price - 10 + i * 0.5);
  const currency = symbol.endsWith('.NS') ? 'INR' : symbol.endsWith('.L') ? 'GBp' : 'USD';
  return {
    chart: {
      result: [
        {
          meta: {
            symbol,
            currency,
            longName: `${symbol} Corp`,
            shortName: `${symbol} Corp`,
            fullExchangeName: 'Test Exchange',
            exchangeName: 'TST',
            instrumentType: 'EQUITY',
            regularMarketPrice: price,
            regularMarketChange: 1.5,
            regularMarketChangePercent: 0.6,
            fiftyTwoWeekHigh: price * 1.3,
            fiftyTwoWeekLow: price * 0.7,
            regularMarketDayHigh: price * 1.01,
            regularMarketDayLow: price * 0.99,
            regularMarketVolume: 12345678,
            regularMarketTime: now,
            chartPreviousClose: price - 1.5,
            dataGranularity: '1d',
            range: '1y',
          },
          timestamp: timestamps,
          indicators: {
            quote: [
              {
                open: closes.map((c) => c - 1),
                high: closes.map((c) => c + 2),
                low: closes.map((c) => c - 2),
                close: closes,
                volume: closes.map(() => 1000000),
              },
            ],
          },
        },
      ],
      error: null,
    },
  };
}

const SEARCH_FIXTURE = {
  quotes: [
    {
      symbol: 'AAPL',
      longname: 'Apple Inc.',
      shortname: 'Apple Inc.',
      exchDisp: 'NASDAQ',
      exchange: 'NMS',
      quoteType: 'EQUITY',
      typeDisp: 'Equity',
      sector: 'Technology',
      industry: 'Consumer Electronics',
    },
  ],
  news: [
    {
      uuid: 'u1',
      title: 'Test headline about Apple',
      publisher: 'TestWire',
      link: 'https://example.com/aapl-1',
      providerPublishTime: 1700000000,
      type: 'STORY',
      thumbnail: { resolutions: [{ url: 'https://media.example.com/1.jpg', tag: '140x140' }] },
      relatedTickers: ['AAPL'],
    },
  ],
};

const COINGECKO_MARKETS_FIXTURE = [
  {
    id: 'bitcoin',
    symbol: 'btc',
    name: 'Bitcoin',
    image: 'https://assets.coingecko.com/bitcoin.png',
    current_price: 65000,
    market_cap: 1280000000000,
    market_cap_rank: 1,
    total_volume: 35000000000,
    high_24h: 66000,
    low_24h: 63000,
    price_change_24h: 1200,
    price_change_percentage_24h: 1.88,
    price_change_percentage_1h_in_currency: 0.2,
    price_change_percentage_7d_in_currency: 3.1,
    ath: 73000,
    sparkline_in_7d: { price: [64000, 64500, 65000] },
  },
  {
    id: 'ethereum',
    symbol: 'eth',
    name: 'Ethereum',
    image: 'https://assets.coingecko.com/ethereum.png',
    current_price: 3500,
    market_cap: 420000000000,
    market_cap_rank: 2,
    total_volume: 18000000000,
    high_24h: 3550,
    low_24h: 3400,
    price_change_24h: -60,
    price_change_percentage_24h: -1.68,
    price_change_percentage_1h_in_currency: -0.1,
    price_change_percentage_7d_in_currency: 1.2,
    ath: 4800,
    sparkline_in_7d: { price: [3450, 3500, 3550] },
  },
  {
    id: 'pepe',
    symbol: 'pepe',
    name: 'Pepe',
    image: 'https://assets.coingecko.com/pepe.png',
    current_price: 0.00001234,
    market_cap: 5200000000,
    market_cap_rank: 20,
    total_volume: 1200000000,
    high_24h: 0.0000131,
    low_24h: 0.0000118,
    price_change_24h: 0.00000042,
    price_change_percentage_24h: 3.5,
    price_change_percentage_1h_in_currency: 0.2,
    price_change_percentage_7d_in_currency: 8.1,
    ath: 0.00001782,
    sparkline_in_7d: { price: [0.0000118, 0.0000121, 0.00001234] },
  },
];

const COINGECKO_HISTORY_FIXTURE = {
  prices: Array.from({ length: 30 }, (_, i) => [1700000000000 + i * 86400000, 60000 + i * 100]),
  market_caps: [],
  total_volumes: [],
};

const KRAKEN_FIXTURE = {
  error: [],
  result: {
    XBTUSD: { c: ['65000.0', '0.1'], o: '64000.0', v: ['100.0', '200.0'], h: ['66000.0', '66500.0'], l: ['63000.0', '63500.0'] },
    ETHUSD: { c: ['3500.0', '0.1'], o: '3560.0', v: ['500.0', '600.0'], h: ['3560.0', '3600.0'], l: ['3400.0', '3500.0'] },
  },
};

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Install a fetch stub emulating the keyless providers. Returns a restore fn. */
function installStub({ failAll = false, failCoingecko = false } = {}) {
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : String(input?.url || input);
    if (failAll) throw new TypeError('fetch failed');
    if (url.includes('/v8/finance/chart/')) {
      const decoded = decodeURIComponent(url);
      const m = decoded.match(/chart\/([^?]+)/);
      const symbol = (m ? m[1] : 'AAPL').toUpperCase();
      return jsonResponse(yahooChartFixture(symbol));
    }
    if (url.includes('/v1/finance/search')) return jsonResponse(SEARCH_FIXTURE);
    if (url.includes('api.coingecko.com/api/v3/coins/markets')) {
      if (failCoingecko) return new Response('Too Many Requests', { status: 429, headers: { 'content-type': 'text/plain' } });
      return jsonResponse(COINGECKO_MARKETS_FIXTURE);
    }
    if (url.includes('api.coingecko.com/api/v3/coins/bitcoin/market_chart')) return jsonResponse(COINGECKO_HISTORY_FIXTURE);
    if (url.includes('api.kraken.com/0/public/Ticker')) return jsonResponse(KRAKEN_FIXTURE);
    throw new Error(`unexpected upstream URL: ${url}`);
  };
  return () => {
    globalThis.fetch = realFetch;
  };
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  restoreFetch = installStub();
});

after(async () => {
  restoreFetch();
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
});

/** Local HTTP to our own server — must NOT go through the upstream fetch stub. */
async function get(path) {
  const res = await realFetch(base + path);
  return { status: res.status, body: await res.json() };
}

/* ------------------------------------------------------------------ */
/* Live success paths                                                  */
/* ------------------------------------------------------------------ */

test('live quote: Yahoo chart payload → live quote with candles', async () => {
  const { status, body } = await get('/api/quote/AAPL?range=1y');
  assert.equal(status, 200);
  assert.equal(body.symbol, 'AAPL');
  assert.equal(body.live, true);
  assert.equal(body.source, 'Yahoo Finance');
  assert.equal(body.price, 250);
  assert.equal(body.candles.length, 40);
  assert.equal(body.currency, 'USD');
  assert.ok(body.dayHigh >= body.dayLow);
  assert.equal(body.providerError, undefined);
});

test('live batch quotes: both symbols come back live', async () => {
  const { status, body } = await get('/api/quotes?symbols=AAPL,MSFT&range=1y');
  assert.equal(status, 200);
  assert.equal(body.count, 2);
  assert.equal(body.liveCount, 2);
  assert.equal(body.live, true);
  assert.equal(body.source, 'Yahoo Finance');
  assert.ok(body.quotes.every((q) => q.live === true && q.source === 'Yahoo Finance'));
});

test('live search: Yahoo search payload → live results', async () => {
  const { status, body } = await get('/api/search?q=AAPL');
  assert.equal(status, 200);
  assert.equal(body.live, true);
  assert.equal(body.source, 'Yahoo Finance');
  assert.equal(body.results[0].symbol, 'AAPL');
  assert.equal(body.results[0].name, 'Apple Inc.');
});

test('live news: Yahoo search news payload → live headlines', async () => {
  const { status, body } = await get('/api/news/AAPL');
  assert.equal(status, 200);
  assert.equal(body.live, true);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].title, 'Test headline about Apple');
  assert.equal(body.items[0].publisher, 'TestWire');
  assert.equal(body.items[0].publishedAt, 1700000000000);
  assert.equal(body.items[0].thumbnail, 'https://media.example.com/1.jpg');
});

test('live crypto markets: CoinGecko payload → normalised coins', async () => {
  const { status, body } = await get('/api/crypto/markets?force=1');
  assert.equal(status, 200);
  assert.equal(body.live, true);
  assert.equal(body.source, 'CoinGecko (keyless)');
  assert.equal(body.coins.length, 3);
  const btc = body.coins.find((c) => c.id === 'bitcoin');
  assert.equal(btc.price, 65000);
  assert.equal(btc.symbol_yahoo, 'BTC-USD');
  assert.equal(btc.changePct24h, 1.88);
  assert.deepEqual(btc.sparkline, [64000, 64500, 65000]);
  // Regression: sub-cent coins (PEPE ~ $0.00001) must survive price rounding.
  const pepe = body.coins.find((c) => c.id === 'pepe');
  assert.ok(pepe.price > 0, 'sub-cent price must not round to 0');
  assert.ok(pepe.price < 0.0001, 'price stays sub-cent');
  assert.ok(pepe.high24h > pepe.low24h && pepe.low24h > 0, '24h range keeps precision');
  assert.ok(pepe.ath > pepe.price, 'ath keeps precision');
  assert.ok(pepe.sparkline.every((v) => v > 0), 'sparkline must not be all zeros');
  assert.ok(Math.abs(pepe.sparkline[2] - pepe.price) < 1e-8, 'sparkline ends at the price');
});

test('live crypto history: CoinGecko market_chart → candles', async () => {
  const { status, body } = await get('/api/crypto/history/bitcoin?days=30&force=1');
  assert.equal(status, 200);
  assert.equal(body.live, true);
  assert.ok(body.candles.length > 10, 'candles from market_chart');
  assert.equal(body.currency, 'USD');
});

test('health reports live mode with all providers up', async () => {
  const { body } = await get('/api/health');
  assert.equal(body.mode, 'live');
  assert.equal(body.providers.yahoo.state, 'up');
  assert.equal(body.providers.coingecko.state, 'up');
  assert.ok(body.providers.yahoo.lastSuccessAt > 0);
  assert.ok(body.providers.coingecko.lastSuccessAt > 0);
});

/* ------------------------------------------------------------------ */
/* Failure + fallback paths                                            */
/* ------------------------------------------------------------------ */

test('CoinGecko 429 → Kraken fallback serves live crypto markets', async () => {
  restoreFetch();
  restoreFetch = installStub({ failCoingecko: true });
  const { status, body } = await get('/api/crypto/markets?force=1');
  assert.equal(status, 200);
  assert.equal(body.live, true);
  assert.equal(body.source, 'Kraken (keyless)');
  assert.ok(body.coins.length >= 2, 'kraken tickers parsed');
  const btc = body.coins.find((c) => c.symbol === 'btc');
  assert.equal(btc.price, 65000);
  assert.ok(btc.changePct24h > 0);
  restoreFetch();
  restoreFetch = installStub();
});

test('all providers down → demo fallback is labelled, never fake-live', async () => {
  restoreFetch();
  restoreFetch = installStub({ failAll: true });
  const quote = await get('/api/quote/AAPL?range=1y&force=1');
  assert.equal(quote.status, 200);
  assert.equal(quote.body.live, false);
  assert.equal(quote.body.source, 'demo');
  assert.ok(quote.body.providerError, 'explains why it fell back');
  assert.ok(quote.body.candles.length > 0, 'demo candles still render');

  // push every breaker past its failure threshold (3)
  for (let i = 0; i < 3; i += 1) await get('/api/quote/AAPL?range=1y&force=1');
  for (let i = 0; i < 4; i += 1) await get('/api/crypto/markets?force=1');

  const health = await get('/api/health');
  assert.equal(health.body.providers.yahoo.state, 'down');
  assert.equal(health.body.providers.coingecko.state, 'down');
  assert.equal(health.body.providers.kraken.state, 'down');
  assert.equal(health.body.mode, 'demo-offline');

  // the crypto fallback also lands on demo data
  const markets = await get('/api/crypto/markets?force=1');
  assert.equal(markets.body.live, false);
  assert.equal(markets.body.source, 'demo');
  assert.ok(markets.body.coins[0].providerError, 'demo crypto rows carry the provider error');
  restoreFetch();
  restoreFetch = installStub();
});
/**
 * SEC EDGAR fundamentals — parsing + route tests with stubbed `fetch`.
 *
 * The sandbox has no outbound internet, so the SEC endpoints are stubbed with
 * realistic `company_tickers.json` / `companyfacts` payloads (same shapes the
 * real API returns). Nothing here needs a key or the network.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const realFetch = globalThis.fetch;

/** Minimal but realistic SEC companyfacts payload for a US filer. */
function companyFactsFixture() {
  return {
    cik: 320193,
    entityName: 'Apple Inc.',
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 391035000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 416161000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
              // a 10-Q quarter inside the same year must NOT win over the 10-K year
              { start: '2025-06-29', end: '2025-09-27', val: 102466000000, fy: 2025, fp: 'Q4', form: '10-Q', filed: '2025-10-31' },
            ],
          },
        },
        GrossProfit: {
          units: { USD: [{ start: '2024-09-29', end: '2025-09-27', val: 187000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        OperatingIncomeLoss: {
          units: { USD: [{ start: '2024-09-29', end: '2025-09-27', val: 133000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        NetIncomeLoss: {
          units: { USD: [{ start: '2024-09-29', end: '2025-09-27', val: 112010000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        EarningsPerShareDiluted: {
          units: { 'USD/shares': [{ start: '2024-09-29', end: '2025-09-27', val: 7.46, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: { USD: [{ start: '2024-09-29', end: '2025-09-27', val: 111000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: { USD: [{ start: '2024-09-29', end: '2025-09-27', val: 11000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] },
        },
        Assets: { units: { USD: [{ end: '2025-09-27', val: 359000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
        CashAndCashEquivalentsAtCarryingValue: { units: { USD: [{ end: '2025-09-27', val: 35900000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
        StockholdersEquity: { units: { USD: [{ end: '2025-09-27', val: 73000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
        LongTermDebtNoncurrent: { units: { USD: [{ end: '2025-09-27', val: 85000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
      },
      dei: {
        EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2025-10-17', val: 14800000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
      },
    },
  };
}

const TICKERS_FIXTURE = {
  0: { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
  1: { cik_str: 789019, ticker: 'MSFT', title: 'MICROSOFT CORP' },
  2: { cik_str: 1318605, ticker: 'TSLA', title: 'Tesla, Inc.' },
};

function stubFetch({ fail = false } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    // requests to the local test server must still reach it
    if (u.startsWith('http://127.0.0.1') || u.startsWith('http://localhost')) return realFetch(url, init);
    calls.push(u);
    if (fail) throw new Error('network down');
    if (u.includes('company_tickers.json')) {
      return new Response(JSON.stringify(TICKERS_FIXTURE), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('CIK0000320193')) {
      return new Response(JSON.stringify(companyFactsFixture()), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  return calls;
}

const { parseCompanyFacts, secFundamentals, clearSecCache } = await import('../lib/sec.js');

test('parseCompanyFacts: picks the latest annual (10-K) figures, not the 10-Q quarter', () => {
  const parsed = parseCompanyFacts(companyFactsFixture(), { symbol: 'aapl', cik: 320193, name: 'Apple Inc.' });
  assert.equal(parsed.symbol, 'AAPL');
  assert.equal(parsed.cik, 320193);
  assert.equal(parsed.name, 'Apple Inc.');
  assert.equal(parsed.currency, 'USD');
  assert.equal(parsed.fiscalYear, 2025);
  assert.equal(parsed.periodEnd, '2025-09-27');
  assert.equal(parsed.facts.revenue.value, 416161000000, 'FY2025 10-K revenue, not the Q4 quarter');
  assert.equal(parsed.facts.revenue.form, '10-K');
  assert.equal(parsed.facts.netIncome.value, 112010000000);
  assert.equal(parsed.facts.epsDiluted.value, 7.46);
  assert.equal(parsed.facts.grossProfit.value, 187000000000);
  assert.equal(parsed.facts.operatingIncome.value, 133000000000);
  assert.equal(parsed.facts.totalAssets.value, 359000000000);
  assert.equal(parsed.facts.cash.value, 35900000000);
  assert.equal(parsed.facts.equity.value, 73000000000);
  assert.equal(parsed.facts.debt.value, 85000000000);
  assert.equal(parsed.facts.shares.value, 14800000000, 'shares come from the dei namespace');
  // free cash flow = operating cash flow − capex over the same period
  assert.equal(parsed.facts.freeCashFlow.value, 100000000000);
  assert.equal(parsed.facts.freeCashFlow.end, '2025-09-27');
});

test('parseCompanyFacts: missing concepts stay null instead of NaN', () => {
  const parsed = parseCompanyFacts({ cik: 1, entityName: 'Empty Co', facts: {} }, { symbol: 'EMPTY' });
  assert.equal(parsed.facts.revenue, null);
  assert.equal(parsed.facts.totalAssets, null);
  assert.equal(parsed.facts.freeCashFlow, null);
  assert.equal(parsed.fiscalYear, null);
  assert.equal(parsed.periodEnd, null);
  assert.ok(!JSON.stringify(parsed).includes('NaN'), 'no NaN leaks');
  // garbage input does not throw
  assert.doesNotThrow(() => parseCompanyFacts(null));
  assert.doesNotThrow(() => parseCompanyFacts({ facts: { 'us-gaap': { Assets: { units: {} } } } }));
});

test('secFundamentals: resolves the CIK, normalises the payload and caches', async () => {
  clearSecCache();
  const calls = stubFetch();
  const data = await secFundamentals('aapl');
  assert.equal(data.symbol, 'AAPL');
  assert.equal(data.live, true);
  assert.equal(data.source, 'SEC EDGAR (keyless)');
  assert.equal(data.name, 'Apple Inc.');
  assert.equal(data.facts.revenue.value, 416161000000);
  assert.equal(calls.length, 3, 'ticker map + companyfacts + submissions');
  assert.ok(calls[0].includes('company_tickers.json'));
  assert.ok(calls[1].includes('CIK0000320193'));
  assert.ok(calls[2].includes('/submissions/CIK0000320193'));
  // the stub has no submissions fixture, so the filings list degrades politely
  assert.equal(data.filings, null);
  assert.ok(data.filingsError, 'filings error reported, fundamentals still live');
  assert.ok(data.metrics && Number.isFinite(data.metrics.netMargin), 'metrics always present');

  // second call is served from the in-memory cache for tickers + facts; the
  // failed filings fetch is not cached, so it is retried (and fails again)
  const again = await secFundamentals('AAPL');
  assert.equal(again.facts.revenue.value, 416161000000);
  assert.ok(calls.length === 4, `facts/tickers cached, filings retried (${calls.length} calls)`);
});

test('secFundamentals: unknown ticker and network failure throw honestly', async () => {
  clearSecCache();
  stubFetch();
  await assert.rejects(() => secFundamentals('RELIANCE.NS'), (err) => {
    assert.equal(err.status, 404);
    assert.match(err.message, /no US-listed ticker/i);
    return true;
  });
  clearSecCache();
  stubFetch({ fail: true });
  await assert.rejects(() => secFundamentals('AAPL'), /network down/);
});

test('GET /api/fundamentals/:symbol: live payload, honest fallback and validation', async () => {
  clearSecCache();
  stubFetch();
  const app = (await import('../server.js')).default;
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const live = await fetch(`${base}/api/fundamentals/AAPL`);
    assert.equal(live.status, 200);
    const body = await live.json();
    assert.equal(body.live, true);
    assert.equal(body.symbol, 'AAPL');
    assert.equal(body.source, 'SEC EDGAR (keyless)');
    assert.equal(body.facts.revenue.value, 416161000000);
    assert.ok(body.time > 0);

    // a non-US listing is a 200 with live:false and a reason — never a fake number
    const nonUs = await fetch(`${base}/api/fundamentals/RELIANCE.NS`);
    assert.equal(nonUs.status, 200);
    const nonUsBody = await nonUs.json();
    assert.equal(nonUsBody.live, false);
    assert.equal(nonUsBody.reason, 'not-us-listed');
    assert.equal(nonUsBody.facts, undefined);

    // invalid symbols are rejected by the shared sanitiser
    const bad = await fetch(`${base}/api/fundamentals/..%2F..%2Fetc`);
    assert.equal(bad.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/fundamentals/:symbol: SEC down answers live:false, never 5xx', async () => {
  clearSecCache();
  stubFetch({ fail: true });
  const app = (await import('../server.js')).default;
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/fundamentals/MSFT`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.live, false);
    assert.equal(body.reason, 'unavailable');
    assert.ok(body.error);
    assert.equal(body.symbol, 'MSFT');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

after(() => {
  globalThis.fetch = realFetch;
  clearSecCache();
});

// keep `before` imported for symmetry with the other integration suites
void before;
/* ------------------------------------------------------------------ */
/* Derived metrics, valuation and filings                              */
/* ------------------------------------------------------------------ */

const { deriveMetrics, deriveValuation, parseSubmissions } = await import('../lib/sec.js');

function twoYearFacts() {
  return {
    cik: 320193,
    entityName: 'Apple Inc.',
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 391035000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 416161000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
              { start: '2025-06-29', end: '2025-09-27', val: 102466000000, fy: 2025, fp: 'Q4', form: '10-Q', filed: '2025-10-31' },
            ],
          },
        },
        NetIncomeLoss: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 93736000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 112010000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        GrossProfit: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 180683000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 187000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        OperatingIncomeLoss: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 123216000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 133000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        EarningsPerShareDiluted: {
          units: {
            'USD/shares': [
              { start: '2023-09-25', end: '2024-09-28', val: 6.08, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 7.46, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 118254000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 111000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: {
            USD: [
              { start: '2023-09-25', end: '2024-09-28', val: 9447000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
              { start: '2024-09-29', end: '2025-09-27', val: 11000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
            ],
          },
        },
        Assets: { units: { USD: [{ end: '2025-09-27', val: 359000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
        StockholdersEquity: { units: { USD: [{ end: '2025-09-27', val: 73000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
        LongTermDebtNoncurrent: { units: { USD: [{ end: '2025-09-27', val: 85000000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
      },
      dei: {
        EntityCommonStockSharesOutstanding: { units: { shares: [{ end: '2025-10-17', val: 14800000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' }] } },
      },
    },
  };
}

test('parseCompanyFacts: previous annual period drives year-on-year growth', () => {
  const parsed = parseCompanyFacts(twoYearFacts(), { symbol: 'AAPL', cik: 320193 });
  assert.equal(parsed.facts.revenue.value, 416161000000);
  assert.equal(parsed.previous.revenue.value, 391035000000, 'prior 10-K year, not the Q4 quarter');
  assert.equal(parsed.previous.revenue.end, '2024-09-28');
  assert.equal(parsed.previous.netIncome.value, 93736000000);
  assert.equal(parsed.previous.epsDiluted.value, 6.08);
  assert.equal(parsed.previous.freeCashFlow.value, 108807000000, 'prior FCF = 118,254 − 9,447 million');
  assert.equal(parsed.previous.totalAssets, undefined, 'balance-sheet items are latest-period only');
});

test('deriveMetrics: margins, growth, ROE, debt/equity, book value per share', () => {
  const facts = {
    revenue: { value: 416161000000, end: '2025-09-27' },
    grossProfit: { value: 187000000000, end: '2025-09-27' },
    operatingIncome: { value: 133000000000, end: '2025-09-27' },
    netIncome: { value: 112010000000, end: '2025-09-27' },
    epsDiluted: { value: 7.46, end: '2025-09-27' },
    freeCashFlow: { value: 100000000000, end: '2025-09-27' },
    equity: { value: 73000000000 },
    debt: { value: 85000000000 },
    shares: { value: 14800000000 },
  };
  const prev = {
    revenue: { value: 391035000000, end: '2024-09-28' },
    netIncome: { value: 93736000000, end: '2024-09-28' },
    epsDiluted: { value: 6.08, end: '2024-09-28' },
    freeCashFlow: { value: 108807000000, end: '2024-09-28' },
  };
  const m = deriveMetrics(facts, prev);
  assert.equal(m.grossMargin, 44.9);
  assert.equal(m.operatingMargin, 32);
  assert.equal(m.netMargin, 26.9);
  assert.equal(m.fcfMargin, 24);
  assert.equal(m.revenueGrowth, 6.4);
  assert.equal(m.netIncomeGrowth, 19.5);
  assert.equal(m.epsGrowth, 22.7);
  assert.equal(m.freeCashFlowGrowth, -8.1);
  assert.equal(m.roe, 153.4);
  assert.equal(m.debtToEquity, 1.16);
  assert.equal(m.bookValuePerShare, 4.93);
  assert.equal(m.priorPeriodEnd, '2024-09-28');

  // missing inputs become null, never NaN or 0
  const empty = deriveMetrics({}, {});
  for (const [k, v] of Object.entries(empty)) {
    assert.equal(v, k === 'priorPeriodEnd' ? null : null, `${k} should be null when the inputs are missing`);
  }
  assert.ok(!JSON.stringify(empty).includes('NaN'));

  // a negative or zero prior base makes growth meaningless, not infinite
  const loss = deriveMetrics(
    { netIncome: { value: 5 } },
    { netIncome: { value: -10 } },
  );
  assert.equal(loss.netIncomeGrowth, null, 'growth off a negative base is null');
  const flat = deriveMetrics({ revenue: { value: 100 } }, { revenue: { value: 100 } });
  assert.equal(flat.revenueGrowth, 0, 'flat revenue is 0%, not null');
});

test('deriveValuation: market cap, P/E, P/B, P/S, FCF and dividend yield from a live price', () => {
  const facts = {
    shares: { value: 14800000000 },
    revenue: { value: 416161000000 },
    epsDiluted: { value: 7.46 },
    equity: { value: 73000000000 },
    freeCashFlow: { value: 100000000000 },
    dividendsPerShare: { value: 1.04 },
  };
  const v = deriveValuation(facts, 230);
  assert.equal(v.price, 230);
  assert.equal(v.marketCap, 3404000000000, 'shares × live price');
  assert.equal(v.pe, 30.83, 'price / diluted EPS');
  assert.equal(v.priceToBook, 46.63);
  assert.equal(v.priceToSales, 8.18);
  assert.equal(v.fcfYield, 2.94);
  assert.equal(v.dividendYield, 0.45);
  assert.ok(!JSON.stringify(v).includes('NaN'));

  // no price -> nothing is invented
  assert.equal(deriveValuation(facts, null), null);
  assert.equal(deriveValuation(facts, 0), null);
  assert.equal(deriveValuation(facts, 'NaN'), null);

  // a loss-making company has no meaningful P/E, but keeps the rest
  const loss = deriveValuation({ ...facts, epsDiluted: { value: -1.2 } }, 230);
  assert.equal(loss.pe, null, 'negative EPS has no P/E');
  assert.ok(Number.isFinite(loss.marketCap));
  // missing shares -> no market cap, no P/B, no P/S
  const noShares = deriveValuation({ ...facts, shares: null }, 230);
  assert.equal(noShares.marketCap, null);
  assert.equal(noShares.priceToBook, null);
  assert.equal(noShares.priceToSales, null);
});

test('parseSubmissions: columnar filings.recent becomes rows, 10-K/10-Q kept, sec.gov links', () => {
  const json = {
    cik: '0000320193',
    name: 'Apple Inc.',
    tickers: ['AAPL'],
    exchanges: ['Nasdaq'],
    sic: '3571',
    sicDescription: 'Electronic Computers',
    fiscalYearEnd: '0926',
    filings: {
      recent: {
        accessionNumber: ['0000320193-25-000099', '0000320193-25-000098', '0000320193-25-000090', '0000320193-24-000010'],
        filingDate: ['2025-11-05', '2025-11-03', '2025-10-31', '2024-11-01'],
        reportDate: ['2025-11-01', '2025-11-01', '2025-09-27', '2024-09-28'],
        form: ['8-K', '8-K', '10-K', '10-K'],
        primaryDocument: ['a.htm', 'b.htm', 'aapl-20250927.htm', 'aapl-20240928.htm'],
        primaryDocDescription: ['Current report', 'Current report', 'Annual report', 'Annual report'],
        isXBRL: [false, false, true, true],
      },
    },
  };
  const parsed = parseSubmissions(json, { limit: 3 });
  assert.equal(parsed.name, 'Apple Inc.');
  assert.deepEqual(parsed.tickers, ['AAPL']);
  assert.equal(parsed.sicDescription, 'Electronic Computers');
  assert.equal(parsed.filings.length, 3);
  // newest first, and the newest 10-K is always present
  assert.deepEqual(parsed.filings.map((f) => f.filingDate), ['2025-11-05', '2025-11-03', '2025-10-31']);
  assert.equal(parsed.filings[2].form, '10-K');
  assert.equal(parsed.filings[0].xbrl, false);
  assert.equal(
    parsed.filings[2].url,
    'https://www.sec.gov/Archives/edgar/data/320193/000032019325000090/aapl-20250927.htm',
  );
  // garbage in, null out (no throw, no NaN)
  assert.equal(parseSubmissions({}), null);
  assert.equal(parseSubmissions({ filings: { recent: { form: [] } } }), null);
  assert.equal(parseSubmissions(null), null);
});

test('GET /api/fundamentals/:symbol: metrics + filings always, valuation only with a live price', async () => {
  clearSecCache();
  const app = (await import('../server.js')).default;
  const calls = [];
  const yahooFixture = {
    chart: {
      result: [
        {
          meta: {
            symbol: 'MSFT',
            currency: 'USD',
            longName: 'Microsoft Corporation',
            regularMarketPrice: 430,
            chartPreviousClose: 428,
            regularMarketTime: Math.floor(Date.now() / 1000),
            exchangeName: 'NMS',
            instrumentType: 'EQUITY',
          },
          timestamp: [Math.floor(Date.now() / 1000) - 86400, Math.floor(Date.now() / 1000)],
          indicators: { quote: [{ close: [428, 430], open: [427, 429], high: [429, 431], low: [427, 429], volume: [1000, 1200] }] },
        },
      ],
      error: null,
    },
  };

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1') || u.startsWith('http://localhost')) return realFetch(url, init);
    calls.push(u);
    if (u.includes('company_tickers.json')) {
      return new Response(JSON.stringify(TICKERS_FIXTURE), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('companyfacts')) {
      return new Response(JSON.stringify(twoYearFacts()), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/submissions/')) {
      return new Response(
        JSON.stringify({
          cik: '0000789019',
          name: 'MICROSOFT CORP',
          tickers: ['MSFT'],
          exchanges: ['Nasdaq'],
          sicDescription: 'Services-Prepackaged Software',
          filings: {
            recent: {
              accessionNumber: ['0000789019-25-000001'],
              filingDate: ['2025-10-29'],
              reportDate: ['2025-09-30'],
              form: ['10-K'],
              primaryDocument: ['msft-20250930.htm'],
              primaryDocDescription: ['Annual report'],
              isXBRL: [true],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (u.includes('finance.yahoo.com')) {
      // only MSFT gets a live price here; TSLA simulates "no live quote"
      if (u.includes('MSFT')) return new Response(JSON.stringify(yahooFixture), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('nope', { status: 404 });
    }
    return new Response('not found', { status: 404 });
  };

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // live price -> valuation is computed
    const live = await fetch(`${base}/api/fundamentals/MSFT`);
    assert.equal(live.status, 200);
    const body = await live.json();
    assert.equal(body.live, true);
    assert.equal(body.priceLive, true);
    assert.equal(body.valuationNote, null);
    assert.equal(body.metrics.revenueGrowth, 6.4);
    assert.equal(body.metrics.operatingMargin, 32);
    assert.equal(body.valuation.price, 430);
    assert.equal(body.valuation.pe, 57.64, '430 / 7.46');
    assert.equal(body.valuation.marketCap, 430 * 14800000000);
    assert.ok(Array.isArray(body.filings?.filings) && body.filings.filings.length === 1);
    assert.equal(body.filings.filings[0].form, '10-K');
    assert.ok(body.filings.filings[0].url.startsWith('https://www.sec.gov/Archives/edgar/data/789019/'));
    assert.ok(calls.some((c) => c.includes('/submissions/')), 'submissions endpoint used');
    assert.ok(!JSON.stringify(body).includes('NaN'), 'no NaN in the payload');

    // no live price -> no valuation, but the SEC-only ratios and filings still arrive
    const noPrice = await fetch(`${base}/api/fundamentals/TSLA`);
    assert.equal(noPrice.status, 200);
    const b2 = await noPrice.json();
    assert.equal(b2.live, true);
    assert.equal(b2.priceLive, false);
    assert.equal(b2.valuation, null);
    assert.equal(b2.valuationNote, 'needs-live-price');
    assert.equal(b2.metrics.revenueGrowth, 6.4, 'SEC-only ratios do not need a price');
    assert.ok(b2.filings?.filings?.length >= 1, 'filings still listed');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

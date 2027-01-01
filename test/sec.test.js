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
  assert.equal(calls.length, 2, 'ticker map + companyfacts');
  assert.ok(calls[0].includes('company_tickers.json'));
  assert.ok(calls[1].includes('CIK0000320193'));

  // second call is served from the in-memory cache
  const again = await secFundamentals('AAPL');
  assert.equal(again.facts.revenue.value, 416161000000);
  assert.equal(calls.length, 2, 'no refetch inside the cache window');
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
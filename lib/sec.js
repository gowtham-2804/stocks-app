/**
 * SEC EDGAR fundamentals — keyless and public.
 *
 * The SEC publishes XBRL company facts and filing history for every US filer
 * and asks only for a declared User-Agent (10 requests/second). No API key, no
 * account:
 *   https://www.sec.gov/files/company_tickers.json            ticker -> CIK
 *   https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json
 *   https://data.sec.gov/submissions/CIK##########.json        recent filings
 *
 * Only the latest *annual* (10-K) figures are used: revenue, gross profit,
 * operating income, net income, EPS, total assets, cash, equity, debt, shares
 * and free cash flow — plus the *previous* annual period for year-on-year
 * growth. From those we derive margins, ROE, debt/equity and book value per
 * share. Price-based valuation (market cap, P/E, P/B, P/S, FCF yield, dividend
 * yield) is computed by the route, which is the only place that has a price —
 * and only from a **live** price, never from the offline demo quote.
 *
 * Everything is cached in memory; any failure throws so the API route can
 * answer with an honest "unavailable" payload instead of inventing numbers.
 */
import { fetchJson } from './http.js';

/** SEC asks for a declared User-Agent with contact details on every request. */
export const SEC_USER_AGENT = 'StockPilotAI/1.10 (+local personal app; no api key)';

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const FACTS_URL = (cik) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`;
const SUBMISSIONS_URL = (cik) => `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`;

/** How long the ticker map / company facts stay in memory. */
export const SEC_CACHE_MS = 12 * 60 * 60 * 1000;
/** Filings move more often than annual figures, so they expire sooner. */
export const SEC_FILINGS_CACHE_MS = 30 * 60 * 1000;

const DURATION_CONCEPTS = {
  revenue: [
    'Revenues',
    'RevenueFromContractWithCustomerExcludingAssessedTax',
    'RevenueFromContractWithCustomerIncludingAssessedTax',
    'SalesRevenueNet',
    'SalesRevenueGoodsNet',
  ],
  grossProfit: ['GrossProfit'],
  operatingIncome: ['OperatingIncomeLoss'],
  netIncome: ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'],
  epsDiluted: ['EarningsPerShareDiluted'],
  epsBasic: ['EarningsPerShareBasic'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  dividendsPerShare: ['CommonStockDividendsPerShareDeclared', 'CommonStockDividendsPerShareCashPaid'],
};

const INSTANT_CONCEPTS = {
  totalAssets: ['Assets'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  debt: ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
  shares: ['CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'],
};

/** Balance-sheet-ish items that only make sense for the latest period. */
const PREVIOUS_KEYS = ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'epsDiluted', 'epsBasic', 'operatingCashFlow', 'capex'];

let tickersCache = null; // { at, map }
const factsCache = new Map(); // cik -> { at, data }
const filingsCache = new Map(); // cik -> { at, data }

const UA_HEADERS = { 'user-agent': SEC_USER_AGENT, accept: 'application/json' };

/** Ticker -> { cik, name } for every US filer (cached). */
export async function secTickerMap() {
  if (tickersCache && Date.now() - tickersCache.at < SEC_CACHE_MS) return tickersCache.map;
  const json = await fetchJson(TICKERS_URL, { timeoutMs: 6_000, headers: UA_HEADERS });
  const map = new Map();
  for (const row of Object.values(json || {})) {
    const ticker = String(row?.ticker || '').toUpperCase();
    const cik = Number(row?.cik_str);
    if (!ticker || !Number.isFinite(cik) || cik <= 0) continue;
    map.set(ticker, { cik, name: String(row?.title || '') });
  }
  tickersCache = { at: Date.now(), map };
  return map;
}

/**
 * All annual (10-K) periods for one concept, best first: 10-K over everything
 * else, then the newest period end, then the newest filing. Duplicate period
 * ends (a restated figure) collapse to the best entry.
 */
function annualCandidates(units) {
  const unit = Object.values(units || {}).sort((a, b) => (b?.length || 0) - (a?.length || 0))[0];
  if (!Array.isArray(unit)) return [];
  const seen = new Set();
  return unit
    .filter((e) => e && Number.isFinite(Number(e.val)) && e.start && e.end)
    .map((e) => ({ ...e, days: (Date.parse(e.end) - Date.parse(e.start)) / 86_400_000 }))
    .filter((e) => e.days >= 300 && e.days <= 400)
    .sort((a, b) => {
      const fa = a.form === '10-K' ? 1 : 0;
      const fb = b.form === '10-K' ? 1 : 0;
      if (fa !== fb) return fb - fa;
      if (a.end !== b.end) return a.end < b.end ? 1 : -1;
      return String(b.filed || '').localeCompare(String(a.filed || ''));
    })
    .filter((e) => {
      if (seen.has(e.end)) return false;
      seen.add(e.end);
      return true;
    });
}

/** Pick the most recent (index 0) or the previous (index 1) annual value, or null. */
function pickDuration(units, index = 0) {
  return annualCandidates(units)[index] || null;
}

/** Pick the most recent instant (balance-sheet) value for one concept, or null. */
function pickInstant(units) {
  const unit = Object.values(units || {}).sort((a, b) => (b?.length || 0) - (a?.length || 0))[0];
  if (!Array.isArray(unit)) return null;
  const instants = unit
    .filter((e) => e && Number.isFinite(Number(e.val)) && e.end && !e.start)
    .sort((a, b) => {
      if (a.end !== b.end) return a.end < b.end ? 1 : -1;
      return String(b.filed || '').localeCompare(String(a.filed || ''));
    });
  return instants[0] || null;
}

const pick = (facts, concepts) => {
  for (const name of concepts) {
    const found = facts?.[name];
    if (found) return found;
  }
  return null;
};

const clean = (entry) =>
  entry
    ? {
        value: Math.round(Number(entry.val) * 100) / 100,
        end: entry.end,
        start: entry.start || null,
        fy: Number(entry.fy) || null,
        fp: entry.fp || null,
        form: entry.form || null,
        filed: entry.filed || null,
      }
    : null;

/** Normalise a raw `companyfacts` payload into the numbers the UI shows. */
export function parseCompanyFacts(json, { symbol = '', cik = null, name = '' } = {}) {
  const gaap = json?.facts?.['us-gaap'] || {};
  const dei = json?.facts?.dei || {};

  const facts = {};
  const previous = {};
  for (const [key, concepts] of Object.entries(DURATION_CONCEPTS)) {
    const node = pick(gaap, concepts);
    facts[key] = node ? clean(pickDuration(node.units, 0)) : null;
    if (PREVIOUS_KEYS.includes(key)) previous[key] = node ? clean(pickDuration(node.units, 1)) : null;
  }
  for (const [key, concepts] of Object.entries(INSTANT_CONCEPTS)) {
    // `shares` is also published under dei for some filers
    const node = pick(gaap, concepts) || pick(dei, concepts);
    facts[key] = node ? clean(pickInstant(node.units)) : null;
  }

  // Free cash flow = operating cash flow − capex, only when both cover the same year
  const ocf = facts.operatingCashFlow;
  const capex = facts.capex;
  facts.freeCashFlow =
    ocf && capex && ocf.end === capex.end ? { value: Math.round((ocf.value - capex.value) * 100) / 100, end: ocf.end } : null;

  // the previous-year FCF needs the previous-year pair, and must not reuse the latest year
  const pOcf = previous.operatingCashFlow;
  const pCapex = previous.capex;
  const pEnd = facts.freeCashFlow?.end || null;
  previous.freeCashFlow =
    pOcf && pCapex && pOcf.end === pCapex.end && pOcf.end !== pEnd
      ? { value: Math.round((pOcf.value - pCapex.value) * 100) / 100, end: pOcf.end }
      : null;

  // only keep a previous period that is really a year (or two) earlier
  for (const key of Object.keys(previous)) {
    const cur = facts[key] || facts.freeCashFlow;
    const prev = previous[key];
    if (!cur?.end || !prev?.end) {
      previous[key] = null;
      continue;
    }
    const gap = (Date.parse(cur.end) - Date.parse(prev.end)) / 86_400_000;
    if (!(gap >= 200 && gap <= 500)) previous[key] = null;
  }

  const periodEnd = facts.revenue?.end || facts.totalAssets?.end || facts.netIncome?.end || null;
  const fiscalYear = facts.revenue?.fy || facts.netIncome?.fy || null;

  return {
    symbol: String(symbol || '').toUpperCase(),
    cik: cik ?? Number(json?.cik) ?? null,
    name: String(name || json?.entityName || ''),
    currency: 'USD',
    fiscalYear,
    periodEnd,
    facts,
    previous,
  };
}

const num = (v) => (Number.isFinite(v) ? v : null);
const ratio = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : null);
const pctChange = (cur, prev) => {
  // growth off a negative or zero base is meaningless
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev <= 0) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
};

/**
 * Ratios that need nothing but the SEC figures: margins, year-on-year growth,
 * ROE, debt/equity, book value per share. Missing inputs become `null`.
 */
export function deriveMetrics(facts = {}, previous = {}) {
  const rev = facts.revenue?.value;
  const net = facts.netIncome?.value;
  const equity = facts.equity?.value;
  const debt = facts.debt?.value;
  const shares = facts.shares?.value;
  const fcf = facts.freeCashFlow?.value;

  const grossMargin = ratio(facts.grossProfit?.value, rev);
  const operatingMargin = ratio(facts.operatingIncome?.value, rev);
  const netMargin = ratio(net, rev);
  const fcfMargin = ratio(fcf, rev);
  const roe = ratio(net, equity);
  const debtToEquity = ratio(debt, equity);
  const bookValuePerShare = ratio(equity, shares);

  return {
    grossMargin: num(grossMargin === null ? null : Math.round(grossMargin * 1000) / 10),
    operatingMargin: num(operatingMargin === null ? null : Math.round(operatingMargin * 1000) / 10),
    netMargin: num(netMargin === null ? null : Math.round(netMargin * 1000) / 10),
    fcfMargin: num(fcfMargin === null ? null : Math.round(fcfMargin * 1000) / 10),
    revenueGrowth: pctChange(rev, previous.revenue?.value),
    netIncomeGrowth: pctChange(net, previous.netIncome?.value),
    epsGrowth: pctChange(facts.epsDiluted?.value, previous.epsDiluted?.value),
    freeCashFlowGrowth: pctChange(fcf, previous.freeCashFlow?.value),
    roe: num(roe === null ? null : Math.round(roe * 1000) / 10),
    debtToEquity: num(debtToEquity === null ? null : Math.round(debtToEquity * 100) / 100),
    bookValuePerShare: num(bookValuePerShare === null ? null : Math.round(bookValuePerShare * 100) / 100),
    priorPeriodEnd: previous.revenue?.end || previous.netIncome?.end || null,
  };
}

/**
 * Price-based valuation. Needs a live price and the latest annual figures;
 * everything that cannot be computed stays `null` (never NaN, never zero).
 */
export function deriveValuation(facts = {}, price = null) {
  const p = num(Number(price));
  if (!p || p <= 0) return null;
  const shares = num(facts.shares?.value);
  const revenue = num(facts.revenue?.value);
  const eps = num(facts.epsDiluted?.value);
  const equity = num(facts.equity?.value);
  const fcf = num(facts.freeCashFlow?.value);
  const dps = num(facts.dividendsPerShare?.value);

  const marketCap = shares && shares > 0 ? shares * p : null;
  const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

  return {
    price: Math.round(p * 100) / 100,
    marketCap: marketCap ? Math.round(marketCap) : null,
    pe: eps && eps > 0 ? round2(p / eps) : null,
    priceToBook: marketCap && equity && equity > 0 ? round2(marketCap / equity) : null,
    priceToSales: marketCap && revenue && revenue > 0 ? round2(marketCap / revenue) : null,
    fcfYield: marketCap && fcf && fcf > 0 ? Math.round((fcf / marketCap) * 10000) / 100 : null,
    dividendYield: dps && dps > 0 ? Math.round((dps / p) * 10000) / 100 : null,
  };
}

/** Parse the columnar `filings.recent` block into rows, newest first. */
export function parseSubmissions(json, { limit = 12 } = {}) {
  const recent = json?.filings?.recent;
  if (!recent || !Array.isArray(recent.form)) return null;
  const n = Math.min(recent.form.length, recent.filingDate?.length || 0);
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const form = String(recent.form[i] || '');
    const filingDate = String(recent.filingDate?.[i] || '');
    if (!form || !filingDate) continue;
    const accession = String(recent.accessionNumber?.[i] || '');
    const primaryDocument = String(recent.primaryDocument?.[i] || '');
    const cik = Number(json?.cik || 0) || null;
    const folder = accession.replace(/-/g, '');
    const url =
      cik && folder && primaryDocument
        ? `https://www.sec.gov/Archives/edgar/data/${cik}/${folder}/${primaryDocument}`
        : null;
    rows.push({
      form,
      filingDate,
      reportDate: String(recent.reportDate?.[i] || '') || null,
      accession,
      primaryDocument: primaryDocument || null,
      description: String(recent.primaryDocDescription?.[i] || '') || null,
      xbrl: Boolean(recent.isXBRL?.[i]),
      url,
    });
  }
  if (!rows.length) return null;

  // Always keep the newest 10-K and the newest 10-Q, then fill with the most
  // recent other filings (8-Ks and friends would otherwise bury the reports).
  const newest = (form) => rows.find((r) => r.form === form);
  const periodic = [newest('10-K'), newest('10-Q')].filter(Boolean);
  const rest = rows.filter((r) => !periodic.includes(r)).slice(0, Math.max(0, limit - periodic.length));
  const picked = [...periodic, ...rest].sort((a, b) => (a.filingDate < b.filingDate ? 1 : -1)).slice(0, limit);

  return {
    name: String(json?.name || ''),
    tickers: Array.isArray(json?.tickers) ? json.tickers.map(String) : [],
    exchanges: Array.isArray(json?.exchanges) ? json.exchanges.map(String) : [],
    sic: json?.sic || null,
    sicDescription: json?.sicDescription || null,
    fiscalYearEnd: json?.fiscalYearEnd || null,
    filings: picked,
  };
}

/** Recent filings for a CIK (cached 30 min). Throws on network failure. */
export async function secFilings(cik) {
  const cached = filingsCache.get(cik);
  if (cached && Date.now() - cached.at < SEC_FILINGS_CACHE_MS) return cached.data;
  const raw = await fetchJson(SUBMISSIONS_URL(cik), { timeoutMs: 8_000, headers: UA_HEADERS });
  const parsed = parseSubmissions(raw);
  if (!parsed) {
    const err = new Error('SEC EDGAR returned no filings');
    err.status = 404;
    throw err;
  }
  filingsCache.set(cik, { at: Date.now(), data: parsed });
  return parsed;
}

/**
 * Latest annual fundamentals, derived metrics and recent filings for a US
 * ticker. Throws when SEC has no data for the symbol.
 */
export async function secFundamentals(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  const map = await secTickerMap();
  const entry = map.get(sym);
  if (!entry) {
    const err = new Error(`SEC EDGAR has no US-listed ticker "${sym}"`);
    err.status = 404;
    throw err;
  }
  const cached = factsCache.get(entry.cik);
  let raw = cached && Date.now() - cached.at < SEC_CACHE_MS ? cached.data : null;
  if (!raw) {
    raw = await fetchJson(FACTS_URL(entry.cik), { timeoutMs: 9_000, headers: UA_HEADERS });
    factsCache.set(entry.cik, { at: Date.now(), data: raw });
  }
  const parsed = parseCompanyFacts(raw, { symbol: sym, cik: entry.cik, name: entry.name });
  const hasAny = Object.values(parsed.facts).some((f) => f && Number.isFinite(f.value));
  if (!hasAny) {
    const err = new Error(`SEC EDGAR has no annual facts for ${sym}`);
    err.status = 404;
    throw err;
  }

  // filings are a nice-to-have: if that endpoint hiccups, keep the fundamentals
  let filings = null;
  let filingsError = null;
  try {
    filings = await secFilings(entry.cik);
  } catch (err) {
    filingsError = err?.message || 'filings unavailable';
  }

  return {
    ...parsed,
    metrics: deriveMetrics(parsed.facts, parsed.previous),
    filings,
    filingsError,
    source: 'SEC EDGAR (keyless)',
    live: true,
  };
}

/** Drop cached fundamentals (used by POST /api/refresh). */
export function clearSecCache() {
  tickersCache = null;
  factsCache.clear();
  filingsCache.clear();
}
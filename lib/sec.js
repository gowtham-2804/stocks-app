/**
 * SEC EDGAR fundamentals — keyless and public.
 *
 * The SEC publishes XBRL company facts for every US filer and asks only for a
 * declared User-Agent (10 requests/second). No API key, no account:
 *   https://www.sec.gov/files/company_tickers.json          ticker -> CIK
 *   https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json
 *
 * Only the latest *annual* (10-K) figures are used: revenue, gross profit,
 * operating income, net income, EPS, total assets, cash, equity, debt, shares
 * and free cash flow. Everything is cached in memory; any failure throws so
 * the API route can answer with an honest "unavailable" payload instead of
 * inventing numbers.
 */
import { fetchJson } from './http.js';

/** SEC asks for a declared User-Agent with contact details on every request. */
export const SEC_USER_AGENT = 'StockPilotAI/1.9 (+local personal app; no api key)';

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const FACTS_URL = (cik) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`;

/** How long the ticker map / company facts stay in memory. */
export const SEC_CACHE_MS = 12 * 60 * 60 * 1000;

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
};

const INSTANT_CONCEPTS = {
  totalAssets: ['Assets'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  debt: ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
  shares: ['CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'],
};

let tickersCache = null; // { at, map }
const factsCache = new Map(); // cik -> { at, data }

const UA_HEADERS = { 'user-agent': SEC_USER_AGENT, accept: 'application/json' };

/** Ticker -> { cik, name } for every US filer (cached). */
export async function secTickerMap() {
  if (tickersCache && Date.now() - tickersCache.at < SEC_CACHE_MS) return tickersCache.map;
  const json = await fetchJson(TICKERS_URL, { timeoutMs: 10_000, headers: UA_HEADERS });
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

/** Pick the most recent annual value for one concept, or null. */
function pickDuration(units) {
  const unit = Object.values(units || {}).sort((a, b) => (b?.length || 0) - (a?.length || 0))[0];
  if (!Array.isArray(unit)) return null;
  const annual = unit
    .filter((e) => e && Number.isFinite(Number(e.val)) && e.start && e.end)
    .map((e) => ({
      ...e,
      days: (Date.parse(e.end) - Date.parse(e.start)) / 86_400_000,
    }))
    .filter((e) => e.days >= 300 && e.days <= 400)
    .sort((a, b) => {
      // prefer 10-K annual reports, then the newest period end, then the newest filing
      const fa = a.form === '10-K' ? 1 : 0;
      const fb = b.form === '10-K' ? 1 : 0;
      if (fa !== fb) return fb - fa;
      if (a.end !== b.end) return a.end < b.end ? 1 : -1;
      return String(b.filed || '').localeCompare(String(a.filed || ''));
    });
  return annual[0] || null;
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

/** Normalise a raw `companyfacts` payload into the handful of numbers the UI shows. */
export function parseCompanyFacts(json, { symbol = '', cik = null, name = '' } = {}) {
  const gaap = json?.facts?.['us-gaap'] || {};
  const dei = json?.facts?.dei || {};

  const facts = {};
  for (const [key, concepts] of Object.entries(DURATION_CONCEPTS)) {
    const node = pick(gaap, concepts);
    facts[key] = node ? clean(pickDuration(node.units)) : null;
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
  };
}

/** Latest annual fundamentals for a US ticker. Throws when SEC has no data. */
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
    raw = await fetchJson(FACTS_URL(entry.cik), { timeoutMs: 15_000, headers: UA_HEADERS });
    factsCache.set(entry.cik, { at: Date.now(), data: raw });
  }
  const parsed = parseCompanyFacts(raw, { symbol: sym, cik: entry.cik, name: entry.name });
  const hasAny = Object.values(parsed.facts).some((f) => f && Number.isFinite(f.value));
  if (!hasAny) {
    const err = new Error(`SEC EDGAR has no annual facts for ${sym}`);
    err.status = 404;
    throw err;
  }
  return { ...parsed, source: 'SEC EDGAR (keyless)', live: true };
}

/** Drop cached fundamentals (used by POST /api/refresh). */
export function clearSecCache() {
  tickersCache = null;
  factsCache.clear();
}
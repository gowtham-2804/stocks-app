/**
 * Yahoo Finance server-side provider (keyless).
 * Only the v8 chart endpoint + v1 search endpoint are used: both work
 * anonymously. (The older v7 /quote endpoint now needs a cookie+crumb and
 * is deliberately not used.)
 */
import { fetchJson, CircuitBreaker } from './http.js';
import {
  buildYahooChartUrl,
  buildYahooSearchUrl,
  buildYahooNewsUrl,
  parseYahooChart,
  parseYahooSearch,
  parseYahooNews,
  YAHOO_HOSTS,
} from '../shared/yahoo.js';

export const yahooChartBreaker = new CircuitBreaker({ name: 'yahoo-chart', failThreshold: 3, cooldownMs: 60_000 });
export const yahooSearchBreaker = new CircuitBreaker({ name: 'yahoo-search', failThreshold: 3, cooldownMs: 60_000 });
export const yahooNewsBreaker = new CircuitBreaker({ name: 'yahoo-news', failThreshold: 3, cooldownMs: 60_000 });

/**
 * Fetch + parse one ticker's chart.
 * Returns the normalised quote object with `live: true, source: 'Yahoo Finance'`.
 * Throws when every Yahoo host fails.
 */
export async function yahooChart(symbol, { range = '1y', interval, timeoutMs = 6000 } = {}) {
  if (!(await yahooChartBreaker.probe())) {
    const err = new Error('Yahoo chart provider is cooling down (circuit open)');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  let lastErr;
  for (const host of YAHOO_HOSTS) {
    try {
      const url = buildYahooChartUrl(symbol, { range, interval, host });
      const json = await fetchJson(url, { timeoutMs });
      const parsed = parseYahooChart(json, symbol);
      yahooChartBreaker.success();
      return { ...parsed, live: true, source: 'Yahoo Finance' };
    } catch (err) {
      lastErr = err;
      yahooChartBreaker.failure(err);
      if (err.status === 404) break; // symbol not found — don't hammer the second host
    }
  }
  throw lastErr;
}

/** Yahoo symbol search (keyless). */
export async function yahooSearch(query, { quotesCount = 12, timeoutMs = 5000 } = {}) {
  if (!(await yahooSearchBreaker.probe())) {
    const err = new Error('Yahoo search provider is cooling down (circuit open)');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  let lastErr;
  for (const host of YAHOO_HOSTS) {
    try {
      const url = buildYahooSearchUrl(query, { quotesCount, host });
      const json = await fetchJson(url, { timeoutMs });
      const results = parseYahooSearch(json, quotesCount).map((r) => ({ ...r, live: true, source: 'Yahoo Finance' }));
      yahooSearchBreaker.success();
      return results;
    } catch (err) {
      lastErr = err;
      yahooSearchBreaker.failure(err);
    }
  }
  throw lastErr;
}
/** Keyless news headlines for a query/symbol (Yahoo search endpoint, newsCount > 0). */
export async function yahooNews(query, { newsCount = 8, timeoutMs = 5000 } = {}) {
  if (!(await yahooNewsBreaker.probe())) {
    const err = new Error('Yahoo news provider is cooling down (circuit open)');
    err.status = 503;
    err.cooldown = true;
    throw err;
  }
  let lastErr;
  for (const host of YAHOO_HOSTS) {
    try {
      const url = buildYahooNewsUrl(query, { newsCount, host });
      const json = await fetchJson(url, { timeoutMs });
      const items = parseYahooNews(json, newsCount);
      yahooNewsBreaker.success();
      return items;
    } catch (err) {
      lastErr = err;
      yahooNewsBreaker.failure(err);
    }
  }
  throw lastErr;
}

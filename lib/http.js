/**
 * Small HTTP helpers: timeout-wrapped JSON fetch, concurrency limiter,
 * and a circuit breaker so a dead network (offline sandbox) fails fast
 * and we fall back to demo data without waiting on timeouts.
 */
export async function fetchJson(url, { timeoutMs = 8000, headers = {}, method = 'GET' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        accept: 'application/json,text/plain,*/*',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        ...headers,
      },
      redirect: 'follow',
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${url.slice(0, 120)}`);
      err.status = res.status;
      err.body = text.slice(0, 200);
      throw err;
    }
    try {
      return JSON.parse(text);
    } catch {
      const err = new Error(`Invalid JSON from ${url.slice(0, 120)}`);
      err.status = 502;
      err.body = text.slice(0, 200);
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url, { timeoutMs = 8000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers, redirect: 'follow' });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${url.slice(0, 120)}`);
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Limit how many upstream requests run at once. */
export function createLimiter(concurrency = 6) {
  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= concurrency) return;
    const item = queue.shift();
    if (!item) return;
    active += 1;
    Promise.resolve()
      .then(item.fn)
      .then(item.resolve, item.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  };

  return function limit(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
  };
}

/**
 * Circuit breaker: after `failThreshold` consecutive upstream failures the
 * provider is skipped for `cooldownMs` (fail-fast), then a half-open probe
 * is allowed through.
 */
export class CircuitBreaker {
  constructor({ name = 'provider', failThreshold = 3, cooldownMs = 45_000 } = {}) {
    this.name = name;
    this.failThreshold = failThreshold;
    this.cooldownMs = cooldownMs;
    this.failures = 0;
    this.openUntil = 0;
    this.lastError = null;
    this.lastSuccessAt = null;
    this.lastCheckedAt = null;
  }

  isOpen() {
    return Date.now() < this.openUntil;
  }

  async probe() {
    this.lastCheckedAt = Date.now();
    if (this.isOpen()) return false;
    return true;
  }

  success() {
    this.failures = 0;
    this.openUntil = 0;
    this.lastSuccessAt = Date.now();
  }

  failure(err) {
    this.failures += 1;
    this.lastError = err?.message || String(err);
    if (this.failures >= this.failThreshold) {
      this.openUntil = Date.now() + this.cooldownMs;
    }
  }

  status() {
    return {
      name: this.name,
      state: this.isOpen() ? 'down' : this.failures > 0 ? 'degraded' : 'up',
      failures: this.failures,
      lastError: this.lastError,
      lastSuccessAt: this.lastSuccessAt,
      lastCheckedAt: this.lastCheckedAt,
    };
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
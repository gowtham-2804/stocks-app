/**
 * Tiny TTL cache with single-flight de-duplication.
 * Keeps upstream (keyless, rate-limited) API calls to a minimum.
 */
export class TTLCache {
  constructor({ ttl = 60_000, max = 600 } = {}) {
    this.ttl = ttl;
    this.max = max;
    this.store = new Map(); // key -> { value, expires }
    this.inflight = new Map(); // key -> Promise
    this.stats = { hits: 0, misses: 0, saved: 0 };
  }

  get(key) {
    const hit = this.store.get(key);
    if (!hit) {
      this.stats.misses += 1;
      return undefined;
    }
    if (Date.now() > hit.expires) {
      this.store.delete(key);
      this.stats.misses += 1;
      return undefined;
    }
    this.stats.hits += 1;
    return hit.value;
  }

  set(key, value, ttlOverride) {
    const ttl = ttlOverride ?? this.ttl;
    if (this.store.size >= this.max) {
      // evict the oldest entry (Map preserves insertion order)
      const oldest = this.store.keys().next().value;
      this.store.delete(oldest);
    }
    this.store.set(key, { value, expires: Date.now() + ttl });
    return value;
  }

  /**
   * Return the cached value, or call fn() once per key (concurrent callers
   * share a single upstream request).
   */
  async remember(key, fn, ttlOverride) {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const inflight = this.inflight.get(key);
    if (inflight) {
      this.stats.saved += 1;
      return inflight;
    }

    const promise = (async () => {
      try {
        const value = await fn();
        this.set(key, value, ttlOverride);
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    return promise;
  }

  /** Delete one key (used by the manual refresh endpoint). */
  invalidate(key) {
    this.store.delete(key);
  }

  /** Clear everything. */
  clear() {
    this.store.clear();
    this.inflight.clear();
  }

  size() {
    return this.store.size;
  }
}

/** Tiny in-memory rate limiter (per IP, sliding window). */
export class RateLimiter {
  constructor({ windowMs = 60_000, max = 240 } = {}) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map();
  }

  allow(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || now - entry.start > this.windowMs) {
      this.hits.set(key, { start: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.max;
  }

  prune() {
    const now = Date.now();
    for (const [key, entry] of this.hits) {
      if (now - entry.start > this.windowMs * 2) this.hits.delete(key);
    }
  }
}
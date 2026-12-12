/**
 * Fixed-window rate limiter with per-scope buckets and Retry-After output.
 * In-process only: documented as such (a multi-instance deployment needs a
 * shared store — that is M3+).
 */
export class RateLimiter {
  constructor({ now = () => Date.now() } = {}) {
    this.buckets = new Map();
    this.now = now;
  }

  /** @returns {{ok:boolean, remaining:number, retryAfterSec:number}} */
  hit(key, limit, windowMs = 60000) {
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b || t >= b.resetAt) { b = { count: 0, resetAt: t + windowMs }; this.buckets.set(key, b); }
    b.count++;
    if (b.count > limit) {
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - t) / 1000)) };
    }
    return { ok: true, remaining: limit - b.count, retryAfterSec: 0 };
  }

  reset(key) { this.buckets.delete(key); }
  size() { return this.buckets.size; }

  /** Drop expired buckets so the map cannot grow without bound. */
  sweep() {
    const t = this.now();
    for (const [k, b] of this.buckets) if (t >= b.resetAt) this.buckets.delete(k);
  }
}

export default RateLimiter;

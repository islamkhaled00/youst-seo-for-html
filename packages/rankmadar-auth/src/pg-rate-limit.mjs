/**
 * PostgreSQL-backed rate limiter (WP-B distributed security).
 *
 * One atomic statement per hit, so two server processes sharing the database
 * count against the same window. Expired windows are cleaned opportunistically.
 */
export class PgRateLimiter {
  constructor({ pool, limit = 600, windowMs = 60000, cleanupEvery = 200 }) {
    this.pool = pool;
    this.limit = limit;
    this.windowMs = windowMs;
    this.cleanupEvery = cleanupEvery;
    this.hits = 0;
  }

  static async open({ connectionString, limit, windowMs }) {
    const pg = await import('pg');
    const Pool = pg.Pool || pg.default.Pool;
    const pool = new Pool({ connectionString, max: 4 });
    // idle client errors must not become uncaught exceptions (see SqlIdentityRepository)
    pool.on('error', (e) => console.warn('[pg] idle rate-limit connection error:', e.code || e.message));
    return new PgRateLimiter({ pool, limit, windowMs });
  }

  async hit(bucket, limit = this.limit) {
    const windowKey = String(Math.floor(Date.now() / this.windowMs));
    const expires = new Date((Number(windowKey) + 2) * this.windowMs).toISOString();
    const r = await this.pool.query(
      `INSERT INTO rate_limits (bucket, window_key, count, expires_at)
       VALUES ($1, $2, 1, $3)
       ON CONFLICT (bucket, window_key) DO UPDATE SET count = rate_limits.count + 1
       RETURNING count, expires_at`,
      [bucket, windowKey, expires]);
    const count = Number(r.rows[0].count);
    if (++this.hits % this.cleanupEvery === 0) {
      await this.pool.query('DELETE FROM rate_limits WHERE expires_at < now()').catch(() => {});
    }
    const resetAt = new Date(r.rows[0].expires_at).getTime();
    return {
      ok: count <= limit,
      count,
      remaining: Math.max(0, limit - count),
      retryAfterSec: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
    };
  }

  async reset(bucket) {
    await this.pool.query('DELETE FROM rate_limits WHERE bucket = $1', [bucket]);
  }

  async close() { await this.pool.end(); }
}

export default PgRateLimiter;

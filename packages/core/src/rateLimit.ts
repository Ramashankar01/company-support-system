/**
 * Token-bucket limiter keyed by an arbitrary string (user id, API key id). In-memory and per process: enough for one node;
 * behind several nodes put the counters in a shared store (the CacheAdapter seam) or rely on the proxy for coarse limits.
 */
export class TokenBucketLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private capacity: number, private refillPerSecond: number, private maxKeys = 50_000) {}

  consume(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.evict(now);
      b = { tokens: this.capacity, at: now };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.refillPerSecond);
    b.at = now;
    if (b.tokens >= 1) { b.tokens -= 1; return { allowed: true, retryAfterSeconds: 0, remaining: Math.floor(b.tokens) }; }
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((1 - b.tokens) / this.refillPerSecond)), remaining: 0 };
  }

  /** Drops idle buckets so a flood of unique keys cannot grow memory without bound. */
  private evict(now: number) {
    for (const [k, b] of this.buckets) if (now - b.at > 60_000) this.buckets.delete(k);
    if (this.buckets.size >= this.maxKeys) this.buckets.clear();
  }
  get size() { return this.buckets.size; }
}

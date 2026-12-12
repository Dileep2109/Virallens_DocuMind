import type { RateLimitPolicy, RateLimitResult, RateLimiter } from "./rate-limiter.js";

type Bucket = {
  timestamps: number[];
};

/**
 * Single-process sliding window. A later shared store can implement RateLimiter
 * without changing route code. This store is empty after a restart and is not
 * shared by multiple API instances. The first deployment runs one API instance.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  async consume(key: string, policy: RateLimitPolicy): Promise<RateLimitResult> {
    const now = Date.now();
    const bucketKey = `${policy.windowMs}:${policy.limit}:${key}`;
    const bucket = this.buckets.get(bucketKey) ?? { timestamps: [] };
    const windowStart = now - policy.windowMs;
    const recent = bucket.timestamps.filter((timestamp) => timestamp > windowStart);

    if (recent.length >= policy.limit) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + policy.windowMs - now) / 1000));
      bucket.timestamps = recent;
      this.buckets.set(bucketKey, bucket);
      return { allowed: false, retryAfterSeconds };
    }

    recent.push(now);
    bucket.timestamps = recent;
    this.buckets.set(bucketKey, bucket);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

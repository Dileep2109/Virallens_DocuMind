export type RateLimitPolicy = {
  limit: number;
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

export interface RateLimiter {
  consume(key: string, policy: RateLimitPolicy): Promise<RateLimitResult>;
}

export const REGISTER_POLICY: RateLimitPolicy = {
  limit: 5,
  windowMs: 60 * 60 * 1000,
};

export const LOGIN_POLICY: RateLimitPolicy = {
  limit: 10,
  windowMs: 15 * 60 * 1000,
};

export const UPLOAD_POLICY: RateLimitPolicy = {
  limit: 30,
  windowMs: 60 * 60 * 1000,
};

// Per signed-in user. The in-memory limiter is not shared across API instances.
export const CHAT_POLICY: RateLimitPolicy = {
  limit: 30,
  windowMs: 15 * 60 * 1000,
};

export const RETRIEVAL_POLICY: RateLimitPolicy = {
  limit: 60,
  windowMs: 15 * 60 * 1000,
};

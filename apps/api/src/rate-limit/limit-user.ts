import type { NextFunction, Request, Response } from "express";
import { requestUser } from "../auth/request-user.js";
import { HttpError } from "../http/http-error.js";
import type { RateLimitPolicy, RateLimiter } from "./rate-limiter.js";

export function limitAuthenticatedUser(rateLimiter: RateLimiter, bucket: string, policy: RateLimitPolicy, message: string) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requestUser(req);
      const result = await rateLimiter.consume(`${bucket}:user:${user.id}`, policy);
      if (!result.allowed) {
        throw new HttpError(429, message, "rate_limited", result.retryAfterSeconds);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

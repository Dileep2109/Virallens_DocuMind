import { authCredentialsSchema, authUserResponseSchema } from "@virallens/shared";
import type { Response } from "express";
import { Router } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { writeSessionCookie, clearSessionCookie, readSessionToken } from "../auth/cookies.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { clientAddress, requestUser } from "../auth/request-user.js";
import { closeSession, cookieMaxAgeSeconds, openSession } from "../auth/session.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";
import { requireAllowedOrigin } from "../middleware/require-allowed-origin.js";
import { requireSession } from "../middleware/require-session.js";
import { LOGIN_POLICY, REGISTER_POLICY, type RateLimiter } from "../rate-limit/rate-limiter.js";

const invalidCredentials = () => new HttpError(401, "Invalid email or password.", "invalid_credentials");

function rejectIfLimited(result: { allowed: boolean; retryAfterSeconds: number }): void {
  if (!result.allowed) {
    throw new HttpError(429, "Too many attempts. Try again later.", "rate_limited", result.retryAfterSeconds);
  }
}

function publicUserBody(user: { id: string; email: string; createdAt: Date }) {
  return authUserResponseSchema.parse({
    user: {
      id: user.id,
      email: user.email,
      createdAt: user.createdAt.toISOString(),
    },
  });
}

async function sendSession(res: Response, userId: string, user: { id: string; email: string; createdAt: Date }) {
  const opened = await openSession(userId);
  writeSessionCookie(res, opened.token, cookieMaxAgeSeconds(opened.session, new Date()));
  return publicUserBody(user);
}

export function createAuthRouter(rateLimiter: RateLimiter): Router {
  const router = Router();

  router.post("/auth/register", requireAllowedOrigin, async (req, res, next) => {
    try {
      rejectIfLimited(await rateLimiter.consume(`register:ip:${clientAddress(req)}`, REGISTER_POLICY));
      const parsed = authCredentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }

      const passwordHash = await hashPassword(parsed.data.password);
      try {
        const user = await getPrismaClient().user.create({
          data: {
            email: parsed.data.email,
            passwordHash,
          },
        });
        const body = await sendSession(res, user.id, user);
        res.status(201).json(body);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new HttpError(409, "An account with that email already exists.", "email_taken");
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/login", requireAllowedOrigin, async (req, res, next) => {
    try {
      rejectIfLimited(await rateLimiter.consume(`login:ip:${clientAddress(req)}`, LOGIN_POLICY));
      const parsed = authCredentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }

      rejectIfLimited(
        await rateLimiter.consume(`login:email:${parsed.data.email}`, LOGIN_POLICY),
      );
      const user = await getPrismaClient().user.findUnique({
        where: { email: parsed.data.email },
      });
      const passwordMatches = await verifyPassword(user?.passwordHash, parsed.data.password);
      if (!user || !passwordMatches) {
        throw invalidCredentials();
      }

      const body = await sendSession(res, user.id, user);
      res.status(200).json(body);
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/logout", requireAllowedOrigin, async (req, res, next) => {
    try {
      const token = readSessionToken(req);
      if (token) {
        await closeSession(token);
      }
      clearSessionCookie(res);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  router.get("/auth/me", requireSession, (req, res, next) => {
    try {
      const user = requestUser(req);
      res.status(200).json(publicUserBody(user));
    } catch (error) {
      next(error);
    }
  });

  return router;
}

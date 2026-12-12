import type { NextFunction, Request, Response } from "express";
import { clearSessionCookie, readSessionToken, writeSessionCookie } from "../auth/cookies.js";
import { cookieMaxAgeSeconds, resolveSession, toPublicSessionUser } from "../auth/session.js";
import { HttpError } from "../http/http-error.js";

export async function requireSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = readSessionToken(req);
    if (!token) {
      next(new HttpError(401, "Authentication is required.", "unauthenticated"));
      return;
    }

    const resolved = await resolveSession(token);
    if (!resolved) {
      clearSessionCookie(res);
      next(new HttpError(401, "Authentication is required.", "unauthenticated"));
      return;
    }

    if (resolved.refreshed) {
      writeSessionCookie(res, token, cookieMaxAgeSeconds(resolved.session, new Date()));
    }

    req.authUser = toPublicSessionUser(resolved.session.user);
    next();
  } catch (error) {
    next(error);
  }
}

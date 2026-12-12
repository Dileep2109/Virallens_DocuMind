import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { HttpError } from "../http/http-error.js";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function requireAllowedOrigin(req: Request, _res: Response, next: NextFunction): void {
  if (!unsafeMethods.has(req.method.toUpperCase())) {
    next();
    return;
  }

  if (req.header("origin") !== env.WEB_ORIGIN) {
    next(new HttpError(403, "Cross-origin request was rejected.", "invalid_origin"));
    return;
  }

  next();
}

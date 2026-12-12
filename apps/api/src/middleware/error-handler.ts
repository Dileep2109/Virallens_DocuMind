import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../http/http-error.js";
import { diagnosticLog } from "../logging/sanitize.js";

type ErrorBody = {
  error: {
    message: string;
  };
};

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  const statusCode = error instanceof HttpError ? error.statusCode : 500;
  const message = error instanceof HttpError ? error.message : "Internal server error.";

  if (error instanceof HttpError && error.retryAfterSeconds !== undefined) {
    res.setHeader("Retry-After", String(error.retryAfterSeconds));
  }

  if (statusCode >= 500) {
    console.error(diagnosticLog(error, req));
  }

  const body: ErrorBody = {
    error: {
      message,
    },
  };

  res.status(statusCode).json(body);
}

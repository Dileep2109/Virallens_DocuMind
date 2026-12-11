import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";

type ErrorBody = {
  error: {
    message: string;
  };
};

function readStatusCode(error: unknown): number {
  if (typeof error !== "object" || error === null) {
    return 500;
  }

  const candidate =
    "statusCode" in error && typeof error.statusCode === "number"
      ? error.statusCode
      : "status" in error && typeof error.status === "number"
        ? error.status
        : 500;

  if (!Number.isInteger(candidate) || candidate < 400 || candidate > 599) {
    return 500;
  }

  return candidate;
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const statusCode = readStatusCode(error);
  const message = error instanceof Error ? error.message : "Internal server error";

  if (statusCode >= 500) {
    console.error(error);
  }

  const body: ErrorBody = {
    error: {
      message: statusCode >= 500 && env.NODE_ENV === "production" ? "Internal server error" : message,
    },
  };

  res.status(statusCode).json(body);
}

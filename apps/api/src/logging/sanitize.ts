import type { Request } from "express";
import { HttpError } from "../http/http-error.js";

const connectionStringPattern = /postgres(?:ql)?:\/\/\S+/gi;
const assignmentPattern =
  /(cookie|set-cookie|authorization|password|token|secret|aws_secret_access_key|aws_access_key_id)\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/gi;
const signedParameterPattern = /X-Amz-[A-Za-z0-9-]+=[^&\s]+/g;
const accessKeyPattern = /\bAKIA[0-9A-Z]{16}\b/g;
const bearerPattern = /Bearer\s+\S+/gi;
const openAiKeyPattern = /\bsk-[A-Za-z0-9_-]{8,}\b/g;
const geminiKeyPattern = /\bAIza[0-9A-Za-z_-]{10,}\b/g;

export function sanitizeLogText(value: string): string {
  return value
    .replace(connectionStringPattern, "[redacted-connection-string]")
    .replace(assignmentPattern, "$1=[redacted]")
    .replace(signedParameterPattern, "X-Amz-Param=[redacted]")
    .replace(accessKeyPattern, "[redacted-access-key]")
    .replace(bearerPattern, "Bearer [redacted]")
    .replace(openAiKeyPattern, "[redacted-api-key]")
    .replace(geminiKeyPattern, "[redacted-api-key]");
}

export function diagnosticLog(error: unknown, req: Request): string {
  const name = error instanceof Error ? error.name : "Error";
  const code = error instanceof HttpError ? error.code : "internal_error";
  const message = error instanceof Error ? sanitizeLogText(error.message) : "Unknown error";
  return `${req.method} ${req.path} ${code} ${name}: ${message}`;
}

import type { Request } from "express";
import { HttpError } from "../http/http-error.js";
import type { PublicSessionUser } from "./session.js";

export function requestUser(req: Request): PublicSessionUser {
  const user = req.authUser;
  if (!user) {
    throw new HttpError(401, "Authentication is required.", "unauthenticated");
  }
  return user;
}

export function clientAddress(req: Request): string {
  const address = req.ip || req.socket.remoteAddress;
  return address && address.length > 0 ? address : "unknown";
}

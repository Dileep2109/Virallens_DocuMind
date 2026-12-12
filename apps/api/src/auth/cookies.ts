import { parseCookie, stringifySetCookie } from "cookie";
import type { Request, Response } from "express";

export const SESSION_COOKIE_NAME = "documind.session";

export function readSessionToken(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) {
    return undefined;
  }

  const value = parseCookie(header)[SESSION_COOKIE_NAME];
  return value && value.length > 0 ? value : undefined;
}

export function writeSessionCookie(res: Response, token: string, maxAgeSeconds: number): void {
  res.append(
    "Set-Cookie",
    stringifySetCookie({
      name: SESSION_COOKIE_NAME,
      value: token,
      maxAge: maxAgeSeconds,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    }),
  );
}

export function clearSessionCookie(res: Response): void {
  res.append(
    "Set-Cookie",
    stringifySetCookie({
      name: SESSION_COOKIE_NAME,
      value: "",
      maxAge: 0,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    }),
  );
}

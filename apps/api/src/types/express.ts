import type { PublicSessionUser } from "../auth/session.js";

declare global {
  // Express publishes Request through this namespace.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: PublicSessionUser;
    }
  }
}

export {};

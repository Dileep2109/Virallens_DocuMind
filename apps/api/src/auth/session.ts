import { createHash, randomBytes } from "node:crypto";
import type { Session, User } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const IDLE_LIFETIME_MS = 14 * DAY_MS;
export const ABSOLUTE_LIFETIME_MS = 30 * DAY_MS;
export const IDLE_EXTENSION_THRESHOLD_MS = 7 * DAY_MS;

export type SessionWithUser = Session & { user: User };

export type PublicSessionUser = {
  id: string;
  email: string;
  createdAt: Date;
};

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function cookieMaxAgeSeconds(session: Pick<Session, "idleExpiresAt" | "absoluteExpiresAt">, now: Date): number {
  const deadline = Math.min(session.idleExpiresAt.getTime(), session.absoluteExpiresAt.getTime());
  return Math.max(0, Math.floor((deadline - now.getTime()) / 1000));
}

export function toPublicSessionUser(user: Pick<User, "id" | "email" | "createdAt">): PublicSessionUser {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt,
  };
}

export async function openSession(userId: string, now = new Date()): Promise<{ token: string; session: Session }> {
  const token = createSessionToken();
  const session = await getPrismaClient().session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      lastSeenAt: now,
      idleExpiresAt: new Date(now.getTime() + IDLE_LIFETIME_MS),
      absoluteExpiresAt: new Date(now.getTime() + ABSOLUTE_LIFETIME_MS),
    },
  });

  return { token, session };
}

export async function closeSession(token: string): Promise<void> {
  await getPrismaClient().session.deleteMany({
    where: { tokenHash: hashSessionToken(token) },
  });
}

export async function resolveSession(
  token: string,
  now = new Date(),
): Promise<{ session: SessionWithUser; refreshed: boolean } | null> {
  const prisma = getPrismaClient();
  const existing = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: true },
  });

  if (!existing) {
    return null;
  }

  const idleExpired = existing.idleExpiresAt.getTime() <= now.getTime();
  const absoluteExpired = existing.absoluteExpiresAt.getTime() <= now.getTime();
  if (idleExpired || absoluteExpired) {
    await prisma.session.deleteMany({ where: { id: existing.id } });
    return null;
  }

  const remainingIdle = existing.idleExpiresAt.getTime() - now.getTime();
  const alreadyCapped = existing.idleExpiresAt.getTime() >= existing.absoluteExpiresAt.getTime();
  if (remainingIdle >= IDLE_EXTENSION_THRESHOLD_MS || alreadyCapped) {
    return { session: existing, refreshed: false };
  }

  const nextIdle = new Date(Math.min(now.getTime() + IDLE_LIFETIME_MS, existing.absoluteExpiresAt.getTime()));
  const session = await prisma.session.update({
    where: { id: existing.id },
    data: {
      lastSeenAt: now,
      idleExpiresAt: nextIdle,
    },
    include: { user: true },
  });

  return { session, refreshed: true };
}

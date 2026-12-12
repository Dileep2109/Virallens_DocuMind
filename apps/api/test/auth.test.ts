import { parseSetCookie } from "cookie";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.js";
import { ABSOLUTE_LIFETIME_MS, IDLE_LIFETIME_MS } from "../src/auth/session.js";
import type { AppOptions } from "../src/app.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { RateLimiter } from "../src/rate-limit/rate-limiter.js";

const origin = "http://localhost:3000";
const password = "correct-horse-1";

let app: Express;
let createApp: (options?: AppOptions) => Express;
let MemoryRateLimiter: new () => RateLimiter;
let getPrismaClient: () => PrismaClient;

function emailAddress(): string {
  return `vitest-${randomUUID()}@example.com`;
}

function cookiePair(setCookie: string): string {
  return setCookie.split(";")[0] ?? "";
}

function expectSecureSessionCookie(setCookie: string | string[] | undefined): string {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const header = headers.find((value) => value.startsWith(`${SESSION_COOKIE_NAME}=`));
  expect(header).toBeDefined();
  const parsed = parseSetCookie(header ?? "");
  expect(parsed.httpOnly).toBe(true);
  expect(parsed.secure).toBe(true);
  expect(parsed.sameSite).toBe("lax");
  expect(parsed.path).toBe("/");
  expect(parsed.domain).toBeUndefined();
  expect(header).not.toContain("Domain=");
  return header ?? "";
}

beforeAll(async () => {
  const appModule = await import("../src/app.js");
  const limiterModule = await import("../src/rate-limit/memory-rate-limiter.js");
  const dbModule = await import("../src/db/client.js");
  createApp = appModule.createApp;
  MemoryRateLimiter = limiterModule.MemoryRateLimiter;
  getPrismaClient = dbModule.getPrismaClient;
});

beforeEach(() => {
  app = createApp({ rateLimiter: new MemoryRateLimiter() });
});

afterAll(async () => {
  await getPrismaClient().user.deleteMany({
    where: { email: { startsWith: "vitest-" } },
  });
});

describe("authentication", () => {
  it("registers, returns a secure cookie, and reads the session", async () => {
    const email = emailAddress();
    const response = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(email);
    expect(response.body.passwordHash).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain("passwordHash");
    const header = expectSecureSessionCookie(response.headers["set-cookie"]);

    const me = await request(app).get("/api/auth/me").set("Cookie", cookiePair(header));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
  });

  it("rejects a duplicate registration", async () => {
    const email = emailAddress();
    const first = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email: email.toUpperCase(), password });
    expect(second.status).toBe(409);
  });

  it("uses the same message for an unknown email and a wrong password", async () => {
    const email = emailAddress();
    await request(app).post("/api/auth/register").set("Origin", origin).send({ email, password });

    const unknown = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({ email: emailAddress(), password });
    const wrong = await request(app)
      .post("/api/auth/login")
      .set("Origin", origin)
      .send({ email, password: "not-the-right-password" });

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(JSON.stringify(unknown.body)).not.toContain(password);
  });

  it("logs out and rejects the old cookie", async () => {
    const email = emailAddress();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    const header = expectSecureSessionCookie(registered.headers["set-cookie"]);
    const cookie = cookiePair(header);

    const logout = await request(app)
      .post("/api/auth/logout")
      .set("Origin", origin)
      .set("Cookie", cookie);
    expect(logout.status).toBe(204);

    const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
  });

  it("rejects a missing session", async () => {
    const response = await request(app).get("/api/auth/me");
    expect(response.status).toBe(401);
  });

  it("rejects an idle-expired session even when the absolute deadline remains", async () => {
    const email = emailAddress();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    const header = expectSecureSessionCookie(registered.headers["set-cookie"]);
    const userId = registered.body.user.id as string;
    const session = await getPrismaClient().session.findFirst({ where: { userId } });
    expect(session).not.toBeNull();

    await getPrismaClient().session.update({
      where: { id: session?.id ?? "" },
      data: {
        idleExpiresAt: new Date(Date.now() - 1_000),
        absoluteExpiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
      },
    });

    const me = await request(app).get("/api/auth/me").set("Cookie", cookiePair(header));
    expect(me.status).toBe(401);
    const remaining = await getPrismaClient().session.findFirst({ where: { userId } });
    expect(remaining).toBeNull();
  });

  it("rejects an absolutely expired session and does not extend it", async () => {
    const email = emailAddress();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    const header = expectSecureSessionCookie(registered.headers["set-cookie"]);
    const userId = registered.body.user.id as string;
    const session = await getPrismaClient().session.findFirst({ where: { userId } });
    const absoluteExpiresAt = new Date(Date.now() - 1_000);

    await getPrismaClient().session.update({
      where: { id: session?.id ?? "" },
      data: {
        idleExpiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        absoluteExpiresAt,
      },
    });

    const me = await request(app).get("/api/auth/me").set("Cookie", cookiePair(header));
    expect(me.status).toBe(401);
    const remaining = await getPrismaClient().session.findFirst({ where: { userId } });
    expect(remaining).toBeNull();
  });

  it("extends idle expiration without passing the absolute deadline", async () => {
    const email = emailAddress();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    const header = expectSecureSessionCookie(registered.headers["set-cookie"]);
    const userId = registered.body.user.id as string;
    const session = await getPrismaClient().session.findFirst({ where: { userId } });
    const absoluteExpiresAt = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    const idleExpiresAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);

    await getPrismaClient().session.update({
      where: { id: session?.id ?? "" },
      data: { idleExpiresAt, absoluteExpiresAt },
    });

    const me = await request(app).get("/api/auth/me").set("Cookie", cookiePair(header));
    expect(me.status).toBe(200);
    const updated = await getPrismaClient().session.findFirst({ where: { userId } });
    expect(updated).not.toBeNull();
    expect(updated?.absoluteExpiresAt.getTime()).toBe(absoluteExpiresAt.getTime());
    expect(updated?.idleExpiresAt.getTime()).toBeGreaterThan(idleExpiresAt.getTime());
    expect(updated?.idleExpiresAt.getTime()).toBeLessThanOrEqual(absoluteExpiresAt.getTime());
    expect((updated?.idleExpiresAt.getTime() ?? 0) - Date.now()).toBeLessThanOrEqual(IDLE_LIFETIME_MS);
    expect(absoluteExpiresAt.getTime() - Date.now()).toBeLessThan(ABSOLUTE_LIFETIME_MS);
  });

  it("leaves a session unchanged when idle time is still above the extension threshold", async () => {
    const email = emailAddress();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email, password });
    const header = expectSecureSessionCookie(registered.headers["set-cookie"]);
    const userId = registered.body.user.id as string;
    const session = await getPrismaClient().session.findFirst({ where: { userId } });
    const absoluteExpiresAt = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    const idleExpiresAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);

    await getPrismaClient().session.update({
      where: { id: session?.id ?? "" },
      data: { idleExpiresAt, absoluteExpiresAt },
    });

    const me = await request(app).get("/api/auth/me").set("Cookie", cookiePair(header));
    expect(me.status).toBe(200);
    const updated = await getPrismaClient().session.findFirst({ where: { userId } });
    expect(updated?.idleExpiresAt.getTime()).toBe(idleExpiresAt.getTime());
    expect(updated?.absoluteExpiresAt.getTime()).toBe(absoluteExpiresAt.getTime());
  });

  it("rejects state-changing requests without an allowed origin", async () => {
    const email = emailAddress();
    const missing = await request(app).post("/api/auth/login").send({ email, password });
    const foreign = await request(app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example")
      .send({ email, password });

    expect(missing.status).toBe(403);
    expect(foreign.status).toBe(403);
    const sessions = await getPrismaClient().session.findFirst({
      where: { userId: "missing-user" },
    });
    expect(sessions).toBeNull();
  });

  it("does not reveal another user's document", async () => {
    const ownerEmail = emailAddress();
    const otherEmail = emailAddress();
    const owner = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email: ownerEmail, password });
    const other = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email: otherEmail, password });
    const secretTitle = `secret-${randomUUID()}`;
    const document = await getPrismaClient().document.create({
      data: {
        userId: owner.body.user.id as string,
        title: secretTitle,
        originalFilename: "secret.txt",
        mimeType: "text/plain",
        fileSize: 12,
      },
    });

    const response = await request(app)
      .get(`/api/documents/${document.id}`)
      .set("Cookie", cookiePair(expectSecureSessionCookie(other.headers["set-cookie"])));

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain(secretTitle);
  });

  it("rate limits repeated logins", async () => {
    const limitedApp = createApp({ rateLimiter: new MemoryRateLimiter() });
    const email = emailAddress();
    let lastStatus = 0;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await request(limitedApp)
        .post("/api/auth/login")
        .set("Origin", origin)
        .send({ email, password: "not-the-right-password" });
      lastStatus = response.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("does not log passwords, cookies, tokens, or connection strings", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const leakingLimiter = {
      async consume(): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
        throw new Error(
          "postgres://user:secret-password@example.internal/db cookie=session-token password=hunter2 token=raw-token",
        );
      },
    };
    const leakingApp = createApp({ rateLimiter: leakingLimiter });
    const response = await request(leakingApp)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email: emailAddress(), password });

    expect(response.status).toBe(500);
    expect(response.body.error.message).toBe("Internal server error.");
    const logged = errorSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
    expect(logged).not.toContain("postgres://");
    expect(logged).not.toContain("secret-password");
    expect(logged).not.toContain("session-token");
    expect(logged).not.toContain("hunter2");
    expect(logged).not.toContain("raw-token");
    expect(logged).not.toContain(password);
    errorSpy.mockRestore();
  });
});

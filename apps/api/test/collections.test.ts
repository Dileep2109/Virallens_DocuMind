import { randomBytes, randomUUID } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.js";
import type { AppOptions } from "../src/app.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { RateLimiter } from "../src/rate-limit/rate-limiter.js";
import { MemoryObjectStorage } from "../src/storage/memory-object-storage.js";

const origin = "http://localhost:3000";
const password = "correct-horse-1";

let app: Express;
let createApp: (options?: AppOptions) => Express;
let MemoryRateLimiter: new () => RateLimiter;
let getPrismaClient: () => PrismaClient;
const createdUserIds: string[] = [];

function cookiePair(setCookie: string | string[] | undefined): string {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const header = headers.find((value) => value.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!header) {
    throw new Error("Missing session cookie");
  }
  return header.split(";")[0] ?? "";
}

async function register(): Promise<{ cookie: string; userId: string }> {
  const response = await request(app)
    .post("/api/auth/register")
    .set("Origin", origin)
    .send({ email: `vitest-${randomUUID()}@example.com`, password });
  expect(response.status).toBe(201);
  createdUserIds.push(response.body.user.id as string);
  return { cookie: cookiePair(response.headers["set-cookie"]), userId: response.body.user.id as string };
}

async function seedDocument(userId: string, title: string): Promise<string> {
  const id = randomBytes(16).toString("hex");
  await getPrismaClient().document.create({
    data: {
      id,
      userId,
      title,
      originalFilename: `${title}.pdf`,
      mimeType: "application/pdf",
      fileSize: 20,
    },
  });
  return id;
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
  app = createApp({ rateLimiter: new MemoryRateLimiter(), objectStorage: new MemoryObjectStorage() });
});

afterEach(async () => {
  if (createdUserIds.length === 0) {
    return;
  }
  await getPrismaClient().user.deleteMany({ where: { id: { in: createdUserIds.splice(0) } } });
});

afterAll(async () => {
  await getPrismaClient().user.deleteMany({ where: { email: { startsWith: "vitest-" } } });
});

describe("collections", () => {
  it("creates, renames, lists, and rejects another owner's collection", async () => {
    const owner = await register();
    const other = await register();
    const created = await request(app)
      .post("/api/collections")
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ name: "Policies" });
    expect(created.status).toBe(201);
    expect(created.body.collection.name).toBe("Policies");
    expect(created.body.collection.documentCount).toBe(0);
    expect(created.body.collection.userId).toBeUndefined();

    const renamed = await request(app)
      .patch(`/api/collections/${created.body.collection.id}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ name: "Contracts" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.collection.name).toBe("Contracts");

    const listed = await request(app).get("/api/collections").set("Cookie", owner.cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.collections).toHaveLength(1);

    const hidden = await request(app)
      .get(`/api/collections/${created.body.collection.id}`)
      .set("Cookie", other.cookie);
    expect(hidden.status).toBe(404);
    expect(JSON.stringify(hidden.body)).not.toContain("Contracts");

    const blockedRename = await request(app)
      .patch(`/api/collections/${created.body.collection.id}`)
      .set("Origin", origin)
      .set("Cookie", other.cookie)
      .send({ name: "Stolen" });
    expect(blockedRename.status).toBe(404);
  });

  it("allows several memberships, rejects duplicates, and keeps documents when memberships or collections go away", async () => {
    const owner = await register();
    const other = await register();
    const first = await seedDocument(owner.userId, "Alpha");
    const second = await seedDocument(owner.userId, "Beta");
    const foreign = await seedDocument(other.userId, "Foreign");
    const firstCollection = await request(app)
      .post("/api/collections")
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ name: "Primary" });
    const secondCollection = await request(app)
      .post("/api/collections")
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ name: "Secondary" });
    const collectionId = firstCollection.body.collection.id as string;
    const otherCollectionId = secondCollection.body.collection.id as string;

    const added = await request(app)
      .post(`/api/collections/${collectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ documentId: first });
    expect(added.status).toBe(201);
    expect(added.body.document.id).toBe(first);

    const also = await request(app)
      .post(`/api/collections/${otherCollectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ documentId: first });
    expect(also.status).toBe(201);

    await request(app)
      .post(`/api/collections/${collectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ documentId: second });

    const duplicate = await request(app)
      .post(`/api/collections/${collectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ documentId: first });
    expect(duplicate.status).toBe(409);

    const crossDocument = await request(app)
      .post(`/api/collections/${collectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .send({ documentId: foreign });
    expect(crossDocument.status).toBe(404);

    const crossCollection = await request(app)
      .post(`/api/collections/${collectionId}/documents`)
      .set("Origin", origin)
      .set("Cookie", other.cookie)
      .send({ documentId: foreign });
    expect(crossCollection.status).toBe(404);

    const detail = await request(app).get(`/api/collections/${collectionId}`).set("Cookie", owner.cookie);
    expect(detail.body.collection.documents.map((document: { id: string }) => document.id).sort()).toEqual(
      [first, second].sort(),
    );
    expect(JSON.stringify(detail.body)).not.toContain("storageKey");

    const removed = await request(app)
      .delete(`/api/collections/${collectionId}/documents/${first}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(removed.status).toBe(204);
    expect(await getPrismaClient().document.findUnique({ where: { id: first } })).not.toBeNull();
    expect(await getPrismaClient().collectionDocument.count({ where: { collectionId: otherCollectionId, documentId: first } })).toBe(1);

    const deleted = await request(app)
      .delete(`/api/collections/${otherCollectionId}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(deleted.status).toBe(204);
    expect(await getPrismaClient().document.findUnique({ where: { id: first } })).not.toBeNull();
    expect(await getPrismaClient().document.findUnique({ where: { id: second } })).not.toBeNull();
    expect(await getPrismaClient().collection.findUnique({ where: { id: collectionId } })).not.toBeNull();
  });
});

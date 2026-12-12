import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
let storage: MemoryObjectStorage;

function pdfBytes(body = "Quarterly report"): Buffer {
  return Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`);
}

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
  return {
    cookie: cookiePair(response.headers["set-cookie"]),
    userId: response.body.user.id as string,
  };
}

function readBody(res: IncomingMessage, callback: (error: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (error: Error) => callback(error, Buffer.alloc(0)));
}

function sendPdf(path: string, cookie: string, file: Buffer, filename: string, title?: string) {
  const upload = request(app).post(path).set("Origin", origin).set("Cookie", cookie);
  if (title) {
    upload.field("title", title);
  }
  return upload.attach("file", file, { filename, contentType: "application/pdf" });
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
  storage = new MemoryObjectStorage();
  app = createApp({ rateLimiter: new MemoryRateLimiter(), objectStorage: storage });
});

afterAll(async () => {
  await getPrismaClient().user.deleteMany({
    where: { email: { startsWith: "vitest-" } },
  });
});

describe("documents", () => {
  it("uploads a PDF, lists it, and returns version metadata without storage keys", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes("first"), "..\\..\\secret.pdf", "Board minutes");

    expect(created.status).toBe(201);
    expect(created.body.document.title).toBe("Board minutes");
    expect(created.body.document.originalFilename).toBe("secret.pdf");
    expect(created.body.document.status).toBe("READY");
    expect(created.body.document.activeVersionNumber).toBe(1);
    expect(created.body.document.storageKey).toBeUndefined();
    expect(created.body.document.versions).toHaveLength(1);
    expect(created.body.document.versions[0].status).toBe("READY");
    expect(created.body.document.versions[0].isActive).toBe(true);
    expect(created.body.document.versions[0].storageKey).toBeUndefined();
    expect(created.body.document.versions[0].fileHash).toBeUndefined();
    expect(JSON.stringify(created.body)).not.toContain("documents/");

    expect([...storage.objects.keys()]).toEqual([
      expect.stringMatching(/^documents\/[0-9a-f]{32}\/[0-9a-f]{32}\.pdf$/),
    ]);

    const listed = await request(app).get("/api/documents").set("Cookie", owner.cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.documents).toHaveLength(1);
    expect(listed.body.documents[0].id).toBe(created.body.document.id);

    const detail = await request(app)
      .get(`/api/documents/${created.body.document.id}`)
      .set("Cookie", owner.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.document.versions[0].versionNumber).toBe(1);
  });

  it("rejects files that are not PDFs even when the name and MIME type say they are", async () => {
    const owner = await register();
    const text = await sendPdf("/api/documents", owner.cookie, Buffer.from("not a pdf"), "notes.pdf");
    const headerOnly = await sendPdf("/api/documents", owner.cookie, Buffer.from("%PDF-1.4\nno trailer"), "header.pdf");
    const png = await sendPdf(
      "/api/documents",
      owner.cookie,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      "image.pdf",
    );

    expect(text.status).toBe(400);
    expect(headerOnly.status).toBe(400);
    expect(png.status).toBe(400);
    expect(text.body.error.message).toBe("The file is not a valid PDF.");
    const count = await getPrismaClient().document.count({ where: { userId: owner.userId } });
    expect(count).toBe(0);
    expect(storage.objects.size).toBe(0);
  });

  it("rejects an upload larger than the configured limit", async () => {
    const owner = await register();
    const response = await sendPdf("/api/documents", owner.cookie, pdfBytes("x".repeat(2000)), "large.pdf");

    expect(response.status).toBe(413);
    const count = await getPrismaClient().document.count({ where: { userId: owner.userId } });
    expect(count).toBe(0);
  });

  it("does not create a document when the origin is missing", async () => {
    const owner = await register();
    const response = await request(app)
      .post("/api/documents")
      .set("Cookie", owner.cookie)
      .attach("file", pdfBytes(), { filename: "minutes.pdf", contentType: "application/pdf" });

    expect(response.status).toBe(403);
    const count = await getPrismaClient().document.count({ where: { userId: owner.userId } });
    expect(count).toBe(0);
  });

  it("keeps a failed first upload inactive", async () => {
    const owner = await register();
    storage.failPuts = 1;
    const response = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "draft.pdf", "Draft");

    expect(response.status).toBe(502);
    expect(response.body.error.message).toBe("The file could not be stored.");
    const listed = await request(app).get("/api/documents").set("Cookie", owner.cookie);
    expect(listed.body.documents[0].status).toBe("FAILED");
    expect(listed.body.documents[0].activeVersionNumber).toBeNull();
    expect(storage.objects.size).toBe(0);
  });

  it("adds a version only after the upload succeeds and leaves the active file in place when storage fails", async () => {
    const owner = await register();
    const first = pdfBytes("version-one");
    const second = pdfBytes("version-two");
    const created = await sendPdf("/api/documents", owner.cookie, first, "first.pdf", "Policy");
    expect(created.status).toBe(201);
    const documentId = created.body.document.id as string;

    storage.failPuts = 1;
    const failed = await sendPdf(`/api/documents/${documentId}/versions`, owner.cookie, second, "second.pdf");
    expect(failed.status).toBe(502);
    expect(failed.body.error.message).toContain("current version was not changed");

    const afterFailure = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
    expect(afterFailure.body.document.originalFilename).toBe("first.pdf");
    expect(afterFailure.body.document.activeVersionNumber).toBe(1);
    expect(afterFailure.body.document.versions.map((version: { status: string }) => version.status)).toEqual([
      "FAILED",
      "READY",
    ]);

    const added = await sendPdf(`/api/documents/${documentId}/versions`, owner.cookie, second, "second.pdf");
    expect(added.status).toBe(201);
    expect(added.body.document.originalFilename).toBe("second.pdf");
    expect(added.body.document.activeVersionNumber).toBe(3);
    expect(added.body.document.title).toBe("Policy");
    const versions = added.body.document.versions as Array<{
      id: string;
      versionNumber: number;
      status: string;
      isActive: boolean;
    }>;
    expect(versions.find((version) => version.versionNumber === 1)).toMatchObject({
      status: "SUPERSEDED",
      isActive: false,
    });
    expect(versions.find((version) => version.versionNumber === 2)).toMatchObject({
      status: "FAILED",
      isActive: false,
    });
    expect(versions.find((version) => version.versionNumber === 3)).toMatchObject({
      status: "READY",
      isActive: true,
    });

    const download = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .set("Cookie", owner.cookie)
      .buffer(true)
      .parse(readBody as never);
    expect(download.status).toBe(200);
    expect(download.headers["content-type"]).toContain("application/pdf");
    expect(download.headers["content-disposition"]).toContain("second.pdf");
    expect(Buffer.from(download.body).equals(second)).toBe(true);
    expect(storage.objects.get(storage.lastReadKey ?? "")?.equals(second)).toBe(true);

    const previousId = versions.find((version) => version.versionNumber === 1)?.id;
    const oldDownload = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .query({ versionId: previousId })
      .set("Cookie", owner.cookie)
      .buffer(true)
      .parse(readBody as never);
    expect(oldDownload.status).toBe(200);
    expect(Buffer.from(oldDownload.body).equals(first)).toBe(true);

    const activeAgain = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .set("Cookie", owner.cookie)
      .buffer(true)
      .parse(readBody as never);
    expect(activeAgain.status).toBe(200);
    expect(Buffer.from(activeAgain.body).equals(second)).toBe(true);
  });

  it("does not offer a failed version for download", async () => {
    const owner = await register();
    storage.failPuts = 1;
    await sendPdf("/api/documents", owner.cookie, pdfBytes(), "draft.pdf");
    const listed = await request(app).get("/api/documents").set("Cookie", owner.cookie);
    const documentId = listed.body.documents[0].id as string;
    const detail = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
    const versionId = detail.body.document.versions[0].id as string;

    const download = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .query({ versionId })
      .set("Cookie", owner.cookie);
    expect(download.status).toBe(409);
    expect(storage.lastReadKey).toBeNull();
  });

  it("does not let another user list, read, download, version, or delete a document", async () => {
    const owner = await register();
    const other = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes("private"), "private.pdf", "Hidden title");
    const documentId = created.body.document.id as string;

    const listed = await request(app).get("/api/documents").set("Cookie", other.cookie);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain("Hidden title");

    const read = await request(app).get(`/api/documents/${documentId}`).set("Cookie", other.cookie);
    const download = await request(app).get(`/api/documents/${documentId}/download`).set("Cookie", other.cookie);
    const version = await sendPdf(`/api/documents/${documentId}/versions`, other.cookie, pdfBytes("nope"), "other.pdf");
    const removed = await request(app)
      .delete(`/api/documents/${documentId}`)
      .set("Origin", origin)
      .set("Cookie", other.cookie);

    expect(read.status).toBe(404);
    expect(download.status).toBe(404);
    expect(version.status).toBe(404);
    expect(removed.status).toBe(404);
    for (const response of [read, download, version, removed]) {
      expect(JSON.stringify(response.body)).not.toContain("Hidden title");
      expect(JSON.stringify(response.body)).not.toContain("private.pdf");
    }

    const stillThere = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
    expect(stillThere.status).toBe(200);
    expect(storage.objects.size).toBe(1);
  });

  it("deletes the document and its objects, and keeps the record when object deletion fails", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "minutes.pdf", "Minutes");
    const documentId = created.body.document.id as string;
    const versionId = created.body.document.versions[0].id as string;
    await getPrismaClient().documentChunk.create({
      data: {
        documentVersionId: versionId,
        chunkIndex: 0,
        content: "The annual rent is 48000 dollars.",
        pageNumber: 1,
        metadata: { pageEnd: 1, source: "text" },
      },
    });

    storage.failAllDeletes = true;
    const blocked = await request(app)
      .delete(`/api/documents/${documentId}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(blocked.status).toBe(502);
    expect(blocked.body.error.message).toContain("not deleted");
    const stillListed = await request(app).get("/api/documents").set("Cookie", owner.cookie);
    expect(stillListed.body.documents).toHaveLength(1);
    expect(storage.objects.size).toBe(1);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(0);
    const hidden = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .set("Cookie", owner.cookie);
    expect(hidden.status).toBe(409);

    storage.failAllDeletes = false;
    const removed = await request(app)
      .delete(`/api/documents/${documentId}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(removed.status).toBe(204);
    const listed = await request(app).get("/api/documents").set("Cookie", owner.cookie);
    expect(listed.body.documents).toEqual([]);
    const missing = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
    expect(missing.status).toBe(404);
    expect(storage.objects.size).toBe(0);
  });

  it("retries deletion after the database record cannot be removed", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "minutes.pdf", "Minutes");
    const documentId = created.body.document.id as string;
    const prisma = getPrismaClient();
    const original = prisma.document.deleteMany.bind(prisma.document);
    let failed = false;
    const spy = vi.spyOn(prisma.document, "deleteMany").mockImplementation((async (args) => {
      if (!failed) {
        failed = true;
        throw new Error("db delete failed");
      }
      return original(args);
    }) as typeof prisma.document.deleteMany);

    try {
      const blocked = await request(app)
        .delete(`/api/documents/${documentId}`)
        .set("Origin", origin)
        .set("Cookie", owner.cookie);
      expect(blocked.status).toBe(500);
      expect(blocked.body.error.message).toContain("Try deleting it again");
      expect(storage.objects.size).toBe(0);
      const stillThere = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
      expect(stillThere.status).toBe(200);
      const download = await request(app).get(`/api/documents/${documentId}/download`).set("Cookie", owner.cookie);
      expect(download.status).toBe(409);
    } finally {
      spy.mockRestore();
      (prisma.document as { deleteMany: typeof original }).deleteMany = original;
    }

    const removed = await request(app)
      .delete(`/api/documents/${documentId}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(removed.status).toBe(204);
    const missing = await request(app).get(`/api/documents/${documentId}`).set("Cookie", owner.cookie);
    expect(missing.status).toBe(404);
  });

  it("does not log storage credentials when an upload fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const owner = await register();
    const leaking = new MemoryObjectStorage();
    leaking.putObject = async () => {
      throw new Error(
        "aws_secret_access_key=super-secret X-Amz-Signature=abcdef AKIAIOSFODNN7EXAMPLE postgres://user:secret-password@example.internal/db",
      );
    };
    const leakingApp = createApp({ rateLimiter: new MemoryRateLimiter(), objectStorage: leaking });
    const response = await request(leakingApp)
      .post("/api/documents")
      .set("Origin", origin)
      .set("Cookie", owner.cookie)
      .attach("file", pdfBytes(), { filename: "minutes.pdf", contentType: "application/pdf" });

    expect(response.status).toBe(502);
    expect(JSON.stringify(response.body)).not.toContain("super-secret");
    const logged = errorSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
    expect(logged).not.toContain("super-secret");
    expect(logged).not.toContain("abcdef");
    expect(logged).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(logged).not.toContain("secret-password");
    errorSpy.mockRestore();
  });
});

import { randomBytes, randomUUID } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppOptions } from "../src/app.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { resolveEmbeddingModel } from "../src/config/env.js";
import {
  DETERMINISTIC_EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_TASK_DOCUMENT,
  EMBEDDING_TASK_QUERY,
  GEMINI_EMBEDDING_MODEL,
  OPENAI_EMBEDDING_MODEL,
  createEmbeddingProvider,
  createGeminiEmbeddingProvider,
  createOpenAiEmbeddingProvider,
  type EmbeddingProvider,
} from "../src/ingestion/embeddings.js";
import { IngestionError } from "../src/ingestion/errors.js";
import { reembedStoredChunks } from "../src/ingestion/reembed.js";
import { createRetrievalService } from "../src/retrieval/service.js";
import type { RateLimiter } from "../src/rate-limit/rate-limiter.js";
import { MemoryObjectStorage } from "../src/storage/memory-object-storage.js";

const origin = "http://localhost:3000";
const password = "correct-horse-1";

let app: Express;
let createApp: (options?: AppOptions) => Express;
let MemoryRateLimiter: new () => RateLimiter;
let getPrismaClient: () => PrismaClient;
const createdUserIds: string[] = [];

function axis(index: number): number[] {
  const values = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  values[index] = 1;
  return values;
}

function vectorResponse(texts: string[], dimensions = EMBEDDING_DIMENSIONS): Response {
  return new Response(
    JSON.stringify({
      data: texts.map((text, index) => ({
        index,
        embedding: Array.from({ length: dimensions }, () => (text.length + index + 1) / 100),
      })),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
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
  vi.unstubAllGlobals();
  if (createdUserIds.length === 0) {
    return;
  }
  await getPrismaClient().user.deleteMany({ where: { id: { in: createdUserIds.splice(0) } } });
});

afterAll(async () => {
  await getPrismaClient().user.deleteMany({ where: { email: { startsWith: "vitest-" } } });
});

describe("OpenAI embeddings", () => {
  it("sends text-embedding-3-small and keeps 1536-dimensional vectors", async () => {
    const calls: Array<{ url: string; body: { model?: string; input?: string[] }; authorization: string | null }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model?: string; input?: string[] };
      calls.push({
        url,
        body,
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return vectorResponse(body.input ?? []);
    });

    const provider = createOpenAiEmbeddingProvider({
      apiKey: "sk-test-not-real",
      model: OPENAI_EMBEDDING_MODEL,
    });
    const vectors = await provider.embed(["annual rent"]);
    expect(provider.provider).toBe("openai");
    expect(provider.model).toBe("text-embedding-3-small");
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/embeddings");
    expect(calls[0]?.url).not.toContain("sk-test-not-real");
    expect(calls[0]?.authorization).toBe("Bearer sk-test-not-real");
    expect(calls[0]?.body.model).toBe("text-embedding-3-small");
    expect(calls[0]?.body.input).toEqual(["annual rent"]);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it("requires the OpenAI key and does not fall back to deterministic embeddings", () => {
    expect(() => createEmbeddingProvider({ provider: "openai", model: OPENAI_EMBEDDING_MODEL })).toThrow(
      "OPENAI_API_KEY is required when EMBEDDING_PROVIDER is openai.",
    );
    const deterministic = createEmbeddingProvider({
      provider: "deterministic",
      model: OPENAI_EMBEDDING_MODEL,
      openAiApiKey: "sk-test-not-real",
    });
    expect(deterministic.provider).toBe("deterministic");
    expect(deterministic.model).toBe(DETERMINISTIC_EMBEDDING_MODEL);
    expect(deterministic.model).not.toBe(OPENAI_EMBEDDING_MODEL);
  });

  it("hides API failures, malformed payloads, and vectors of the wrong length", async () => {
    const provider = createOpenAiEmbeddingProvider({ apiKey: "sk-test-not-real", model: OPENAI_EMBEDDING_MODEL });
    const failures = [
      new Response(JSON.stringify({ error: { message: "sk-test-not-real" } }), { status: 401 }),
      new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
      new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }] }), { status: 200 }),
      new Response(JSON.stringify({ data: [{ index: 0, embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => Number.NaN) }] }), {
        status: 200,
      }),
    ];
    for (const response of failures) {
      vi.stubGlobal("fetch", async () => response);
      await expect(provider.embed(["salary"])).rejects.toMatchObject({
        name: "IngestionError",
        message: "The document could not be indexed.",
      });
    }
    vi.stubGlobal("fetch", async () => {
      throw new Error("sk-test-not-real network down");
    });
    await expect(provider.embed(["salary"])).rejects.toBeInstanceOf(IngestionError);
  });
});

function geminiEmbeddingResponse(texts: string[], dimensions = EMBEDDING_DIMENSIONS): Response {
  return new Response(
    JSON.stringify({
      embeddings: texts.map((text, index) => ({
        values: Array.from({ length: dimensions }, () => (text.length + index + 1) / 100),
      })),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("Gemini embeddings", () => {
  const apiKey = "AIzaSyTestNotRealKey";

  it("embeds document chunks with gemini-embedding-001 at 1536 dimensions", async () => {
    const calls: Array<{ url: string; body: { requests?: Array<Record<string, unknown>> }; apiKey: string | null }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { requests?: Array<Record<string, unknown>> };
      calls.push({
        url: String(url),
        body,
        apiKey: new Headers(init?.headers).get("x-goog-api-key"),
      });
      const texts = (body.requests ?? []).map((request) => {
        const content = request.content as { parts?: Array<{ text?: string }> } | undefined;
        return content?.parts?.[0]?.text ?? "";
      });
      return geminiEmbeddingResponse(texts);
    });

    const provider = createGeminiEmbeddingProvider({ apiKey, model: GEMINI_EMBEDDING_MODEL, batchSize: 1 });
    const vectors = await provider.embed(["annual rent", "policy deductible"], EMBEDDING_TASK_DOCUMENT);
    expect(provider.provider).toBe("gemini");
    expect(provider.model).toBe("gemini-embedding-001");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain("models/gemini-embedding-001:batchEmbedContents");
    expect(calls[0]?.url).not.toContain(apiKey);
    expect(calls[0]?.apiKey).toBe(apiKey);
    expect(calls[0]?.body.requests?.[0]).toMatchObject({
      taskType: "RETRIEVAL_DOCUMENT",
      outputDimensionality: 1536,
    });
    expect(calls[1]?.body.requests?.[0]).toMatchObject({ taskType: "RETRIEVAL_DOCUMENT" });
    expect(JSON.stringify(calls[0]?.body)).toContain("annual rent");
    expect(JSON.stringify(calls[1]?.body)).toContain("policy deductible");
    expect(calls[0]?.url).not.toContain(apiKey);
    expect(JSON.stringify(calls[0]?.body)).not.toContain(apiKey);
    expect(JSON.stringify(calls[1]?.body)).not.toContain(apiKey);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(vectors[1]).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it("embeds a question with the retrieval query task", async () => {
    const calls: Array<{ taskType?: unknown }> = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { requests?: Array<{ taskType?: unknown; content?: { parts?: Array<{ text?: string }> } }> };
      calls.push({ taskType: body.requests?.[0]?.taskType });
      const text = body.requests?.[0]?.content?.parts?.[0]?.text ?? "";
      return geminiEmbeddingResponse([text]);
    });

    const provider = createGeminiEmbeddingProvider({ apiKey, model: GEMINI_EMBEDDING_MODEL });
    const vectors = await provider.embed(["What is the annual rent?"], EMBEDDING_TASK_QUERY);
    expect(calls[0]?.taskType).toBe("RETRIEVAL_QUERY");
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(vectors[0]?.every((value) => Number.isFinite(value))).toBe(true);
  });

  it("requires the Gemini key and does not fall back to deterministic embeddings", () => {
    expect(() => createEmbeddingProvider({ provider: "gemini", model: GEMINI_EMBEDDING_MODEL })).toThrow(
      "GEMINI_API_KEY is required when EMBEDDING_PROVIDER is gemini.",
    );
    const deterministic = createEmbeddingProvider({
      provider: "deterministic",
      model: GEMINI_EMBEDDING_MODEL,
      geminiApiKey: apiKey,
    });
    expect(deterministic.provider).toBe("deterministic");
    expect(deterministic.model).toBe(DETERMINISTIC_EMBEDDING_MODEL);
    const gemini = createEmbeddingProvider({
      provider: "gemini",
      model: GEMINI_EMBEDDING_MODEL,
      geminiApiKey: apiKey,
    });
    expect(gemini.provider).toBe("gemini");
    expect(gemini.model).toBe(GEMINI_EMBEDDING_MODEL);
  });

  it("uses the Gemini default model only when no model is configured", () => {
    expect(resolveEmbeddingModel("gemini", undefined)).toBe("gemini-embedding-001");
    expect(resolveEmbeddingModel("gemini", "")).toBe("gemini-embedding-001");
    expect(resolveEmbeddingModel("gemini", "   ")).toBe("gemini-embedding-001");
    expect(resolveEmbeddingModel("gemini", "gemini-embedding-001")).toBe("gemini-embedding-001");
    expect(resolveEmbeddingModel("openai", undefined)).toBe("text-embedding-3-small");
    expect(resolveEmbeddingModel("openai", "text-embedding-3-large")).toBe("text-embedding-3-large");
    expect(resolveEmbeddingModel("deterministic", undefined)).toBe("deterministic");
  });

  it("hides rate limits, rejected keys, malformed payloads, and vectors of the wrong length", async () => {
    const provider = createGeminiEmbeddingProvider({ apiKey, model: GEMINI_EMBEDDING_MODEL });
    const failures = [
      new Response(JSON.stringify({ error: { message: `${apiKey} rate limit` } }), { status: 429 }),
      new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 }),
      new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } }),
      new Response(JSON.stringify({ embeddings: [] }), { status: 200 }),
      new Response(JSON.stringify({ embeddings: [{ values: [1, 2, 3] }] }), { status: 200 }),
      new Response(
        JSON.stringify({ embeddings: [{ values: Array.from({ length: EMBEDDING_DIMENSIONS }, () => Number.NaN) }] }),
        { status: 200 },
      ),
    ];
    for (const response of failures) {
      vi.stubGlobal("fetch", async () => response);
      await expect(provider.embed(["salary"], EMBEDDING_TASK_DOCUMENT)).rejects.toMatchObject({
        name: "IngestionError",
        message: "The document could not be indexed.",
      });
    }
    vi.stubGlobal("fetch", async () => {
      throw new Error(`${apiKey} network down`);
    });
    try {
      await provider.embed(["salary"], EMBEDDING_TASK_QUERY);
      throw new Error("expected the embedding call to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(IngestionError);
      expect(error instanceof Error ? error.message : "").not.toContain(apiKey);
    }
    await expect(provider.embed(["salary"])).rejects.toBeInstanceOf(IngestionError);
  });
});

describe("stored embedding identity", () => {
  async function register(): Promise<string> {
    const response = await request(app)
      .post("/api/auth/register")
      .set("Origin", origin)
      .send({ email: `vitest-${randomUUID()}@example.com`, password });
    expect(response.status).toBe(201);
    const userId = response.body.user.id as string;
    createdUserIds.push(userId);
    return userId;
  }

  async function seedChunk(
    userId: string,
    content: string,
    vector: number[],
    metadata: { pageEnd: number; source: string; embeddingProvider?: string; embeddingModel?: string },
  ): Promise<string> {
    const prisma = getPrismaClient();
    const documentId = randomBytes(16).toString("hex");
    const versionId = randomBytes(16).toString("hex");
    const chunkId = randomBytes(16).toString("hex");
    await prisma.document.create({
      data: {
        id: documentId,
        userId,
        title: "Embedding fixture",
        originalFilename: "Embedding.pdf",
        mimeType: "application/pdf",
        fileSize: 100,
      },
    });
    await prisma.documentVersion.create({
      data: {
        id: versionId,
        documentId,
        versionNumber: 1,
        fileHash: randomBytes(8).toString("hex"),
        storageKey: `documents/${documentId}/${versionId}.pdf`,
        status: "READY",
        originalFilename: "Embedding.pdf",
        mimeType: "application/pdf",
        fileSize: 100,
        uploadedAt: new Date(),
        processedAt: new Date(),
      },
    });
    await prisma.document.update({ where: { id: documentId }, data: { activeVersionId: versionId } });
    await prisma.documentJob.create({
      data: { documentVersionId: versionId, jobType: "INGESTION", status: "READY" },
    });
    await prisma.documentChunk.create({
      data: {
        id: chunkId,
        documentVersionId: versionId,
        chunkIndex: 0,
        content,
        pageNumber: 1,
        metadata,
      },
    });
    const literal = `[${vector.map((value) => value.toFixed(8)).join(",")}]`;
    await prisma.$executeRaw`
      UPDATE "DocumentChunk" SET "embedding" = ${literal}::vector WHERE "id" = ${chunkId}
    `;
    return chunkId;
  }

  it("rewrites an existing chunk vector without deleting the chunk or its text", async () => {
    const userId = await register();
    const chunkId = await seedChunk(userId, "The annual rent is 48000 dollars.", axis(1), {
      pageEnd: 2,
      source: "text",
      embeddingProvider: "deterministic",
      embeddingModel: DETERMINISTIC_EMBEDDING_MODEL,
    });
    const replacement = axis(4);
    const embeddings: EmbeddingProvider = {
      provider: "openai",
      model: OPENAI_EMBEDDING_MODEL,
      async embed(texts, task) {
        expect(texts).toEqual(["The annual rent is 48000 dollars."]);
        expect(task).toBe(EMBEDDING_TASK_DOCUMENT);
        return [replacement];
      },
    };

    const result = await reembedStoredChunks({ embeddings, userId });
    expect(result).toEqual({ documents: 1, chunks: 1 });

    const chunk = await getPrismaClient().documentChunk.findUniqueOrThrow({ where: { id: chunkId } });
    expect(chunk.content).toBe("The annual rent is 48000 dollars.");
    expect(chunk.pageNumber).toBe(1);
    expect(chunk.metadata).toMatchObject({
      pageEnd: 2,
      source: "text",
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
    });
    expect(await getPrismaClient().document.count({ where: { userId } })).toBe(1);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersion: { document: { userId } } } })).toBe(1);

    const stored = await getPrismaClient().$queryRaw<Array<{ same: boolean }>>`
      SELECT ("embedding" <=> ${`[${replacement.map((value) => value.toFixed(8)).join(",")}]`}::vector) = 0 AS same
      FROM "DocumentChunk"
      WHERE "id" = ${chunkId}
    `;
    expect(stored[0]?.same).toBe(true);
  });

  it("does not relabel a chunk when embedding fails before the write", async () => {
    const userId = await register();
    const original = axis(1);
    const chunkId = await seedChunk(userId, "The annual rent is 48000 dollars.", original, {
      pageEnd: 2,
      source: "text",
      embeddingProvider: "deterministic",
      embeddingModel: DETERMINISTIC_EMBEDDING_MODEL,
    });
    const embeddings: EmbeddingProvider = {
      provider: "openai",
      model: OPENAI_EMBEDDING_MODEL,
      async embed() {
        throw new IngestionError("The document could not be indexed.");
      },
    };

    await expect(reembedStoredChunks({ embeddings, userId })).rejects.toThrow("The document could not be indexed.");

    const chunk = await getPrismaClient().documentChunk.findUniqueOrThrow({ where: { id: chunkId } });
    expect(chunk.content).toBe("The annual rent is 48000 dollars.");
    expect(chunk.metadata).toMatchObject({
      embeddingProvider: "deterministic",
      embeddingModel: DETERMINISTIC_EMBEDDING_MODEL,
    });
    const stored = await getPrismaClient().$queryRaw<Array<{ same: boolean }>>`
      SELECT ("embedding" <=> ${`[${original.map((value) => value.toFixed(8)).join(",")}]`}::vector) = 0 AS same
      FROM "DocumentChunk"
      WHERE "id" = ${chunkId}
    `;
    expect(stored[0]?.same).toBe(true);
  });

  it("does not treat a deterministic vector as an OpenAI neighbor", async () => {
    const userId = await register();
    await seedChunk(userId, "legacy apples", axis(1), { pageEnd: 1, source: "text" });
    await seedChunk(userId, "stamped pears", axis(2), {
      pageEnd: 1,
      source: "text",
      embeddingProvider: "deterministic",
      embeddingModel: DETERMINISTIC_EMBEDDING_MODEL,
    });
    await seedChunk(userId, "openai salary", axis(0), {
      pageEnd: 1,
      source: "text",
      embeddingProvider: "openai",
      embeddingModel: OPENAI_EMBEDDING_MODEL,
    });

    const retrieval = createRetrievalService({
      embeddings: {
        provider: "openai",
        model: OPENAI_EMBEDDING_MODEL,
        async embed(_texts, task) {
          expect(task).toBe(EMBEDDING_TASK_QUERY);
          return [axis(1)];
        },
      },
      rrfK: 60,
      candidateLimit: 20,
      resultLimit: 8,
      minResults: 1,
      maxCosineDistance: 0.45,
      maxPerDocument: 4,
    });
    const mixed = await retrieval.retrieve({
      userId,
      scope: { type: "library" },
      question: "zzzz-query",
    });
    expect(mixed.quality).toBe("insufficient");
    expect(JSON.stringify(mixed)).not.toContain("legacy apples");
    expect(JSON.stringify(mixed)).not.toContain("stamped pears");

    const deterministic = createRetrievalService({
      embeddings: {
        provider: "deterministic",
        model: DETERMINISTIC_EMBEDDING_MODEL,
        async embed(texts) {
          return [texts[0] === "legacy" ? axis(1) : axis(0)];
        },
      },
      rrfK: 60,
      candidateLimit: 20,
      resultLimit: 8,
      minResults: 1,
      maxCosineDistance: 0.45,
      maxPerDocument: 4,
    });
    const legacy = await deterministic.retrieve({ userId, scope: { type: "library" }, question: "legacy" });
    expect(legacy.quality).toBe("sufficient");
    expect(legacy.results.map((result) => result.content)).toEqual(["legacy apples"]);
    const foreign = await deterministic.retrieve({ userId, scope: { type: "library" }, question: "foreign" });
    expect(foreign.quality).toBe("insufficient");
    expect(JSON.stringify(foreign)).not.toContain("openai salary");
  });

  it("does not compare a Gemini vector with OpenAI or deterministic vectors", async () => {
    const userId = await register();
    await seedChunk(userId, "gemini harbor terms", axis(1), {
      pageEnd: 1,
      source: "text",
      embeddingProvider: "gemini",
      embeddingModel: GEMINI_EMBEDDING_MODEL,
    });
    await seedChunk(userId, "openai salary", axis(1), {
      pageEnd: 1,
      source: "text",
      embeddingProvider: "openai",
      embeddingModel: OPENAI_EMBEDDING_MODEL,
    });
    await seedChunk(userId, "legacy apples", axis(1), { pageEnd: 1, source: "text" });

    const gemini = createRetrievalService({
      embeddings: {
        provider: "gemini",
        model: GEMINI_EMBEDDING_MODEL,
        async embed(_texts, task) {
          expect(task).toBe(EMBEDDING_TASK_QUERY);
          return [axis(1)];
        },
      },
      rrfK: 60,
      candidateLimit: 20,
      resultLimit: 8,
      minResults: 1,
      maxCosineDistance: 0.45,
      maxPerDocument: 4,
    });
    const matched = await gemini.retrieve({ userId, scope: { type: "library" }, question: "zzzz-query" });
    expect(matched.results.map((result) => result.content)).toEqual(["gemini harbor terms"]);

    const openai = createRetrievalService({
      embeddings: {
        provider: "openai",
        model: OPENAI_EMBEDDING_MODEL,
        async embed() {
          return [axis(1)];
        },
      },
      rrfK: 60,
      candidateLimit: 20,
      resultLimit: 8,
      minResults: 1,
      maxCosineDistance: 0.45,
      maxPerDocument: 4,
    });
    const openaiMatch = await openai.retrieve({ userId, scope: { type: "library" }, question: "zzzz-query" });
    expect(openaiMatch.results.map((result) => result.content)).toEqual(["openai salary"]);
    expect(JSON.stringify(openaiMatch)).not.toContain("gemini harbor terms");
  });
});

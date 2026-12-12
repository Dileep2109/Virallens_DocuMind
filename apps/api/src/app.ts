import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { MemoryRateLimiter } from "./rate-limit/memory-rate-limiter.js";
import type { RateLimiter } from "./rate-limit/rate-limiter.js";
import { createChatProvider, type ChatProvider } from "./chat/provider.js";
import { createEmbeddingProvider, type EmbeddingProvider } from "./ingestion/embeddings.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCollectionsRouter } from "./routes/collections.js";
import { createConversationsRouter } from "./routes/conversations.js";
import { createDocumentsRouter } from "./routes/documents.js";
import { healthRouter } from "./routes/health.js";
import { createRetrievalRouter } from "./routes/retrieval.js";
import { MemoryObjectStorage } from "./storage/memory-object-storage.js";
import type { ObjectStorage } from "./storage/object-storage.js";
import { createS3ObjectStorage } from "./storage/s3-object-storage.js";
import "./types/express.js";

export type AppOptions = {
  rateLimiter?: RateLimiter;
  objectStorage?: ObjectStorage;
  embeddings?: EmbeddingProvider;
  chat?: ChatProvider;
};

function resolveStorage(explicit: ObjectStorage | undefined): ObjectStorage {
  if (explicit) {
    return explicit;
  }
  if (env.NODE_ENV === "test") {
    return new MemoryObjectStorage();
  }
  if (!env.objectStorage) {
    throw new Error("Object storage is not configured.");
  }
  return createS3ObjectStorage(env.objectStorage);
}

const sharedRateLimiter = new MemoryRateLimiter();

export function createApp(options: AppOptions = {}) {
  const app = express();
  const rateLimiter = options.rateLimiter ?? sharedRateLimiter;
  const objectStorage = resolveStorage(options.objectStorage);

  app.disable("x-powered-by");
  if (env.trustProxy !== false) {
    app.set("trust proxy", env.trustProxy);
  }
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type"],
    }),
  );
  app.use(express.json());
  app.use("/api", healthRouter);
  app.use("/api", createAuthRouter(rateLimiter));
  const embeddings = options.embeddings ?? createEmbeddingProvider(env.ingestion);
  app.use("/api", createDocumentsRouter({ storage: objectStorage, rateLimiter }));
  app.use("/api", createCollectionsRouter());
  app.use("/api", createRetrievalRouter(embeddings, rateLimiter));
  app.use("/api", createConversationsRouter(embeddings, options.chat ?? createChatProvider(env.chat), rateLimiter));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

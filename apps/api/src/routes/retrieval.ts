import type { RetrievalScopeName } from "@virallens/shared";
import { retrievalRequestSchema, retrievalResponseSchema } from "@virallens/shared";
import { Router } from "express";
import { requestUser } from "../auth/request-user.js";
import { env } from "../config/env.js";
import { HttpError } from "../http/http-error.js";
import type { EmbeddingProvider } from "../ingestion/embeddings.js";
import { requireAllowedOrigin } from "../middleware/require-allowed-origin.js";
import { requireSession } from "../middleware/require-session.js";
import { limitAuthenticatedUser } from "../rate-limit/limit-user.js";
import { RETRIEVAL_POLICY, type RateLimiter } from "../rate-limit/rate-limiter.js";
import { createRetrievalService } from "../retrieval/service.js";
import type { RetrievalScope } from "../retrieval/search.js";

function readScope(scope: RetrievalScopeName, value: {
  documentId?: string;
  documentIds?: string[];
  collectionId?: string;
}): RetrievalScope {
  if (scope === "document" && value.documentId) {
    return { type: "document", documentId: value.documentId };
  }
  if (scope === "documents" && value.documentIds) {
    return { type: "documents", documentIds: value.documentIds };
  }
  if (scope === "collection" && value.collectionId) {
    return { type: "collection", collectionId: value.collectionId };
  }
  if (scope === "library") {
    return { type: "library" };
  }
  throw new HttpError(400, "Invalid request.", "invalid_request");
}

export function createRetrievalRouter(embeddings: EmbeddingProvider, rateLimiter: RateLimiter) {
  const router = Router();
  const limitRetrieval = limitAuthenticatedUser(
    rateLimiter,
    "retrieval",
    RETRIEVAL_POLICY,
    "Too many searches. Try again later.",
  );
  const retrieval = createRetrievalService({
    embeddings,
    rrfK: env.retrieval.rrfK,
    candidateLimit: env.retrieval.candidateLimit,
    resultLimit: env.retrieval.resultLimit,
    minResults: env.retrieval.minResults,
    maxCosineDistance: env.retrieval.maxCosineDistance,
    maxPerDocument: env.retrieval.maxPerDocument,
  });

  router.post("/retrieval", requireSession, requireAllowedOrigin, limitRetrieval, async (req, res, next) => {
    try {
      const parsed = retrievalRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }
      const user = requestUser(req);
      const response = await retrieval.retrieve({
        userId: user.id,
        scope: readScope(parsed.data.scope, parsed.data),
        question: parsed.data.question,
      });
      res.json(retrievalResponseSchema.parse(response));
    } catch (error) {
      next(error);
    }
  });

  return router;
}

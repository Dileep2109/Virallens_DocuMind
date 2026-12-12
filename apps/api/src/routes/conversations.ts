import {
  chatTurnResponseSchema,
  conversationListResponseSchema,
  conversationResponseSchema,
  createChatMessageSchema,
  createConversationSchema,
} from "@virallens/shared";
import { Router } from "express";
import { requestUser } from "../auth/request-user.js";
import { createConversationService } from "../chat/conversation-service.js";
import type { ChatProvider } from "../chat/provider.js";
import { env } from "../config/env.js";
import { HttpError } from "../http/http-error.js";
import type { EmbeddingProvider } from "../ingestion/embeddings.js";
import { requireAllowedOrigin } from "../middleware/require-allowed-origin.js";
import { requireSession } from "../middleware/require-session.js";
import { limitAuthenticatedUser } from "../rate-limit/limit-user.js";
import { CHAT_POLICY, type RateLimiter } from "../rate-limit/rate-limiter.js";
import type { RetrievalScope } from "../retrieval/search.js";

function routeId(value: string | string[] | undefined): string {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) {
    throw new HttpError(404, "Conversation not found.", "not_found");
  }
  return id;
}

function toRetrievalScope(value: {
  scope: "document" | "selected_documents" | "collection" | "library";
  documentId?: string;
  documentIds?: string[];
  collectionId?: string;
}): RetrievalScope {
  if (value.scope === "document" && value.documentId) {
    return { type: "document", documentId: value.documentId };
  }
  if (value.scope === "selected_documents" && value.documentIds) {
    return { type: "documents", documentIds: value.documentIds };
  }
  if (value.scope === "collection" && value.collectionId) {
    return { type: "collection", collectionId: value.collectionId };
  }
  if (value.scope === "library") {
    return { type: "library" };
  }
  throw new HttpError(400, "Invalid request.", "invalid_request");
}

export function createConversationsRouter(embeddings: EmbeddingProvider, chat: ChatProvider, rateLimiter: RateLimiter) {
  const router = Router();
  const limitChat = limitAuthenticatedUser(
    rateLimiter,
    "chat",
    CHAT_POLICY,
    "Too many questions. Try again later.",
  );
  const conversations = createConversationService({
    embeddings,
    chat,
    rrfK: env.retrieval.rrfK,
    candidateLimit: env.retrieval.candidateLimit,
    resultLimit: env.retrieval.resultLimit,
    minResults: env.retrieval.minResults,
    maxCosineDistance: env.retrieval.maxCosineDistance,
    maxPerDocument: env.retrieval.maxPerDocument,
  });

  router.get("/conversations", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      res.json(conversationListResponseSchema.parse({ conversations: await conversations.list(user.id) }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/conversations", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const parsed = createConversationSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }
      const user = requestUser(req);
      const conversation = await conversations.create(user.id, {
        title: parsed.data.title,
        scope: toRetrievalScope(parsed.data),
      });
      res.status(201).json({ conversation });
    } catch (error) {
      next(error);
    }
  });

  router.get("/conversations/:conversationId", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const conversation = await conversations.get(user.id, routeId(req.params.conversationId));
      res.json(conversationResponseSchema.parse({ conversation }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/conversations/:conversationId/messages", requireSession, requireAllowedOrigin, limitChat, async (req, res, next) => {
    try {
      const parsed = createChatMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Enter a question of 1 to 4000 characters.", "invalid_request");
      }
      const user = requestUser(req);
      const turn = await conversations.answer(user.id, routeId(req.params.conversationId), parsed.data.content);
      res.status(201).json(chatTurnResponseSchema.parse(turn));
    } catch (error) {
      next(error);
    }
  });

  return router;
}

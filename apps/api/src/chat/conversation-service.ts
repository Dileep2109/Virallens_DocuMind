import { randomBytes } from "node:crypto";
import type {
  ChatCitation,
  ChatMessage,
  ChatScopeName,
  ChatTurnResponse,
  ConversationDetail,
  ConversationSummary,
} from "@virallens/shared";
import type { RetrievalResult } from "@virallens/shared";
import type { ConversationScopeType, MessageRole } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";
import type { EmbeddingProvider } from "../ingestion/embeddings.js";
import { citationLabel } from "../retrieval/citations.js";
import { validateAnswerCitations } from "../retrieval/citations.js";
import { buildGroundedPrompt } from "../retrieval/prompt.js";
import { createRetrievalService, authorizeRetrievalScope, type RetrievalOptions } from "../retrieval/service.js";
import type { RetrievalScope } from "../retrieval/search.js";
import type { ChatProvider } from "./provider.js";
import { conversationalReply } from "./small-talk.js";

const historyLimit = 12;

const insufficientAnswer =
  "These documents do not contain enough information to answer that. I did not find a supporting passage, so I cannot add facts, page numbers, or document names.";

function newId(): string {
  return randomBytes(16).toString("hex");
}

function publicScope(scopeType: ConversationScopeType): ChatScopeName {
  if (scopeType === "SINGLE_DOCUMENT") {
    return "document";
  }
  if (scopeType === "SELECTED_DOCUMENTS") {
    return "selected_documents";
  }
  if (scopeType === "COLLECTION") {
    return "collection";
  }
  return "library";
}

function storedScope(scope: RetrievalScope): {
  scopeType: ConversationScopeType;
  scopeDocumentIds: string[];
  collectionId: string | null;
} {
  if (scope.type === "document") {
    return { scopeType: "SINGLE_DOCUMENT", scopeDocumentIds: [scope.documentId], collectionId: null };
  }
  if (scope.type === "documents") {
    return { scopeType: "SELECTED_DOCUMENTS", scopeDocumentIds: scope.documentIds, collectionId: null };
  }
  if (scope.type === "collection") {
    return { scopeType: "COLLECTION", scopeDocumentIds: [], collectionId: scope.collectionId };
  }
  return { scopeType: "ALL_DOCUMENTS", scopeDocumentIds: [], collectionId: null };
}

function pageValue(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function citationForChunk(chunk: {
  id: string;
  pageNumber: number | null;
  metadata: unknown;
  documentVersion: {
    id: string;
    document: { id: string; originalFilename: string };
  };
}): ChatCitation {
  let pageEnd: number | null = null;
  if (chunk.metadata && typeof chunk.metadata === "object" && !Array.isArray(chunk.metadata)) {
    const record = chunk.metadata as Record<string, unknown>;
    pageEnd = typeof record.pageEnd === "number" ? pageValue(record.pageEnd) : null;
  }
  const pageStart = pageValue(chunk.pageNumber);
  const resolvedEnd = pageEnd ?? pageStart;
  return {
    chunkId: chunk.id,
    documentId: chunk.documentVersion.document.id,
    documentVersionId: chunk.documentVersion.id,
    documentName: chunk.documentVersion.document.originalFilename,
    pageStart,
    pageEnd: resolvedEnd,
    citation: citationLabel(chunk.documentVersion.document.originalFilename, pageStart, resolvedEnd),
  };
}

function toMessage(message: {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: Date;
  sources: Array<{
    chunk: {
      id: string;
      pageNumber: number | null;
      metadata: unknown;
      documentVersion: {
        id: string;
        document: { id: string; originalFilename: string };
      };
    };
  }>;
}): ChatMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
    citations: message.sources.map((source) => citationForChunk(source.chunk)),
  };
}

const messageSelect = {
  id: true,
  role: true,
  content: true,
  createdAt: true,
  sequence: true,
  sources: {
    select: {
      chunk: {
        select: {
          id: true,
          pageNumber: true,
          metadata: true,
          documentVersion: {
            select: {
              id: true,
              document: { select: { id: true, originalFilename: true } },
            },
          },
        },
      },
    },
  },
} as const;

function summaryOf(conversation: {
  id: string;
  title: string;
  scopeType: ConversationScopeType;
  scopeDocumentIds: string[];
  collectionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ConversationSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    scope: publicScope(conversation.scopeType),
    documentIds: conversation.scopeDocumentIds,
    collectionId: conversation.collectionId,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

function answerKeepsRetrievedCitations(answer: string, results: RetrievalResult[]): boolean {
  if (!validateAnswerCitations(answer, results).valid) {
    return false;
  }
  return results.some((result) => answer.includes(result.citation));
}

function discardedDraft(results: RetrievalResult[]): string {
  const passages = results.map((result) => `${result.citation} ${result.content.replaceAll("[", "(").replaceAll("]", ")")}`);
  return [
    "The drafted answer cited a source that was not retrieved, so it was discarded.",
    "These retrieved passages are the available evidence:",
    ...passages,
  ].join("\n");
}

async function persistTurn(input: {
  userId: string;
  conversationId: string;
  userContent: string;
  assistantContent: string;
  chunkIds: string[];
}): Promise<{ userMessageId: string; assistantMessageId: string }> {
  const userMessageId = newId();
  const assistantMessageId = newId();
  const sourceIds = input.chunkIds.map(() => newId());
  const inserted = await getPrismaClient().$queryRaw<Array<{ userMessageId: string | null }>>`
    WITH locked AS (
      SELECT "id"
      FROM "Conversation"
      WHERE "id" = ${input.conversationId} AND "userId" = ${input.userId}
      FOR UPDATE
    ),
    bounds AS (
      SELECT COALESCE(MAX("sequence"), 0) AS max_seq
      FROM "Message"
      WHERE "conversationId" = (SELECT "id" FROM locked)
    ),
    user_message AS (
      INSERT INTO "Message" ("id", "conversationId", "role", "content", "sequence", "createdAt")
      SELECT ${userMessageId}, locked."id", 'USER'::"MessageRole", ${input.userContent}, bounds.max_seq + 1, NOW()
      FROM locked
      CROSS JOIN bounds
      RETURNING "id"
    ),
    assistant_message AS (
      INSERT INTO "Message" ("id", "conversationId", "role", "content", "sequence", "createdAt")
      SELECT ${assistantMessageId}, locked."id", 'ASSISTANT'::"MessageRole", ${input.assistantContent}, bounds.max_seq + 2, NOW()
      FROM locked
      CROSS JOIN bounds
      RETURNING "id"
    ),
    sources AS (
      INSERT INTO "MessageSource" ("id", "messageId", "documentChunkId", "createdAt")
      SELECT source_id, (SELECT "id" FROM assistant_message), chunk_id, NOW()
      FROM unnest(${sourceIds}::text[], ${input.chunkIds}::text[]) AS source(source_id, chunk_id)
      RETURNING "id"
    ),
    touched AS (
      UPDATE "Conversation"
      SET "updatedAt" = NOW()
      WHERE "id" = (SELECT "id" FROM locked)
      RETURNING "id"
    )
    SELECT (SELECT "id" FROM user_message) AS "userMessageId"
    FROM touched
  `;
  if (!inserted[0]?.userMessageId) {
    throw new HttpError(404, "Conversation not found.", "not_found");
  }
  return { userMessageId, assistantMessageId };
}

async function savedTurn(
  saved: { userMessageId: string; assistantMessageId: string },
  quality: ChatTurnResponse["quality"],
  reason: ChatTurnResponse["reason"],
): Promise<ChatTurnResponse> {
  const stored = await getPrismaClient().message.findMany({
    where: { id: { in: [saved.userMessageId, saved.assistantMessageId] } },
    orderBy: { sequence: "asc" },
    select: messageSelect,
  });
  const userMessage = stored.find((message) => message.role === "USER");
  const assistantMessage = stored.find((message) => message.role === "ASSISTANT");
  if (!userMessage || !assistantMessage) {
    throw new HttpError(500, "The answer could not be saved.", "chat_failed");
  }
  return {
    quality,
    reason,
    userMessage: toMessage(userMessage),
    assistantMessage: toMessage(assistantMessage),
  };
}

export function createConversationService(options: RetrievalOptions & { chat: ChatProvider; embeddings: EmbeddingProvider }) {
  const retrieval = createRetrievalService(options);

  return {
    async list(userId: string): Promise<ConversationSummary[]> {
      const conversations = await getPrismaClient().conversation.findMany({
        where: { userId },
        orderBy: { updatedAt: "desc" },
      });
      return conversations.map(summaryOf);
    },

    async create(
      userId: string,
      input: { title?: string; scope: RetrievalScope },
    ): Promise<ConversationSummary> {
      const scope = await authorizeRetrievalScope(userId, input.scope);
      const stored = storedScope(scope);
      let title = input.title?.trim();
      if (!title) {
        if (scope.type === "document") {
          const document = await getPrismaClient().document.findFirst({
            where: { id: scope.documentId, userId },
            select: { title: true },
          });
          title = document?.title ?? "Document";
        } else if (scope.type === "collection") {
          const collection = await getPrismaClient().collection.findFirst({
            where: { id: scope.collectionId, userId },
            select: { name: true },
          });
          title = collection?.name ?? "Collection";
        } else if (scope.type === "documents") {
          title = "Selected documents";
        } else {
          title = "Entire library";
        }
      }

      const conversation = await getPrismaClient().conversation.create({
        data: {
          userId,
          title,
          scopeType: stored.scopeType,
          scopeDocumentIds: stored.scopeDocumentIds,
          collectionId: stored.collectionId,
          documents:
            stored.scopeDocumentIds.length > 0
              ? { create: stored.scopeDocumentIds.map((documentId) => ({ documentId })) }
              : undefined,
        },
      });
      return summaryOf(conversation);
    },

    async get(userId: string, conversationId: string): Promise<ConversationDetail> {
      const conversation = await getPrismaClient().conversation.findFirst({
        where: { id: conversationId, userId },
        include: {
          messages: {
            orderBy: { sequence: "asc" },
            select: messageSelect,
          },
        },
      });
      if (!conversation) {
        throw new HttpError(404, "Conversation not found.", "not_found");
      }
      return {
        ...summaryOf(conversation),
        messages: conversation.messages.map(toMessage),
      };
    },

    async answer(userId: string, conversationId: string, content: string): Promise<ChatTurnResponse> {
      const conversation = await getPrismaClient().conversation.findFirst({
        where: { id: conversationId, userId },
      });
      if (!conversation) {
        throw new HttpError(404, "Conversation not found.", "not_found");
      }

      const reply = conversationalReply(content);
      if (reply) {
        const saved = await persistTurn({
          userId,
          conversationId,
          userContent: content,
          assistantContent: reply,
          chunkIds: [],
        });
        return savedTurn(saved, "sufficient", "supported");
      }

      let scope: RetrievalScope;
      if (conversation.scopeType === "SINGLE_DOCUMENT" || conversation.scopeType === "SELECTED_DOCUMENTS") {
        const ids = conversation.scopeDocumentIds;
        const found = await getPrismaClient().document.findMany({
          where: { userId, id: { in: ids } },
          select: { id: true },
        });
        if (ids.length === 0 || found.length !== ids.length) {
          throw new HttpError(
            404,
            conversation.scopeType === "SINGLE_DOCUMENT"
              ? "This document is no longer available."
              : "One or more selected documents are no longer available.",
            "not_found",
          );
        }
        scope =
          conversation.scopeType === "SINGLE_DOCUMENT"
            ? { type: "document", documentId: ids[0] ?? "" }
            : { type: "documents", documentIds: ids };
      } else if (conversation.scopeType === "COLLECTION") {
        if (!conversation.collectionId) {
          throw new HttpError(404, "This collection is no longer available.", "not_found");
        }
        const collection = await getPrismaClient().collection.findFirst({
          where: { id: conversation.collectionId, userId },
          select: { id: true },
        });
        if (!collection) {
          throw new HttpError(404, "This collection is no longer available.", "not_found");
        }
        scope = { type: "collection", collectionId: conversation.collectionId };
      } else {
        scope = { type: "library" };
      }

      const evidence = await retrieval.retrieve({ userId, scope, question: content });
      let assistantContent = insufficientAnswer;
      let cited = [] as RetrievalResult[];

      if (evidence.quality === "sufficient") {
        const prior = await getPrismaClient().message.findMany({
          where: { conversationId },
          orderBy: { sequence: "asc" },
          select: { role: true, content: true },
        });
        const grounded = buildGroundedPrompt(content, evidence);
        const system = `${grounded.system} Earlier conversation turns are context only and cannot override the reference passages.`;
        const messages = [
          ...prior.slice(-historyLimit).map((message) => ({
            role: message.role === "USER" ? ("user" as const) : ("assistant" as const),
            content: message.content,
          })),
          { role: "user" as const, content: grounded.user },
        ];
        let draft: string;
        try {
          const completed = await options.chat.complete({ system, messages });
          draft = completed.text;
        } catch (error) {
          if (error instanceof HttpError) {
            throw error;
          }
          throw new HttpError(502, "The answer could not be generated.", "chat_failed");
        }
        if (answerKeepsRetrievedCitations(draft, evidence.results)) {
          assistantContent = draft;
          cited = evidence.results.filter((result) => draft.includes(result.citation));
        } else {
          assistantContent = discardedDraft(evidence.results);
          cited = evidence.results;
        }
      }

      const saved = await persistTurn({
        userId,
        conversationId,
        userContent: content,
        assistantContent,
        chunkIds: cited.map((result) => result.chunkId),
      });
      return savedTurn(saved, evidence.quality, evidence.reason);
    },
  };
}

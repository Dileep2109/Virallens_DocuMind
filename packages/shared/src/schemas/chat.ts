import { z } from "zod";
import { retrievalQualitySchema, retrievalReasonSchema } from "./retrieval.js";

const identifierSchema = z.string().trim().min(1).max(64);

export const chatScopeSchema = z.enum(["document", "selected_documents", "collection", "library"]);

export const chatCitationSchema = z.object({
  chunkId: z.string().min(1),
  documentId: identifierSchema,
  documentVersionId: identifierSchema,
  documentName: z.string().min(1),
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  citation: z.string().min(1),
});

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["USER", "ASSISTANT"]),
  content: z.string(),
  createdAt: z.string().min(1),
  citations: z.array(chatCitationSchema),
});

export const conversationSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  scope: chatScopeSchema,
  documentIds: z.array(identifierSchema),
  collectionId: identifierSchema.nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const conversationDetailSchema = conversationSummarySchema.extend({
  messages: z.array(chatMessageSchema),
});

export const conversationListResponseSchema = z.object({
  conversations: z.array(conversationSummarySchema),
});

export const conversationResponseSchema = z.object({
  conversation: conversationDetailSchema,
});

export const createConversationSchema = z
  .object({
    scope: chatScopeSchema,
    title: z.string().trim().min(1).max(200).optional(),
    documentId: identifierSchema.optional(),
    documentIds: z.array(identifierSchema).max(50).optional(),
    collectionId: identifierSchema.optional(),
  })
  .superRefine((value, context) => {
    const reject = (present: boolean, path: string) => {
      if (present) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: [path] });
      }
    };
    if (value.scope === "document") {
      if (!value.documentId) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["documentId"] });
      }
      reject(value.documentIds !== undefined, "documentIds");
      reject(value.collectionId !== undefined, "collectionId");
    }
    if (value.scope === "selected_documents") {
      if (!value.documentIds || value.documentIds.length === 0) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["documentIds"] });
      }
      reject(value.documentId !== undefined, "documentId");
      reject(value.collectionId !== undefined, "collectionId");
    }
    if (value.scope === "collection") {
      if (!value.collectionId) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["collectionId"] });
      }
      reject(value.documentId !== undefined, "documentId");
      reject(value.documentIds !== undefined, "documentIds");
    }
    if (value.scope === "library") {
      reject(value.documentId !== undefined, "documentId");
      reject(value.documentIds !== undefined, "documentIds");
      reject(value.collectionId !== undefined, "collectionId");
    }
  });

export const createChatMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(4000),
  })
  .strict();

export const chatTurnResponseSchema = z.object({
  quality: retrievalQualitySchema,
  reason: retrievalReasonSchema,
  userMessage: chatMessageSchema,
  assistantMessage: chatMessageSchema,
});

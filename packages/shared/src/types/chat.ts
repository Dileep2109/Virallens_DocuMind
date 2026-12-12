import type { RetrievalQuality, RetrievalReason } from "./retrieval.js";

export type ChatScopeName = "document" | "selected_documents" | "collection" | "library";

export type ChatRoleName = "USER" | "ASSISTANT";

export type ChatCitation = {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentName: string;
  pageStart: number | null;
  pageEnd: number | null;
  citation: string;
};

export type ChatMessage = {
  id: string;
  role: ChatRoleName;
  content: string;
  createdAt: string;
  citations: ChatCitation[];
};

export type ConversationSummary = {
  id: string;
  title: string;
  scope: ChatScopeName;
  documentIds: string[];
  collectionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ConversationDetail = ConversationSummary & {
  messages: ChatMessage[];
};

export type ChatTurnResponse = {
  quality: RetrievalQuality;
  reason: RetrievalReason;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
};

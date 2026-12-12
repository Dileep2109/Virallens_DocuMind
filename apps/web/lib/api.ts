import {
  authCredentialsSchema,
  authUserResponseSchema,
  chatTurnResponseSchema,
  collectionListResponseSchema,
  collectionResponseSchema,
  conversationListResponseSchema,
  conversationResponseSchema,
  conversationSummarySchema,
  documentListResponseSchema,
  documentResponseSchema,
  healthResponseSchema,
} from "@virallens/shared";
import type {
  AuthCredentials,
  ChatScopeName,
  ChatTurnResponse,
  CollectionDetail,
  CollectionSummary,
  ConversationDetail,
  ConversationSummary,
  DocumentDetail,
  DocumentSummary,
  HealthResponse,
  PublicUser,
} from "@virallens/shared";
import { clientEnv } from "@/lib/env";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type ErrorBody = {
  error?: {
    message?: string;
  };
};

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function messageFrom(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "error" in body) {
    const message = (body as ErrorBody).error?.message;
    if (message) {
      return message;
    }
  }
  return fallback;
}

async function readError(response: Response): Promise<string> {
  try {
    return messageFrom(await response.json(), "The request failed.");
  } catch {
    return "The request failed.";
  }
}

function notifyUnauthorized(path: string, status: number): void {
  if (status !== 401 || !unauthorizedHandler) {
    return;
  }
  if (path.startsWith("/api/auth/")) {
    return;
  }
  unauthorizedHandler();
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${clientEnv.apiBaseUrl}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  notifyUnauthorized(path, response.status);
  return response;
}

export type CreateConversationInput = {
  scope: ChatScopeName;
  title?: string;
  documentId?: string;
  documentIds?: string[];
  collectionId?: string;
};

export async function getSession(): Promise<PublicUser | null> {
  const response = await fetch(`${clientEnv.apiBaseUrl}/api/auth/me`, { credentials: "include" });
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return authUserResponseSchema.parse(await response.json()).user;
}

export async function login(credentials: AuthCredentials): Promise<PublicUser> {
  const response = await send("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(authCredentialsSchema.parse(credentials)),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return authUserResponseSchema.parse(await response.json()).user;
}

export async function register(credentials: AuthCredentials): Promise<PublicUser> {
  const response = await send("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(authCredentialsSchema.parse(credentials)),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return authUserResponseSchema.parse(await response.json()).user;
}

export async function logout(): Promise<void> {
  const response = await send("/api/auth/logout", { method: "POST" });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch(`${clientEnv.apiBaseUrl}/api/health`);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return healthResponseSchema.parse(await response.json());
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const response = await send("/api/documents");
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return documentListResponseSchema.parse(await response.json()).documents;
}

export async function getDocument(documentId: string): Promise<DocumentDetail> {
  const response = await send(`/api/documents/${documentId}`);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return documentResponseSchema.parse(await response.json()).document;
}

export async function deleteDocument(documentId: string): Promise<void> {
  const response = await send(`/api/documents/${documentId}`, { method: "DELETE" });
  if (response.status !== 204) {
    throw new ApiError(await readError(response), response.status);
  }
}

export async function retryIngestion(documentId: string): Promise<DocumentDetail> {
  const response = await send(`/api/documents/${documentId}/ingestion/retry`, { method: "POST" });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return documentResponseSchema.parse(await response.json()).document;
}

export async function downloadDocumentFile(documentId: string, versionId?: string): Promise<Blob> {
  const path = `/api/documents/${documentId}/download`;
  const url = clientEnv.apiBaseUrl
    ? new URL(`${clientEnv.apiBaseUrl}${path}`)
    : new URL(path, window.location.origin);
  if (versionId) {
    url.searchParams.set("versionId", versionId);
  }
  const response = await fetch(url, { credentials: "include" });
  notifyUnauthorized(`/api/documents/${documentId}/download`, response.status);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return response.blob();
}

export async function saveDocumentFile(documentId: string, fileName: string, versionId?: string): Promise<void> {
  const blob = await downloadDocumentFile(documentId, versionId);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.click();
  URL.revokeObjectURL(objectUrl);
}

type UploadFields = {
  file: File;
  title?: string;
  onProgress?: (ratio: number) => void;
};

function uploadForm(path: string, fields: UploadFields): Promise<DocumentDetail> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${clientEnv.apiBaseUrl}${path}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        fields.onProgress?.(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status === 401) {
        notifyUnauthorized(path, xhr.status);
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new ApiError(messageFrom(body, "The upload failed."), xhr.status));
        return;
      }
      const parsed = documentResponseSchema.safeParse(body);
      if (!parsed.success) {
        reject(new ApiError("The upload response could not be read.", xhr.status));
        return;
      }
      resolve(parsed.data.document);
    };
    xhr.onerror = () => reject(new ApiError("The upload failed.", 0));
    const form = new FormData();
    form.set("file", fields.file);
    if (fields.title?.trim()) {
      form.set("title", fields.title.trim());
    }
    xhr.send(form);
  });
}

export function uploadDocument(fields: UploadFields): Promise<DocumentDetail> {
  return uploadForm("/api/documents", fields);
}

export function uploadDocumentVersion(documentId: string, fields: UploadFields): Promise<DocumentDetail> {
  return uploadForm(`/api/documents/${documentId}/versions`, fields);
}

export async function listCollections(): Promise<CollectionSummary[]> {
  const response = await send("/api/collections");
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return collectionListResponseSchema.parse(await response.json()).collections;
}

export async function getCollection(collectionId: string): Promise<CollectionDetail> {
  const response = await send(`/api/collections/${collectionId}`);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return collectionResponseSchema.parse(await response.json()).collection;
}

export async function createCollection(name: string): Promise<CollectionDetail> {
  const response = await send("/api/collections", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return collectionResponseSchema.parse(await response.json()).collection;
}

export async function renameCollection(collectionId: string, name: string): Promise<CollectionDetail> {
  const response = await send(`/api/collections/${collectionId}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return collectionResponseSchema.parse(await response.json()).collection;
}

export async function deleteCollection(collectionId: string): Promise<void> {
  const response = await send(`/api/collections/${collectionId}`, { method: "DELETE" });
  if (response.status !== 204) {
    throw new ApiError(await readError(response), response.status);
  }
}

export async function addCollectionDocument(collectionId: string, documentId: string): Promise<void> {
  const response = await send(`/api/collections/${collectionId}/documents`, {
    method: "POST",
    body: JSON.stringify({ documentId }),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
}

export async function removeCollectionDocument(collectionId: string, documentId: string): Promise<void> {
  const response = await send(`/api/collections/${collectionId}/documents/${documentId}`, {
    method: "DELETE",
  });
  if (response.status !== 204) {
    throw new ApiError(await readError(response), response.status);
  }
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const response = await send("/api/conversations");
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return conversationListResponseSchema.parse(await response.json()).conversations;
}

export async function getConversation(conversationId: string): Promise<ConversationDetail> {
  const response = await send(`/api/conversations/${conversationId}`);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return conversationResponseSchema.parse(await response.json()).conversation;
}

export async function createConversation(input: CreateConversationInput): Promise<ConversationSummary> {
  const response = await send("/api/conversations", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  const body = (await response.json()) as { conversation?: unknown };
  return conversationSummarySchema.parse(body.conversation);
}

export async function sendChatMessage(conversationId: string, content: string): Promise<ChatTurnResponse> {
  const response = await send(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return chatTurnResponseSchema.parse(await response.json());
}

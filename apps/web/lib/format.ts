import type { ChatScopeName, ConversationSummary, DocumentSummary } from "@virallens/shared";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function fileKind(mimeType: string): string {
  if (mimeType === "application/pdf") {
    return "PDF";
  }
  const subtype = mimeType.split("/")[1];
  return subtype ? subtype.toUpperCase() : "File";
}

export function scopeLabel(scope: ChatScopeName): string {
  switch (scope) {
    case "document":
      return "One document";
    case "selected_documents":
      return "Selected documents";
    case "collection":
      return "Collection";
    case "library":
      return "Entire library";
  }
}

export function conversationContext(
  conversation: Pick<ConversationSummary, "scope" | "documentIds" | "collectionId">,
  documents: DocumentSummary[],
  collections: Array<{ id: string; name: string }>,
): string {
  if (conversation.scope === "library") {
    return "Entire library";
  }
  if (conversation.scope === "collection") {
    const collection = collections.find((item) => item.id === conversation.collectionId);
    return collection ? collection.name : "Collection unavailable";
  }
  const names = conversation.documentIds.map((id) => documents.find((document) => document.id === id)?.title);
  const resolved = names.filter((name): name is string => Boolean(name));
  if (conversation.scope === "document") {
    return resolved[0] ?? "Document unavailable";
  }
  if (resolved.length === 0) {
    return `${conversation.documentIds.length} documents`;
  }
  if (resolved.length <= 2) {
    return resolved.join(", ");
  }
  return `${resolved[0]}, ${resolved[1]} +${resolved.length - 2}`;
}

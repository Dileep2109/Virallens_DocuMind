"use client";

import type { CollectionSummary, ConversationSummary, DocumentSummary, PublicUser } from "@virallens/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, listCollections, listConversations, listDocuments, setUnauthorizedHandler } from "@/lib/api";
import { isProcessing } from "@/lib/status";

type WorkspaceData = {
  documents: DocumentSummary[];
  collections: CollectionSummary[];
  conversations: ConversationSummary[];
  ready: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceData | null>(null);

export function WorkspaceProvider({ children, onUnauthorized }: { children: ReactNode; onUnauthorized: () => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (quiet = false) => {
    try {
      const [nextDocuments, nextCollections, nextConversations] = await Promise.all([
        listDocuments(),
        listCollections(),
        listConversations(),
      ]);
      setDocuments(nextDocuments);
      setCollections(nextCollections);
      setConversations(nextConversations);
      setError(null);
    } catch (loadError) {
      if (!quiet) {
        setError(loadError instanceof Error ? loadError.message : "The workspace could not be loaded.");
      }
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(onUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [onUnauthorized]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      void refresh(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [refresh]);

  const processing = documents.some((document) => isProcessing(document));

  useEffect(() => {
    if (!processing) {
      return;
    }
    const timer = setInterval(() => {
      void refresh(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [processing, refresh]);

  const value = useMemo(
    () => ({ documents, collections, conversations, ready, error, refresh: () => refresh(false) }),
    [documents, collections, conversations, ready, error, refresh],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceData {
  const value = useContext(WorkspaceContext);
  if (!value) {
    throw new Error("Workspace data is only available after sign-in.");
  }
  return value;
}

export function accountLabel(user: PublicUser): string {
  const local = user.email.split("@")[0];
  return local && local.length > 0 ? local : user.email;
}

export function ApiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError || error instanceof Error) {
    return error.message;
  }
  return fallback;
}

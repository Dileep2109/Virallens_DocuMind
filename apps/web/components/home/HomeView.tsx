"use client";

import type { DocumentSummary } from "@virallens/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { UploadDropzone } from "@/components/UploadDropzone";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { createConversation } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { stashPendingQuestion } from "@/lib/pending-question";
import { libraryPhase, phaseBadgeClass, phaseLabel } from "@/lib/status";
import { cx } from "@/lib/cx";

const prompts = [
  "Summarize the main points across my library.",
  "Which dates, deadlines, or amounts are stated?",
  "What obligations or action items appear?",
  "Where do these documents disagree?",
];

export function HomeView() {
  const router = useRouter();
  const { documents, collections, conversations, ready } = useWorkspace();
  const [promptError, setPromptError] = useState<string | null>(null);
  const searchable = documents.filter((document) => document.searchable);
  const recentDocuments = [...documents].sort((left, right) => (left.updatedAt < right.updatedAt ? 1 : -1)).slice(0, 4);
  const recentConversations = conversations.slice(0, 4);
  const recentCollections = collections.slice(0, 3);

  async function askLibrary(prompt: string) {
    setPromptError(null);
    try {
      const conversation = await createConversation({
        scope: "library",
        title: prompt.slice(0, 80),
      });
      stashPendingQuestion(conversation.id, prompt);
      router.push(`/chat/${conversation.id}`);
    } catch (error) {
      setPromptError(error instanceof Error ? error.message : "The chat could not be started.");
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-6 sm:px-8 sm:py-8">
      <header className="max-w-2xl">
        <h1 className="font-wordmark text-4xl leading-tight text-ink sm:text-5xl">What should we look up?</h1>
        <p className="mt-3 text-base leading-relaxed text-muted">
          DocuMind keeps your PDFs in a private library and answers from the pages it has finished reading. A saved
          file is not ready for questions until that step succeeds.
        </p>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
        <div className="flex flex-col gap-6">
          <UploadDropzone prominent />
          <section aria-labelledby="prompts-title">
            <h2 id="prompts-title" className="text-sm font-semibold text-ink">
              Try a question
            </h2>
            <p className="mt-1 text-sm text-muted">
              {searchable.length > 0
                ? "These open a chat across documents that are ready."
                : "Questions stay unavailable until at least one document is ready."}
            </p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {prompts.map((prompt) => (
                <li key={prompt}>
                  <button
                    type="button"
                    disabled={searchable.length === 0}
                    onClick={() => void askLibrary(prompt)}
                    className="h-full w-full rounded-xl border border-line bg-card px-3 py-3 text-left text-sm leading-relaxed text-ink hover:border-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                </li>
              ))}
            </ul>
            {promptError ? (
              <p role="alert" className="mt-3 text-sm text-danger">
                {promptError}
              </p>
            ) : null}
          </section>
        </div>

        <div className="flex flex-col gap-4">
          <section className="rounded-xl border border-line bg-card px-3 py-3">
            <ListHeading title="Recent documents" href="/documents" />
            {recentDocuments.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted">{ready ? "Upload a PDF to start a library." : "Loading documents…"}</p>
            ) : (
              <ul>
                {recentDocuments.map((document) => (
                  <li key={document.id}>
                    <DocumentRow document={document} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border border-line bg-card px-3 py-3">
            <ListHeading title="Recent conversations" href="/history" />
            {recentConversations.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted">
                {ready ? "Start a chat when a document is ready." : "Loading conversations…"}
              </p>
            ) : (
              <ul>
                {recentConversations.map((conversation) => (
                  <li key={conversation.id}>
                    <Link href={`/chat/${conversation.id}`} className="block rounded-lg px-2 py-2 hover:bg-paper">
                      <span className="block truncate text-sm font-medium text-ink">{conversation.title}</span>
                      <span className="mt-0.5 block text-xs text-muted">{formatDate(conversation.updatedAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border border-line bg-card px-3 py-3">
            <ListHeading title="Collections" href="/collections" />
            {recentCollections.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted">
                {ready ? "Group documents without moving them out of the library." : "Loading collections…"}
              </p>
            ) : (
              <ul>
                {recentCollections.map((collection) => (
                  <li key={collection.id}>
                    <Link
                      href={`/collections?collection=${collection.id}`}
                      className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-paper"
                    >
                      <span className="truncate text-sm font-medium text-ink">{collection.name}</span>
                      <span className="shrink-0 text-xs text-muted">
                        {collection.documentCount} {collection.documentCount === 1 ? "document" : "documents"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function ListHeading({ title, href }: { title: string; href: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-2">
      <h2 className="text-sm font-semibold text-ink">{title}</h2>
      <Link href={href} className="text-xs font-medium text-accent">
        View all
      </Link>
    </div>
  );
}

function DocumentRow({ document }: { document: DocumentSummary }) {
  const phase = libraryPhase(document);
  return (
    <Link href={`/documents/${document.id}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-paper">
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-ink">{document.title}</span>
        <span className="mt-0.5 block text-xs text-muted">{formatDate(document.updatedAt)}</span>
      </span>
      <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", phaseBadgeClass(phase))}>
        {phaseLabel(phase)}
      </span>
    </Link>
  );
}

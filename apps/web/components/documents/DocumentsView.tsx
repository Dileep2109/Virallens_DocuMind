"use client";

import type { DocumentSummary } from "@virallens/shared";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { UploadDropzone } from "@/components/UploadDropzone";
import { Alert, ConfirmDialog, EmptyState, LoadingBlock, Menu, PageHeader } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { createConversation, deleteDocument, retryIngestion, saveDocumentFile } from "@/lib/api";
import { fileKind, formatBytes, formatDate } from "@/lib/format";
import { cx } from "@/lib/cx";
import { libraryPhase, phaseBadgeClass, phaseLabel } from "@/lib/status";

type FilterName = "all" | "searchable" | "processing" | "stored" | "failed";
type ViewName = "list" | "grid";

const filters: Array<{ id: FilterName; label: string }> = [
  { id: "all", label: "All" },
  { id: "searchable", label: "Ready" },
  { id: "processing", label: "Processing" },
  { id: "stored", label: "Stored" },
  { id: "failed", label: "Failed" },
];

function matchesFilter(document: DocumentSummary, filter: FilterName): boolean {
  const phase = libraryPhase(document);
  if (filter === "all") {
    return true;
  }
  if (filter === "processing") {
    return phase === "processing" || phase === "uploading";
  }
  if (filter === "failed") {
    return phase === "failed" || phase === "upload-failed";
  }
  return phase === filter;
}

export function DocumentsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { documents, ready, refresh } = useWorkspace();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const [filter, setFilter] = useState<FilterName>("all");
  const [view, setView] = useState<ViewName>("list");
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DocumentSummary | null>(null);
  const [pending, setPending] = useState(false);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return documents.filter((document) => {
      const haystack = `${document.title} ${document.originalFilename}`.toLowerCase();
      return matchesFilter(document, filter) && (!needle || haystack.includes(needle));
    });
  }, [documents, filter, query]);

  async function onChat(document: DocumentSummary) {
    const conversation = await createConversation({ scope: "document", documentId: document.id });
    router.push(`/chat/${conversation.id}`);
  }

  async function onDelete() {
    if (!pendingDelete) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await deleteDocument(pendingDelete.id);
      setPendingDelete(null);
      await refresh();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "The document could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Documents"
        description="Files are saved as soon as the upload finishes. You can ask questions once reading finishes. A document can sit in more than one collection."
      />
      <UploadDropzone />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search documents</span>
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by title or filename"
            className="w-full rounded-lg border border-line bg-card py-2 pr-3 pl-9 text-sm outline-none"
          />
        </label>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-line bg-card p-0.5" role="group" aria-label="Layout">
            <button
              type="button"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
              className={cx("rounded-md p-1.5", view === "list" ? "bg-accent-soft text-accent" : "text-muted")}
            >
              <span className="sr-only">List view</span>
              <Icon name="list" />
            </button>
            <button
              type="button"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
              className={cx("rounded-md p-1.5", view === "grid" ? "bg-accent-soft text-accent" : "text-muted")}
            >
              <span className="sr-only">Grid view</span>
              <Icon name="grid" />
            </button>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
            className={cx(
              "rounded-full px-3 py-1 text-xs font-medium",
              filter === item.id ? "bg-accent text-on-accent" : "bg-card text-muted ring-1 ring-line",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {!ready ? <LoadingBlock label="Loading documents…" /> : null}
      {ready && documents.length === 0 ? (
        <EmptyState title="No documents yet" body="Upload a PDF above. It appears here as soon as it is saved, and you can ask questions once it is ready." />
      ) : null}
      {ready && documents.length > 0 && visible.length === 0 ? (
        <EmptyState title="No documents match" body="Try another status or clear the search." />
      ) : null}
      {visible.length > 0 ? (
        <ul className={view === "grid" ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3" : "flex flex-col gap-2"}>
          {visible.map((document) => (
            <li key={document.id}>
              <DocumentCard
                document={document}
                layout={view}
                onOpen={() => router.push(`/documents/${document.id}`)}
                onChat={() => void onChat(document).catch((chatError: unknown) => setError(chatError instanceof Error ? chatError.message : "The chat could not be started."))}
                onDownload={() =>
                  void saveDocumentFile(document.id, document.originalFilename).catch((downloadError: unknown) =>
                    setError(downloadError instanceof Error ? downloadError.message : "The download could not be started."),
                  )
                }
                onRetry={() =>
                  void retryIngestion(document.id)
                    .then(() => refresh())
                    .catch((retryError: unknown) =>
                      setError(retryError instanceof Error ? retryError.message : "Processing could not be started again."),
                    )
                }
                onDelete={() => setPendingDelete(document)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {pendingDelete ? (
        <ConfirmDialog
          title="Delete this document permanently?"
          body="All versions, extracted text, and stored files will be removed. Collections that included it will keep their other documents."
          confirmLabel="Delete permanently"
          pending={pending}
          onConfirm={() => void onDelete()}
          onClose={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  );
}

function DocumentCard({
  document,
  layout,
  onOpen,
  onChat,
  onDownload,
  onRetry,
  onDelete,
}: {
  document: DocumentSummary;
  layout: ViewName;
  onOpen: () => void;
  onChat: () => void;
  onDownload: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const phase = libraryPhase(document);
  return (
    <article className="flex h-full items-start gap-3 rounded-xl border border-line bg-card px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-muted">
            {fileKind(document.mimeType)}
          </span>
          <span className={cx("rounded-full px-2 py-0.5 text-[11px] font-medium", phaseBadgeClass(phase))}>{phaseLabel(phase)}</span>
        </div>
        <Link href={`/documents/${document.id}`} className="mt-2 block truncate text-sm font-semibold text-ink hover:text-accent">
          {document.title}
        </Link>
        <p className="mt-1 truncate text-xs text-muted">{document.originalFilename}</p>
        <p className={cx("mt-2 text-xs text-muted", layout === "grid" ? "" : "sm:truncate")}>
          {formatBytes(document.fileSize)} · {formatDate(document.createdAt)} ·{" "}
          {document.activeVersionNumber ? `Version ${document.activeVersionNumber}` : "No active version"}
        </p>
      </div>
      <Menu
        label={`Actions for ${document.title}`}
        items={[
          { label: "Open", onSelect: onOpen },
          { label: "Download", onSelect: onDownload, disabled: document.status !== "READY", hint: document.status === "READY" ? undefined : "Available after the file is stored" },
          {
            label: "Chat about this document",
            onSelect: onChat,
            disabled: !document.searchable,
            hint: document.searchable ? undefined : "Available once the document is ready",
          },
          {
            label: "Retry processing",
            onSelect: onRetry,
            disabled: phase !== "failed",
            hint: phase === "failed" ? undefined : "Available when processing fails",
          },
          { label: "Delete", onSelect: onDelete, danger: true },
        ]}
      />
    </article>
  );
}

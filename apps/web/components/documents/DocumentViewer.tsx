"use client";

import type { DocumentDetail, DocumentVersion } from "@virallens/shared";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Button, ConfirmDialog, LoadingBlock, fieldClass } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";
import {
  createConversation,
  deleteDocument,
  downloadDocumentFile,
  getDocument,
  retryIngestion,
  saveDocumentFile,
  uploadDocumentVersion,
} from "@/lib/api";
import { fileKind, formatBytes, formatDateTime } from "@/lib/format";
import { libraryPhase, phaseBadgeClass, phaseDetail, phaseLabel } from "@/lib/status";
import { cx } from "@/lib/cx";

function canPreview(version: DocumentVersion | undefined): boolean {
  return version?.status === "READY" || version?.status === "SUPERSEDED";
}

function pdfViewerSrc(url: string, page: number, zoom: string): string {
  const params = new URLSearchParams();
  params.set("page", String(page));
  if (zoom === "page-width") {
    // Chrome and Edge honor Adobe view=FitH. Firefox PDF.js honors zoom=page-width.
    params.set("view", "FitH");
    params.set("zoom", "page-width");
  } else if (/^\d+$/.test(zoom)) {
    params.set("zoom", zoom);
  }
  return `${url}#${params.toString()}`;
}

function versionStatusText(version: DocumentVersion, documentSearchable: boolean): string {
  if (version.isActive && documentSearchable) {
    return "Ready";
  }
  if (version.ingestionStatus === "READY") {
    return "Saved";
  }
  return phaseLabel(
    libraryPhase({
      status: version.status,
      searchable: false,
      ingestionStatus: version.ingestionStatus,
    }),
  );
}

export function DocumentViewer() {
  const params = useParams<{ id: string }>();
  const documentId = params.id;
  const searchParams = useSearchParams();
  const router = useRouter();
  const { refresh } = useWorkspace();
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ versionId: string; url: string } | null>(null);
  const [previewError, setPreviewError] = useState<{ versionId: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [versionProgress, setVersionProgress] = useState<number | null>(null);

  const requestedVersion = searchParams.get("versionId");
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const zoom = searchParams.get("zoom") ?? "100";
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const loading = loadedFor !== documentId;

  useEffect(() => {
    let cancelled = false;
    void getDocument(documentId)
      .then((document) => {
        if (!cancelled) {
          setDetail(document);
          setError(null);
          setLoadedFor(documentId);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "The document could not be opened.");
          setLoadedFor(documentId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  const selected =
    detail?.versions.find((version) => version.id === requestedVersion) ??
    detail?.versions.find((version) => version.isActive) ??
    detail?.versions[0];
  const selectedId = selected?.id;
  const previewable = canPreview(selected);
  const livePhase = detail ? libraryPhase(detail) : null;

  useEffect(() => {
    if (!selectedId || !previewable) {
      return;
    }
    let cancelled = false;
    const held = { url: null as string | null };
    void downloadDocumentFile(documentId, selectedId)
      .then((blob) => {
        if (cancelled) {
          return;
        }
        held.url = URL.createObjectURL(blob);
        setPreview({ versionId: selectedId, url: held.url });
      })
      .catch((downloadError: unknown) => {
        if (!cancelled) {
          setPreviewError({
            versionId: selectedId,
            message: downloadError instanceof Error ? downloadError.message : "The preview could not be loaded.",
          });
        }
      });
    return () => {
      cancelled = true;
      if (held.url) {
        URL.revokeObjectURL(held.url);
      }
    };
  }, [documentId, previewable, selectedId]);

  useEffect(() => {
    if (livePhase !== "processing" && livePhase !== "uploading") {
      return;
    }
    const timer = setInterval(() => {
      void getDocument(documentId)
        .then((document) => setDetail(document))
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [documentId, livePhase]);

  function replaceQuery(next: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value) {
        params.set(key, value);
      } else {
        params.delete(key);
      }
    }
    router.replace(`/documents/${documentId}?${params.toString()}`, { scroll: false });
  }

  function commitPage(value: string) {
    const next = Math.max(1, Number(value) || 1);
    setPageDraft(null);
    if (next !== page) {
      replaceQuery({ page: String(next) });
    }
  }

  async function onChat() {
    if (!detail) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const conversation = await createConversation({ scope: "document", documentId: detail.id });
      router.push(`/chat/${conversation.id}`);
    } catch (chatError) {
      setError(chatError instanceof Error ? chatError.message : "The chat could not be started.");
      setPending(false);
    }
  }

  async function onAddVersion(file: File) {
    setPending(true);
    setError(null);
    setVersionProgress(0);
    try {
      const document = await uploadDocumentVersion(documentId, {
        file,
        onProgress: setVersionProgress,
      });
      setDetail(document);
      await refresh();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "The new version could not be uploaded.");
    } finally {
      setVersionProgress(null);
      setPending(false);
    }
  }

  async function onDelete() {
    setPending(true);
    try {
      await deleteDocument(documentId);
      await refresh();
      router.push("/documents");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "The document could not be deleted.");
      setPending(false);
    }
  }

  if (loading) {
    return (
      <div className="px-6 py-8">
        <LoadingBlock label="Loading document…" />
      </div>
    );
  }

  if (!detail || !selected) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-8">
        <Alert>{error ?? "The document could not be opened."}</Alert>
        <Link href="/documents" className="mt-4 inline-block text-sm font-medium text-accent">
          Back to documents
        </Link>
      </div>
    );
  }

  const phase = libraryPhase(detail);
  const previewUrl = preview && preview.versionId === selectedId ? preview.url : null;
  const visiblePreviewError = previewError && previewError.versionId === selectedId ? previewError.message : null;
  const previewSrc = previewUrl ? pdfViewerSrc(previewUrl, page, zoom) : null;
  const requestedVersionMissing = Boolean(
    requestedVersion && !detail.versions.some((version) => version.id === requestedVersion),
  );

  return (
    <div className="flex min-h-full flex-col md:h-full md:min-h-0 md:flex-row">
      <section className="flex min-h-[70vh] flex-1 flex-col border-line md:min-h-0 md:border-r">
        <div className="flex flex-col gap-2 border-b border-line px-3 py-3 sm:px-4 md:flex-row md:flex-wrap md:items-center">
          <div className="flex min-w-0 items-center gap-2 md:flex-1">
            <Link href="/documents" className="shrink-0 text-sm text-muted hover:text-ink">
              Documents
            </Link>
            <span className="text-muted">/</span>
            <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{detail.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              Page
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={pageDraft ?? String(page)}
                onChange={(event) => setPageDraft(event.target.value)}
                onBlur={(event) => commitPage(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitPage(event.currentTarget.value);
                  }
                }}
                className="w-16 rounded-lg border border-line bg-card px-2 py-1.5 text-sm text-ink"
              />
            </label>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="secondary" onClick={() => replaceQuery({ page: String(Math.max(1, page - 1)) })}>
                Previous
              </Button>
              <Button size="sm" variant="secondary" onClick={() => replaceQuery({ page: String(page + 1) })}>
                Next
              </Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted">
              Zoom
              <select
                value={zoom === "page-width" || /^\d+$/.test(zoom) ? zoom : "100"}
                onChange={(event) => replaceQuery({ zoom: event.target.value })}
                className="rounded-lg border border-line bg-card px-2 py-1.5 text-sm text-ink"
              >
                <option value="75">75%</option>
                <option value="100">100%</option>
                <option value="125">125%</option>
                <option value="150">150%</option>
                <option value="page-width">Fit width</option>
              </select>
            </label>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col bg-paper p-3">
          {!previewable ? (
            <div className="flex h-full min-h-64 items-center justify-center rounded-xl border border-dashed border-line bg-card px-6 text-center">
              <p className="max-w-sm text-sm leading-relaxed text-muted">
                This version is not stored yet, so there is nothing to preview.
              </p>
            </div>
          ) : null}
          {previewable && visiblePreviewError ? <Alert>{visiblePreviewError}</Alert> : null}
          {previewable && !previewUrl && !visiblePreviewError ? <LoadingBlock label="Loading preview…" /> : null}
          {previewSrc ? (
            <iframe
              key={`${selected.id}-${page}-${zoom}`}
              src={previewSrc}
              title={`Preview of ${detail.title}, page ${page}`}
              className="min-h-[70dvh] w-full flex-1 rounded-lg border-0 bg-card md:min-h-0"
            />
          ) : null}
        </div>
        <p className="px-4 pb-3 text-xs text-muted">
          Fit width uses the browser viewer’s fit-to-width setting. Previous and Next open that page again.
        </p>
      </section>

      <aside className="w-full shrink-0 overflow-y-auto px-4 py-5 md:w-80">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-medium text-muted">{fileKind(detail.mimeType)}</span>
          <span className={cx("rounded-full px-2 py-0.5 text-[11px] font-medium", phaseBadgeClass(phase))}>{phaseLabel(phase)}</span>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-muted">{phaseDetail(phase)}</p>
        {detail.ingestionError ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {detail.ingestionError}
          </p>
        ) : null}
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted">File</dt>
            <dd className="mt-0.5 break-all text-ink">{detail.originalFilename}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Size</dt>
            <dd className="mt-0.5 text-ink">{formatBytes(detail.fileSize)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Uploaded</dt>
            <dd className="mt-0.5 text-ink">{formatDateTime(detail.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Updated</dt>
            <dd className="mt-0.5 text-ink">{formatDateTime(detail.updatedAt)}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          We are reading the text, including scanned pages. You can ask questions when this document is ready. If a scanned page cannot be read, some of its text may be missing.
        </p>

        {requestedVersionMissing ? (
          <div className="mt-4">
            <Alert tone="warning">That version is no longer on this document. Showing the current version instead.</Alert>
          </div>
        ) : null}
        <label className="mt-5 flex flex-col gap-1.5 text-sm font-medium text-ink">
          Version
          <select
            value={selected.id}
            onChange={(event) => replaceQuery({ versionId: event.target.value })}
            className={fieldClass}
          >
            {detail.versions.map((version) => (
              <option key={version.id} value={version.id}>
                Version {version.versionNumber}
                {version.isActive ? " · current" : ""} · {versionStatusText(version, detail.searchable)}
              </option>
            ))}
          </select>
        </label>
        <ul className="mt-3 flex flex-col gap-2">
          {detail.versions.map((version) => (
            <li key={version.id} className="rounded-lg border border-line px-3 py-2 text-xs text-muted">
              <p className="font-medium text-ink">
                Version {version.versionNumber}
                {version.isActive ? " · current" : ""}
              </p>
              <p className="mt-1">
                {version.originalFilename} · {formatBytes(version.fileSize)}
              </p>
              {version.failureReason ? <p className="mt-1 text-danger">{version.failureReason}</p> : null}
              {version.ingestionError ? <p className="mt-1 text-danger">{version.ingestionError}</p> : null}
            </li>
          ))}
        </ul>

        <div className="mt-5 flex flex-col gap-2">
          <Button onClick={() => void onChat()} disabled={pending || !detail.searchable}>
            {detail.searchable ? "Chat about this document" : "Chat is available when this document is ready"}
          </Button>
          <Button
            variant="secondary"
            disabled={pending || !canPreview(selected)}
            onClick={() =>
              void saveDocumentFile(detail.id, selected.originalFilename, selected.id).catch((downloadError: unknown) =>
                setError(downloadError instanceof Error ? downloadError.message : "The download could not be started."),
              )
            }
          >
            Download this version
          </Button>
          {phase === "failed" ? (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                void retryIngestion(detail.id)
                  .then((document) => {
                    setDetail(document);
                    return refresh();
                  })
                  .catch((retryError: unknown) =>
                    setError(retryError instanceof Error ? retryError.message : "Processing could not be started again."),
                  )
              }
            >
              Retry processing
            </Button>
          ) : null}
        </div>

        <form className="mt-6 border-t border-line pt-5">
          <h2 className="text-sm font-semibold text-ink">Add a version</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            This adds a version to {detail.title}. It does not create another document.
          </p>
          <input
            type="file"
            accept="application/pdf,.pdf"
            disabled={pending}
            className="mt-3 block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:text-sm file:font-medium file:text-accent"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) {
                void onAddVersion(file);
              }
            }}
          />
          {versionProgress !== null ? (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.round(versionProgress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-accent" style={{ width: `${Math.round(versionProgress * 100)}%` }} />
            </div>
          ) : null}
        </form>

        {error ? (
          <div className="mt-4">
            <Alert>{error}</Alert>
          </div>
        ) : null}
        <button type="button" className="mt-6 text-sm font-medium text-danger" onClick={() => setConfirmDelete(true)}>
          Delete document
        </button>
      </aside>
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete this document permanently?"
          body="All versions, extracted text, and stored files will be removed."
          confirmLabel="Delete permanently"
          pending={pending}
          onConfirm={() => void onDelete()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  );
}

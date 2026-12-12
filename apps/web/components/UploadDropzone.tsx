"use client";

import { useState } from "react";
import type { DragEvent } from "react";
import { addCollectionDocument, ApiError, retryIngestion, uploadDocument } from "@/lib/api";
import { cx } from "@/lib/cx";
import { libraryPhase, phaseDetail, phaseLabel } from "@/lib/status";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";

type UploadItem = {
  localId: string;
  file: File;
  title?: string;
  progress: number;
  error: string | null;
  documentId: string | null;
};

function isPdf(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

export function UploadDropzone({
  prominent = false,
  collectionId,
  onAdded,
}: {
  prominent?: boolean;
  collectionId?: string;
  onAdded?: () => Promise<void> | void;
}) {
  const { documents, refresh } = useWorkspace();
  const [title, setTitle] = useState("");
  const [dragging, setDragging] = useState(false);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function addToCollection(documentId: string): Promise<void> {
    if (!collectionId) {
      return;
    }
    await addCollectionDocument(collectionId, documentId);
    await onAdded?.();
  }

  async function uploadOne(item: UploadItem): Promise<void> {
    setItems((current) => current.map((entry) => (entry.localId === item.localId ? { ...entry, error: null, progress: item.documentId ? 1 : 0 } : entry)));
    let storedId = item.documentId;
    try {
      if (!storedId) {
        const document = await uploadDocument({
          file: item.file,
          title: item.title,
          onProgress: (ratio) => {
            setItems((current) => current.map((entry) => (entry.localId === item.localId ? { ...entry, progress: ratio } : entry)));
          },
        });
        storedId = document.id;
      }
      setItems((current) =>
        current.map((entry) =>
          entry.localId === item.localId ? { ...entry, progress: 1, documentId: storedId, error: null } : entry,
        ),
      );
      if (collectionId && storedId) {
        await addToCollection(storedId);
      }
      await refresh();
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "The upload failed.";
      setItems((current) =>
        current.map((entry) =>
          entry.localId === item.localId
            ? {
                ...entry,
                documentId: storedId,
                progress: storedId ? 1 : entry.progress,
                error: storedId ? `${message} The file is in your library, but it is not in this collection yet.` : message,
              }
            : entry,
        ),
      );
    }
  }

  async function acceptFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    const pdfs = files.filter(isPdf);
    if (pdfs.length !== files.length) {
      setNotice("Only PDF files can be uploaded.");
    } else {
      setNotice(null);
    }
    if (pdfs.length === 0 || busy) {
      return;
    }
    const titled = title.trim();
    const nextItems = pdfs.map((file, index) => ({
      localId: `${file.name}-${file.size}-${Date.now()}-${index}`,
      file,
      title: index === 0 && titled ? titled : undefined,
      progress: 0,
      error: null,
      documentId: null,
    }));
    setItems((current) => [...nextItems, ...current].slice(0, 8));
    if (pdfs.length > 1 && titled) {
      setNotice("The optional title was applied to the first file. The others keep their filenames.");
    }
    setTitle("");
    setBusy(true);
    for (const item of nextItems) {
      await uploadOne(item);
    }
    setBusy(false);
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    void acceptFiles(event.dataTransfer.files);
  }

  return (
    <section aria-labelledby="upload-title" className="rounded-xl border border-line bg-card">
      <div className={cx("px-4 py-4 sm:px-5", prominent && "sm:px-6 sm:py-5")}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="upload-title" className="text-sm font-semibold text-ink">
              {collectionId ? "Upload documents" : "Upload a PDF"}
            </h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">
              {collectionId
                ? "Each PDF is stored as a document you own, then added to this collection. It can also belong to other collections."
                : "The file is saved first. You can ask questions about it once it is ready."}
            </p>
          </div>
        </div>
        <label className="mt-4 block text-sm font-medium text-ink">
          Title for the next single file
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={200}
            placeholder="Optional"
            className="mt-1.5 w-full rounded-lg border border-line bg-paper px-3 py-2 font-normal text-ink outline-none placeholder:text-muted/70"
          />
        </label>
        <label
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cx(
            "mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 text-center",
            prominent ? "min-h-36" : "min-h-24",
            dragging ? "border-accent bg-accent-soft" : "border-line bg-paper hover:border-accent/50",
          )}
        >
          <Icon name="file" className="size-5 text-accent" />
          <span className="mt-2 text-sm font-medium text-ink">Drop a PDF here, or browse</span>
          <span className="mt-1 text-xs text-muted">One new document per file. Adding a version happens inside a document.</span>
          <input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            onChange={(event) => {
              const files = event.target.files;
              if (files) {
                void acceptFiles(files);
              }
              event.target.value = "";
            }}
          />
        </label>
        {notice ? <p className="mt-3 text-sm text-muted">{notice}</p> : null}
        {items.length > 0 ? (
          <ul className="mt-4 flex flex-col gap-2">
            {items.map((item) => {
              const live = item.documentId ? documents.find((document) => document.id === item.documentId) : null;
              const phase = live ? libraryPhase(live) : null;
              return (
                <li key={item.localId} className="rounded-lg border border-line bg-paper px-3 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{item.file.name}</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {item.error
                          ? item.error
                          : phase
                            ? `${phaseLabel(phase)}. ${phaseDetail(phase)}`
                            : item.progress < 1
                              ? `Uploading ${Math.round(item.progress * 100)}%`
                              : "Stored. Waiting for the library to refresh."}
                      </p>
                    </div>
                    {item.error ? (
                      <Button size="sm" variant="secondary" onClick={() => void uploadOne(item)}>
                        <Icon name="retry" className="size-3.5" />
                        {item.documentId ? "Retry add" : "Retry"}
                      </Button>
                    ) : null}
                    {phase === "failed" && item.documentId ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const documentId = item.documentId;
                          if (!documentId) {
                            return;
                          }
                          void retryIngestion(documentId)
                            .then(() => refresh())
                            .catch((error: unknown) => {
                              setNotice(error instanceof Error ? error.message : "Processing could not be started again.");
                            });
                        }}
                      >
                        Retry processing
                      </Button>
                    ) : null}
                  </div>
                  {!phase && !item.error ? (
                    <div
                      className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(item.progress * 100)}
                      aria-label={`Upload progress for ${item.file.name}`}
                    >
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

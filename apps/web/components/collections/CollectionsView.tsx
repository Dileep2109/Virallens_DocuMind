"use client";

import type { CollectionDetail } from "@virallens/shared";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { UploadDropzone } from "@/components/UploadDropzone";
import { Alert, Button, ConfirmDialog, EmptyState, LoadingBlock, PageHeader, fieldClass } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";
import {
  addCollectionDocument,
  createCollection,
  createConversation,
  deleteCollection,
  getCollection,
  removeCollectionDocument,
  renameCollection,
} from "@/lib/api";
import { formatDate } from "@/lib/format";
import { libraryPhase, phaseBadgeClass, phaseLabel } from "@/lib/status";
import { cx } from "@/lib/cx";

export function CollectionsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedId = searchParams.get("collection");
  const { documents, collections, ready, refresh } = useWorkspace();
  const [detail, setDetail] = useState<CollectionDetail | null>(null);
  const [name, setName] = useState("");
  const [rename, setRename] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    let cancelled = false;
    void getCollection(selectedId)
      .then((collection) => {
        if (!cancelled) {
          setDetail(collection);
          setRename(collection.name);
          setDetailError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(loadError instanceof Error ? loadError.message : "The collection could not be opened.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  function select(id: string | null) {
    router.replace(id ? `/collections?collection=${id}` : "/collections", { scroll: false });
  }

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const collection = await createCollection(name.trim());
      setName("");
      await refresh();
      select(collection.id);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "The collection could not be created.");
    } finally {
      setPending(false);
    }
  }

  async function onRename(event: FormEvent) {
    event.preventDefault();
    if (!detail) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const collection = await renameCollection(detail.id, rename.trim());
      setDetail(collection);
      await refresh();
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "The collection could not be renamed.");
    } finally {
      setPending(false);
    }
  }

  async function onDelete() {
    if (!detail) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await deleteCollection(detail.id);
      setDetail(null);
      setConfirmDelete(false);
      await refresh();
      select(null);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "The collection could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!detail || !documentId) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await addCollectionDocument(detail.id, documentId);
      setDocumentId("");
      setDetail(await getCollection(detail.id));
      await refresh();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "The document could not be added.");
    } finally {
      setPending(false);
    }
  }

  async function onRemove(memberId: string) {
    if (!detail) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await removeCollectionDocument(detail.id, memberId);
      setDetail(await getCollection(detail.id));
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "The document could not be removed from the collection.");
    } finally {
      setPending(false);
    }
  }

  async function onAsk() {
    if (!detail) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const conversation = await createConversation({ scope: "collection", collectionId: detail.id });
      router.push(`/chat/${conversation.id}`);
    } catch (askError) {
      setError(askError instanceof Error ? askError.message : "The chat could not be started.");
      setPending(false);
    }
  }

  const memberIds = new Set(detail?.documents.map((document) => document.id) ?? []);
  const available = documents.filter((document) => !memberIds.has(document.id));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Collections"
        description="Upload PDFs into a collection, or add documents you already own. A document can belong to more than one collection. Removing it here leaves the file in your library and in any other collection."
      />
      <form onSubmit={(event) => void onCreate(event)} className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium text-ink">
          New collection
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            required
            placeholder="Collection name"
            className={fieldClass}
          />
        </label>
        <Button type="submit" disabled={pending || name.trim().length === 0}>
          {pending ? "Please wait…" : "Create collection"}
        </Button>
      </form>
      <p className="text-sm text-muted">Descriptions are not stored. Collections are identified by name.</p>
      {error ? <Alert>{error}</Alert> : null}
      {!ready ? <LoadingBlock label="Loading collections…" /> : null}
      {ready && collections.length === 0 ? (
        <EmptyState
          title="No collections yet"
          body="Create one to group documents for a focused chat. The same document can be added to other collections later."
        />
      ) : null}
      {collections.length > 0 ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <ul className="flex flex-col gap-2">
            {collections.map((collection) => {
              const current = collection.id === selectedId;
              return (
                <li key={collection.id}>
                  <button
                    type="button"
                    onClick={() => select(collection.id)}
                    aria-current={current ? "true" : undefined}
                    className={cx(
                      "flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left",
                      current ? "border-accent bg-accent-soft" : "border-line bg-card hover:border-accent/30",
                    )}
                  >
                    <span>
                      <span className="block text-sm font-medium text-ink">{collection.name}</span>
                      <span className="mt-1 block text-xs text-muted">Updated {formatDate(collection.updatedAt)}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-muted">
                      {collection.documentCount} {collection.documentCount === 1 ? "document" : "documents"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <section className="rounded-xl border border-line bg-card p-4 sm:p-5">
            {!selectedId ? <p className="text-sm text-muted">Select a collection to see its documents.</p> : null}
            {detailError ? <Alert>{detailError}</Alert> : null}
            {selectedId && detail?.id !== selectedId && !detailError ? <LoadingBlock label="Loading collection…" /> : null}
            {detail && detail.id === selectedId ? (
              <div className="flex flex-col gap-5">
                <form onSubmit={(event) => void onRename(event)} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium text-ink">
                    Name
                    <input value={rename} onChange={(event) => setRename(event.target.value)} maxLength={200} required className={fieldClass} />
                  </label>
                  <Button type="submit" variant="secondary" disabled={pending || rename.trim().length === 0}>
                    Save name
                  </Button>
                </form>
                <UploadDropzone
                  collectionId={detail.id}
                  onAdded={async () => {
                    setDetail(await getCollection(detail.id));
                  }}
                />
                <div>
                  <h2 className="text-sm font-semibold text-ink">Documents in this collection</h2>
                  {detail.documents.length === 0 ? (
                    <p className="mt-2 text-sm text-muted">This collection is empty. Upload PDFs above, or add documents from your library.</p>
                  ) : (
                    <ul className="mt-3 flex flex-col gap-2">
                      {detail.documents.map((document) => {
                        const live = documents.find((item) => item.id === document.id);
                        const phase = live ? libraryPhase(live) : null;
                        return (
                          <li key={document.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium text-ink">{document.title}</span>
                              <span className="block truncate text-xs text-muted">{document.originalFilename}</span>
                              {phase ? (
                                <span className={cx("mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium", phaseBadgeClass(phase))}>
                                  {phaseLabel(phase)}
                                </span>
                              ) : null}
                            </span>
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => void onRemove(document.id)}
                              className="shrink-0 text-sm font-medium text-accent disabled:opacity-50"
                            >
                              Remove
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <form onSubmit={(event) => void onAdd(event)} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium text-ink">
                    Add an existing document
                    <select value={documentId} onChange={(event) => setDocumentId(event.target.value)} className={fieldClass}>
                      <option value="">Choose a document</option>
                      {available.map((document) => (
                        <option key={document.id} value={document.id}>
                          {document.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button type="submit" disabled={pending || documentId.length === 0}>
                    Add to collection
                  </Button>
                </form>
                <p className="text-xs leading-relaxed text-muted">
                  Documents already in other collections can be added here too. Removing one only takes it out of this collection.
                </p>
                {available.length === 0 && documents.length > 0 ? (
                  <p className="text-sm text-muted">Every library document is already in this collection.</p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void onAsk()} disabled={pending}>
                    Chat about this collection
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirmDelete(true)} disabled={pending}>
                    Delete collection
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete this collection?"
          body="The documents stay in your library and in any other collection. Only this grouping is removed."
          confirmLabel="Delete collection"
          pending={pending}
          onConfirm={() => void onDelete()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  );
}

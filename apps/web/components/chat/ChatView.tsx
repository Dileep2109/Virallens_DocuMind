"use client";

import type { ChatCitation, ChatMessage, ChatScopeName, RetrievalReason } from "@virallens/shared";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { MarkdownMessage } from "@/components/MarkdownMessage";
import { Alert, Button, fieldClass, LoadingBlock } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { createConversation, getConversation, sendChatMessage } from "@/lib/api";
import { conversationContext, scopeLabel } from "@/lib/format";
import { stashPendingQuestion, takePendingQuestion } from "@/lib/pending-question";
import { followUpSuggestions, starterSuggestions, type Suggestion } from "@/lib/suggestions";
import { cx } from "@/lib/cx";

const scopeOptions: Array<{ value: ChatScopeName; label: string }> = [
  { value: "library", label: "Entire library" },
  { value: "document", label: "One document" },
  { value: "selected_documents", label: "Selected documents" },
  { value: "collection", label: "Collection" },
];

function evidenceCopy(quality: "sufficient" | "insufficient", reason: RetrievalReason): string | null {
  if (quality === "sufficient") {
    return null;
  }
  if (reason === "no_results") {
    return "I couldn't find that in these documents.";
  }
  return "I couldn't find enough in your documents to answer that.";
}

function SuggestionCards({
  items,
  disabled,
  onPick,
}: {
  items: Suggestion[];
  disabled: boolean;
  onPick: (prompt: string) => void;
}) {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(item.prompt)}
            className="flex w-full items-start gap-2 rounded-xl border border-line bg-card px-3 py-2.5 text-left text-sm text-ink hover:border-accent/50 hover:bg-accent-soft/40 disabled:opacity-50"
          >
            <Icon name={item.icon} className="mt-0.5 size-4 shrink-0 text-accent" />
            <span>{item.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AssistantMark() {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
      <Icon name="sparkle" className="size-3.5" />
    </span>
  );
}

function citationHref(citation: ChatCitation): string {
  const params = new URLSearchParams();
  const page = citation.pageStart ?? citation.pageEnd;
  if (page) {
    params.set("page", String(page));
  }
  params.set("versionId", citation.documentVersionId);
  return `/documents/${citation.documentId}?${params.toString()}`;
}

function citationLinks(citations: ChatCitation[]): ChatCitation[] {
  const seen = new Set<string>();
  const links: ChatCitation[] = [];
  for (const citation of citations) {
    const key = `${citation.documentId}:${citation.documentVersionId}:${citation.pageStart ?? ""}:${citation.pageEnd ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    links.push(citation);
  }
  return links;
}

export function ChatView() {
  const params = useParams<{ id?: string }>();
  const conversationId = typeof params.id === "string" ? params.id : null;
  const router = useRouter();
  const { documents, collections, refresh } = useWorkspace();
  const searchable = documents.filter((document) => document.searchable);
  const [scope, setScope] = useState<ChatScopeName>("library");
  const [documentId, setDocumentId] = useState("");
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [collectionId, setCollectionId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [title, setTitle] = useState("New chat");
  const [activeScope, setActiveScope] = useState<ChatScopeName | null>(null);
  const [activeDocumentIds, setActiveDocumentIds] = useState<string[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaiting, setAwaiting] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const busyRef = useRef(false);
  const submitRef = useRef<(id: string, content: string) => Promise<void>>(async () => undefined);
  const loading = Boolean(conversationId) && loadedFor !== conversationId;

  async function submit(id: string, content: string) {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    stickRef.current = true;
    setAwaiting(content);
    setBusy(true);
    setError(null);
    setNotice(null);
    setQuestion("");
    try {
      const turn = await sendChatMessage(id, content);
      setMessages((current) => [...current, turn.userMessage, turn.assistantMessage]);
      setNotice(evidenceCopy(turn.quality, turn.reason));
      await refresh();
    } catch (sendError) {
      setQuestion(content);
      setError(sendError instanceof Error ? sendError.message : "The question could not be answered.");
    } finally {
      busyRef.current = false;
      setAwaiting(null);
      setBusy(false);
    }
  }

  useEffect(() => {
    submitRef.current = submit;
  });

  useEffect(() => {
    if (!conversationId) {
      return;
    }
    let cancelled = false;
    void getConversation(conversationId)
      .then((conversation) => {
        if (cancelled) {
          return;
        }
        setTitle(conversation.title);
        setMessages(conversation.messages);
        setActiveScope(conversation.scope);
        setActiveDocumentIds(conversation.documentIds);
        setActiveCollectionId(conversation.collectionId);
        setLoadedFor(conversationId);
        setError(null);
        const pending = takePendingQuestion(conversationId);
        if (pending) {
          void submitRef.current(conversationId, pending);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setLoadedFor(conversationId);
          setError(loadError instanceof Error ? loadError.message : "The conversation could not be opened.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    const node = bottomRef.current;
    const scroller = node?.closest("main");
    if (!scroller) {
      return;
    }
    const panel = scroller;
    function onScroll() {
      const distance = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
      stickRef.current = distance < 96;
    }
    panel.addEventListener("scroll", onScroll, { passive: true });
    return () => panel.removeEventListener("scroll", onScroll);
  }, [conversationId, loading]);

  useEffect(() => {
    if (!stickRef.current) {
      return;
    }
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy, notice, awaiting]);

  function scopeReady(): string | null {
    if (scope === "document" && !documentId) {
      return "Choose a document that is ready.";
    }
    if (scope === "selected_documents" && documentIds.length === 0) {
      return "Choose at least one document that is ready.";
    }
    if (scope === "selected_documents" && documentIds.length > 50) {
      return "Choose up to 50 documents.";
    }
    if (scope === "collection" && !collectionId) {
      return "Choose a collection.";
    }
    return null;
  }

  async function sendQuestion(content: string) {
    if (!content || busyRef.current) {
      return;
    }
    stickRef.current = true;
    if (!conversationId) {
      busyRef.current = true;
      const blocked = scopeReady();
      if (blocked) {
        setError(blocked);
        return;
      }
      setAwaiting(content);
      setBusy(true);
      setError(null);
      setQuestion("");
      try {
        const created = await createConversation({
          scope,
          title: content.slice(0, 80),
          documentId: scope === "document" ? documentId : undefined,
          documentIds: scope === "selected_documents" ? documentIds : undefined,
          collectionId: scope === "collection" ? collectionId : undefined,
        });
        stashPendingQuestion(created.id, content);
        router.push(`/chat/${created.id}`);
      } catch (startError) {
        busyRef.current = false;
        setAwaiting(null);
        setQuestion(content);
        setError(startError instanceof Error ? startError.message : "The conversation could not be started.");
        setBusy(false);
      }
      return;
    }
    await submit(conversationId, content);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void sendQuestion(question.trim());
  }

  function ask(prompt: string) {
    setQuestion(prompt);
    void sendQuestion(prompt.trim());
  }

  const context = activeScope
    ? conversationContext(
        { scope: activeScope, documentIds: activeDocumentIds, collectionId: activeCollectionId },
        documents,
        collections,
      )
    : null;
  const blocked = conversationId ? null : scopeReady();
  const suggestionScope: ChatScopeName = conversationId ? activeScope ?? "library" : scope;
  const activeCollection = collections.find((collection) => collection.id === (conversationId ? activeCollectionId : collectionId));
  const hasMaterial =
    suggestionScope === "collection"
      ? (activeCollection?.documentCount ?? 0) > 0
      : suggestionScope === "document"
        ? searchable.some((document) => document.id === (conversationId ? activeDocumentIds[0] : documentId))
        : suggestionScope === "selected_documents"
          ? (conversationId ? activeDocumentIds : documentIds).some((id) => searchable.some((document) => document.id === id))
          : searchable.length > 0;
  const starters = starterSuggestions(suggestionScope, hasMaterial);
  const lastAssistant = [...messages].reverse().find((message) => message.role === "ASSISTANT");
  const asked = messages.filter((message) => message.role === "USER").map((message) => message.content);
  const followUps =
    !busy && !notice && !error && lastAssistant && lastAssistant.citations.length > 0 ? followUpSuggestions(asked) : [];

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-6 sm:px-6">
      <header className="border-b border-line pb-4">
        <p className="text-xs font-medium tracking-wide text-accent uppercase">
          {activeScope ? scopeLabel(activeScope) : "New chat"}
        </p>
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink">{conversationId ? title : "Ask your documents"}</h1>
        <p className="mt-1 text-sm text-muted">
          {context
            ? `Answering from ${context}. This scope stays fixed for the conversation.`
            : "Choose what this conversation can read. You can select a document once it is ready."}
        </p>
      </header>

      {loading ? (
        <div className="py-8">
          <LoadingBlock label="Loading conversation…" />
        </div>
      ) : null}

      {!conversationId && !loading ? (
        <form className="mt-5 flex flex-col gap-4 rounded-xl border border-line bg-card p-4" onSubmit={(event) => event.preventDefault()}>
          <fieldset>
            <legend className="text-sm font-medium text-ink">Chat scope</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {scopeOptions.map((option) => (
                <label
                  key={option.value}
                  className={cx(
                    "cursor-pointer rounded-full border px-3 py-1.5 text-sm",
                    scope === option.value ? "border-accent bg-accent-soft text-accent" : "border-line text-ink",
                  )}
                >
                  <input
                    type="radio"
                    name="chat-scope"
                    value={option.value}
                    checked={scope === option.value}
                    onChange={() => setScope(option.value)}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          {scope === "document" ? (
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Document
              <select value={documentId} onChange={(event) => setDocumentId(event.target.value)} className={fieldClass}>
                <option value="">Choose a document that is ready</option>
                {searchable.map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {scope === "selected_documents" ? (
            <fieldset className="max-h-48 overflow-y-auto rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-medium text-ink">Documents</legend>
              {searchable.length === 0 ? <p className="text-sm text-muted">No documents are ready yet.</p> : null}
              <ul className="mt-2 flex flex-col gap-2">
                {searchable.map((document) => (
                  <li key={document.id}>
                    <label className="flex items-center gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={documentIds.includes(document.id)}
                        onChange={() =>
                          setDocumentIds((current) =>
                            current.includes(document.id)
                              ? current.filter((id) => id !== document.id)
                              : [...current, document.id],
                          )
                        }
                      />
                      {document.title}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : null}
          {scope === "collection" ? (
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Collection
              <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)} className={fieldClass}>
                <option value="">Choose a collection</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name} ({collection.documentCount})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {searchable.length === 0 && scope !== "collection" ? (
            <p className="text-sm text-muted">
              <Link href="/documents" className="font-medium text-accent">
                Open documents
              </Link>{" "}
              to upload a PDF. Chat can start once the document is ready.
            </p>
          ) : null}
        </form>
      ) : null}

      {!loading && messages.length === 0 && !awaiting ? (
        <section className="mt-6" aria-labelledby="suggestions-title">
          <h2 id="suggestions-title" className="text-sm font-semibold text-ink">
            What would you like to explore?
          </h2>
          {starters.length > 0 ? (
            <>
              <p className="mt-1 text-sm text-muted">These questions use the scope selected above and the documents you can already search.</p>
              <div className="mt-3">
                <SuggestionCards items={starters} disabled={busy} onPick={ask} />
              </div>
            </>
          ) : (
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {suggestionScope === "collection" && !(conversationId ? activeCollectionId : collectionId)
                ? "Choose a collection above. Questions for it appear after it has documents."
                : suggestionScope === "collection"
                  ? "This collection has no documents yet. Upload or add one, then ask a question across the collection."
                  : "Upload a PDF and wait until it is ready. Suggested questions appear here once there is something to read."}{" "}
              <Link href={suggestionScope === "collection" ? "/collections" : "/documents"} className="font-medium text-accent">
                {suggestionScope === "collection" ? "Open collections" : "Open documents"}
              </Link>
            </p>
          )}
        </section>
      ) : null}

      <ol className="mt-6 flex flex-1 flex-col gap-4" aria-live="polite">
        {messages.map((message) => {
          const fromUser = message.role === "USER";
          return (
            <li key={message.id} className={cx("rise-in flex", fromUser ? "justify-end" : "justify-start")}>
              <article
                className={cx(
                  "min-w-0 max-w-[min(40rem,100%)] rounded-2xl px-4 py-3",
                  fromUser ? "bg-user text-on-user" : "border border-line bg-card text-ink",
                )}
              >
                <div className={cx("flex items-center gap-2", fromUser ? "justify-end" : "justify-start")}>
                  {fromUser ? null : <AssistantMark />}
                  <p className={cx("text-[11px] font-medium tracking-wide uppercase", fromUser ? "text-on-user/70" : "text-muted")}>
                    {fromUser ? "You" : "DocuMind AI"}
                  </p>
                </div>
                {fromUser ? (
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap">{message.content}</p>
                ) : (
                  <div className="mt-2">
                    <MarkdownMessage content={message.content} />
                  </div>
                )}
                {message.citations.length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {citationLinks(message.citations).map((citation) => (
                      <li key={`${citation.documentId}:${citation.documentVersionId}:${citation.pageStart ?? ""}:${citation.pageEnd ?? ""}`}>
                        <Link
                          href={citationHref(citation)}
                          className="inline-flex max-w-full rounded-full border border-line bg-paper px-2.5 py-1 text-left text-xs font-medium break-words text-accent hover:bg-accent-soft"
                        >
                          {citation.citation}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </article>
            </li>
          );
        })}
        {awaiting ? (
          <li className="flex justify-end">
            <article className="max-w-[min(40rem,100%)] rounded-2xl bg-user px-4 py-3 text-on-user">
              <p className="text-[11px] font-medium tracking-wide text-on-user/70 uppercase">You</p>
              <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap">{awaiting}</p>
            </article>
          </li>
        ) : null}
        {busy ? (
          <li className="flex justify-start" aria-busy="true">
            <article className="rounded-2xl border border-line bg-card px-4 py-3 text-ink">
              <div className="flex items-center gap-2">
                <AssistantMark />
                <p className="text-[11px] font-medium tracking-wide text-muted uppercase">DocuMind AI</p>
              </div>
              <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                <span className="flex gap-1" aria-hidden="true">
                  <span className="typing-dot size-1.5 rounded-full bg-current" />
                  <span className="typing-dot size-1.5 rounded-full bg-current" />
                  <span className="typing-dot size-1.5 rounded-full bg-current" />
                </span>
                Thinking…
              </p>
            </article>
          </li>
        ) : null}
      </ol>
      {followUps.length > 0 ? (
        <div className="mt-4">
          <p className="text-xs font-medium text-muted">Follow-up questions</p>
          <div className="mt-2">
            <SuggestionCards items={followUps} disabled={busy} onPick={ask} />
          </div>
        </div>
      ) : null}
      <div ref={bottomRef} />

      {notice ? (
        <div className="mt-4">
          <Alert tone="warning">{notice}</Alert>
        </div>
      ) : null}
      {error ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Alert>{error}</Alert>
          {conversationId && question.trim() ? (
            <Button variant="secondary" onClick={() => void submit(conversationId, question.trim())} disabled={busy}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}

      <form
        onSubmit={(event) => void onSubmit(event)}
        className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-line bg-paper/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:-mx-6 sm:px-6"
      >
        <label className="sr-only" htmlFor="chat-question">
          Question
        </label>
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-card p-2 sm:flex-row sm:items-end">
          <textarea
            id="chat-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder={blocked ?? "Ask a follow-up"}
            className="max-h-40 min-h-12 w-full flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-muted/70"
          />
          <Button type="submit" className="w-full sm:w-auto" disabled={busy || question.trim().length === 0 || Boolean(blocked)}>
            {busy ? "Sending…" : "Send"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">Enter sends. Shift+Enter adds a line. Answers cite retrieved pages when the evidence is strong enough.</p>
      </form>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { EmptyState, LoadingBlock, Menu, PageHeader } from "@/components/ui";
import { useWorkspace } from "@/components/WorkspaceProvider";
import { conversationContext, formatDateTime, scopeLabel } from "@/lib/format";

export function HistoryView() {
  const searchParams = useSearchParams();
  const { conversations, documents, collections, ready } = useWorkspace();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return conversations.filter((conversation) => {
      const context = conversationContext(conversation, documents, collections);
      return `${conversation.title} ${scopeLabel(conversation.scope)} ${context}`.toLowerCase().includes(needle);
    });
  }, [collections, conversations, documents, query]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Conversations"
        description="Every chat keeps the scope it was started with. Renaming and deleting conversations is not available yet."
      />
      <label className="relative block">
        <span className="sr-only">Search conversations</span>
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by title or document"
          className="w-full rounded-lg border border-line bg-card py-2 pr-3 pl-9 text-sm outline-none"
        />
      </label>
      {!ready ? <LoadingBlock label="Loading conversations…" /> : null}
      {ready && conversations.length === 0 ? (
        <EmptyState title="No conversations yet" body="Start one from New chat after a document is ready." action={<Link href="/chat" className="text-sm font-medium text-accent">New chat</Link>} />
      ) : null}
      {ready && conversations.length > 0 && visible.length === 0 ? (
        <EmptyState title="No conversations match" body="Try a different title, document, or collection name." />
      ) : null}
      <ul className="flex flex-col gap-2">
        {visible.map((conversation) => {
          const context = conversationContext(conversation, documents, collections);
          return (
            <li key={conversation.id} className="flex items-start gap-3 rounded-xl border border-line bg-card px-4 py-3">
              <Link href={`/chat/${conversation.id}`} className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">{conversation.title}</span>
                <span className="mt-1 block text-xs text-muted">
                  {scopeLabel(conversation.scope)} · {context}
                </span>
                <span className="mt-1 block text-xs text-muted">Last activity {formatDateTime(conversation.updatedAt)}</span>
              </Link>
              <Menu
                label={`Actions for ${conversation.title}`}
                items={[
                  { label: "Rename", disabled: true, hint: "Renaming is not available yet" },
                  { label: "Delete", disabled: true, danger: true, hint: "Deleting is not available yet" },
                ]}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

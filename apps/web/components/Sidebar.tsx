"use client";

import type { PublicUser } from "@virallens/shared";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Icon } from "@/components/icons";
import { accountLabel, useWorkspace } from "@/components/WorkspaceProvider";
import { cx } from "@/lib/cx";

const COLLAPSE_KEY = "documind.sidebar.collapsed";

const nav = [
  { href: "/documents", label: "Documents", icon: "documents" },
  { href: "/collections", label: "Collections", icon: "collections" },
  { href: "/history", label: "History", icon: "history" },
] as const;

type SidebarProps = {
  user: PublicUser;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onNavigate?: () => void;
  onLogout: () => void;
};

export function Sidebar({ user, collapsed, onToggleCollapsed, onNavigate, onLogout }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { conversations, ready } = useWorkspace();
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const activeConversation = pathname.startsWith("/chat/") ? pathname.split("/")[2] : null;
  const query = search.trim().toLowerCase();
  const recent = conversations
    .filter((conversation) => (query ? conversation.title.toLowerCase().includes(query) : true))
    .slice(0, 8);
  const initial = accountLabel(user).charAt(0).toUpperCase() || "U";

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      if (collapsed) {
        onToggleCollapsed();
      }
      searchRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed, onToggleCollapsed]);

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className={cx("flex items-center gap-2 px-3 pt-4", collapsed ? "flex-col" : "justify-between")}>
        <Link href="/" aria-label="DocuMind home" onClick={onNavigate} className="min-w-0 rounded-md">
          <BrandMark compact={collapsed} />
        </Link>
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="hidden rounded-lg p-1.5 text-muted hover:bg-ink/5 hover:text-ink md:inline-flex"
          aria-pressed={collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <Icon name="panel" />
        </button>
      </div>

      <div className="mt-4 px-3">
        <Link
          href="/chat"
          onClick={onNavigate}
          title="New chat"
          className={cx(
            "flex items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover",
            collapsed && "px-2",
          )}
        >
          <Icon name="plus" className="size-4" />
          {collapsed ? <span className="sr-only">New chat</span> : "New chat"}
        </Link>
      </div>

      <div className="mt-3 px-3">
        {collapsed ? (
          <button
            type="button"
            className="flex w-full justify-center rounded-lg p-2 text-muted hover:bg-ink/5 hover:text-ink"
            aria-label="Search conversations"
            onClick={() => {
              onToggleCollapsed();
              requestAnimationFrame(() => searchRef.current?.focus());
            }}
          >
            <Icon name="search" />
          </button>
        ) : (
          <label className="relative block">
            <span className="sr-only">Search</span>
            <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  const next = search.trim();
                  router.push(next ? `/history?q=${encodeURIComponent(next)}` : "/history");
                  onNavigate?.();
                }
              }}
              placeholder="Search"
              className="w-full rounded-lg border border-line bg-card py-2 pr-3 pl-8 text-sm text-ink outline-none placeholder:text-muted/70"
            />
          </label>
        )}
      </div>

      <nav aria-label="Workspace" className="mt-4 px-2">
        <ul className="flex flex-col gap-0.5">
          {nav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  title={item.label}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm",
                    collapsed && "justify-center px-2",
                    active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-ink/5 hover:text-ink",
                  )}
                >
                  <Icon name={item.icon} />
                  {collapsed ? <span className="sr-only">{item.label}</span> : item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {collapsed ? null : (
        <div className="mt-5 flex min-h-0 flex-1 flex-col px-3">
          <p className="px-1 text-xs font-medium tracking-wide text-muted uppercase">Recent</p>
          {!ready ? <p className="mt-2 px-1 text-sm text-muted">Loading conversations…</p> : null}
          {ready && recent.length === 0 ? (
            <p className="mt-2 px-1 text-sm text-muted">{query ? "No matching conversations." : "No conversations yet."}</p>
          ) : null}
          <ul className="mt-2 flex flex-col gap-0.5 overflow-y-auto pb-3">
            {recent.map((conversation) => {
              const active = conversation.id === activeConversation;
              return (
                <li key={conversation.id}>
                  <Link
                    href={`/chat/${conversation.id}`}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "block truncate rounded-lg px-2 py-1.5 text-sm",
                      active ? "bg-card font-medium text-ink" : "text-muted hover:bg-ink/5 hover:text-ink",
                    )}
                  >
                    {conversation.title}
                  </Link>
                </li>
              );
            })}
          </ul>
          {query ? (
            <Link
              href={`/documents?q=${encodeURIComponent(search.trim())}`}
              onClick={onNavigate}
              className="mb-3 px-1 text-xs font-medium text-accent underline decoration-line underline-offset-4"
            >
              Search documents for “{search.trim()}”
            </Link>
          ) : null}
        </div>
      )}

      <div className={cx("mt-auto border-t border-line p-3", collapsed && "mt-auto")}>
        <div className={cx("flex items-center gap-2", collapsed && "flex-col")}>
          <Link
            href="/settings"
            onClick={onNavigate}
            title={user.email}
            className={cx("flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 hover:bg-ink/5", collapsed && "justify-center")}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-on-accent">
              {initial}
            </span>
            {collapsed ? null : (
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{accountLabel(user)}</span>
                <span className="block truncate text-xs text-muted">Settings</span>
              </span>
            )}
          </Link>
          <ThemeToggle compact />
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-ink/5 hover:text-ink"
            aria-label="Sign out"
          >
            {collapsed ? "Out" : "Sign out"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function readCollapsedPreference(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCollapsedPreference(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    // Preference storage can be unavailable. The sidebar still works for this visit.
  }
}

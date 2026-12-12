"use client";

import type { PublicUser } from "@virallens/shared";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AuthScreen } from "@/components/AuthScreen";
import { BrandMark } from "@/components/BrandMark";
import { Icon } from "@/components/icons";
import { readCollapsedPreference, Sidebar, writeCollapsedPreference } from "@/components/Sidebar";
import { Alert, LoadingBlock } from "@/components/ui";
import { useWorkspace, WorkspaceProvider } from "@/components/WorkspaceProvider";
import { getSession, logout } from "@/lib/api";
import { cx } from "@/lib/cx";

const SessionContext = createContext<{ user: PublicUser; logout: () => void } | null>(null);

export function useSession(): { user: PublicUser; logout: () => void } {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error("Session is only available after sign-in.");
  }
  return session;
}

function Shell({
  user,
  onLogout,
  logoutError,
  children,
}: {
  user: PublicUser;
  onLogout: () => void;
  logoutError: string | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { error } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setCollapsed(readCollapsedPreference());
      setNavOpen(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setNavOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [navOpen]);

  function toggleCollapsed() {
    setCollapsed((value) => {
      writeCollapsedPreference(!value);
      return !value;
    });
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-paper text-ink">
      <a
        href="#workspace"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        Skip to workspace
      </a>
      <aside className={cx("hidden shrink-0 border-r border-line md:block", collapsed ? "w-[4.5rem]" : "w-64")}>
        <Sidebar user={user} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} onLogout={onLogout} />
      </aside>
      {navOpen ? (
        <div className="fixed inset-0 z-30 md:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/50" onClick={() => setNavOpen(false)} />
          <div className="relative h-full w-72 max-w-[85vw] border-r border-line">
            <Sidebar
              user={user}
              collapsed={false}
              onToggleCollapsed={() => setNavOpen(false)}
              onNavigate={() => setNavOpen(false)}
              onLogout={onLogout}
            />
          </div>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 border-b border-line px-3 md:hidden">
          <button type="button" className="rounded-lg p-2 text-ink" aria-label="Open menu" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
          </button>
          <BrandMark />
        </header>
        {logoutError ? (
          <div className="border-b border-danger/15 px-4 py-2">
            <Alert>{logoutError}</Alert>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="border-b border-danger/15 bg-danger-soft px-4 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <main id="workspace" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

export function AppFrame({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [ready, setReady] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getSession()
      .then((session) => {
        if (!controller.signal.aborted) {
          setUser(session);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setReady(true);
        }
      });
    return () => controller.abort();
  }, []);

  const handleUnauthorized = useCallback(() => {
    setUser(null);
  }, []);

  async function onLogout() {
    setLogoutError(null);
    try {
      await logout();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Sign-out did not complete. You are still signed in.");
      return;
    }
    setUser(null);
  }

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <LoadingBlock label="Checking your session…" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onSuccess={setUser} />;
  }

  return (
    <SessionContext.Provider value={{ user, logout: () => void onLogout() }}>
      <WorkspaceProvider onUnauthorized={handleUnauthorized}>
        <Shell user={user} onLogout={() => void onLogout()} logoutError={logoutError}>
          {children}
        </Shell>
      </WorkspaceProvider>
    </SessionContext.Provider>
  );
}

import type { ReactNode } from "react";
import { API_SERVICE_NAME, healthResponseSchema } from "@virallens/shared";
import type { HealthResponse } from "@virallens/shared";
import { clientEnv } from "@/lib/env";
import { BrandMark } from "@/components/BrandMark";

const navItems = [
  { label: "Overview", current: true },
  { label: "Documents", current: false },
  { label: "Conversations", current: false },
] as const;

type AppShellProps = {
  children: ReactNode;
};

export function AppShell({ children }: AppShellProps) {
  const healthContract: HealthResponse = healthResponseSchema.parse({
    status: "ok",
    service: API_SERVICE_NAME,
    timestamp: "1970-01-01T00:00:00.000Z",
  });
  const healthUrl = `${clientEnv.apiBaseUrl}/api/health`;

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#workspace"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        Skip to workspace
      </a>
      <header className="sticky top-0 z-10 border-b border-line bg-paper/90 backdrop-blur-sm">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <BrandMark />
          <p className="hidden text-sm text-muted sm:block">Chat with your documents</p>
        </div>
      </header>
      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 md:grid-cols-[13.5rem_minmax(0,1fr)]">
        <aside className="border-b border-line px-5 py-4 md:border-b-0 md:border-r md:px-6 md:py-8">
          <p className="text-xs font-medium tracking-[0.16em] text-muted uppercase">Workspace</p>
          <nav aria-label="Workspace" className="mt-4">
            <ul className="flex gap-2 overflow-x-auto md:flex-col">
              {navItems.map((item) => (
                <li key={item.label}>
                  <span
                    className={
                      item.current
                        ? "block rounded-lg bg-accent-soft px-3 py-2 text-sm font-medium whitespace-nowrap text-accent"
                        : "block rounded-lg px-3 py-2 text-sm whitespace-nowrap text-muted"
                    }
                    {...(item.current ? { "aria-current": "page" as const } : {})}
                  >
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>
          </nav>
          <p className="mt-4 max-w-xs text-xs leading-relaxed text-muted">
            Documents and conversations are not available in this setup.
          </p>
        </aside>
        <main className="px-5 py-8 sm:px-8 sm:py-10">{children}</main>
      </div>
      <footer className="border-t border-line px-5 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>API service: {healthContract.service}</p>
          <a
            href={healthUrl}
            className="break-all underline decoration-line underline-offset-4 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            GET /api/health
          </a>
        </div>
      </footer>
    </div>
  );
}

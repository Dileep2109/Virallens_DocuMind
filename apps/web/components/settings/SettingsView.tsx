"use client";

import type { HealthResponse } from "@virallens/shared";
import { useEffect, useState } from "react";
import { useSession } from "@/components/AppFrame";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Alert, Button, PageHeader } from "@/components/ui";
import { getHealth } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

export function SettingsView() {
  const { user, logout } = useSession();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getHealth()
      .then((response) => {
        if (!cancelled) {
          setHealth(response);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHealthError("We couldn't reach DocuMind just now. Try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Settings"
        description="Your account details. Email changes, password changes, and billing are not part of this app."
      />
      <section className="rounded-xl border border-line bg-card p-5">
        <h2 className="text-sm font-semibold text-ink">Profile</h2>
        <dl className="mt-4 grid gap-4 text-sm">
          <div>
            <dt className="text-xs text-muted">Email</dt>
            <dd className="mt-1 text-ink">{user.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Member since</dt>
            <dd className="mt-1 text-ink">{formatDateTime(user.createdAt)}</dd>
          </div>
        </dl>
      </section>
      <section className="rounded-xl border border-line bg-card p-5">
        <h2 className="text-sm font-semibold text-ink">Appearance</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Dark theme is the default. The choice is stored in this browser and applied before the next page paint.
        </p>
        <div className="mt-4">
          <ThemeToggle />
        </div>
      </section>
      <section className="rounded-xl border border-line bg-card p-5">
        <h2 className="text-sm font-semibold text-ink">Session</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Your account is protected. You can securely access your documents whenever you sign in.
        </p>
        <Button className="mt-4" variant="secondary" onClick={logout}>
          Sign out
        </Button>
      </section>
      <section className="rounded-xl border border-line bg-card p-5">
        <h2 className="text-sm font-semibold text-ink">Service</h2>
        {health ? <p className="mt-2 text-sm text-muted">DocuMind is available.</p> : null}
        {healthError ? (
          <div className="mt-2">
            <Alert>{healthError}</Alert>
          </div>
        ) : null}
        {!health && !healthError ? <p className="mt-2 text-sm text-muted">Checking whether DocuMind is available…</p> : null}
      </section>
    </div>
  );
}

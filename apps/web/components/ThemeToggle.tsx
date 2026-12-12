"use client";

import { useSyncExternalStore } from "react";
import { applyTheme, readTheme, subscribeTheme, type ThemeName } from "@/lib/theme";
import { cx } from "@/lib/cx";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "dark" as ThemeName);

  const next: ThemeName = theme === "dark" ? "light" : "dark";

  return (
    <button
      type="button"
      aria-pressed={theme === "dark"}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => {
        applyTheme(next);
      }}
      className={cx(
        "rounded-lg text-muted hover:bg-ink/5 hover:text-ink",
        compact ? "px-2 py-1 text-xs font-medium" : "border border-line bg-card px-3 py-2 text-sm font-medium text-ink",
      )}
    >
      {compact ? (theme === "dark" ? "Light" : "Dark") : theme === "dark" ? "Use light theme" : "Use dark theme"}
    </button>
  );
}

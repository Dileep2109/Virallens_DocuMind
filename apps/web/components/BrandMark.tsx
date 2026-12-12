export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0">
        <rect width="32" height="32" rx="8" fill="#0f6e64" />
        <path
          d="M10.5 8.5h7.1L22.5 13.3V23a1.4 1.4 0 0 1-1.4 1.4h-9.2A1.4 1.4 0 0 1 10.5 23V9.9c0-.8.6-1.4 1.4-1.4Z"
          fill="none"
          stroke="#f4f1eb"
          strokeWidth="1.5"
        />
        <path d="M17.4 8.7V13h4.3" fill="none" stroke="#f4f1eb" strokeWidth="1.5" />
        <circle cx="16.2" cy="18.2" r="2.15" fill="none" stroke="#f4f1eb" strokeWidth="1.4" />
      </svg>
      {compact ? null : (
        <span className="truncate font-wordmark text-[1.35rem] leading-none tracking-tight text-ink">DocuMind</span>
      )}
    </span>
  );
}

export function BrandMark() {
  return (
    <span className="flex items-center gap-2.5">
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0">
        <rect width="32" height="32" rx="9" fill="#115e59" />
        <circle cx="16" cy="16" r="7.25" fill="none" stroke="#f3efe6" strokeWidth="1.75" />
        <circle cx="16" cy="16" r="2.4" fill="#f3efe6" />
      </svg>
      <span className="font-wordmark text-xl leading-none tracking-tight text-ink">ViralLens</span>
    </span>
  );
}

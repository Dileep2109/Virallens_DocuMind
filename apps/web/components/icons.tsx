import type { ReactNode, SVGProps } from "react";

export type IconName =
  | "plus"
  | "search"
  | "documents"
  | "collections"
  | "history"
  | "settings"
  | "panel"
  | "close"
  | "send"
  | "more"
  | "file"
  | "alert"
  | "check"
  | "download"
  | "chat"
  | "trash"
  | "menu"
  | "retry"
  | "grid"
  | "list"
  | "sparkle";

const paths: Record<IconName, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16.5 20 20.5" />
    </>
  ),
  documents: (
    <>
      <path d="M7 3.5h7.2L19 8.2V20.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 6 20.5v-15A1.5 1.5 0 0 1 7.5 4Z" />
      <path d="M14 3.8V8.5h4.4" />
      <path d="M9 13h6M9 16.5h4" />
    </>
  ),
  collections: (
    <>
      <path d="M4 7.5h6l1.5 2H20v9.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19Z" />
      <path d="M4 7.5V6a1.5 1.5 0 0 1 1.5-1.5H10l1.4 1.8" />
    </>
  ),
  history: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4.5l3 2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.8 6.8l1.6 1.6M17.6 15.6l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.8 17.2l1.6-1.6M17.6 8.4l1.6-1.6" />
    </>
  ),
  panel: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M9 5v14" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  send: <path d="M5 12h14M13 6l6 6-6 6" />,
  more: (
    <>
      <circle cx="6" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  file: (
    <>
      <path d="M7 3.5h7.2L19 8.2V20.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 6 20.5v-15A1.5 1.5 0 0 1 7.5 4Z" />
      <path d="M14 3.8V8.5h4.4" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.5 20.5 19H3.5L12 4.5Z" />
      <path d="M12 10v4" />
      <path d="M12 16.5h.01" />
    </>
  ),
  check: <path d="M5 12.5 9.2 17 19 7" />,
  download: (
    <>
      <path d="M12 4v10" />
      <path d="M8 10.5 12 14.5l4-4" />
      <path d="M5 19h14" />
    </>
  ),
  chat: (
    <>
      <path d="M5 6.5h14v9H8.5L5 18.5V6.5Z" />
    </>
  ),
  trash: (
    <>
      <path d="M5 7.5h14" />
      <path d="M9.5 7.5V5.5h5v2" />
      <path d="M7.5 7.5 8.2 19h7.6l.7-11.5" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  retry: (
    <>
      <path d="M19 12a7 7 0 1 1-2-4.9" />
      <path d="M19 4.5V9h-4.5" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
    </>
  ),
  list: (
    <>
      <path d="M9 7h11M9 12h11M9 17h11" />
      <path d="M5 7h.01M5 12h.01M5 17h.01" />
    </>
  ),
  sparkle: (
    <>
      <path d="M12 3.5 13.4 9 19 10.5 13.4 12 12 17.5 10.6 12 5 10.5 10.6 9Z" />
      <path d="M18 15.5 18.6 17.4 20.5 18 18.6 18.6 18 20.5 17.4 18.6 15.5 18 17.4 17.4Z" />
    </>
  ),
};

export function Icon({
  name,
  className = "size-4",
  ...props
}: { name: IconName; className?: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}

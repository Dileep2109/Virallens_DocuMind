export function WorkspacePanel() {
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="intro-title">
        <p className="text-sm font-medium tracking-wide text-accent">Document intelligence</p>
        <h1
          id="intro-title"
          className="font-wordmark mt-3 max-w-xl text-4xl leading-[1.1] text-balance text-ink sm:text-5xl"
        >
          Chat with your documents
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
          ViralLens is a workspace for asking questions of the files you choose to bring in.
          This screen is the application shell. Upload, chat, and retrieval are not wired up yet.
        </p>
      </section>
      <section
        id="workspace"
        aria-labelledby="workspace-title"
        className="rounded-3xl border border-line bg-card px-6 py-6 sm:px-8 sm:py-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="workspace-title" className="text-lg font-semibold tracking-tight">
            Workspace
          </h2>
          <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
            Placeholder
          </span>
        </div>
        <div className="mt-6 rounded-2xl border border-dashed border-line bg-paper px-6 py-14 text-center">
          <p className="text-base font-medium text-ink">Your document workspace will appear here.</p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
            When documents and conversations are added, they will show up in this panel.
          </p>
        </div>
      </section>
    </div>
  );
}

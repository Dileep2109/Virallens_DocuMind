import { Suspense } from "react";
import { DocumentsView } from "@/components/documents/DocumentsView";
import { LoadingBlock } from "@/components/ui";

export default function DocumentsPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading documents…" /></div>}>
      <DocumentsView />
    </Suspense>
  );
}

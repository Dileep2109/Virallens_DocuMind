import { Suspense } from "react";
import { DocumentViewer } from "@/components/documents/DocumentViewer";
import { LoadingBlock } from "@/components/ui";

export default function DocumentPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading document…" /></div>}>
      <DocumentViewer />
    </Suspense>
  );
}

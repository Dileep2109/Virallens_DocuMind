import { Suspense } from "react";
import { CollectionsView } from "@/components/collections/CollectionsView";
import { LoadingBlock } from "@/components/ui";

export default function CollectionsPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading collections…" /></div>}>
      <CollectionsView />
    </Suspense>
  );
}

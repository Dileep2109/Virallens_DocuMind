import { Suspense } from "react";
import { HistoryView } from "@/components/history/HistoryView";
import { LoadingBlock } from "@/components/ui";

export default function HistoryPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading conversations…" /></div>}>
      <HistoryView />
    </Suspense>
  );
}

import { Suspense } from "react";
import { ChatView } from "@/components/chat/ChatView";
import { LoadingBlock } from "@/components/ui";

export default function ConversationPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading conversation…" /></div>}>
      <ChatView />
    </Suspense>
  );
}

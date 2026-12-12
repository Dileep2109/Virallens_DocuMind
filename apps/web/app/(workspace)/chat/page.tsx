import { Suspense } from "react";
import { ChatView } from "@/components/chat/ChatView";
import { LoadingBlock } from "@/components/ui";

export default function ChatPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8"><LoadingBlock label="Loading chat…" /></div>}>
      <ChatView />
    </Suspense>
  );
}

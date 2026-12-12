function key(conversationId: string): string {
  return `documind.pending.${conversationId}`;
}

export function stashPendingQuestion(conversationId: string, content: string): void {
  sessionStorage.setItem(key(conversationId), content);
}

export function takePendingQuestion(conversationId: string): string | null {
  const value = sessionStorage.getItem(key(conversationId));
  if (!value) {
    return null;
  }
  sessionStorage.removeItem(key(conversationId));
  return value;
}

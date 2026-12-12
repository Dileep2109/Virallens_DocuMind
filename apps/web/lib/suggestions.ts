import type { ChatScopeName } from "@virallens/shared";
import type { IconName } from "@/components/icons";

export type Suggestion = {
  id: string;
  label: string;
  prompt: string;
  icon: IconName;
};

const libraryPrompts: Suggestion[] = [
  { id: "summarize", label: "Summarize my documents", prompt: "Summarize my documents", icon: "file" },
  { id: "important", label: "Find important information", prompt: "Find important information", icon: "search" },
  { id: "dates", label: "Extract key dates and deadlines", prompt: "Extract key dates and deadlines", icon: "history" },
  { id: "topics", label: "Identify the main topics", prompt: "Identify the main topics", icon: "sparkle" },
  { id: "compare", label: "Compare information across documents", prompt: "Compare information across documents", icon: "collections" },
  { id: "missed", label: "Find important details I might have missed", prompt: "Find important details I might have missed", icon: "check" },
];

const documentPrompts: Suggestion[] = [
  { id: "summarize-one", label: "Summarize this document", prompt: "Summarize this document", icon: "file" },
  { id: "important-one", label: "Find important information", prompt: "Find important information in this document", icon: "search" },
  { id: "dates-one", label: "Extract key dates and deadlines", prompt: "Extract key dates and deadlines from this document", icon: "history" },
  { id: "topics-one", label: "Identify the main topics", prompt: "Identify the main topics in this document", icon: "sparkle" },
  { id: "missed-one", label: "Find details I might have missed", prompt: "Find important details I might have missed in this document", icon: "check" },
];

const groupPrompts: Suggestion[] = [
  { id: "summarize-group", label: "Summarize these documents", prompt: "Summarize these documents", icon: "file" },
  { id: "compare-group", label: "Compare information across documents", prompt: "Compare information across these documents", icon: "collections" },
  { id: "dates-group", label: "Extract key dates and deadlines", prompt: "Extract key dates and deadlines", icon: "history" },
  { id: "topics-group", label: "Identify the main topics", prompt: "Identify the main topics", icon: "sparkle" },
  { id: "missed-group", label: "Find details I might have missed", prompt: "Find important details I might have missed", icon: "check" },
];

export function starterSuggestions(scope: ChatScopeName, hasMaterial: boolean): Suggestion[] {
  if (!hasMaterial) {
    return [];
  }
  if (scope === "document") {
    return documentPrompts;
  }
  if (scope === "selected_documents" || scope === "collection") {
    return groupPrompts;
  }
  return libraryPrompts;
}

const followUpPrompts: Suggestion[] = [
  { id: "cited-more", label: "What else do the cited pages say?", prompt: "What else do the cited pages say?", icon: "file" },
  { id: "cited-summary", label: "Summarize the cited passages", prompt: "Summarize the cited passages", icon: "sparkle" },
  { id: "cited-dates", label: "Any dates in those passages?", prompt: "Are any dates or deadlines mentioned in the cited passages?", icon: "history" },
];

function normalizePrompt(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function followUpSuggestions(asked: string[] = []): Suggestion[] {
  const seen = new Set(asked.map(normalizePrompt).filter((prompt) => prompt.length > 0));
  const unique: Suggestion[] = [];
  for (const item of followUpPrompts) {
    const key = normalizePrompt(item.prompt);
    if (seen.has(key) || unique.some((existing) => normalizePrompt(existing.prompt) === key)) {
      continue;
    }
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

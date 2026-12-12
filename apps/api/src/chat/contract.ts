import { HttpError } from "../http/http-error.js";

export type ChatProviderName = "deterministic" | "openai" | "anthropic" | "gemini";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type ChatCompletion = {
  system: string;
  messages: ChatTurn[];
  maxOutputTokens?: number;
};

export type ChatCompletionResult = {
  text: string;
  provider: ChatProviderName;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number;
};

export interface ChatProvider {
  readonly provider: ChatProviderName;
  readonly model: string;
  complete(input: ChatCompletion): Promise<ChatCompletionResult>;
}

export const DEFAULT_CHAT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 800;

export function chatFailed(): HttpError {
  return new HttpError(502, "The answer could not be generated.", "chat_failed");
}

export function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function completionResult(input: {
  provider: ChatProviderName;
  model: string;
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  startedAt: number;
}): ChatCompletionResult {
  return {
    text: input.text,
    provider: input.provider,
    model: input.model,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    durationMs: Math.max(0, Date.now() - input.startedAt),
  };
}

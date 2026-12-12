import { createAnthropicChatProvider } from "./anthropic.js";
import {
  completionResult,
  type ChatCompletion,
  type ChatCompletionResult,
  type ChatProvider,
  type ChatProviderName,
  type ChatTurn,
} from "./contract.js";
import { createGeminiChatProvider } from "./gemini.js";
import { createOpenAiChatProvider } from "./openai.js";

export type { ChatCompletion, ChatCompletionResult, ChatProvider, ChatProviderName, ChatTurn };
export { createAnthropicChatProvider } from "./anthropic.js";
export { createGeminiChatProvider } from "./gemini.js";
export { createOpenAiChatProvider } from "./openai.js";

const citationAttribute = /citation="([^"]+)"/g;

export type ChatProviderConfig = {
  provider: ChatProviderName;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  openAiApiKey?: string;
  anthropicApiKey?: string;
  geminiApiKey?: string;
};

export function createDeterministicChatProvider(): ChatProvider {
  return {
    provider: "deterministic",
    model: "deterministic",
    async complete(input) {
      const startedAt = Date.now();
      const latest = input.messages.at(-1)?.content ?? "";
      const labels = [...latest.matchAll(citationAttribute)].map((match) => match[1] ?? "").filter(Boolean);
      const unique = [...new Set(labels)];
      const text =
        unique.length === 0
          ? "The documents do not contain enough information."
          : `The retrieved passages support this answer. ${unique.join(" ")}`;
      return completionResult({
        provider: "deterministic",
        model: "deterministic",
        text,
        inputTokens: null,
        outputTokens: null,
        startedAt,
      });
    },
  };
}

export function createChatProvider(config: ChatProviderConfig): ChatProvider {
  if (config.provider === "openai") {
    if (!config.openAiApiKey) {
      throw new Error("OPENAI_API_KEY is required when CHAT_PROVIDER is openai.");
    }
    return createOpenAiChatProvider({
      apiKey: config.openAiApiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      maxOutputTokens: config.maxOutputTokens,
    });
  }
  if (config.provider === "anthropic") {
    if (!config.anthropicApiKey) {
      throw new Error("ANTHROPIC_API_KEY is required when CHAT_PROVIDER is anthropic.");
    }
    return createAnthropicChatProvider({
      apiKey: config.anthropicApiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      maxOutputTokens: config.maxOutputTokens,
    });
  }
  if (config.provider === "gemini") {
    if (!config.geminiApiKey) {
      throw new Error("GEMINI_API_KEY is required when CHAT_PROVIDER is gemini.");
    }
    return createGeminiChatProvider({
      apiKey: config.geminiApiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      maxOutputTokens: config.maxOutputTokens,
    });
  }
  return createDeterministicChatProvider();
}

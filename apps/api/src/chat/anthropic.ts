import Anthropic from "@anthropic-ai/sdk";
import {
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  chatFailed,
  completionResult,
  tokenCount,
  type ChatProvider,
  type ChatTurn,
} from "./contract.js";

type AnthropicMessage = {
  role: "user" | "assistant";
  content: string;
};

export function toAnthropicMessages(turns: ChatTurn[]): AnthropicMessage[] {
  const merged: AnthropicMessage[] = [];
  for (const turn of turns) {
    const content = turn.content.trim();
    if (!content) {
      continue;
    }
    const role = turn.role === "assistant" ? "assistant" : "user";
    const previous = merged.at(-1);
    if (previous && previous.role === role) {
      previous.content = `${previous.content}\n\n${content}`;
      continue;
    }
    merged.push({ role, content });
  }
  while (merged[0]?.role === "assistant") {
    merged.shift();
  }
  if (merged.length === 0 || merged.at(-1)?.role !== "user") {
    throw chatFailed();
  }
  return merged;
}

export function createAnthropicChatProvider(options: {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
}): ChatProvider {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;

  const client = new Anthropic({
    apiKey: options.apiKey,
    timeout: timeoutMs,
    maxRetries: 0,
    fetch: (input, init) => globalThis.fetch(input, init),
  });

  return {
    provider: "anthropic",
    model: options.model,
    async complete(input) {
      const startedAt = Date.now();
      const messages = toAnthropicMessages(input.messages);
      let message;
      try {
        message = await client.messages.create({
          model: options.model,
          max_tokens: input.maxOutputTokens ?? maxOutputTokens,
          system: input.system,
          messages,
        });
      } catch {
        throw chatFailed();
      }

      const text = message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      if (!text) {
        throw chatFailed();
      }
      return completionResult({
        provider: "anthropic",
        model: message.model.trim() || options.model,
        text,
        inputTokens: tokenCount(message.usage.input_tokens),
        outputTokens: tokenCount(message.usage.output_tokens),
        startedAt,
      });
    },
  };
}

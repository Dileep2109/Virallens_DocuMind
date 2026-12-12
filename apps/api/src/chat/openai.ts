import {
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  chatFailed,
  completionResult,
  tokenCount,
  type ChatProvider,
} from "./contract.js";

type OpenAiChatResponse = {
  model?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
};

export function createOpenAiChatProvider(options: {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
}): ChatProvider {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;

  return {
    provider: "openai",
    model: options.model,
    async complete(input) {
      const startedAt = Date.now();
      let response: Response;
      try {
        response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: options.model,
            temperature: 0,
            max_tokens: input.maxOutputTokens ?? maxOutputTokens,
            messages: [{ role: "system", content: input.system }, ...input.messages],
          }),
        });
      } catch {
        throw chatFailed();
      }

      if (!response.ok) {
        throw chatFailed();
      }

      let body: OpenAiChatResponse;
      try {
        body = (await response.json()) as OpenAiChatResponse;
      } catch {
        throw chatFailed();
      }

      const content = body.choices?.[0]?.message?.content;
      if (!content || !content.trim()) {
        throw chatFailed();
      }
      return completionResult({
        provider: "openai",
        model: body.model?.trim() || options.model,
        text: content.trim(),
        inputTokens: tokenCount(body.usage?.prompt_tokens),
        outputTokens: tokenCount(body.usage?.completion_tokens),
        startedAt,
      });
    },
  };
}

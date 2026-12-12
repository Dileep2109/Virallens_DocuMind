import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { sanitizeLogText } from "../logging/sanitize.js";
import {
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  chatFailed,
  completionResult,
  tokenCount,
  type ChatProvider,
  type ChatTurn,
} from "./contract.js";

type GeminiContent = {
  role: "user" | "model";
  parts: Array<{ text: string }>;
};

export function toGeminiContents(turns: ChatTurn[]): GeminiContent[] {
  const merged: Array<{ role: "user" | "model"; content: string }> = [];
  for (const turn of turns) {
    const content = turn.content.trim();
    if (!content) {
      continue;
    }
    const role = turn.role === "assistant" ? "model" : "user";
    const previous = merged.at(-1);
    if (previous && previous.role === role) {
      previous.content = `${previous.content}\n\n${content}`;
      continue;
    }
    merged.push({ role, content });
  }
  while (merged[0]?.role === "model") {
    merged.shift();
  }
  if (merged.length === 0 || merged.at(-1)?.role !== "user") {
    throw chatFailed();
  }
  return merged.map((turn) => ({ role: turn.role, parts: [{ text: turn.content }] }));
}

function logGeminiFailure(model: string, detail: string): void {
  console.error(`Gemini chat failed. model=${model} ${sanitizeLogText(detail).slice(0, 240)}`);
}

function providerErrorDetail(error: unknown): string {
  if (!error || typeof error !== "object") {
    return "status=unknown";
  }
  const record = error as { status?: unknown; message?: unknown };
  const status =
    typeof record.status === "number" || typeof record.status === "string" ? String(record.status) : "unknown";
  const message = typeof record.message === "string" && record.message.trim() ? record.message.trim() : "request failed";
  return `status=${status} ${message}`;
}

export function createGeminiChatProvider(options: {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
}): ChatProvider {
  const requestedTimeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  // gemini-3.8-flash still needs around 45 seconds for a short grounded answer.
  // The SDK sends that value as X-Server-Timeout, and a 30 second deadline comes back as HTTP 504.
  // Explicit sub-second timeouts stay unchanged so abort handling can be tested.
  const timeoutMs = requestedTimeoutMs < 5_000 ? requestedTimeoutMs : Math.max(requestedTimeoutMs, 110_000);
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;

  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: {
      timeout: timeoutMs,
      retryOptions: { attempts: 1 },
      fetch: (input, init) => globalThis.fetch(input, init),
    },
  });

  return {
    provider: "gemini",
    model: options.model,
    async complete(input) {
      const startedAt = Date.now();
      const contents = toGeminiContents(input.messages);
      let response: GenerateContentResponse;
      try {
        response = await client.models.generateContent({
          model: options.model,
          contents,
          config: {
            systemInstruction: input.system,
            maxOutputTokens: input.maxOutputTokens ?? maxOutputTokens,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal: AbortSignal.timeout(timeoutMs),
          },
        });
      } catch (error) {
        logGeminiFailure(options.model, providerErrorDetail(error));
        throw chatFailed();
      }

      if (response.promptFeedback?.blockReason) {
        logGeminiFailure(options.model, `blocked=${response.promptFeedback.blockReason}`);
        throw chatFailed();
      }
      const candidate = response.candidates?.[0];
      if (candidate?.finishReason === "SAFETY") {
        logGeminiFailure(options.model, "finish=SAFETY");
        throw chatFailed();
      }
      const text = (response.text ?? "").trim();
      if (!text) {
        logGeminiFailure(options.model, `finish=${candidate?.finishReason ?? "none"} empty=true`);
        throw chatFailed();
      }
      return completionResult({
        provider: "gemini",
        model: response.modelVersion?.trim() || options.model,
        text,
        inputTokens: tokenCount(response.usageMetadata?.promptTokenCount),
        outputTokens: tokenCount(response.usageMetadata?.candidatesTokenCount),
        startedAt,
      });
    },
  };
}

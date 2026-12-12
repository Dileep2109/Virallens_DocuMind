import { createHash } from "node:crypto";
import { GoogleGenAI, type EmbedContentResponse } from "@google/genai";
import { IngestionError } from "./errors.js";

export const EMBEDDING_DIMENSIONS = 1536;
export const OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
export const DETERMINISTIC_EMBEDDING_MODEL = "deterministic";
export const EMBEDDING_TASK_DOCUMENT = "RETRIEVAL_DOCUMENT";
export const EMBEDDING_TASK_QUERY = "RETRIEVAL_QUERY";

export type EmbeddingProviderName = "deterministic" | "openai" | "gemini";
export type EmbeddingTask = typeof EMBEDDING_TASK_DOCUMENT | typeof EMBEDDING_TASK_QUERY;

export type EmbeddingIdentity = {
  provider: EmbeddingProviderName;
  model: string;
};

export interface EmbeddingProvider {
  readonly provider?: EmbeddingProviderName;
  readonly model?: string;
  embed(texts: string[], task?: EmbeddingTask): Promise<number[][]>;
}

const embeddingProviders = new Set<EmbeddingProviderName>(["deterministic", "openai", "gemini"]);

export function embeddingIdentity(provider: EmbeddingProvider): EmbeddingIdentity | null {
  if (!provider.provider || !embeddingProviders.has(provider.provider) || !provider.model) {
    return null;
  }
  return { provider: provider.provider, model: provider.model };
}

export function embeddingRecord(provider: EmbeddingProvider): { embeddingProvider: EmbeddingProviderName; embeddingModel: string } | null {
  const identity = embeddingIdentity(provider);
  if (!identity) {
    return null;
  }
  return { embeddingProvider: identity.provider, embeddingModel: identity.model };
}

export function embeddingLiteral(values: number[]): string {
  if (values.length !== EMBEDDING_DIMENSIONS || values.some((value) => !Number.isFinite(value))) {
    throw new IngestionError("The document could not be indexed.");
  }
  return `[${values.map((value) => value.toFixed(8)).join(",")}]`;
}

function unitVector(seed: Buffer): number[] {
  const values = new Array<number>(EMBEDDING_DIMENSIONS);
  for (let index = 0; index < EMBEDDING_DIMENSIONS; index += 1) {
    const byte = seed[index % seed.length] ?? 0;
    values[index] = ((byte / 255) * 2 - 1) * ((index % 13) + 1);
  }

  let norm = 0;
  for (const value of values) {
    norm += value * value;
  }
  const scale = Math.sqrt(norm) || 1;
  return values.map((value) => value / scale);
}

export function createDeterministicEmbeddingProvider(): EmbeddingProvider {
  return {
    provider: "deterministic",
    model: DETERMINISTIC_EMBEDDING_MODEL,
    async embed(texts: string[]) {
      return texts.map((text) => unitVector(createHash("sha256").update(text).digest()));
    },
  };
}

type OpenAiEmbeddingResponse = {
  data?: Array<{
    index?: number;
    embedding?: number[];
  }>;
};

export function createOpenAiEmbeddingProvider(options: { apiKey: string; model: string; batchSize?: number }): EmbeddingProvider {
  const batchSize = options.batchSize ?? 64;

  return {
    provider: "openai",
    model: options.model,
    async embed(texts: string[]) {
      const vectors: number[][] = new Array(texts.length);
      for (let start = 0; start < texts.length; start += batchSize) {
        const batch = texts.slice(start, start + batchSize);
        let response: Response;
        try {
          response = await fetch("https://api.openai.com/v1/embeddings", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${options.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ model: options.model, input: batch }),
          });
        } catch {
          throw new IngestionError("The document could not be indexed.");
        }

        if (!response.ok) {
          throw new IngestionError("The document could not be indexed.");
        }

        let body: OpenAiEmbeddingResponse;
        try {
          body = (await response.json()) as OpenAiEmbeddingResponse;
        } catch {
          throw new IngestionError("The document could not be indexed.");
        }

        const rows = [...(body.data ?? [])].sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
        if (rows.length !== batch.length) {
          throw new IngestionError("The document could not be indexed.");
        }

        rows.forEach((row, offset) => {
          if (!row.embedding || row.embedding.length !== EMBEDDING_DIMENSIONS || row.embedding.some((value) => !Number.isFinite(value))) {
            throw new IngestionError("The document could not be indexed.");
          }
          vectors[start + offset] = row.embedding;
        });
      }

      if (vectors.length !== texts.length || vectors.some((vector) => vector === undefined)) {
        throw new IngestionError("The document could not be indexed.");
      }
      return vectors;
    },
  };
}

const GEMINI_EMBEDDING_TIMEOUT_MS = 30_000;

export function createGeminiEmbeddingProvider(options: {
  apiKey: string;
  model: string;
  batchSize?: number;
}): EmbeddingProvider {
  const batchSize = options.batchSize ?? 64;
  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: {
      timeout: GEMINI_EMBEDDING_TIMEOUT_MS,
      retryOptions: { attempts: 1 },
      fetch: (input, init) => globalThis.fetch(input, init),
    },
  });

  return {
    provider: "gemini",
    model: options.model,
    async embed(texts, task) {
      if (task !== EMBEDDING_TASK_DOCUMENT && task !== EMBEDDING_TASK_QUERY) {
        throw new IngestionError("The document could not be indexed.");
      }

      const vectors: number[][] = new Array(texts.length);
      for (let start = 0; start < texts.length; start += batchSize) {
        const batch = texts.slice(start, start + batchSize);
        let response: EmbedContentResponse;
        try {
          response = await client.models.embedContent({
            model: options.model,
            contents: batch,
            config: {
              taskType: task,
              outputDimensionality: EMBEDDING_DIMENSIONS,
            },
          });
        } catch {
          throw new IngestionError("The document could not be indexed.");
        }

        const rows = response.embeddings ?? [];
        if (rows.length !== batch.length) {
          throw new IngestionError("The document could not be indexed.");
        }
        rows.forEach((row, offset) => {
          const values = row.values;
          if (!values || values.length !== EMBEDDING_DIMENSIONS || values.some((value) => !Number.isFinite(value))) {
            throw new IngestionError("The document could not be indexed.");
          }
          vectors[start + offset] = [...values];
        });
      }

      if (vectors.length !== texts.length || vectors.some((vector) => vector === undefined)) {
        throw new IngestionError("The document could not be indexed.");
      }
      return vectors;
    },
  };
}

export function createEmbeddingProvider(config: {
  provider: EmbeddingProviderName;
  model: string;
  openAiApiKey?: string;
  geminiApiKey?: string;
}): EmbeddingProvider {
  if (config.provider === "openai") {
    if (!config.openAiApiKey) {
      throw new Error("OPENAI_API_KEY is required when EMBEDDING_PROVIDER is openai.");
    }
    return createOpenAiEmbeddingProvider({ apiKey: config.openAiApiKey, model: config.model });
  }
  if (config.provider === "gemini") {
    if (!config.geminiApiKey) {
      throw new Error("GEMINI_API_KEY is required when EMBEDDING_PROVIDER is gemini.");
    }
    return createGeminiEmbeddingProvider({ apiKey: config.geminiApiKey, model: config.model });
  }
  return createDeterministicEmbeddingProvider();
}

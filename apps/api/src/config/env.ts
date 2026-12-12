import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Neon writes the development-branch credentials to .env.local. Load those
// files first so their values stay in place; loadEnvFile does not override.
const envFileCandidates = [
  resolve(process.cwd(), ".env.local"),
  resolve(process.cwd(), "../../.env.local"),
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
];

for (const envFile of envFileCandidates) {
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

if (!process.env.DIRECT_URL && process.env.DATABASE_URL_UNPOOLED) {
  process.env.DIRECT_URL = process.env.DATABASE_URL_UNPOOLED;
}

const postgresUrl = z
  .string()
  .min(1)
  .refine(
    (value) => value.startsWith("postgres://") || value.startsWith("postgresql://"),
    "Must be a PostgreSQL connection URL",
  );

const configuredNodeEnv = process.env.NODE_ENV ?? "development";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  API_PORT: z
    .string()
    .regex(/^\d+$/, "API_PORT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 65535, "API_PORT must be between 1 and 65535"),
  DATABASE_URL: postgresUrl,
  DIRECT_URL: postgresUrl,
  WEB_ORIGIN: z.url().transform((value) => value.replace(/\/+$/, "")),
  MAX_UPLOAD_BYTES: z
    .string()
    .regex(/^\d+$/, "MAX_UPLOAD_BYTES must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 104_857_600, "MAX_UPLOAD_BYTES must be between 1 and 104857600"),
  EMBEDDING_PROVIDER: z.enum(["deterministic", "openai", "gemini"]),
  EMBEDDING_MODEL: z.string().min(1),
  EMBEDDING_DIMENSIONS: z
    .string()
    .regex(/^\d+$/, "EMBEDDING_DIMENSIONS must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value === 1536, "EMBEDDING_DIMENSIONS must be 1536"),
  CHAT_PROVIDER: z.enum(["deterministic", "openai", "anthropic", "gemini"]),
  CHAT_MODEL: z.string().min(1),
  CHAT_TIMEOUT_MS: z
    .string()
    .regex(/^\d+$/, "CHAT_TIMEOUT_MS must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1000 && value <= 180_000, "CHAT_TIMEOUT_MS must be between 1000 and 180000"),
  CHAT_MAX_OUTPUT_TOKENS: z
    .string()
    .regex(/^\d+$/, "CHAT_MAX_OUTPUT_TOKENS must be an integer")
    .transform((value) => Number(value))
    .refine(
      (value) => value >= 16 && value <= 8192,
      "CHAT_MAX_OUTPUT_TOKENS must be between 16 and 8192",
    ),
  OPENAI_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  CHUNK_SIZE: z
    .string()
    .regex(/^\d+$/, "CHUNK_SIZE must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 200 && value <= 8000, "CHUNK_SIZE must be between 200 and 8000"),
  CHUNK_OVERLAP: z
    .string()
    .regex(/^\d+$/, "CHUNK_OVERLAP must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 0 && value <= 2000, "CHUNK_OVERLAP must be between 0 and 2000"),
  OCR_MIN_ALPHANUMERIC: z
    .string()
    .regex(/^\d+$/, "OCR_MIN_ALPHANUMERIC must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 500, "OCR_MIN_ALPHANUMERIC must be between 1 and 500"),
  INGESTION_MAX_ATTEMPTS: z
    .string()
    .regex(/^\d+$/, "INGESTION_MAX_ATTEMPTS must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 10, "INGESTION_MAX_ATTEMPTS must be between 1 and 10"),
  INGESTION_POLL_MS: z
    .string()
    .regex(/^\d+$/, "INGESTION_POLL_MS must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 250 && value <= 60_000, "INGESTION_POLL_MS must be between 250 and 60000"),
  RETRIEVAL_RRF_K: z
    .string()
    .regex(/^\d+$/, "RETRIEVAL_RRF_K must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 200, "RETRIEVAL_RRF_K must be between 1 and 200"),
  RETRIEVAL_CANDIDATE_LIMIT: z
    .string()
    .regex(/^\d+$/, "RETRIEVAL_CANDIDATE_LIMIT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 100, "RETRIEVAL_CANDIDATE_LIMIT must be between 1 and 100"),
  RETRIEVAL_RESULT_LIMIT: z
    .string()
    .regex(/^\d+$/, "RETRIEVAL_RESULT_LIMIT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 20, "RETRIEVAL_RESULT_LIMIT must be between 1 and 20"),
  RETRIEVAL_MIN_RESULTS: z
    .string()
    .regex(/^\d+$/, "RETRIEVAL_MIN_RESULTS must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 10, "RETRIEVAL_MIN_RESULTS must be between 1 and 10"),
  RETRIEVAL_MAX_COSINE_DISTANCE: z
    .string()
    .regex(/^\d+(\.\d+)?$/, "RETRIEVAL_MAX_COSINE_DISTANCE must be a number")
    .transform((value) => Number(value))
    .refine(
      (value) => value >= 0 && value <= 2,
      "RETRIEVAL_MAX_COSINE_DISTANCE must be between 0 and 2",
    ),
  RETRIEVAL_MAX_PER_DOCUMENT: z
    .string()
    .regex(/^\d+$/, "RETRIEVAL_MAX_PER_DOCUMENT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 20, "RETRIEVAL_MAX_PER_DOCUMENT must be between 1 and 20"),
}).refine((value) => value.CHUNK_OVERLAP < value.CHUNK_SIZE, {
  message: "CHUNK_OVERLAP must be smaller than CHUNK_SIZE",
  path: ["CHUNK_OVERLAP"],
}).refine((value) => value.EMBEDDING_PROVIDER !== "openai" || Boolean(value.OPENAI_API_KEY), {
  message: "OPENAI_API_KEY is required when EMBEDDING_PROVIDER is openai",
  path: ["OPENAI_API_KEY"],
}).refine((value) => value.EMBEDDING_PROVIDER !== "gemini" || Boolean(value.GEMINI_API_KEY), {
  message: "GEMINI_API_KEY is required when EMBEDDING_PROVIDER is gemini",
  path: ["GEMINI_API_KEY"],
}).refine((value) => value.CHAT_PROVIDER !== "openai" || Boolean(value.OPENAI_API_KEY), {
  message: "OPENAI_API_KEY is required when CHAT_PROVIDER is openai",
  path: ["OPENAI_API_KEY"],
}).refine((value) => value.CHAT_PROVIDER !== "anthropic" || Boolean(value.ANTHROPIC_API_KEY), {
  message: "ANTHROPIC_API_KEY is required when CHAT_PROVIDER is anthropic",
  path: ["ANTHROPIC_API_KEY"],
}).refine((value) => value.CHAT_PROVIDER !== "gemini" || Boolean(value.GEMINI_API_KEY), {
  message: "GEMINI_API_KEY is required when CHAT_PROVIDER is gemini",
  path: ["GEMINI_API_KEY"],
});

const storageSchema = z.object({
  bucket: z.string().min(1).max(63),
  region: z.string().min(1),
  endpoint: z.url(),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
});

export type ObjectStorageEnv = z.infer<typeof storageSchema>;

export function resolveEmbeddingModel(provider: string | undefined, configured: string | undefined): string {
  const explicit = configured?.trim() ?? "";
  if (explicit.length > 0) {
    return explicit;
  }
  if (provider === "gemini") {
    return "gemini-embedding-001";
  }
  if (provider === "deterministic") {
    return "deterministic";
  }
  return "text-embedding-3-small";
}

export function resolveChatModel(provider: string | undefined, configured: string | undefined): string {
  const explicit = configured?.trim() ?? "";
  if (explicit.length > 0) {
    return explicit;
  }
  if (provider === "anthropic") {
    return "claude-sonnet-5-5";
  }
  if (provider === "gemini") {
    return "gemini-3.8-flash";
  }
  return "gpt-4o-mini";
}

function reportIssues(title: string, error: { issues: { path: PropertyKey[]; message: string }[] }): void {
  console.error(title);
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    console.error(path ? `${path}: ${issue.message}` : issue.message);
  }
}

const parsed = envSchema.safeParse({
  NODE_ENV: configuredNodeEnv,
  API_PORT: process.env.API_PORT ?? "4000",
  DATABASE_URL: process.env.DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL,
  WEB_ORIGIN:
    process.env.WEB_ORIGIN ?? (configuredNodeEnv === "development" ? "http://localhost:3000" : undefined),
  MAX_UPLOAD_BYTES: process.env.MAX_UPLOAD_BYTES ?? String(25 * 1024 * 1024),
  EMBEDDING_PROVIDER: process.env.EMBEDDING_PROVIDER || "deterministic",
  EMBEDDING_MODEL: resolveEmbeddingModel(process.env.EMBEDDING_PROVIDER, process.env.EMBEDDING_MODEL),
  EMBEDDING_DIMENSIONS: process.env.EMBEDDING_DIMENSIONS ?? "1536",
  CHAT_PROVIDER: process.env.CHAT_PROVIDER || "deterministic",
  CHAT_MODEL: resolveChatModel(process.env.CHAT_PROVIDER, process.env.CHAT_MODEL),
  CHAT_TIMEOUT_MS: process.env.CHAT_TIMEOUT_MS ?? "30000",
  CHAT_MAX_OUTPUT_TOKENS: process.env.CHAT_MAX_OUTPUT_TOKENS ?? "800",
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || undefined,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
  CHUNK_SIZE: process.env.CHUNK_SIZE ?? "1200",
  CHUNK_OVERLAP: process.env.CHUNK_OVERLAP ?? "200",
  OCR_MIN_ALPHANUMERIC: process.env.OCR_MIN_ALPHANUMERIC ?? "20",
  INGESTION_MAX_ATTEMPTS: process.env.INGESTION_MAX_ATTEMPTS ?? "3",
  INGESTION_POLL_MS: process.env.INGESTION_POLL_MS ?? "2000",
  RETRIEVAL_RRF_K: process.env.RETRIEVAL_RRF_K ?? "60",
  RETRIEVAL_CANDIDATE_LIMIT: process.env.RETRIEVAL_CANDIDATE_LIMIT ?? "40",
  RETRIEVAL_RESULT_LIMIT: process.env.RETRIEVAL_RESULT_LIMIT ?? "8",
  RETRIEVAL_MIN_RESULTS: process.env.RETRIEVAL_MIN_RESULTS ?? "1",
  RETRIEVAL_MAX_COSINE_DISTANCE: process.env.RETRIEVAL_MAX_COSINE_DISTANCE ?? "0.45",
  RETRIEVAL_MAX_PER_DOCUMENT: process.env.RETRIEVAL_MAX_PER_DOCUMENT ?? "4",
});

if (!parsed.success) {
  reportIssues("Invalid environment configuration.", parsed.error);
  process.exit(1);
}

function trustProxyFrom(value: string | undefined): false | number {
  const raw = value?.trim() ?? "";
  if (raw.length === 0 || raw === "false" || raw === "0") {
    return false;
  }
  if (!/^[1-5]$/.test(raw)) {
    console.error("TRUST_PROXY must be unset, false, or a hop count from 1 to 5.");
    process.exit(1);
  }
  return Number(raw);
}

const trustProxy = trustProxyFrom(process.env.TRUST_PROXY);

let objectStorage: ObjectStorageEnv | null = null;
if (parsed.data.NODE_ENV !== "test") {
  const storage = storageSchema.safeParse({
    bucket: process.env.STORAGE_BUCKET ?? "documents",
    region: process.env.AWS_REGION,
    endpoint: process.env.AWS_ENDPOINT_URL_S3,
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  });
  if (!storage.success) {
    reportIssues("Invalid object storage configuration.", storage.error);
    process.exit(1);
  }
  objectStorage = storage.data;
}

export const env = {
  NODE_ENV: parsed.data.NODE_ENV,
  API_PORT: parsed.data.API_PORT,
  DATABASE_URL: parsed.data.DATABASE_URL,
  DIRECT_URL: parsed.data.DIRECT_URL,
  WEB_ORIGIN: parsed.data.WEB_ORIGIN,
  trustProxy,
  MAX_UPLOAD_BYTES: parsed.data.MAX_UPLOAD_BYTES,
  objectStorage,
  ingestion: {
    provider: parsed.data.EMBEDDING_PROVIDER,
    model: parsed.data.EMBEDDING_MODEL,
    dimensions: parsed.data.EMBEDDING_DIMENSIONS,
    openAiApiKey: parsed.data.OPENAI_API_KEY,
    geminiApiKey: parsed.data.GEMINI_API_KEY,
    chunkSize: parsed.data.CHUNK_SIZE,
    chunkOverlap: parsed.data.CHUNK_OVERLAP,
    ocrMinAlphanumeric: parsed.data.OCR_MIN_ALPHANUMERIC,
    maxAttempts: parsed.data.INGESTION_MAX_ATTEMPTS,
    pollMs: parsed.data.INGESTION_POLL_MS,
  },
  retrieval: {
    rrfK: parsed.data.RETRIEVAL_RRF_K,
    candidateLimit: parsed.data.RETRIEVAL_CANDIDATE_LIMIT,
    resultLimit: parsed.data.RETRIEVAL_RESULT_LIMIT,
    minResults: parsed.data.RETRIEVAL_MIN_RESULTS,
    maxCosineDistance: parsed.data.RETRIEVAL_MAX_COSINE_DISTANCE,
    maxPerDocument: parsed.data.RETRIEVAL_MAX_PER_DOCUMENT,
  },
  chat: {
    provider: parsed.data.CHAT_PROVIDER,
    model: parsed.data.CHAT_MODEL,
    timeoutMs: parsed.data.CHAT_TIMEOUT_MS,
    maxOutputTokens: parsed.data.CHAT_MAX_OUTPUT_TOKENS,
    openAiApiKey: parsed.data.OPENAI_API_KEY,
    anthropicApiKey: parsed.data.ANTHROPIC_API_KEY,
    geminiApiKey: parsed.data.GEMINI_API_KEY,
  },
};

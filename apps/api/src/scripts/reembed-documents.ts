import { disconnectPrisma } from "../db/client.js";
import { env } from "../config/env.js";
import { createEmbeddingProvider } from "../ingestion/embeddings.js";
import { reembedStoredChunks } from "../ingestion/reembed.js";

const embeddings = createEmbeddingProvider(env.ingestion);

try {
  const result = await reembedStoredChunks({ embeddings });
  console.log(
    `Re-embedded ${result.chunks} chunks across ${result.documents} documents with ${embeddings.provider} ${embeddings.model}.`,
  );
} catch (error) {
  const message = error instanceof Error ? error.message : "The document could not be indexed.";
  console.error(message.replace(/\bsk-[A-Za-z0-9_-]+\b/g, "[redacted-api-key]"));
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}

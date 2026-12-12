import type { Server } from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { disconnectPrisma } from "./db/client.js";
import { createEmbeddingProvider } from "./ingestion/embeddings.js";
import { createPdfExtractor } from "./ingestion/extract-pdf.js";
import { startIngestionWorker } from "./ingestion/worker.js";
import { createS3ObjectStorage } from "./storage/s3-object-storage.js";

let app;
try {
  app = createApp();
} catch (error) {
  console.error(error instanceof Error ? error.message : "ViralLens API failed to start.");
  process.exit(1);
}

const stopIngestion =
  env.NODE_ENV === "test" || !env.objectStorage
    ? () => undefined
    : startIngestionWorker({
        storage: createS3ObjectStorage(env.objectStorage),
        extractor: createPdfExtractor({ minimumAlphanumeric: env.ingestion.ocrMinAlphanumeric }),
        embeddings: createEmbeddingProvider(env.ingestion),
        chunkSize: env.ingestion.chunkSize,
        chunkOverlap: env.ingestion.chunkOverlap,
        maxAttempts: env.ingestion.maxAttempts,
        pollMs: env.ingestion.pollMs,
      });
const portValue = process.env.PORT ?? String(env.API_PORT);
const port = Number(portValue);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("PORT must be an integer between 1 and 65535.");
  process.exit(1);
}

const server: Server = app.listen(port, () => {
  console.log(`ViralLens API listening on port ${port}`);
});

const shutdownTimeoutMs = 10_000;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  console.log(`Received ${signal}, shutting down`);

  const forceExit = setTimeout(() => {
    console.error("Forced shutdown after timeout");
    process.exit(1);
  }, shutdownTimeoutMs);
  forceExit.unref();

  stopIngestion();

  try {
    await disconnectPrisma();
  } catch {
    console.error("Error while disconnecting from the database.");
  }

  server.close((error) => {
    if (error) {
      console.error("Error while closing the server.");
      process.exit(1);
    }

    clearTimeout(forceExit);
    process.exit(0);
  });
}

server.on("error", (error: NodeJS.ErrnoException) => {
  console.error("ViralLens API failed to start.");
  console.error(error.message);
  process.exit(1);
});

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

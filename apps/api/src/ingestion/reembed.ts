import { Prisma } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import {
  EMBEDDING_TASK_DOCUMENT,
  embeddingIdentity,
  embeddingLiteral,
  embeddingRecord,
  type EmbeddingProvider,
} from "./embeddings.js";
import { IngestionError } from "./errors.js";

export async function reembedStoredChunks(options: {
  embeddings: EmbeddingProvider;
  userId?: string;
  documentId?: string;
}): Promise<{ documents: number; chunks: number }> {
  const identity = embeddingIdentity(options.embeddings);
  const record = embeddingRecord(options.embeddings);
  if (!identity || !record) {
    throw new IngestionError("The document could not be indexed.");
  }

  const userFilter = options.userId ? Prisma.sql`AND document."userId" = ${options.userId}` : Prisma.empty;
  const documentFilter = options.documentId ? Prisma.sql`AND document."id" = ${options.documentId}` : Prisma.empty;
  const chunks = await getPrismaClient().$queryRaw<
    Array<{ id: string; documentId: string; content: string; metadata: unknown }>
  >`
    SELECT
      chunk."id",
      document."id" AS "documentId",
      chunk."content",
      chunk."metadata"
    FROM "DocumentChunk" AS chunk
    INNER JOIN "DocumentVersion" AS version ON version."id" = chunk."documentVersionId"
    INNER JOIN "Document" AS document ON document."id" = version."documentId"
    WHERE TRUE
      ${userFilter}
      ${documentFilter}
    ORDER BY chunk."id"
  `;

  const vectors: number[][] = [];
  const batchSize = 64;
  for (let start = 0; start < chunks.length; start += batchSize) {
    const batch = chunks.slice(start, start + batchSize);
    let embedded: number[][];
    try {
      embedded = await options.embeddings.embed(batch.map((chunk) => chunk.content), EMBEDDING_TASK_DOCUMENT);
    } catch (error) {
      if (error instanceof IngestionError) {
        throw error;
      }
      throw new IngestionError("The document could not be indexed.");
    }
    if (embedded.length !== batch.length) {
      throw new IngestionError("The document could not be indexed.");
    }
    vectors.push(...embedded);
  }

  const prisma = getPrismaClient();
  for (const [index, chunk] of chunks.entries()) {
    const vector = vectors[index];
    if (!vector) {
      throw new IngestionError("The document could not be indexed.");
    }
    const metadata = {
      ...(chunk.metadata && typeof chunk.metadata === "object" && !Array.isArray(chunk.metadata) ? chunk.metadata : {}),
      ...record,
    };
    await prisma.$executeRaw`
      UPDATE "DocumentChunk"
      SET
        "metadata" = ${JSON.stringify(metadata)}::jsonb,
        "embedding" = ${embeddingLiteral(vector)}::vector
      WHERE "id" = ${chunk.id}
    `;
  }

  return {
    documents: new Set(chunks.map((chunk) => chunk.documentId)).size,
    chunks: chunks.length,
  };
}

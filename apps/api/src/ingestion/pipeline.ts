import { getPrismaClient } from "../db/client.js";
import type { ObjectStorage } from "../storage/object-storage.js";
import { chunkPages } from "./chunk.js";
import { EMBEDDING_TASK_DOCUMENT, embeddingLiteral, embeddingRecord, type EmbeddingProvider } from "./embeddings.js";
import { IngestionError } from "./errors.js";
import type { PdfExtractor } from "./extract-pdf.js";

export type IngestionDeps = {
  storage: ObjectStorage;
  extractor: PdfExtractor;
  embeddings: EmbeddingProvider;
  chunkSize: number;
  chunkOverlap: number;
  maxAttempts: number;
};

export async function ingestVersion(documentVersionId: string, deps: IngestionDeps): Promise<void> {
  const version = await getPrismaClient().documentVersion.findUnique({
    where: { id: documentVersionId },
    select: { id: true, storageKey: true, status: true },
  });
  if (!version) {
    throw new IngestionError("The document version is no longer available.");
  }
  if (version.status === "FAILED" || version.status === "PENDING") {
    throw new IngestionError("The file was not stored.");
  }

  let bytes: Buffer;
  try {
    bytes = await deps.storage.getObject(version.storageKey);
  } catch {
    throw new IngestionError("The stored file could not be read.");
  }

  const pages = await deps.extractor.extract(new Uint8Array(bytes));
  const chunks = chunkPages(pages, { size: deps.chunkSize, overlap: deps.chunkOverlap });
  if (chunks.length === 0) {
    throw new IngestionError("No text could be extracted from this PDF.");
  }

  let vectors: number[][];
  try {
    vectors = await deps.embeddings.embed(chunks.map((chunk) => chunk.content), EMBEDDING_TASK_DOCUMENT);
  } catch (error) {
    if (error instanceof IngestionError) {
      throw error;
    }
    throw new IngestionError("The document could not be indexed.");
  }
  if (vectors.length !== chunks.length) {
    throw new IngestionError("The document could not be indexed.");
  }

  const prisma = getPrismaClient();
  await prisma.documentChunk.deleteMany({ where: { documentVersionId } });

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const vector = vectors[index];
    if (!chunk || !vector) {
      throw new IngestionError("The document could not be indexed.");
    }
    const created = await prisma.documentChunk.create({
      data: {
        documentVersionId,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        pageNumber: chunk.pageNumber,
        metadata: {
          pageEnd: chunk.pageEnd,
          source: chunk.source,
          pages: chunk.pages,
          ...embeddingRecord(deps.embeddings),
        },
      },
      select: { id: true },
    });
    await prisma.$executeRaw`
      UPDATE "DocumentChunk"
      SET "embedding" = ${embeddingLiteral(vector)}::vector
      WHERE "id" = ${created.id}
    `;
  }
}

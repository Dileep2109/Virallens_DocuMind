import { getPrismaClient } from "../db/client.js";

export type SearchableChunk = {
  id: string;
  documentVersionId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
};

export async function listSearchableChunks(userId: string, documentId: string): Promise<SearchableChunk[]> {
  return getPrismaClient().$queryRaw<SearchableChunk[]>`
    SELECT
      chunk."id",
      chunk."documentVersionId",
      chunk."chunkIndex",
      chunk."content",
      chunk."pageNumber"
    FROM "DocumentChunk" AS chunk
    INNER JOIN "DocumentVersion" AS version ON version."id" = chunk."documentVersionId"
    INNER JOIN "Document" AS document ON document."id" = version."documentId"
    INNER JOIN "DocumentJob" AS job ON job."documentVersionId" = version."id"
    WHERE document."id" = ${documentId}
      AND document."userId" = ${userId}
      AND document."activeVersionId" = version."id"
      AND version."status" = 'READY'::"DocumentVersionStatus"
      AND job."jobType" = 'INGESTION'::"DocumentJobType"
      AND job."status" = 'READY'::"DocumentJobStatus"
    ORDER BY chunk."chunkIndex"
  `;
}

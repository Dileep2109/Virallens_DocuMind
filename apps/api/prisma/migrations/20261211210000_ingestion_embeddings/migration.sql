-- pgvector stores chunk embeddings. Existing document tables are left in place.
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "DocumentChunk" ADD COLUMN "embedding" vector(1536);

CREATE INDEX "DocumentChunk_embedding_idx"
ON "DocumentChunk"
USING hnsw ("embedding" vector_cosine_ops);

-- One ingestion job per version makes enqueue and retry idempotent.
CREATE UNIQUE INDEX "DocumentJob_documentVersionId_jobType_key"
ON "DocumentJob"("documentVersionId", "jobType");

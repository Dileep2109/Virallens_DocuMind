import { Prisma } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { EMBEDDING_DIMENSIONS, type EmbeddingIdentity } from "../ingestion/embeddings.js";

export type RetrievalScope =
  | { type: "document"; documentId: string }
  | { type: "documents"; documentIds: string[] }
  | { type: "collection"; collectionId: string }
  | { type: "library" };

export type RawCandidate = {
  id: string;
  documentId: string;
  documentVersionId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  metadata: unknown;
  documentName: string;
  documentTitle: string;
  semanticRank: number | null;
  fullTextRank: number | null;
  cosineDistance: number | null;
};

type CandidateRow = {
  id: string;
  documentId: string;
  documentVersionId: string;
  chunkIndex: number | bigint;
  content: string;
  pageNumber: number | null;
  metadata: unknown;
  documentName: string;
  documentTitle: string;
  semanticRank: number | bigint | null;
  fullTextRank: number | bigint | null;
  cosineDistance: number | string | null;
};

function vectorLiteral(values: number[]): string {
  if (values.length !== EMBEDDING_DIMENSIONS || values.some((value) => !Number.isFinite(value))) {
    throw new Error("Invalid query embedding.");
  }
  return `[${values.map((value) => value.toFixed(8)).join(",")}]`;
}

const framingVerbs = new Set([
  "describe",
  "describes",
  "described",
  "describing",
  "mention",
  "mentions",
  "mentioned",
  "mentioning",
  "explain",
  "explains",
  "explained",
  "explaining",
]);

const purposeTerms = new Set(["use", "uses", "used", "using", "purpose", "purposes"]);

const documentReferents = new Set([
  "document",
  "documents",
  "file",
  "files",
  "type",
  "kind",
  "sort",
  "identify",
  "identifies",
  "identified",
  "identifying",
  "identification",
]);

const stopwords = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "these",
  "those",
  "what",
  "which",
  "who",
  "whom",
  "whose",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "doing",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "about",
  "from",
  "by",
  "as",
  "at",
  "into",
  "and",
  "or",
  "but",
  "if",
  "then",
  "it",
  "its",
  "there",
  "here",
  "me",
  "my",
  "we",
  "our",
  "you",
  "your",
  "can",
  "could",
  "would",
  "should",
  "please",
  "how",
  "when",
  "where",
  "why",
  "s",
  "t",
]);

function queryTokens(question: string): string[] {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function wordOf(token: string): string {
  return token.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

export function lexicalQueryText(question: string): string {
  const cleaned = question
    .replace(/[^\p{L}\p{N}\s"'+.-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const kept = cleaned.split(" ").filter((token) => token.length > 0 && !framingVerbs.has(wordOf(token)));
  const meaningful = kept.filter((token) => {
    const word = wordOf(token);
    return word.length > 0 && !stopwords.has(word);
  });
  if (meaningful.length === 0) {
    return "";
  }
  return kept.join(" ");
}

export function isDocumentIdentificationQuestion(question: string): boolean {
  const tokens = queryTokens(question);
  if (!tokens.some((token) => documentReferents.has(token))) {
    return false;
  }
  const asksPurpose = tokens.some((token) => purposeTerms.has(token));
  return tokens.every(
    (token) =>
      stopwords.has(token) ||
      framingVerbs.has(token) ||
      documentReferents.has(token) ||
      purposeTerms.has(token) ||
      (token === "someone" && asksPurpose),
  );
}

function scopeSql(scope: RetrievalScope, userId: string): Prisma.Sql {
  if (scope.type === "document") {
    return Prisma.sql`document."id" = ${scope.documentId}`;
  }
  if (scope.type === "documents") {
    return Prisma.sql`document."id" IN (${Prisma.join(scope.documentIds)})`;
  }
  if (scope.type === "collection") {
    return Prisma.sql`EXISTS (
      SELECT 1
      FROM "CollectionDocument" AS membership
      INNER JOIN "Collection" AS collection ON collection."id" = membership."collectionId"
      WHERE membership."documentId" = document."id"
        AND collection."id" = ${scope.collectionId}
        AND collection."userId" = ${userId}
    )`;
  }
  return Prisma.sql`TRUE`;
}

function searchableFrom(userId: string, scope: RetrievalScope, extra: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    FROM "DocumentChunk" AS chunk
    INNER JOIN "DocumentVersion" AS version ON version."id" = chunk."documentVersionId"
    INNER JOIN "Document" AS document ON document."activeVersionId" = version."id"
    INNER JOIN "DocumentJob" AS job
      ON job."documentVersionId" = version."id"
      AND job."jobType" = 'INGESTION'::"DocumentJobType"
      AND job."status" = 'READY'::"DocumentJobStatus"
    WHERE document."userId" = ${userId}
      AND version."status" = 'READY'::"DocumentVersionStatus"
      AND ${scopeSql(scope, userId)}
      AND ${extra}
  `;
}

function asNumber(value: number | bigint | string | null): number | null {
  if (value === null) {
    return null;
  }
  const number = typeof value === "bigint" ? Number(value) : Number(value);
  return Number.isFinite(number) ? number : null;
}

function mapRow(row: CandidateRow): RawCandidate {
  return {
    id: row.id,
    documentId: row.documentId,
    documentVersionId: row.documentVersionId,
    chunkIndex: Number(row.chunkIndex),
    content: row.content,
    pageNumber: row.pageNumber === null ? null : Number(row.pageNumber),
    metadata: row.metadata,
    documentName: row.documentName,
    documentTitle: row.documentTitle,
    semanticRank: asNumber(row.semanticRank),
    fullTextRank: asNumber(row.fullTextRank),
    cosineDistance: asNumber(row.cosineDistance),
  };
}

function compatibleEmbeddingSql(identity: EmbeddingIdentity): Prisma.Sql {
  if (identity.provider === "deterministic") {
    return Prisma.sql`(
      COALESCE(chunk."metadata"->>'embeddingProvider', 'deterministic') = 'deterministic'
      AND COALESCE(chunk."metadata"->>'embeddingModel', 'deterministic') = ${identity.model}
    )`;
  }
  return Prisma.sql`(
    chunk."metadata"->>'embeddingProvider' = ${identity.provider}
    AND chunk."metadata"->>'embeddingModel' = ${identity.model}
  )`;
}

async function candidateRows(input: {
  userId: string;
  scope: RetrievalScope;
  lexicalText: string;
  vector: string;
  candidateLimit: number;
  embedding: EmbeddingIdentity | null;
}): Promise<CandidateRow[]> {
  const lexicalMatch =
    input.lexicalText.length === 0
      ? Prisma.sql`FALSE`
      : Prisma.sql`(
          chunk."searchVector" @@ websearch_to_tsquery('simple', ${input.lexicalText})
          OR chunk."searchVector" @@ websearch_to_tsquery('english', ${input.lexicalText})
        )`;
  const lexicalScore =
    input.lexicalText.length === 0
      ? Prisma.sql`0::float4`
      : Prisma.sql`GREATEST(
          ts_rank_cd(chunk."searchVector", websearch_to_tsquery('simple', ${input.lexicalText})),
          ts_rank_cd(chunk."searchVector", websearch_to_tsquery('english', ${input.lexicalText}))
        )`;

  return getPrismaClient().$queryRaw<CandidateRow[]>`
    WITH semantic AS (
      SELECT
        ranked."id",
        ranked."cosineDistance",
        ROW_NUMBER() OVER (ORDER BY ranked."cosineDistance", ranked."id") AS "semanticRank"
      FROM (
        SELECT
          chunk."id",
          (chunk."embedding" <=> ${input.vector}::vector) AS "cosineDistance"
        ${searchableFrom(
          input.userId,
          input.scope,
          input.embedding
            ? Prisma.sql`chunk."embedding" IS NOT NULL AND ${compatibleEmbeddingSql(input.embedding)}`
            : Prisma.sql`chunk."embedding" IS NOT NULL`,
        )}
        ORDER BY chunk."embedding" <=> ${input.vector}::vector, chunk."id"
        LIMIT ${input.candidateLimit}
      ) AS ranked
    ),
    lexical AS (
      SELECT
        ranked."id",
        ROW_NUMBER() OVER (ORDER BY ranked."rank" DESC, ranked."id") AS "fullTextRank"
      FROM (
        SELECT chunk."id", ${lexicalScore} AS "rank"
        ${searchableFrom(input.userId, input.scope, lexicalMatch)}
        ORDER BY ${lexicalScore} DESC, chunk."id"
        LIMIT ${input.candidateLimit}
      ) AS ranked
    )
    SELECT
      chunk."id",
      document."id" AS "documentId",
      chunk."documentVersionId",
      chunk."chunkIndex",
      chunk."content",
      chunk."pageNumber",
      chunk."metadata",
      document."originalFilename" AS "documentName",
      document."title" AS "documentTitle",
      semantic."semanticRank",
      semantic."cosineDistance",
      lexical."fullTextRank"
    FROM semantic
    FULL OUTER JOIN lexical ON lexical."id" = semantic."id"
    INNER JOIN "DocumentChunk" AS chunk ON chunk."id" = COALESCE(semantic."id", lexical."id")
    INNER JOIN "DocumentVersion" AS version ON version."id" = chunk."documentVersionId"
    INNER JOIN "Document" AS document
      ON document."id" = version."documentId"
      AND document."activeVersionId" = version."id"
      AND document."userId" = ${input.userId}
  `;
}

export async function queryDocumentChunks(input: {
  userId: string;
  documentId: string;
  limit: number;
}): Promise<RawCandidate[]> {
  const rows = await getPrismaClient().$queryRaw<CandidateRow[]>`
    SELECT
      chunk."id",
      document."id" AS "documentId",
      chunk."documentVersionId",
      chunk."chunkIndex",
      chunk."content",
      chunk."pageNumber",
      chunk."metadata",
      document."originalFilename" AS "documentName",
      document."title" AS "documentTitle",
      NULL::int AS "semanticRank",
      ROW_NUMBER() OVER (ORDER BY chunk."chunkIndex", chunk."id") AS "fullTextRank",
      NULL::float8 AS "cosineDistance"
    ${searchableFrom(input.userId, { type: "document", documentId: input.documentId }, Prisma.sql`TRUE`)}
    ORDER BY chunk."chunkIndex", chunk."id"
    LIMIT ${input.limit}
  `;
  return rows.map(mapRow);
}

export async function queryHybridCandidates(input: {
  userId: string;
  scope: RetrievalScope;
  question: string;
  vector: number[];
  candidateLimit: number;
  embedding?: EmbeddingIdentity | null;
}): Promise<RawCandidate[]> {
  const rows = await candidateRows({
    userId: input.userId,
    scope: input.scope,
    lexicalText: lexicalQueryText(input.question),
    vector: vectorLiteral(input.vector),
    candidateLimit: input.candidateLimit,
    embedding: input.embedding ?? null,
  });
  return rows.map(mapRow);
}

async function planText(query: Prisma.Sql): Promise<string> {
  const rows = await getPrismaClient().$queryRaw<Array<Record<string, string>>>`
    EXPLAIN (COSTS OFF) ${query}
  `;
  return rows.map((row) => Object.values(row).join(" ")).join("\n");
}

export async function explainRetrievalPlans(input: {
  userId: string;
  scope: RetrievalScope;
  question: string;
  vector: number[];
  candidateLimit: number;
}): Promise<{ semantic: string; fullText: string }> {
  const vector = vectorLiteral(input.vector);
  const lexicalText = lexicalQueryText(input.question);
  const semantic = Prisma.sql`
    SELECT chunk."id"
    ${searchableFrom(input.userId, input.scope, Prisma.sql`chunk."embedding" IS NOT NULL`)}
    ORDER BY chunk."embedding" <=> ${vector}::vector, chunk."id"
    LIMIT ${input.candidateLimit}
  `;
  const fullText = Prisma.sql`
    SELECT chunk."id"
    ${searchableFrom(
      input.userId,
      input.scope,
      lexicalText.length === 0
        ? Prisma.sql`FALSE`
        : Prisma.sql`chunk."searchVector" @@ websearch_to_tsquery('english', ${lexicalText})`,
    )}
    ORDER BY ts_rank_cd(chunk."searchVector", websearch_to_tsquery('english', ${lexicalText.length === 0 ? "document" : lexicalText})) DESC
    LIMIT ${input.candidateLimit}
  `;
  return {
    semantic: await planText(semantic),
    fullText: await planText(fullText),
  };
}

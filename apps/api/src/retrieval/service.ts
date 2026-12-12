import type { ChunkSourceName, RetrievalResponse, RetrievalResult } from "@virallens/shared";
import { Prisma } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_TASK_QUERY,
  embeddingIdentity,
  type EmbeddingProvider,
} from "../ingestion/embeddings.js";
import { citationLabel } from "./citations.js";
import { fuseByReciprocalRank, tokenOverlap } from "./rrf.js";
import {
  isDocumentIdentificationQuestion,
  queryDocumentChunks,
  queryHybridCandidates,
  type RawCandidate,
  type RetrievalScope,
} from "./search.js";

const overlapThreshold = 0.85;

export type RetrievalOptions = {
  embeddings: EmbeddingProvider;
  rrfK: number;
  candidateLimit: number;
  resultLimit: number;
  minResults: number;
  maxCosineDistance: number;
  maxPerDocument: number;
};

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids)];
}

async function readyDocumentIds(userId: string, ids: string[]): Promise<Set<string>> {
  const rows = await getPrismaClient().$queryRaw<Array<{ id: string }>>`
    SELECT document."id"
    FROM "Document" AS document
    INNER JOIN "DocumentVersion" AS version ON version."id" = document."activeVersionId"
    INNER JOIN "DocumentJob" AS job ON job."documentVersionId" = version."id"
    WHERE document."userId" = ${userId}
      AND document."id" IN (${Prisma.join(ids)})
      AND version."status" = 'READY'::"DocumentVersionStatus"
      AND job."jobType" = 'INGESTION'::"DocumentJobType"
      AND job."status" = 'READY'::"DocumentJobStatus"
  `;
  return new Set(rows.map((row) => row.id));
}

export async function authorizeRetrievalScope(userId: string, scope: RetrievalScope): Promise<RetrievalScope> {
  if (scope.type === "library") {
    return scope;
  }

  if (scope.type === "collection") {
    const collection = await getPrismaClient().collection.findFirst({
      where: { id: scope.collectionId, userId },
      select: { id: true },
    });
    if (!collection) {
      throw new HttpError(404, "Collection not found.", "not_found");
    }
    return scope;
  }

  const ids = scope.type === "document" ? [scope.documentId] : uniqueIds(scope.documentIds);
  if (ids.length === 0) {
    throw new HttpError(400, "Invalid request.", "invalid_request");
  }

  const owned = await getPrismaClient().document.findMany({
    where: { userId, id: { in: ids } },
    select: { id: true },
  });
  if (owned.length !== ids.length) {
    throw new HttpError(
      404,
      scope.type === "document" ? "Document not found." : "One or more documents were not found.",
      "not_found",
    );
  }

  const ready = await readyDocumentIds(userId, ids);
  if (ready.size !== ids.length) {
    throw new HttpError(
      409,
      scope.type === "document"
        ? "This document is not searchable yet."
        : "One or more selected documents are not searchable yet.",
      "not_searchable",
    );
  }

  return scope.type === "document" ? scope : { type: "documents", documentIds: ids };
}

function pageValue(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value > 0 ? value : null;
}

function readChunkDetails(candidate: RawCandidate): { pageEnd: number | null; source: ChunkSourceName } {
  if (!candidate.metadata || typeof candidate.metadata !== "object" || Array.isArray(candidate.metadata)) {
    return { pageEnd: null, source: "text" };
  }
  const record = candidate.metadata as Record<string, unknown>;
  const pageEnd = typeof record.pageEnd === "number" ? pageValue(record.pageEnd) : null;
  const source: ChunkSourceName = record.source === "ocr" || record.source === "mixed" ? record.source : "text";
  return { pageEnd, source };
}

function isSupportive(rank: { fullTextRank: number | null; cosineDistance: number | null }, maxCosineDistance: number): boolean {
  if (rank.fullTextRank !== null) {
    return true;
  }
  return rank.cosineDistance !== null && rank.cosineDistance <= maxCosineDistance;
}

type RankedCandidate = RawCandidate & {
  semanticRank: number | null;
  fullTextRank: number | null;
  cosineDistance: number | null;
  rrfScore: number;
};

function suppressOverlaps(candidates: RankedCandidate[]): RankedCandidate[] {
  const kept: RankedCandidate[] = [];
  for (const candidate of candidates) {
    const overlaps = kept.some(
      (existing) =>
        existing.documentVersionId === candidate.documentVersionId &&
        tokenOverlap(existing.content, candidate.content) >= overlapThreshold,
    );
    if (!overlaps) {
      kept.push(candidate);
    }
  }
  return kept;
}

function applyDocumentCap(candidates: RankedCandidate[], maxPerDocument: number | null, limit: number): RankedCandidate[] {
  const counts = new Map<string, number>();
  const kept: RankedCandidate[] = [];
  for (const candidate of candidates) {
    if (kept.length >= limit) {
      break;
    }
    if (maxPerDocument !== null) {
      const count = counts.get(candidate.documentId) ?? 0;
      if (count >= maxPerDocument) {
        continue;
      }
      counts.set(candidate.documentId, count + 1);
    }
    kept.push(candidate);
  }
  return kept;
}

async function documentIdentityEvidence(
  userId: string,
  documentId: string,
  options: RetrievalOptions,
): Promise<RankedCandidate[]> {
  const chunks = await queryDocumentChunks({ userId, documentId, limit: options.resultLimit });
  return suppressOverlaps(
    chunks.map((row, index) => ({
      ...row,
      fullTextRank: index + 1,
      rrfScore: 1 / (options.rrfK + index + 1),
    })),
  );
}

function toResult(candidate: RankedCandidate): RetrievalResult {
  const details = readChunkDetails(candidate);
  const pageStart = pageValue(candidate.pageNumber);
  const pageEnd = details.pageEnd ?? pageStart;
  const sources = [
    ...(candidate.semanticRank === null ? [] : ["semantic" as const]),
    ...(candidate.fullTextRank === null ? [] : ["full_text" as const]),
  ];
  return {
    chunkId: candidate.id,
    documentId: candidate.documentId,
    documentVersionId: candidate.documentVersionId,
    chunkIndex: candidate.chunkIndex,
    pageStart,
    pageEnd,
    source: details.source,
    content: candidate.content,
    documentName: candidate.documentName,
    documentTitle: candidate.documentTitle,
    citation: citationLabel(candidate.documentName, pageStart, pageEnd),
    retrieval: {
      semanticRank: candidate.semanticRank,
      fullTextRank: candidate.fullTextRank,
      rrfScore: candidate.rrfScore,
      cosineDistance: candidate.cosineDistance,
      sources,
    },
  };
}

export function createRetrievalService(options: RetrievalOptions) {
  return {
    async retrieve(input: { userId: string; scope: RetrievalScope; question: string }): Promise<RetrievalResponse> {
      const scope = await authorizeRetrievalScope(input.userId, input.scope);
      const question = input.question.trim();
      if (!question) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }

      let vectors: number[][];
      try {
        vectors = await options.embeddings.embed([question], EMBEDDING_TASK_QUERY);
      } catch {
        throw new HttpError(502, "The question could not be searched.", "embedding_failed");
      }
      const vector = vectors[0];
      if (!vector || vector.length !== EMBEDDING_DIMENSIONS || vector.some((value) => !Number.isFinite(value))) {
        throw new HttpError(502, "The question could not be searched.", "embedding_failed");
      }

      const rows = await queryHybridCandidates({
        userId: input.userId,
        scope,
        question,
        vector,
        candidateLimit: options.candidateLimit,
        embedding: embeddingIdentity(options.embeddings),
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      const semantic = [...rows]
        .filter((row) => row.semanticRank !== null)
        .sort((left, right) => (left.semanticRank ?? 0) - (right.semanticRank ?? 0));
      const lexical = [...rows]
        .filter((row) => row.fullTextRank !== null)
        .sort((left, right) => (left.fullTextRank ?? 0) - (right.fullTextRank ?? 0));
      const fused = fuseByReciprocalRank(
        semantic.map((row) => ({ id: row.id, cosineDistance: row.cosineDistance ?? undefined })),
        lexical.map((row) => row.id),
        options.rrfK,
      );

      const ranked = fused.flatMap((item) => {
        const row = byId.get(item.id);
        if (!row) {
          return [];
        }
        return [{ ...row, ...item }];
      });
      const distinct = suppressOverlaps(ranked);
      const supportive = distinct.filter((item) => isSupportive(item, options.maxCosineDistance));
      if (supportive.length < options.minResults) {
        if (scope.type === "document" && isDocumentIdentificationQuestion(question)) {
          const identity = await documentIdentityEvidence(input.userId, scope.documentId, options);
          if (identity.length >= options.minResults) {
            return { quality: "sufficient", reason: "supported", results: identity.map(toResult) };
          }
        }
        return {
          quality: "insufficient",
          reason: distinct.length === 0 ? "no_results" : "weak_support",
          results: [],
        };
      }

      const capped = applyDocumentCap(
        supportive,
        scope.type === "document" ? null : options.maxPerDocument,
        options.resultLimit,
      );
      if (capped.length < options.minResults) {
        return { quality: "insufficient", reason: "weak_support", results: [] };
      }

      return {
        quality: "sufficient",
        reason: "supported",
        results: capped.map(toResult),
      };
    },
  };
}

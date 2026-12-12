import type { RetrievalResult } from "@virallens/shared";

export function citationLabel(documentName: string, pageStart: number | null, pageEnd: number | null): string {
  const name = documentName.replaceAll("[", "").replaceAll("]", "").trim() || "Document";
  if (pageStart === null && pageEnd === null) {
    return `[${name}]`;
  }
  const start = pageStart ?? pageEnd;
  const end = pageEnd ?? pageStart;
  if (start === null || end === null) {
    return `[${name}]`;
  }
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  if (first === last) {
    return `[${name}, page ${first}]`;
  }
  return `[${name}, pages ${first}\u2013${last}]`;
}

export type CitationCheck = {
  valid: boolean;
  rejected: string[];
};

export function validateAnswerCitations(answer: string, results: RetrievalResult[]): CitationCheck {
  const allowed = new Set(results.map((result) => result.citation));
  const knownIds = new Set(results.flatMap((result) => [result.chunkId, result.documentId, result.documentVersionId]));
  const rejected: string[] = [];

  for (const match of answer.matchAll(/\[([^[\]]+)\]/g)) {
    const label = match[0];
    const inner = match[1] ?? "";
    const looksLikeCitation = /,\s*pages?\s+\d+/i.test(inner) || results.some((result) => result.documentName === inner);
    if (!looksLikeCitation) {
      continue;
    }
    if (!allowed.has(label)) {
      rejected.push(label);
    }
  }

  for (const match of answer.matchAll(/\b[a-f0-9]{24,}\b/gi)) {
    const token = match[0] ?? "";
    if (!knownIds.has(token)) {
      rejected.push(token);
    }
  }

  return { valid: rejected.length === 0, rejected };
}

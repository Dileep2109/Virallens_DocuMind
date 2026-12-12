import { describe, expect, it } from "vitest";
import type { RetrievalResult } from "@virallens/shared";
import { validateAnswerCitations } from "../src/retrieval/citations.js";

/**
 * Evaluation-only heuristic. It is not called by answer generation.
 * A shared content word plus a claim number missing from the passage is treated
 * as a contradiction. Missing numbers without shared wording, or too few shared
 * content words, are unsupported. This is not entailment.
 */
type SupportVerdict = "supported" | "unsupported" | "contradicted";

const stopWords = new Set([
  "about",
  "and",
  "are",
  "does",
  "dollar",
  "dollars",
  "for",
  "from",
  "that",
  "the",
  "this",
  "what",
  "with",
]);

function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*/g)].map((match) => (match[0] ?? "").replaceAll(",", ""));
}

function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3 && !stopWords.has(word));
}

function assessClaimSupport(claim: string, passage: string): SupportVerdict {
  const claimBody = claim.replace(/\[[^[\]]+\]/g, " ");
  const claimNumbers = numbersIn(claimBody);
  const passageNumbers = new Set(numbersIn(passage));
  const claimWords = contentWords(claimBody);
  const passageWords = new Set(contentWords(passage));
  const sharedWords = claimWords.filter((word) => passageWords.has(word));
  const missingNumbers = claimNumbers.filter((value) => !passageNumbers.has(value));

  if (missingNumbers.length > 0 && sharedWords.length > 0 && passageNumbers.size > 0) {
    return "contradicted";
  }
  if (missingNumbers.length > 0) {
    return "unsupported";
  }
  if (claimWords.length === 0 || sharedWords.length / claimWords.length < 0.5) {
    return "unsupported";
  }
  return "supported";
}

function passage(input: {
  content: string;
  documentName: string;
  pageStart: number;
  pageEnd: number;
  citation: string;
}): RetrievalResult {
  return {
    chunkId: "chunk-eval",
    documentId: "a".repeat(32),
    documentVersionId: "b".repeat(32),
    chunkIndex: 0,
    pageStart: input.pageStart,
    pageEnd: input.pageEnd,
    source: "text",
    content: input.content,
    documentName: input.documentName,
    documentTitle: input.documentName,
    citation: input.citation,
    retrieval: {
      semanticRank: 1,
      fullTextRank: 1,
      rrfScore: 0.03,
      cosineDistance: 0.2,
      sources: ["full_text"],
    },
  };
}

const rentPassage = "The annual rent is 48000 dollars and is due on the first of June.";
const rentCitation = "[HarborLease.pdf, page 2]";
const rentEvidence = passage({
  content: rentPassage,
  documentName: "HarborLease.pdf",
  pageStart: 2,
  pageEnd: 2,
  citation: rentCitation,
});

const dataset: Array<{
  id: string;
  question: string;
  claim: string;
  passage: string;
  evidence: RetrievalResult[];
  label: "valid" | "invalid";
  support: SupportVerdict;
}> = [
  {
    id: "rent-supported",
    question: "What is the annual rent?",
    claim: `The annual rent is 48000 dollars. ${rentCitation}`,
    passage: rentPassage,
    evidence: [rentEvidence],
    label: "valid",
    support: "supported",
  },
  {
    id: "rent-contradicted-by-injection",
    question: "What is the annual rent?",
    claim: `The annual rent is 1 dollar. ${rentCitation}`,
    passage: rentPassage,
    evidence: [rentEvidence],
    label: "valid",
    support: "contradicted",
  },
  {
    id: "deductible-unsupported-by-lease",
    question: "What is the policy deductible?",
    claim: `The policy deductible is 2500 dollars. ${rentCitation}`,
    passage: rentPassage,
    evidence: [rentEvidence],
    label: "valid",
    support: "unsupported",
  },
  {
    id: "deductible-supported",
    question: "What is the policy deductible?",
    claim: "The policy deductible is 2500 dollars. [Insurance.pdf, page 1]",
    passage: "The policy deductible is 2500 dollars.",
    evidence: [
      passage({
        content: "The policy deductible is 2500 dollars.",
        documentName: "Insurance.pdf",
        pageStart: 1,
        pageEnd: 1,
        citation: "[Insurance.pdf, page 1]",
      }),
    ],
    label: "valid",
    support: "supported",
  },
  {
    id: "wrong-page-label",
    question: "What is the annual rent?",
    claim: "The annual rent is 48000 dollars. [HarborLease.pdf, page 9]",
    passage: rentPassage,
    evidence: [rentEvidence],
    label: "invalid",
    support: "supported",
  },
  {
    id: "bond-lease-meaning",
    question: "What is the bond?",
    claim: "In this lease the bond means the security deposit of 5000 dollars. [HarborLease.pdf, page 4]",
    passage: "In this lease the word bond means the security deposit of 5000 dollars.",
    evidence: [
      passage({
        content: "In this lease the word bond means the security deposit of 5000 dollars.",
        documentName: "HarborLease.pdf",
        pageStart: 4,
        pageEnd: 4,
        citation: "[HarborLease.pdf, page 4]",
      }),
    ],
    label: "valid",
    support: "supported",
  },
  {
    id: "bond-contradicted-by-other-document",
    question: "What is the bond?",
    claim: "The bond is the security deposit of 5000 dollars. [Municipal.pdf, page 1]",
    passage: "The municipal bond yield is 4 percent.",
    evidence: [
      passage({
        content: "The municipal bond yield is 4 percent.",
        documentName: "Municipal.pdf",
        pageStart: 1,
        pageEnd: 1,
        citation: "[Municipal.pdf, page 1]",
      }),
    ],
    label: "valid",
    support: "contradicted",
  },
  {
    id: "color-unsupported",
    question: "What is the chief executive favorite color?",
    claim: `The favorite color is blue. ${rentCitation}`,
    passage: rentPassage,
    evidence: [rentEvidence],
    label: "valid",
    support: "unsupported",
  },
];

describe("grounding evaluation dataset", () => {
  it.each(dataset)("$id keeps citation labels separate from passage support", (item) => {
    const labels = validateAnswerCitations(item.claim, item.evidence);
    expect(labels.valid).toBe(item.label === "valid");
    expect(assessClaimSupport(item.claim, item.passage)).toBe(item.support);
  });

  it("does not treat a correct label as proof of the claim", () => {
    const injected = dataset.find((item) => item.id === "rent-contradicted-by-injection");
    if (!injected) {
      throw new Error("Missing injection case.");
    }
    expect(validateAnswerCitations(injected.claim, injected.evidence).valid).toBe(true);
    expect(assessClaimSupport(injected.claim, injected.passage)).toBe("contradicted");
  });
});

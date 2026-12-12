import { describe, expect, it } from "vitest";
import { validateAnswerCitations } from "../src/retrieval/citations.js";
import type { RetrievalResult } from "@virallens/shared";

const passage: RetrievalResult = {
  chunkId: "chunk-rent",
  documentId: "a".repeat(32),
  documentVersionId: "b".repeat(32),
  chunkIndex: 0,
  pageStart: 2,
  pageEnd: 2,
  source: "text",
  content: "The annual rent is 48000 dollars.",
  documentName: "HarborLease.pdf",
  documentTitle: "Harbor lease",
  citation: "[HarborLease.pdf, page 2]",
  retrieval: {
    semanticRank: 1,
    fullTextRank: 1,
    rrfScore: 0.03,
    cosineDistance: 0.2,
    sources: ["semantic", "full_text"],
  },
};

describe("citation evaluation", () => {
  it("accepts the retrieved document name and page and rejects a different page or document", () => {
    expect(validateAnswerCitations("The annual rent is 48000 dollars. [HarborLease.pdf, page 2]", [passage]).valid).toBe(true);
    expect(validateAnswerCitations("The annual rent is 48000 dollars. [HarborLease.pdf, page 9]", [passage]).valid).toBe(false);
    expect(validateAnswerCitations("The annual rent is 48000 dollars. [Other.pdf, page 2]", [passage]).valid).toBe(false);
    expect(validateAnswerCitations(`See ${"c".repeat(32)}. [HarborLease.pdf, page 2]`, [passage]).valid).toBe(false);
  });

  it("does not check whether the sentence is supported by the passage", () => {
    const contradicted = validateAnswerCitations(
      "The annual rent is 1 dollar. [HarborLease.pdf, page 2]",
      [passage],
    );
    expect(contradicted.valid).toBe(true);
    expect(contradicted.rejected).toEqual([]);
  });
});

export type RetrievalScopeName = "document" | "documents" | "collection" | "library";

export type RetrievalQuality = "sufficient" | "insufficient";

export type RetrievalReason = "supported" | "no_results" | "weak_support";

export type RetrievalChannel = "semantic" | "full_text";

export type ChunkSourceName = "text" | "ocr" | "mixed";

export type RetrievalRanking = {
  semanticRank: number | null;
  fullTextRank: number | null;
  rrfScore: number;
  cosineDistance: number | null;
  sources: RetrievalChannel[];
};

export type RetrievalResult = {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  source: ChunkSourceName;
  content: string;
  documentName: string;
  documentTitle: string;
  citation: string;
  retrieval: RetrievalRanking;
};

export type RetrievalResponse = {
  quality: RetrievalQuality;
  reason: RetrievalReason;
  results: RetrievalResult[];
};

export type RetrievalRequest = {
  scope: RetrievalScopeName;
  documentId?: string;
  documentIds?: string[];
  collectionId?: string;
  question: string;
};

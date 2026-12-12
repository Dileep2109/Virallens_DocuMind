export type PageSource = "text" | "ocr";

export type ExtractedPage = {
  pageNumber: number;
  text: string;
  source: PageSource;
};

export type ChunkDraft = {
  content: string;
  chunkIndex: number;
  pageNumber: number;
  pageEnd: number;
  source: "text" | "ocr" | "mixed";
  pages: Array<{ pageNumber: number; source: PageSource }>;
};

export function countAlphanumeric(value: string): number {
  return value.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
}

export function needsOcr(value: string, minimumAlphanumeric: number): boolean {
  return countAlphanumeric(value) < minimumAlphanumeric;
}

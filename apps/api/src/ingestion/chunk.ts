import { normalizePageText } from "./normalize.js";
import type { ChunkDraft, ExtractedPage, PageSource } from "./pages.js";

type PagePart = {
  pageNumber: number;
  source: PageSource;
  text: string;
};

type Group = {
  parts: PagePart[];
  alreadyOverlapped: boolean;
};

function sourceOf(pages: Array<{ source: PageSource }>): ChunkDraft["source"] {
  const sources = new Set(pages.map((page) => page.source));
  if (sources.size > 1) {
    return "mixed";
  }
  return sources.has("ocr") ? "ocr" : "text";
}

function splitLong(text: string, size: number, overlap: number): string[] {
  const parts: string[] = [];
  let start = 0;
  let guard = 0;

  while (start < text.length && guard <= text.length) {
    guard += 1;
    if (text.length - start <= size) {
      const last = text.slice(start).trim();
      if (last) {
        parts.push(last);
      }
      break;
    }

    const window = text.slice(start, start + size);
    const paragraph = window.lastIndexOf("\n\n");
    const line = window.lastIndexOf("\n");
    const word = window.lastIndexOf(" ");
    const minimumBreak = Math.floor(size * 0.4);
    const preferred = [paragraph, line, word].find((index) => index >= minimumBreak);
    const cut = preferred && preferred > 0 ? preferred : size;
    const piece = text.slice(start, start + cut).trim();
    if (piece) {
      parts.push(piece);
    }

    const next = start + cut - overlap;
    start = next > start ? next : start + cut;
  }

  return parts;
}

export function chunkPages(pages: ExtractedPage[], options: { size: number; overlap: number }): ChunkDraft[] {
  if (options.size < 1 || options.overlap < 0 || options.overlap >= options.size) {
    throw new Error("Chunk size must be positive and overlap must be smaller.");
  }

  const normalized = pages
    .map((page) => ({
      pageNumber: page.pageNumber,
      source: page.source,
      text: normalizePageText(page.text),
    }))
    .filter((page) => page.text.length > 0);

  const groups: Group[] = [];
  let current: Group | null = null;

  function lengthOf(group: Group): number {
    return group.parts.map((part) => part.text).join("\n\n").length;
  }

  function pushCurrent(): void {
    if (current && current.parts.length > 0) {
      groups.push(current);
    }
    current = null;
  }

  for (const page of normalized) {
    if (page.text.length > options.size) {
      pushCurrent();
      const pieces = splitLong(page.text, options.size, options.overlap);
      pieces.forEach((text, index) => {
        groups.push({
          parts: [{ pageNumber: page.pageNumber, source: page.source, text }],
          alreadyOverlapped: index > 0,
        });
      });
      continue;
    }

    if (!current) {
      current = { parts: [page], alreadyOverlapped: false };
      continue;
    }

    if (lengthOf(current) + 2 + page.text.length > options.size) {
      pushCurrent();
      current = { parts: [page], alreadyOverlapped: false };
      continue;
    }

    current.parts.push(page);
  }
  pushCurrent();

  return groups.map((group, index) => {
    const previous = index > 0 ? groups[index - 1] : undefined;
    let text = group.parts.map((part) => part.text).join("\n\n");
    const first = group.parts[0];
    const last = group.parts[group.parts.length - 1];
    let pageNumber = first?.pageNumber ?? 1;
    const pageEnd = last?.pageNumber ?? pageNumber;
    const pageMeta = group.parts.map((part) => ({ pageNumber: part.pageNumber, source: part.source }));

    if (previous && !group.alreadyOverlapped && options.overlap > 0) {
      const previousText = previous.parts.map((part) => part.text).join("\n\n");
      const tail = previousText.slice(-options.overlap).trim();
      const previousPage = previous.parts[previous.parts.length - 1];
      if (tail && previousPage) {
        text = `${tail}\n${text}`;
        if (previousPage.pageNumber < pageNumber) {
          pageNumber = previousPage.pageNumber;
          pageMeta.unshift({ pageNumber: previousPage.pageNumber, source: previousPage.source });
        }
      }
    }

    return {
      content: text,
      chunkIndex: index,
      pageNumber,
      pageEnd,
      source: sourceOf(pageMeta),
      pages: pageMeta,
    };
  });
}

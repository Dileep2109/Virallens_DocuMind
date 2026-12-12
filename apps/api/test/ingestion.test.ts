import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Express } from "express";
import { PDFDocument, StandardFonts } from "pdf-lib";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.js";
import type { AppOptions } from "../src/app.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { chunkPages } from "../src/ingestion/chunk.js";
import { EMBEDDING_DIMENSIONS, createDeterministicEmbeddingProvider, createOpenAiEmbeddingProvider } from "../src/ingestion/embeddings.js";
import { IngestionError } from "../src/ingestion/errors.js";
import { createPdfExtractor, extractDigitalPages, mapPdfFailure } from "../src/ingestion/extract-pdf.js";
import { claimNextIngestionJob } from "../src/ingestion/jobs.js";
import { normalizePageText } from "../src/ingestion/normalize.js";
import { needsOcr } from "../src/ingestion/pages.js";
import type { ExtractedPage } from "../src/ingestion/pages.js";
import { ingestVersion, type IngestionDeps } from "../src/ingestion/pipeline.js";
import { listSearchableChunks } from "../src/ingestion/retrieval.js";
import { processNextIngestionJob } from "../src/ingestion/worker.js";
import type { RateLimiter } from "../src/rate-limit/rate-limiter.js";
import { MemoryObjectStorage } from "../src/storage/memory-object-storage.js";
import { sanitizeLogText } from "../src/logging/sanitize.js";

const origin = "http://localhost:3000";
const password = "correct-horse-1";

let app: Express;
let createApp: (options?: AppOptions) => Express;
let MemoryRateLimiter: new () => RateLimiter;
let getPrismaClient: () => PrismaClient;
let storage: MemoryObjectStorage;
const createdUserIds: string[] = [];

function pdfBytes(body = "Quarterly report"): Buffer {
  return Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`);
}

function cookiePair(setCookie: string | string[] | undefined): string {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const header = headers.find((value) => value.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!header) {
    throw new Error("Missing session cookie");
  }
  return header.split(";")[0] ?? "";
}

async function register(): Promise<{ cookie: string; userId: string }> {
  const response = await request(app)
    .post("/api/auth/register")
    .set("Origin", origin)
    .send({ email: `vitest-${randomUUID()}@example.com`, password });
  expect(response.status).toBe(201);
  createdUserIds.push(response.body.user.id as string);
  return {
    cookie: cookiePair(response.headers["set-cookie"]),
    userId: response.body.user.id as string,
  };
}

function sendPdf(path: string, cookie: string, file: Buffer, filename: string, title?: string) {
  const upload = request(app).post(path).set("Origin", origin).set("Cookie", cookie);
  if (title) {
    upload.field("title", title);
  }
  return upload.attach("file", file, { filename, contentType: "application/pdf" });
}

function extractorReturning(pages: ExtractedPage[], fail = false) {
  return {
    async extract(): Promise<ExtractedPage[]> {
      if (fail) {
        throw new IngestionError("This PDF could not be read.");
      }
      return pages;
    },
  };
}

function ingestionDeps(extract: IngestionDeps["extractor"], overrides: Partial<IngestionDeps> = {}): IngestionDeps {
  return {
    storage,
    extractor: extract,
    embeddings: createDeterministicEmbeddingProvider(),
    chunkSize: 1200,
    chunkOverlap: 200,
    maxAttempts: 3,
    ...overrides,
  };
}

beforeAll(async () => {
  const appModule = await import("../src/app.js");
  const limiterModule = await import("../src/rate-limit/memory-rate-limiter.js");
  const dbModule = await import("../src/db/client.js");
  createApp = appModule.createApp;
  MemoryRateLimiter = limiterModule.MemoryRateLimiter;
  getPrismaClient = dbModule.getPrismaClient;
});

beforeEach(() => {
  storage = new MemoryObjectStorage();
  app = createApp({ rateLimiter: new MemoryRateLimiter(), objectStorage: storage });
});

afterEach(async () => {
  if (createdUserIds.length === 0) {
    return;
  }
  await getPrismaClient().user.deleteMany({ where: { id: { in: createdUserIds.splice(0) } } });
});

afterAll(async () => {
  await getPrismaClient().user.deleteMany({ where: { email: { startsWith: "vitest-" } } });
});

describe("text preparation", () => {
  it("normalizes artifacts without collapsing table spacing", () => {
    const normalized = normalizePageText("docu-\nmind\r\n\r\n\r\nCol A  Col B\n1      2   \u0000");
    expect(normalized).toBe("documind\n\nCol A  Col B\n1      2");
  });

  it("detects pages that need OCR and keeps page numbers when only those pages are scanned", async () => {
    expect(needsOcr("   ", 20)).toBe(true);
    expect(needsOcr("This page has enough digital text.", 20)).toBe(false);

    const scanned: number[] = [];
    const extractor = createPdfExtractor({
      minimumAlphanumeric: 20,
      async extractDigital() {
        return [
          { pageNumber: 1, text: "This page has enough digital text." },
          { pageNumber: 2, text: "x" },
        ];
      },
      async renderPage(_bytes, pageNumber) {
        scanned.push(pageNumber);
        return Buffer.from("png");
      },
      async createOcr() {
        return {
          async recognize() {
            return "Scanned invoice total";
          },
          async finish() {
            return undefined;
          },
        };
      },
    });

    const pages = await extractor.extract(new Uint8Array([1, 2, 3]));
    expect(scanned).toEqual([2]);
    expect(pages).toEqual([
      { pageNumber: 1, text: "This page has enough digital text.", source: "text" },
      { pageNumber: 2, text: "Scanned invoice total", source: "ocr" },
    ]);
  });

  it("chunks on page boundaries and keeps an overlap with the page range", () => {
    const chunks = chunkPages(
      [
        { pageNumber: 1, text: "AlphaText", source: "text" },
        { pageNumber: 2, text: "BetaText", source: "ocr" },
      ],
      { size: 12, overlap: 4 },
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ content: "AlphaText", pageNumber: 1, pageEnd: 1, source: "text" });
    expect(chunks[1]).toMatchObject({
      content: "Text\nBetaText",
      pageNumber: 1,
      pageEnd: 2,
      source: "mixed",
    });
  });

  it("splits a long page with overlap instead of cutting the only available words", () => {
    const chunks = chunkPages([{ pageNumber: 4, text: "abcdefghij", source: "text" }], { size: 6, overlap: 2 });
    expect(chunks.map((chunk) => chunk.content)).toEqual(["abcdef", "efghij"]);
    expect(chunks.every((chunk) => chunk.pageNumber === 4 && chunk.pageEnd === 4)).toBe(true);
  });

  it("keeps a table row together when a line break is available", () => {
    const table = `${"A".repeat(30)}\n${"Col A  Col B".padEnd(20, " ")}  12`;
    const chunks = chunkPages([{ pageNumber: 1, text: table, source: "text" }], { size: 40, overlap: 5 });
    expect(chunks.some((chunk) => chunk.content.includes("Col A  Col B"))).toBe(true);
  });

  it("maps encrypted and unreadable PDFs to safe errors", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const encrypted = new Error("Password required");
      encrypted.name = "PasswordException";
      expect(mapPdfFailure(encrypted).message).toBe("This PDF is encrypted and cannot be read.");
      const leaked = new Error("bad xref 123412341234 Bearer sk-test-not-real");
      leaked.name = "InvalidPDFException";
      expect(mapPdfFailure(leaked).message).toBe("This PDF could not be read.");
      const logged = errorLog.mock.calls.flat().join(" ");
      expect(logged).toContain("PasswordException");
      expect(logged).toContain("InvalidPDFException");
      expect(logged).toContain("bad xref");
      expect(logged).not.toContain("123412341234");
      expect(logged).not.toContain("sk-test-not-real");
    } finally {
      errorLog.mockRestore();
    }
  });
});

describe("pdf.js extraction", () => {
  it("reads digital text and preserves the page number", async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([300, 200]);
    const font = await document.embedFont(StandardFonts.Helvetica);
    page.drawText("Hello DocuMind digital page", { x: 40, y: 120, size: 16, font });
    const bytes = await document.save();

    const pages = await createPdfExtractor().extract(bytes);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.pageNumber).toBe(1);
    expect(pages[0]?.source).toBe("text");
    expect(pages[0]?.text).toContain("Hello DocuMind digital page");
  });

  it("rejects a corrupted PDF without exposing the file contents", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const bytes = new Uint8Array(pdfBytes("not-a-real-page-stream"));
      await expect(createPdfExtractor().extract(bytes)).rejects.toThrow("This PDF could not be read.");
      await expect(createPdfExtractor().extract(bytes)).rejects.not.toThrow(/not-a-real-page-stream/);
      const logged = errorLog.mock.calls.flat().join(" ");
      expect(logged).toContain("PDF parser");
      expect(logged).not.toContain("not-a-real-page-stream");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("reads a text PDF without invoking OCR and keeps the caller's bytes intact", async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([300, 200]);
    const font = await document.embedFont(StandardFonts.Helvetica);
    page.drawText("Hello DocuMind digital page", { x: 40, y: 120, size: 16, font });
    const saved = new Uint8Array(await document.save());
    const before = Buffer.from(saved);
    let ocrStarted = false;
    const pages = await createPdfExtractor({
      async createOcr() {
        ocrStarted = true;
        throw new Error("OCR should not run");
      },
    }).extract(saved);
    expect(ocrStarted).toBe(false);
    expect(pages[0]?.source).toBe("text");
    expect(pages[0]?.text).toContain("Hello DocuMind digital page");
    await extractDigitalPages(saved);
    expect(Buffer.from(saved).equals(before)).toBe(true);
  });
});

function classicPdf(
  objects: Array<{ id: number; dictionary: string; stream?: Buffer }>,
  trailer = "",
): Buffer {
  const header = Buffer.from("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
  const chunks: Buffer[] = [header];
  const offsets = new Map<number, number>();
  let cursor = header.length;
  for (const object of [...objects].sort((left, right) => left.id - right.id)) {
    offsets.set(object.id, cursor);
    const opening = Buffer.from(`${object.id} 0 obj\n${object.dictionary}\n`);
    chunks.push(opening);
    cursor += opening.length;
    if (object.stream) {
      const wrapped = Buffer.concat([
        Buffer.from("stream\n"),
        object.stream,
        Buffer.from("\nendstream\nendobj\n"),
      ]);
      chunks.push(wrapped);
      cursor += wrapped.length;
    } else {
      const closing = Buffer.from("endobj\n");
      chunks.push(closing);
      cursor += closing.length;
    }
  }
  const size = Math.max(...objects.map((object) => object.id)) + 1;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let id = 1; id < size; id += 1) {
    const offset = offsets.get(id);
    xref += offset === undefined ? "0000000000 65535 f \n" : `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${size} /Root 1 0 R${trailer} >>\nstartxref\n${cursor}\n%%EOF\n`;
  chunks.push(Buffer.from(xref));
  return Buffer.concat(chunks);
}

function imagePdf(image: {
  width: number;
  height: number;
  colorSpace?: string;
  bits?: number;
  filter: string;
  stream: Buffer;
  extra?: string;
}): Buffer {
  const content = Buffer.from("q\n100 0 0 100 0 0 cm\n/Im0 Do\nQ\n");
  const colorSpace = image.colorSpace ?? "DeviceRGB";
  const bits = image.bits ?? 8;
  return classicPdf([
    { id: 1, dictionary: "<< /Type /Catalog /Pages 2 0 R >>" },
    { id: 2, dictionary: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>" },
    {
      id: 3,
      dictionary:
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
    },
    {
      id: 4,
      dictionary: `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /${colorSpace} /BitsPerComponent ${bits} /Filter /${image.filter} /Length ${image.stream.length}${image.extra ?? ""} >>`,
      stream: image.stream,
    },
    { id: 5, dictionary: `<< /Length ${content.length} >>`, stream: content },
  ]);
}

function rgbPixels(width: number, height: number): Buffer {
  const pixels = Buffer.alloc(width * height * 3, 255);
  pixels[0] = 10;
  pixels[1] = 20;
  pixels[2] = 30;
  return pixels;
}

function recognizing(onImage?: (image: Buffer) => void) {
  return {
    async createOcr() {
      return {
        async recognize(image: Buffer) {
          onImage?.(Buffer.from(image));
          return "Generated scan text for the image page";
        },
        async finish() {
          return undefined;
        },
      };
    },
  };
}

async function pngHasDarkPixel(png: Buffer): Promise<boolean> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const image = await loadImage(png);
  expect(image.width).toBeLessThanOrEqual(2048);
  expect(image.height).toBeLessThanOrEqual(2048);
  expect(image.width * image.height).toBeLessThanOrEqual(4_000_000);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height).data;
  for (let index = 0; index < pixels.length; index += 16) {
    if ((pixels[index] ?? 255) < 250 || (pixels[index + 1] ?? 255) < 250 || (pixels[index + 2] ?? 255) < 250) {
      return true;
    }
  }
  return false;
}

describe("scanned PDF images", () => {
  it("rasterizes a classic Flate RGB page and marks it as OCR text", async () => {
    const width = 8;
    const height = 8;
    const pixels = rgbPixels(width, height);
    pixels.fill(255);
    pixels[0] = 0;
    pixels[1] = 0;
    pixels[2] = 0;
    const saved = imagePdf({ width, height, filter: "FlateDecode", stream: deflateSync(pixels) });
    const original = new Uint8Array(saved);
    const before = Buffer.from(original);
    let received: Buffer | undefined;
    const pages = await createPdfExtractor({
      ...recognizing((image) => {
        received = image;
      }),
    }).extract(original);

    expect(received?.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(await pngHasDarkPixel(received ?? Buffer.alloc(0))).toBe(true);
    expect(pages).toEqual([
      {
        pageNumber: 1,
        text: "Generated scan text for the image page",
        source: "ocr",
      },
    ]);
    expect(Buffer.from(original).equals(before)).toBe(true);
  });

  it("rasterizes a JPEG page instead of passing the compressed stream to OCR", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(40, 20);
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 40, 20);
    context.fillStyle = "#000000";
    context.fillRect(4, 4, 32, 12);
    const jpeg = canvas.toBuffer("image/jpeg");
    const saved = imagePdf({ width: 40, height: 20, filter: "DCTDecode", stream: jpeg });
    let received: Buffer | undefined;
    const pages = await createPdfExtractor({
      ...recognizing((image) => {
        received = image;
      }),
    }).extract(new Uint8Array(saved));

    expect(received?.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(received?.equals(jpeg)).toBe(false);
    expect(await pngHasDarkPixel(received ?? Buffer.alloc(0))).toBe(true);
    expect(pages[0]?.source).toBe("ocr");
    expect(pages[0]?.text).toContain("Generated scan text");
  });

  it("rasterizes grayscale Flate and a pdf-lib object-stream page", async () => {
    const gray = Buffer.alloc(8 * 8, 255);
    gray[0] = 0;
    const classic = imagePdf({
      width: 8,
      height: 8,
      colorSpace: "DeviceGray",
      filter: "FlateDecode",
      stream: deflateSync(gray),
    });
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(32, 16);
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 32, 16);
    context.fillStyle = "#000000";
    context.fillRect(2, 2, 28, 12);
    const modern = await PDFDocument.create();
    const page = modern.addPage([180, 80]);
    const embedded = await modern.embedPng(canvas.toBuffer("image/png"));
    page.drawImage(embedded, { x: 12, y: 12, width: 96, height: 48 });
    const objectStream = await modern.save({ useObjectStreams: true });

    for (const bytes of [classic, Buffer.from(objectStream)]) {
      let received: Buffer | undefined;
      const pages = await createPdfExtractor({
        ...recognizing((image) => {
          received = image;
        }),
      }).extract(new Uint8Array(bytes));
      expect(pages[0]?.source).toBe("ocr");
      expect(received?.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(await pngHasDarkPixel(received ?? Buffer.alloc(0))).toBe(true);
    }
  });

  it("keeps an unsupported image encoding inside the render limit", async () => {
    const saved = imagePdf({
      width: 2,
      height: 2,
      filter: "JPXDecode",
      stream: Buffer.from("not-a-jpx-stream"),
    });
    let received: Buffer | undefined;
    let message = "";
    try {
      const pages = await createPdfExtractor({
        ...recognizing((image) => {
          received = image;
        }),
      }).extract(new Uint8Array(saved));
      expect(pages[0]?.source).toBe("ocr");
      expect(received && received.length).toBeLessThan(1_000_000);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
      expect(message).toBe("A scanned page could not be read.");
    }
    expect(message).not.toContain("not-a-jpx-stream");
  });

  it("renders an oversized image claim as a bounded page", async () => {
    const tiny = deflateSync(rgbPixels(2, 2));
    const hugeSide = imagePdf({ width: 20000, height: 20000, filter: "FlateDecode", stream: tiny });
    const hugePixels = imagePdf({ width: 4000, height: 4000, filter: "FlateDecode", stream: tiny });
    const seen: Buffer[] = [];
    const extractor = createPdfExtractor({
      ...recognizing((image) => {
        seen.push(Buffer.from(image));
      }),
    });
    const first = await extractor.extract(new Uint8Array(hugeSide));
    const second = await extractor.extract(new Uint8Array(hugePixels));
    expect(first[0]?.source).toBe("ocr");
    expect(second[0]?.source).toBe("ocr");
    expect(seen).toHaveLength(2);
    for (const image of seen) {
      expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(image.length).toBeLessThan(1_000_000);
    }
  });

  it("keeps the encrypted PDF error", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const encrypt = "<< /Filter /Standard /V 1 /R 2 /P -4 /O <0000000000000000000000000000000000000000000000000000000000000000> /U <ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff> >>";
    const saved = classicPdf(
      [
        { id: 1, dictionary: "<< /Type /Catalog /Pages 2 0 R >>" },
        { id: 2, dictionary: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>" },
        {
          id: 3,
          dictionary: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>",
        },
        { id: 4, dictionary: "<< /Length 0 >>", stream: Buffer.alloc(0) },
        { id: 5, dictionary: encrypt },
      ],
      " /Encrypt 5 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]",
    );
    try {
      await expect(createPdfExtractor().extract(new Uint8Array(saved))).rejects.toThrow(
        "This PDF is encrypted and cannot be read.",
      );
      const logged = errorLog.mock.calls.flat().join(" ");
      expect(logged).toContain("PasswordException");
      expect(logged).not.toContain("ffffffffffffffff");
    } finally {
      errorLog.mockRestore();
    }
  });
});

describe("embeddings", () => {
  it("builds stable vectors without a network call", async () => {
    const provider = createDeterministicEmbeddingProvider();
    const [first, again] = await provider.embed(["alpha contract", "alpha contract"]);
    const [other] = await provider.embed(["beta contract"]);
    expect(first).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(first).toEqual(again);
    expect(first).not.toEqual(other);
    expect(first?.every((value) => Number.isFinite(value))).toBe(true);
  });

  it("batches provider calls and hides provider failures", async () => {
    const batches: string[][] = [];
    let failNext = true;
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string[] };
      batches.push(body.input);
      if (failNext) {
        failNext = false;
        return new Response("sk-test-not-real leaked in the body", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          data: body.input.map((text, index) => ({
            index,
            embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => (text.length + index) / 100),
          })),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    try {
      const provider = createOpenAiEmbeddingProvider({
        apiKey: "sk-test-not-real",
        model: "text-embedding-3-small",
        batchSize: 2,
      });
      let caught: unknown;
      try {
        await provider.embed(["one", "two"]);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(IngestionError);
      expect(caught instanceof Error ? caught.message : "").toBe("The document could not be indexed.");
      expect(caught instanceof Error ? caught.message : "").not.toContain("sk-test-not-real");

      const vectors = await provider.embed(["one", "two", "three"]);
      expect(vectors).toHaveLength(3);
      expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
      expect(batches[1]).toEqual(["one", "two"]);
      expect(batches[2]).toEqual(["three"]);
      expect(sanitizeLogText("Authorization: Bearer sk-test-not-real")).not.toContain("sk-test-not-real");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("ingestion jobs", () => {
  it("does not extract during upload and becomes searchable only after the job succeeds", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "report.pdf", "Report");
    expect(created.status).toBe(201);
    expect(created.body.document.status).toBe("READY");
    expect(created.body.document.searchable).toBe(false);
    expect(created.body.document.ingestionStatus).toBe("PENDING");

    const versionId = created.body.document.versions[0].id as string;
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(0);

    const processed = await processNextIngestionJob(
      ingestionDeps(
        extractorReturning([
          {
            pageNumber: 1,
            text: "Alpha contract terms for the first stored version.",
            source: "text",
          },
          {
            pageNumber: 2,
            text: "Second page continues the same agreement.",
            source: "text",
          },
        ]),
      ),
    );
    expect(processed).toBe(true);
    expect(await processNextIngestionJob(ingestionDeps(extractorReturning([])))).toBe(false);

    const detail = await request(app).get(`/api/documents/${created.body.document.id}`).set("Cookie", owner.cookie);
    expect(detail.body.document.searchable).toBe(true);
    expect(detail.body.document.ingestionStatus).toBe("READY");
    expect(detail.body.document.status).toBe("READY");

    const chunks = await getPrismaClient().documentChunk.findMany({
      where: { documentVersionId: versionId },
      orderBy: { chunkIndex: "asc" },
      select: { chunkIndex: true, content: true, pageNumber: true, metadata: true },
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.pageNumber).toBe(1);
    expect(chunks[0]?.metadata).toMatchObject({ pageEnd: 2, source: "text" });

    const vectors = await getPrismaClient().$queryRaw<Array<{ dimensions: number; embedding: string }>>`
      SELECT vector_dims("embedding") AS dimensions, "embedding"::text AS embedding
      FROM "DocumentChunk"
      WHERE "documentVersionId" = ${versionId}
    `;
    expect(Number(vectors[0]?.dimensions)).toBe(EMBEDDING_DIMENSIONS);
    expect(vectors[0]?.embedding.startsWith("[")).toBe(true);

    await ingestVersion(versionId, ingestionDeps(extractorReturning([
      { pageNumber: 1, text: "Alpha contract terms for the first stored version.", source: "text" },
      { pageNumber: 2, text: "Second page continues the same agreement.", source: "text" },
    ])));
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(1);
  });

  it("retries a failed attempt and then stops at the attempt limit", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "retry.pdf");
    const versionId = created.body.document.versions[0].id as string;
    const failing = extractorReturning([], true);

    await processNextIngestionJob(ingestionDeps(failing, { maxAttempts: 2 }));
    let job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.status).toBe("PENDING");
    expect(job.attempts).toBe(1);
    expect(job.errorMessage).toBe("This PDF could not be read.");

    await processNextIngestionJob(ingestionDeps(failing, { maxAttempts: 2 }));
    job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(2);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(0);

    const retried = await request(app)
      .post(`/api/documents/${created.body.document.id}/ingestion/retry`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(retried.status).toBe(200);
    expect(retried.body.document.ingestionStatus).toBe("PENDING");
    expect(retried.body.document.searchable).toBe(false);
    job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.attempts).toBe(0);
    expect(job.status).toBe("PENDING");

    await processNextIngestionJob(ingestionDeps(failing, { maxAttempts: 2 }));
    job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.status).toBe("PENDING");
    expect(job.attempts).toBe(1);

    await processNextIngestionJob(ingestionDeps(failing, { maxAttempts: 2 }));
    job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.status).toBe("FAILED");
    expect(job.attempts).toBe(2);

    const retriedAgain = await request(app)
      .post(`/api/documents/${created.body.document.id}/ingestion/retry`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(retriedAgain.status).toBe(200);
    job = await getPrismaClient().documentJob.findFirstOrThrow({ where: { documentVersionId: versionId } });
    expect(job.attempts).toBe(0);

    await processNextIngestionJob(
      ingestionDeps(extractorReturning([{ pageNumber: 1, text: "Recovered text from the stored PDF.", source: "text" }]), {
        maxAttempts: 2,
      }),
    );
    const detail = await request(app).get(`/api/documents/${created.body.document.id}`).set("Cookie", owner.cookie);
    expect(detail.body.document.searchable).toBe(true);
    expect(detail.body.document.status).toBe("READY");
  });

  it("claims a pending job once", async () => {
    const owner = await register();
    await sendPdf("/api/documents", owner.cookie, pdfBytes(), "once.pdf");
    const first = await claimNextIngestionJob();
    const second = await claimNextIngestionJob();
    expect(first?.attempts).toBe(1);
    expect(second).toBeNull();
  });

  it("keeps the previous version when the new ingestion fails and hides its chunks from retrieval", async () => {
    const owner = await register();
    const other = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes("first"), "first.pdf", "First");
    const firstVersionId = created.body.document.versions[0].id as string;
    await processNextIngestionJob(
      ingestionDeps(extractorReturning([{ pageNumber: 1, text: "Original searchable agreement text.", source: "text" }])),
    );

    const added = await sendPdf(`/api/documents/${created.body.document.id}/versions`, owner.cookie, pdfBytes("second"), "second.pdf");
    expect(added.status).toBe(201);
    expect(added.body.document.activeVersionNumber).toBe(2);
    expect(added.body.document.searchable).toBe(false);
    const secondVersionId = added.body.document.versions[0].id as string;

    await processNextIngestionJob(ingestionDeps(extractorReturning([], true), { maxAttempts: 1 }));

    const versions = await getPrismaClient().documentVersion.findMany({
      where: { documentId: created.body.document.id },
      orderBy: { versionNumber: "asc" },
    });
    expect(versions.map((version) => version.status)).toEqual(["SUPERSEDED", "READY"]);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: firstVersionId } })).toBe(1);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: secondVersionId } })).toBe(0);
    expect(await listSearchableChunks(owner.userId, created.body.document.id)).toEqual([]);
    expect(await listSearchableChunks(other.userId, created.body.document.id)).toEqual([]);

    const retried = await request(app)
      .post(`/api/documents/${created.body.document.id}/ingestion/retry`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(retried.status).toBe(200);

    await processNextIngestionJob(
      ingestionDeps(
        extractorReturning([{ pageNumber: 3, text: "Replacement agreement text for the active version.", source: "ocr" }]),
        { maxAttempts: 1 },
      ),
    );
    const visible = await listSearchableChunks(owner.userId, created.body.document.id);
    expect(visible.map((chunk) => chunk.documentVersionId)).toEqual([secondVersionId]);
    expect(visible[0]?.pageNumber).toBe(3);
    expect(visible[0]?.content).toContain("Replacement agreement");
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: firstVersionId } })).toBe(1);
  });

  it("removes chunks and jobs when the document is deleted", async () => {
    const owner = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "delete.pdf");
    const versionId = created.body.document.versions[0].id as string;
    await processNextIngestionJob(
      ingestionDeps(extractorReturning([{ pageNumber: 1, text: "Text that must disappear with the document.", source: "text" }])),
    );
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(1);

    const deleted = await request(app)
      .delete(`/api/documents/${created.body.document.id}`)
      .set("Origin", origin)
      .set("Cookie", owner.cookie);
    expect(deleted.status).toBe(204);
    expect(await getPrismaClient().documentChunk.count({ where: { documentVersionId: versionId } })).toBe(0);
    expect(await getPrismaClient().documentJob.count({ where: { documentVersionId: versionId } })).toBe(0);
    expect(storage.objects.size).toBe(0);
  });

  it("does not let another user retry processing", async () => {
    const owner = await register();
    const other = await register();
    const created = await sendPdf("/api/documents", owner.cookie, pdfBytes(), "private.pdf");
    await processNextIngestionJob(ingestionDeps(extractorReturning([], true), { maxAttempts: 1 }));

    const response = await request(app)
      .post(`/api/documents/${created.body.document.id}/ingestion/retry`)
      .set("Origin", origin)
      .set("Cookie", other.cookie);
    expect(response.status).toBe(404);
    expect(response.body.error.message).toBe("Document not found.");
  });
});

import { createRequire } from "node:module";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { sanitizeLogText } from "../logging/sanitize.js";
import { IngestionError } from "./errors.js";
import type { ExtractedPage } from "./pages.js";
import { needsOcr } from "./pages.js";

const require = createRequire(import.meta.url);

const maxImageDimension = 8192;
const maxImagePixels = 12_000_000;
const maxRenderDimension = 2048;
const maxRenderPixels = 4_000_000;
const maxPdfPages = 250;
const ocrScale = 2;

const scannedPageMessage = "A scanned page could not be read.";
const unreadablePdfMessage = "This PDF could not be read.";
const encryptedPdfMessage = "This PDF is encrypted and cannot be read.";

export type DigitalPage = {
  pageNumber: number;
  text: string;
};

export type DigitalExtractor = (bytes: Uint8Array) => Promise<DigitalPage[]>;

export type PageRenderer = (bytes: Uint8Array, pageNumber: number) => Promise<Buffer>;

export type OcrSession = {
  recognize(image: Buffer): Promise<string>;
  finish(): Promise<void>;
};

export type PdfExtractor = {
  extract(bytes: Uint8Array): Promise<ExtractedPage[]>;
};

type TextItem = {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
};

type PdfViewport = {
  width: number;
  height: number;
};

type PdfPage = {
  getTextContent: () => Promise<{ items: TextItem[] }>;
  getViewport: (params: { scale: number }) => PdfViewport;
  render: (params: { canvasContext: RenderContext; viewport: PdfViewport }) => { promise: Promise<void> };
  cleanup: () => void;
};

type PdfDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
};

type PdfjsModule = {
  getDocument: (params: Record<string, unknown>) => { promise: Promise<PdfDocument> };
  GlobalWorkerOptions: { workerSrc: string };
};

type RenderContext = {
  canvas: { width: number; height: number };
  getTransform: () => { a: number; b: number; c: number; d: number; e: number; f: number };
  getImageData: (x: number, y: number, width: number, height: number) => { data: Uint8ClampedArray };
  putImageData: (image: { data: Uint8ClampedArray }, x: number, y: number) => void;
  fill: (...args: unknown[]) => void;
  stroke: (...args: unknown[]) => void;
  clip: (...args: unknown[]) => void;
  drawImage: (...args: unknown[]) => void;
};

type RenderSurface = {
  width: number;
  height: number;
  getContext: (kind: "2d") => RenderContext;
  toBuffer: (mime: "image/png") => Buffer;
};

type CanvasPackage = {
  createCanvas: (width: number, height: number) => RenderSurface;
  DOMMatrix: unknown;
  ImageData: unknown;
  Path2D: unknown;
};

type PixelSource = {
  width?: number;
  height?: number;
  getContext?: (kind: "2d") => {
    getImageData: (x: number, y: number, width: number, height: number) => { data: Uint8ClampedArray };
  };
};

type CanvasPixels = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

let pdfjsModule: PdfjsModule | null = null;
let canvasPackage: CanvasPackage | null = null;

function scannedPageError(): IngestionError {
  return new IngestionError(scannedPageMessage);
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function parserDiagnostic(error: unknown): string {
  const name = error instanceof Error ? error.name.replace(/[^\w]/g, "").slice(0, 80) : "Error";
  const raw = error instanceof Error ? error.message : "";
  const cleaned = sanitizeLogText(raw)
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\b\d{4,}\b/g, "#")
    .replace(/\b[a-z0-9]+(?:-[a-z0-9]+){2,}\b/g, "[redacted]")
    .replace(/%PDF|%%EOF/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return cleaned.length > 0 ? `${name || "Error"}: ${cleaned}` : name || "Error";
}

export function mapPdfFailure(error: unknown): IngestionError {
  console.error(`PDF parser ${parserDiagnostic(error)}`);
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : "";
  if (name === "PasswordException" || /password|encrypted/i.test(message)) {
    return new IngestionError(encryptedPdfMessage);
  }
  return new IngestionError(unreadablePdfMessage);
}

function loadCanvas(): CanvasPackage {
  if (canvasPackage) {
    return canvasPackage;
  }
  const loaded = require("@napi-rs/canvas") as CanvasPackage;
  const globals = globalThis as typeof globalThis & {
    DOMMatrix?: unknown;
    ImageData?: unknown;
    Path2D?: unknown;
  };
  globals.DOMMatrix ??= loaded.DOMMatrix;
  globals.ImageData ??= loaded.ImageData;
  globals.Path2D ??= loaded.Path2D;
  canvasPackage = loaded;
  return loaded;
}

function standardFontUrl(): string {
  const fontFile = require.resolve("pdfjs-dist/standard_fonts/FoxitSerif.pfb");
  const url = pathToFileURL(dirname(fontFile)).href;
  return url.endsWith("/") ? url : `${url}/`;
}

async function loadPdfjs(): Promise<PdfjsModule> {
  if (pdfjsModule) {
    return pdfjsModule;
  }
  loadCanvas();
  const loaded = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsModule;
  loaded.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ).href;
  pdfjsModule = loaded;
  return loaded;
}

function textFromItems(items: TextItem[]): string {
  const lines: string[] = [];
  let line: string[] = [];
  let currentY: number | null = null;

  function flush(): void {
    if (line.length > 0) {
      lines.push(line.join(" "));
      line = [];
    }
  }

  for (const item of items) {
    if (!item.str) {
      continue;
    }
    const y = item.transform?.[5];
    if (currentY !== null && y !== undefined && Math.abs(y - currentY) > 2) {
      flush();
    }
    line.push(item.str);
    if (item.hasEOL) {
      flush();
      currentY = null;
      continue;
    }
    if (y !== undefined) {
      currentY = y;
    }
  }
  flush();
  return lines.join("\n");
}

async function openPdf(bytes: Uint8Array): Promise<PdfDocument> {
  try {
    const pdfjs = await loadPdfjs();
    return await pdfjs.getDocument({
      data: copyBytes(bytes),
      isEvalSupported: false,
      useSystemFonts: true,
      disableFontFace: true,
      isOffscreenCanvasSupported: false,
      maxImageSize: maxImagePixels,
      canvasMaxAreaInBytes: maxRenderPixels * 4,
      standardFontDataUrl: standardFontUrl(),
    }).promise;
  } catch (error) {
    throw mapPdfFailure(error);
  }
}

export async function extractDigitalPages(bytes: Uint8Array): Promise<DigitalPage[]> {
  const document = await openPdf(bytes);
  try {
    const pages: DigitalPage[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        pages.push({ pageNumber, text: textFromItems(content.items) });
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } catch (error) {
    if (error instanceof IngestionError) {
      throw error;
    }
    throw mapPdfFailure(error);
  } finally {
    await document.destroy().catch(() => undefined);
  }
}

function ignorePathPaint(paint: (...args: unknown[]) => void): (...args: unknown[]) => void {
  return (...args: unknown[]) => {
    if (args.length === 0) {
      paint();
      return;
    }
    const [first] = args;
    if (first === "nonzero" || first === "evenodd") {
      paint(first);
    }
  };
}

function readPixels(source: PixelSource): CanvasPixels | null {
  const width = source.width ?? 0;
  const height = source.height ?? 0;
  if (!source.getContext || !Number.isInteger(width) || !Number.isInteger(height)) {
    return null;
  }
  if (width < 1 || height < 1 || width > maxImageDimension || height > maxImageDimension) {
    return null;
  }
  if (width > Math.floor(maxImagePixels / height)) {
    return null;
  }
  try {
    const raw = source.getContext("2d").getImageData(0, 0, width, height).data;
    const data = new Uint8ClampedArray(raw);
    raw.fill(0);
    return { width, height, data };
  } catch {
    return null;
  }
}

function blitImage(
  context: RenderContext,
  source: CanvasPixels,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  const transform = context.getTransform();
  const determinant = transform.a * transform.d - transform.c * transform.b;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) {
    return;
  }
  const corners = [
    [dx, dy],
    [dx + dw, dy],
    [dx, dy + dh],
    [dx + dw, dy + dh],
  ].map(([x, y]): [number, number] => [
    transform.a * (x ?? 0) + transform.c * (y ?? 0) + transform.e,
    transform.b * (x ?? 0) + transform.d * (y ?? 0) + transform.f,
  ]);
  const minX = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner[0] ?? 0))));
  const minY = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner[1] ?? 0))));
  const maxX = Math.min(context.canvas.width, Math.ceil(Math.max(...corners.map((corner) => corner[0] ?? 0))));
  const maxY = Math.min(context.canvas.height, Math.ceil(Math.max(...corners.map((corner) => corner[1] ?? 0))));
  const width = maxX - minX;
  const height = maxY - minY;
  if (width < 1 || height < 1 || width > maxRenderDimension || height > maxRenderDimension) {
    return;
  }
  if (width > Math.floor(maxRenderPixels / height)) {
    return;
  }

  const inverseA = transform.d / determinant;
  const inverseB = -transform.b / determinant;
  const inverseC = -transform.c / determinant;
  const inverseD = transform.a / determinant;
  const inverseE = (transform.c * transform.f - transform.d * transform.e) / determinant;
  const inverseF = (transform.b * transform.e - transform.a * transform.f) / determinant;
  const imageData = context.getImageData(minX, minY, width, height);
  const destination = imageData.data;
  try {
    for (let y = 0; y < height; y += 1) {
      const canvasY = minY + y + 0.5;
      for (let x = 0; x < width; x += 1) {
        const canvasX = minX + x + 0.5;
        const userX = inverseA * canvasX + inverseC * canvasY + inverseE;
        const userY = inverseB * canvasX + inverseD * canvasY + inverseF;
        const across = (userX - dx) / dw;
        const down = (userY - dy) / dh;
        if (across < 0 || down < 0 || across >= 1 || down >= 1) {
          continue;
        }
        const sourceX = Math.min(source.width - 1, Math.max(0, Math.floor(sx + across * sw)));
        const sourceY = Math.min(source.height - 1, Math.max(0, Math.floor(sy + down * sh)));
        const sourceIndex = (sourceY * source.width + sourceX) * 4;
        const destinationIndex = (y * width + x) * 4;
        destination[destinationIndex] = source.data[sourceIndex] ?? 0;
        destination[destinationIndex + 1] = source.data[sourceIndex + 1] ?? 0;
        destination[destinationIndex + 2] = source.data[sourceIndex + 2] ?? 0;
        destination[destinationIndex + 3] = source.data[sourceIndex + 3] ?? 255;
      }
    }
    context.putImageData(imageData, minX, minY);
  } finally {
    destination.fill(0);
  }
}

function installSafeCanvas(context: RenderContext): void {
  context.fill = ignorePathPaint(context.fill.bind(context));
  context.stroke = ignorePathPaint(context.stroke.bind(context));
  context.clip = ignorePathPaint(context.clip.bind(context));
  context.drawImage = (source: unknown, ...rest: unknown[]) => {
    if (!source || typeof source !== "object") {
      return;
    }
    const pixels = readPixels(source as PixelSource);
    if (!pixels) {
      return;
    }
    const numbers = rest.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    try {
      let sx = 0;
      let sy = 0;
      let sw = pixels.width;
      let sh = pixels.height;
      let dx = 0;
      let dy = 0;
      let dw = pixels.width;
      let dh = pixels.height;
      if (numbers.length === 2) {
        dx = numbers[0] ?? 0;
        dy = numbers[1] ?? 0;
      } else if (numbers.length === 4) {
        dx = numbers[0] ?? 0;
        dy = numbers[1] ?? 0;
        dw = numbers[2] ?? 0;
        dh = numbers[3] ?? 0;
      } else if (numbers.length === 8) {
        sx = numbers[0] ?? 0;
        sy = numbers[1] ?? 0;
        sw = numbers[2] ?? 0;
        sh = numbers[3] ?? 0;
        dx = numbers[4] ?? 0;
        dy = numbers[5] ?? 0;
        dw = numbers[6] ?? 0;
        dh = numbers[7] ?? 0;
      } else {
        return;
      }
      if (sw === 0 || sh === 0 || dw === 0 || dh === 0) {
        return;
      }
      blitImage(context, pixels, sx, sy, sw, sh, dx, dy, dw, dh);
    } finally {
      pixels.data.fill(0);
    }
  };
}

async function rasterizePage(document: PdfDocument, pageNumber: number): Promise<Buffer> {
  if (pageNumber < 1 || pageNumber > document.numPages || document.numPages > maxPdfPages) {
    throw scannedPageError();
  }
  const page = await document.getPage(pageNumber);
  const surface = { current: null as RenderSurface | null };
  try {
    const base = page.getViewport({ scale: 1 });
    if (!(base.width > 0) || !(base.height > 0) || !Number.isFinite(base.width) || !Number.isFinite(base.height)) {
      throw scannedPageError();
    }
    let scale = Math.min(ocrScale, maxRenderDimension / base.width, maxRenderDimension / base.height);
    const pixelsAtScale = base.width * scale * base.height * scale;
    if (pixelsAtScale > maxRenderPixels) {
      scale *= Math.sqrt(maxRenderPixels / pixelsAtScale);
    }
    const viewport = page.getViewport({ scale });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);
    if (
      width < 1 ||
      height < 1 ||
      width > maxRenderDimension ||
      height > maxRenderDimension ||
      width > Math.floor(maxRenderPixels / height)
    ) {
      throw scannedPageError();
    }
    const canvas = loadCanvas().createCanvas(width, height);
    surface.current = canvas;
    const context = canvas.getContext("2d");
    installSafeCanvas(context);
    await page.render({ canvasContext: context, viewport }).promise;
    return Buffer.from(canvas.toBuffer("image/png"));
  } catch (error) {
    if (error instanceof IngestionError) {
      throw error;
    }
    console.error(`PDF parser ${parserDiagnostic(error)}`);
    throw scannedPageError();
  } finally {
    page.cleanup();
    if (surface.current) {
      surface.current.width = 0;
      surface.current.height = 0;
    }
  }
}

async function createTesseractSession(): Promise<OcrSession> {
  try {
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("eng");
    return {
      async recognize(image: Buffer) {
        try {
          const result = await worker.recognize(image);
          return result.data.text ?? "";
        } catch {
          throw scannedPageError();
        }
      },
      async finish() {
        await worker.terminate();
      },
    };
  } catch (error) {
    if (error instanceof IngestionError) {
      throw error;
    }
    throw scannedPageError();
  }
}

export function createPdfExtractor(options?: {
  minimumAlphanumeric?: number;
  extractDigital?: DigitalExtractor;
  renderPage?: PageRenderer;
  createOcr?: () => Promise<OcrSession>;
}): PdfExtractor {
  const minimumAlphanumeric = options?.minimumAlphanumeric ?? 20;
  const extractDigital = options?.extractDigital ?? extractDigitalPages;
  const renderPage = options?.renderPage;
  const createOcr = options?.createOcr ?? createTesseractSession;

  return {
    async extract(bytes: Uint8Array) {
      let digital: DigitalPage[];
      try {
        digital = await extractDigital(bytes);
      } catch (error) {
        if (error instanceof IngestionError) {
          throw error;
        }
        throw mapPdfFailure(error);
      }

      if (digital.length === 0) {
        throw new IngestionError(unreadablePdfMessage);
      }

      const sparse = digital.filter((page) => needsOcr(page.text, minimumAlphanumeric));
      if (sparse.length === 0) {
        return digital.map((page) => ({
          pageNumber: page.pageNumber,
          text: page.text,
          source: "text" as const,
        }));
      }
      if (digital.length > maxPdfPages) {
        throw scannedPageError();
      }

      const recognized = new Map<number, string>();
      let ocr: OcrSession | null = null;
      let rasterDocument: PdfDocument | null = null;
      try {
        for (const page of sparse) {
          const image = renderPage
            ? await renderPage(bytes, page.pageNumber)
            : await rasterizePage((rasterDocument ??= await openPdf(bytes)), page.pageNumber);
          try {
            ocr ??= await createOcr();
            recognized.set(page.pageNumber, await ocr.recognize(image));
          } finally {
            image.fill(0);
          }
        }
      } finally {
        await rasterDocument?.destroy().catch(() => undefined);
        await ocr?.finish();
      }

      return digital.map((page) => {
        const scanned = recognized.get(page.pageNumber);
        if (scanned === undefined) {
          return { pageNumber: page.pageNumber, text: page.text, source: "text" as const };
        }
        return { pageNumber: page.pageNumber, text: scanned, source: "ocr" as const };
      });
    },
  };
}

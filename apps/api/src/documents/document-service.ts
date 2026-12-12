import { createHash, randomBytes } from "node:crypto";
import type { DocumentDetail, DocumentSummary } from "@virallens/shared";
import { documentDetailSchema, documentSummarySchema } from "@virallens/shared";
import { Prisma } from "../generated/prisma/client.js";
import type { DocumentVersionStatus } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";
import { enqueueIngestion, retryFailedIngestion } from "../ingestion/jobs.js";
import type { ObjectStorage } from "../storage/object-storage.js";
import { objectKey, safeOriginalFilename, titleFromFilename } from "./names.js";
import { isPdf } from "./pdf.js";

const storedContentType = "application/pdf";

type IngestionJobRecord = {
  id: string;
  status: "PENDING" | "PROCESSING" | "READY" | "FAILED";
  errorMessage: string | null;
};

type VersionRecord = {
  id: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentVersionStatus;
  uploadedAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  storageKey: string;
  jobs?: IngestionJobRecord[];
};

type CurrentVersion = {
  versionNumber: number;
  status: DocumentVersionStatus;
  jobs?: IngestionJobRecord[];
};

type DocumentRecord = {
  id: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  createdAt: Date;
  updatedAt: Date;
  activeVersion: CurrentVersion | null;
  versions: VersionRecord[];
};

const ingestionJobs = {
  where: { jobType: "INGESTION" as const },
  select: { id: true, status: true, errorMessage: true },
  orderBy: { createdAt: "desc" as const },
  take: 1,
};

export type UploadInput = {
  filename: string;
  bytes: Buffer;
  title?: string;
};

export type DocumentService = {
  createDocument(userId: string, input: UploadInput): Promise<DocumentDetail>;
  addVersion(userId: string, documentId: string, input: UploadInput): Promise<DocumentDetail>;
  listDocuments(userId: string): Promise<DocumentSummary[]>;
  getDocument(userId: string, documentId: string): Promise<DocumentDetail>;
  retryProcessing(userId: string, documentId: string): Promise<DocumentDetail>;
  readFile(userId: string, documentId: string, versionId?: string): Promise<{ fileName: string; bytes: Buffer }>;
  deleteDocument(userId: string, documentId: string): Promise<void>;
};

function createId(): string {
  return randomBytes(16).toString("hex");
}

function fileHash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function notFound(): HttpError {
  return new HttpError(404, "Document not found.", "not_found");
}

function ingestionView(version: { status?: DocumentVersionStatus; jobs?: IngestionJobRecord[] } | null | undefined) {
  const job = version?.jobs?.[0];
  return {
    ingestionStatus: job?.status ?? "NONE",
    searchable: version?.status === "READY" && job?.status === "READY",
    ingestionError: job?.errorMessage ?? null,
    ingestionJobId: job?.id ?? null,
  };
}

function summaryFrom(document: DocumentRecord): DocumentSummary {
  const latest = document.versions[0];
  const current = document.activeVersion ?? latest;
  const status = current?.status ?? "PENDING";
  return documentSummarySchema.parse({
    id: document.id,
    title: document.title,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    status,
    activeVersionNumber: document.activeVersion?.versionNumber ?? null,
    ...ingestionView(current),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

function detailFrom(document: DocumentRecord): DocumentDetail {
  const activeVersionNumber = document.activeVersion?.versionNumber ?? null;
  return documentDetailSchema.parse({
    ...summaryFrom(document),
    versions: document.versions.map((version) => {
      const ingestion = ingestionView(version);
      return {
        id: version.id,
        versionNumber: version.versionNumber,
        originalFilename: version.originalFilename,
        mimeType: version.mimeType,
        fileSize: version.fileSize,
        status: version.status,
        isActive: version.versionNumber === activeVersionNumber,
        ingestionStatus: ingestion.ingestionStatus,
        ingestionError: ingestion.ingestionError,
        ingestionJobId: ingestion.ingestionJobId,
        uploadedAt: version.uploadedAt?.toISOString() ?? null,
        failureReason: version.failureReason,
        createdAt: version.createdAt.toISOString(),
      };
    }),
  });
}

async function markVersionFailed(versionId: string, reason: string): Promise<void> {
  await getPrismaClient()
    .documentVersion.update({
      where: { id: versionId },
      data: { status: "FAILED", failureReason: reason },
    })
    .catch(() => undefined);
}

export function createDocumentService(options: {
  storage: ObjectStorage;
  maxUploadBytes: number;
}): DocumentService {
  const { storage, maxUploadBytes } = options;

  function assertUpload(bytes: Buffer): void {
    if (bytes.length > maxUploadBytes) {
      throw new HttpError(413, "The file is larger than the upload limit.", "file_too_large");
    }
    if (!isPdf(bytes)) {
      throw new HttpError(400, "The file is not a valid PDF.", "invalid_pdf");
    }
  }

  async function loadDocument(userId: string, documentId: string): Promise<DocumentRecord> {
    const document = await getPrismaClient().document.findFirst({
      where: { id: documentId, userId },
      include: {
        activeVersion: { select: { versionNumber: true, status: true, jobs: ingestionJobs } },
        versions: { orderBy: { versionNumber: "desc" }, include: { jobs: ingestionJobs } },
      },
    });
    if (!document) {
      throw notFound();
    }
    return document;
  }

  async function insertPendingVersion(input: {
    userId: string;
    documentId: string;
    versionId: string;
    storageKey: string;
    bytes: Buffer;
    originalFilename: string;
  }): Promise<void> {
    const owned = await getPrismaClient().document.findFirst({
      where: { id: input.documentId, userId: input.userId },
      select: { id: true },
    });
    if (!owned) {
      throw notFound();
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const max = await getPrismaClient().documentVersion.aggregate({
        where: { documentId: input.documentId },
        _max: { versionNumber: true },
      });
      const versionNumber = (max._max.versionNumber ?? 0) + 1;
      try {
        await getPrismaClient().documentVersion.create({
          data: {
            id: input.versionId,
            documentId: input.documentId,
            versionNumber,
            fileHash: fileHash(input.bytes),
            storageKey: input.storageKey,
            status: "PENDING",
            originalFilename: input.originalFilename,
            mimeType: storedContentType,
            fileSize: input.bytes.length,
          },
        });
        return;
      } catch (error) {
        const retry =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && attempt < 2;
        if (!retry) {
          throw error;
        }
      }
    }
  }

  async function activateVersion(input: {
    userId: string;
    documentId: string;
    versionId: string;
    originalFilename: string;
    fileSize: number;
  }): Promise<void> {
    const rows = await getPrismaClient().$queryRaw<Array<{ id: string }>>`
      WITH previous AS (
        SELECT "activeVersionId"
        FROM "Document"
        WHERE "id" = ${input.documentId} AND "userId" = ${input.userId}
      ),
      supersede AS (
        UPDATE "DocumentVersion"
        SET "status" = 'SUPERSEDED'::"DocumentVersionStatus"
        WHERE "id" = (SELECT "activeVersionId" FROM previous)
          AND "status" = 'READY'::"DocumentVersionStatus"
        RETURNING "id"
      ),
      activate AS (
        UPDATE "DocumentVersion"
        SET "status" = 'READY'::"DocumentVersionStatus",
            "uploadedAt" = NOW(),
            "failureReason" = NULL
        WHERE "id" = ${input.versionId}
          AND "documentId" = ${input.documentId}
          AND "status" = 'PENDING'::"DocumentVersionStatus"
        RETURNING "id"
      )
      UPDATE "Document" AS document
      SET "activeVersionId" = ${input.versionId},
          "originalFilename" = ${input.originalFilename},
          "mimeType" = ${storedContentType},
          "fileSize" = ${input.fileSize},
          "updatedAt" = NOW()
      WHERE document."id" = ${input.documentId}
        AND document."userId" = ${input.userId}
        AND EXISTS (SELECT 1 FROM activate)
      RETURNING document."id"
    `;
    if (rows.length !== 1) {
      throw new Error("The stored version could not be activated.");
    }
  }

  async function storeAndActivate(input: {
    userId: string;
    documentId: string;
    versionId: string;
    storageKey: string;
    bytes: Buffer;
    originalFilename: string;
    preserveActive: boolean;
  }): Promise<void> {
    try {
      await storage.putObject({
        key: input.storageKey,
        body: input.bytes,
        contentType: storedContentType,
      });
    } catch {
      await markVersionFailed(input.versionId, "The file could not be stored.");
      throw new HttpError(
        502,
        input.preserveActive
          ? "The file could not be stored. The current version was not changed."
          : "The file could not be stored.",
        "storage_failed",
      );
    }

    try {
      await activateVersion({
        userId: input.userId,
        documentId: input.documentId,
        versionId: input.versionId,
        originalFilename: input.originalFilename,
        fileSize: input.bytes.length,
      });
    } catch {
      try {
        await storage.deleteObject(input.storageKey);
      } catch {
        await markVersionFailed(input.versionId, "The file was stored, but the document could not be updated.");
        throw new HttpError(
          500,
          "The document could not be updated. The current version was not changed.",
          "activation_failed",
        );
      }
      await markVersionFailed(input.versionId, "The document could not be updated.");
      throw new HttpError(
        500,
        "The document could not be updated. The current version was not changed.",
        "activation_failed",
      );
    }

    try {
      await enqueueIngestion(input.versionId);
    } catch {
      throw new HttpError(
        500,
        "The file was stored, but processing could not be started.",
        "ingestion_enqueue_failed",
      );
    }
  }

  return {
    async createDocument(userId, input) {
      assertUpload(input.bytes);
      const originalFilename = safeOriginalFilename(input.filename);
      const title = input.title ?? titleFromFilename(originalFilename);
      const documentId = createId();
      const versionId = createId();
      const storageKey = objectKey(documentId, versionId);

      await getPrismaClient().document.create({
        data: {
          id: documentId,
          userId,
          title,
          originalFilename,
          mimeType: storedContentType,
          fileSize: input.bytes.length,
          versions: {
            create: {
              id: versionId,
              versionNumber: 1,
              fileHash: fileHash(input.bytes),
              storageKey,
              status: "PENDING",
              originalFilename,
              mimeType: storedContentType,
              fileSize: input.bytes.length,
            },
          },
        },
      });

      await storeAndActivate({
        userId,
        documentId,
        versionId,
        storageKey,
        bytes: input.bytes,
        originalFilename,
        preserveActive: false,
      });
      return detailFrom(await loadDocument(userId, documentId));
    },

    async addVersion(userId, documentId, input) {
      assertUpload(input.bytes);
      const originalFilename = safeOriginalFilename(input.filename);
      const versionId = createId();
      const storageKey = objectKey(documentId, versionId);
      await insertPendingVersion({
        userId,
        documentId,
        versionId,
        storageKey,
        bytes: input.bytes,
        originalFilename,
      });
      await storeAndActivate({
        userId,
        documentId,
        versionId,
        storageKey,
        bytes: input.bytes,
        originalFilename,
        preserveActive: true,
      });
      return detailFrom(await loadDocument(userId, documentId));
    },

    async listDocuments(userId) {
      const documents = await getPrismaClient().document.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        include: {
          activeVersion: { select: { versionNumber: true, status: true, jobs: ingestionJobs } },
          versions: {
            orderBy: { versionNumber: "desc" },
            take: 1,
            include: { jobs: ingestionJobs },
          },
        },
      });
      return documents.map((document) => summaryFrom(document));
    },

    async getDocument(userId, documentId) {
      return detailFrom(await loadDocument(userId, documentId));
    },

    async retryProcessing(userId, documentId) {
      await retryFailedIngestion(userId, documentId);
      return detailFrom(await loadDocument(userId, documentId));
    },

    async readFile(userId, documentId, versionId) {
      const document = await loadDocument(userId, documentId);
      const version = versionId
        ? document.versions.find((item) => item.id === versionId)
        : document.versions.find((item) => item.versionNumber === document.activeVersion?.versionNumber);
      if (!version) {
        throw versionId
          ? notFound()
          : new HttpError(409, "That version is not available for download.", "version_unavailable");
      }
      const downloadable = version.status === "READY" || version.status === "SUPERSEDED";
      const activeDownload = !versionId && version.status === "READY";
      if (versionId ? !downloadable : !activeDownload) {
        throw new HttpError(409, "That version is not available for download.", "version_unavailable");
      }

      try {
        const bytes = await storage.getObject(version.storageKey);
        return { fileName: version.originalFilename, bytes };
      } catch {
        throw new HttpError(502, "The stored file could not be read.", "download_failed");
      }
    },

    async deleteDocument(userId, documentId) {
      const prisma = getPrismaClient();
      const document = await prisma.document.findFirst({
        where: { id: documentId, userId },
        select: {
          id: true,
          versions: { select: { id: true, storageKey: true } },
        },
      });
      if (!document) {
        throw notFound();
      }

      const versionIds = document.versions.map((version) => version.id);
      await prisma.document.update({
        where: { id: document.id },
        data: { activeVersionId: null },
      });
      if (versionIds.length > 0) {
        await prisma.documentChunk.deleteMany({
          where: { documentVersionId: { in: versionIds } },
        });
      }
      await prisma.documentVersion.updateMany({
        where: { documentId: document.id },
        data: { status: "FAILED", failureReason: "This document is being deleted." },
      });

      for (const version of document.versions) {
        try {
          await storage.deleteObject(version.storageKey);
        } catch {
          throw new HttpError(
            502,
            "The document was not deleted because a stored file could not be removed.",
            "storage_delete_failed",
          );
        }
      }

      try {
        const deleted = await prisma.document.deleteMany({
          where: { id: documentId, userId },
        });
        if (deleted.count !== 1) {
          throw new Error("Document record was not deleted.");
        }
      } catch (error) {
        if (error instanceof HttpError) {
          throw error;
        }
        const code =
          error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "unknown";
        const name = error instanceof Error ? error.name : "Error";
        console.error(`Document record deletion failed. code=${code} name=${name}`);
        throw new HttpError(
          500,
          "The stored files were removed, but the document record could not be deleted. Try deleting it again.",
          "delete_incomplete",
        );
      }
    },
  };
}

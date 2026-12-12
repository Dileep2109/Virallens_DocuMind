import { Prisma } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";

export type ClaimedJob = {
  id: string;
  documentVersionId: string;
  attempts: number;
};

export async function enqueueIngestion(documentVersionId: string): Promise<void> {
  try {
    await getPrismaClient().documentJob.create({
      data: {
        documentVersionId,
        jobType: "INGESTION",
        status: "PENDING",
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return;
    }
    throw error;
  }
}

export async function claimNextIngestionJob(): Promise<ClaimedJob | null> {
  await getPrismaClient().$executeRaw`
    UPDATE "DocumentJob"
    SET "status" = 'PENDING'::"DocumentJobStatus",
        "updatedAt" = NOW()
    WHERE "status" = 'PROCESSING'::"DocumentJobStatus"
      AND "jobType" = 'INGESTION'::"DocumentJobType"
      AND "updatedAt" < NOW() - INTERVAL '30 minutes'
  `;

  const rows = await getPrismaClient().$queryRaw<ClaimedJob[]>`
    UPDATE "DocumentJob" AS job
    SET "status" = 'PROCESSING'::"DocumentJobStatus",
        "attempts" = job."attempts" + 1,
        "updatedAt" = NOW()
    WHERE job."id" = (
      SELECT candidate."id"
      FROM "DocumentJob" AS candidate
      WHERE candidate."status" = 'PENDING'::"DocumentJobStatus"
        AND candidate."jobType" = 'INGESTION'::"DocumentJobType"
      ORDER BY candidate."createdAt"
      LIMIT 1
    )
    AND job."status" = 'PENDING'::"DocumentJobStatus"
    RETURNING job."id", job."documentVersionId", job."attempts"
  `;

  return rows[0] ?? null;
}

export async function retryFailedIngestion(userId: string, documentId: string): Promise<void> {
  const document = await getPrismaClient().document.findFirst({
    where: { id: documentId, userId },
    select: { activeVersionId: true },
  });
  if (!document?.activeVersionId) {
    throw new HttpError(404, "Document not found.", "not_found");
  }

  const job = await getPrismaClient().documentJob.findUnique({
    where: {
      documentVersionId_jobType: {
        documentVersionId: document.activeVersionId,
        jobType: "INGESTION",
      },
    },
    select: { id: true, status: true },
  });
  if (!job || job.status !== "FAILED") {
    throw new HttpError(409, "This document is not waiting to be processed again.", "not_retryable");
  }

  await getPrismaClient().documentJob.update({
    where: { id: job.id },
    data: { status: "PENDING", errorMessage: null, attempts: 0 },
  });
}

export async function markJobFinished(jobId: string, documentVersionId: string): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.documentJob.update({
    where: { id: jobId },
    data: { status: "READY", errorMessage: null },
  });
  await prisma.documentVersion.update({
    where: { id: documentVersionId },
    data: { processedAt: new Date() },
  });
}

export async function markJobRetryable(job: ClaimedJob, message: string, maxAttempts: number): Promise<void> {
  await getPrismaClient().documentJob.update({
    where: { id: job.id },
    data: {
      status: job.attempts < maxAttempts ? "PENDING" : "FAILED",
      errorMessage: message,
    },
  });
}

-- AlterTable
ALTER TABLE "DocumentVersion" ADD COLUMN "originalFilename" TEXT NOT NULL DEFAULT '',
ADD COLUMN "mimeType" TEXT NOT NULL DEFAULT 'application/pdf',
ADD COLUMN "fileSize" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "failureReason" TEXT;

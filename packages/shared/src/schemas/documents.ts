import { z } from "zod";

export const documentVersionStatusSchema = z.enum([
  "PENDING",
  "PROCESSING",
  "READY",
  "FAILED",
  "SUPERSEDED",
]);

export const ingestionStatusSchema = z.enum(["PENDING", "PROCESSING", "READY", "FAILED", "NONE"]);

const ingestionFields = {
  ingestionStatus: ingestionStatusSchema,
  ingestionError: z.string().nullable(),
  ingestionJobId: z.string().min(1).nullable(),
};

export const documentSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  originalFilename: z.string().min(1),
  mimeType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  status: documentVersionStatusSchema,
  activeVersionNumber: z.number().int().positive().nullable(),
  searchable: z.boolean(),
  ...ingestionFields,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const documentVersionSchema = z.object({
  id: z.string().min(1),
  versionNumber: z.number().int().positive(),
  originalFilename: z.string().min(1),
  mimeType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  status: documentVersionStatusSchema,
  isActive: z.boolean(),
  ...ingestionFields,
  uploadedAt: z.string().min(1).nullable(),
  failureReason: z.string().min(1).nullable(),
  createdAt: z.string().min(1),
});

export const documentDetailSchema = documentSummarySchema.extend({
  versions: z.array(documentVersionSchema),
});

export const documentListResponseSchema = z.object({
  documents: z.array(documentSummarySchema),
});

export const documentResponseSchema = z.object({
  document: documentDetailSchema,
});

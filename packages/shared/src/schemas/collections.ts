import { z } from "zod";

const nameSchema = z.string().trim().min(1).max(200);
const identifierSchema = z.string().trim().min(1).max(64);

export const collectionDocumentSummarySchema = z.object({
  id: identifierSchema,
  title: z.string().min(1),
  originalFilename: z.string().min(1),
});

export const collectionSummarySchema = z.object({
  id: identifierSchema,
  name: nameSchema,
  documentCount: z.number().int().nonnegative(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const collectionDetailSchema = collectionSummarySchema.extend({
  documents: z.array(collectionDocumentSummarySchema),
});

export const collectionListResponseSchema = z.object({
  collections: z.array(collectionSummarySchema),
});

export const collectionResponseSchema = z.object({
  collection: collectionDetailSchema,
});

export const createCollectionSchema = z.object({
  name: nameSchema,
});

export const renameCollectionSchema = z.object({
  name: nameSchema,
});

export const addCollectionDocumentSchema = z.object({
  documentId: identifierSchema,
});

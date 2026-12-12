import { z } from "zod";

export const retrievalScopeSchema = z.enum(["document", "documents", "collection", "library"]);

export const retrievalQualitySchema = z.enum(["sufficient", "insufficient"]);

export const retrievalReasonSchema = z.enum(["supported", "no_results", "weak_support"]);

export const retrievalChannelSchema = z.enum(["semantic", "full_text"]);

export const chunkSourceSchema = z.enum(["text", "ocr", "mixed"]);

const identifierSchema = z.string().trim().min(1).max(64);

export const retrievalRequestSchema = z
  .object({
    scope: retrievalScopeSchema,
    documentId: identifierSchema.optional(),
    documentIds: z.array(identifierSchema).max(50).optional(),
    collectionId: identifierSchema.optional(),
    question: z.string().trim().min(1).max(2000),
  })
  .superRefine((value, context) => {
    const extra = (present: boolean, path: string) => {
      if (present) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: [path] });
      }
    };

    if (value.scope === "document") {
      if (!value.documentId) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["documentId"] });
      }
      extra(value.documentIds !== undefined, "documentIds");
      extra(value.collectionId !== undefined, "collectionId");
    }

    if (value.scope === "documents") {
      if (!value.documentIds || value.documentIds.length === 0) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["documentIds"] });
      }
      extra(value.documentId !== undefined, "documentId");
      extra(value.collectionId !== undefined, "collectionId");
    }

    if (value.scope === "collection") {
      if (!value.collectionId) {
        context.addIssue({ code: "custom", message: "Invalid request.", path: ["collectionId"] });
      }
      extra(value.documentId !== undefined, "documentId");
      extra(value.documentIds !== undefined, "documentIds");
    }

    if (value.scope === "library") {
      extra(value.documentId !== undefined, "documentId");
      extra(value.documentIds !== undefined, "documentIds");
      extra(value.collectionId !== undefined, "collectionId");
    }
  });

export const retrievalRankingSchema = z.object({
  semanticRank: z.number().int().positive().nullable(),
  fullTextRank: z.number().int().positive().nullable(),
  rrfScore: z.number().finite(),
  cosineDistance: z.number().finite().nullable(),
  sources: z.array(retrievalChannelSchema).min(1),
});

export const retrievalResultSchema = z.object({
  chunkId: z.string().min(1),
  documentId: z.string().min(1),
  documentVersionId: z.string().min(1),
  chunkIndex: z.number().int().nonnegative(),
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  source: chunkSourceSchema,
  content: z.string(),
  documentName: z.string().min(1),
  documentTitle: z.string().min(1),
  citation: z.string().min(1),
  retrieval: retrievalRankingSchema,
});

export const retrievalResponseSchema = z.object({
  quality: retrievalQualitySchema,
  reason: retrievalReasonSchema,
  results: z.array(retrievalResultSchema),
});

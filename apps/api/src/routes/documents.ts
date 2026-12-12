import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import multer from "multer";
import { requestUser } from "../auth/request-user.js";
import { env } from "../config/env.js";
import { createDocumentService } from "../documents/document-service.js";
import { contentDisposition } from "../documents/names.js";
import { HttpError } from "../http/http-error.js";
import { requireAllowedOrigin } from "../middleware/require-allowed-origin.js";
import { requireSession } from "../middleware/require-session.js";
import { UPLOAD_POLICY, type RateLimiter } from "../rate-limit/rate-limiter.js";
import type { ObjectStorage } from "../storage/object-storage.js";

function routeId(value: string | string[] | undefined): string {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) {
    throw new HttpError(404, "Document not found.", "not_found");
  }
  return id;
}

function readTitle(value: unknown): string | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "Invalid request.", "invalid_request");
  }
  const title = value.trim();
  if (!title || title.length > 200) {
    throw new HttpError(400, "Enter a title of 1 to 200 characters.", "invalid_request");
  }
  return title;
}

function readVersionId(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "Invalid request.", "invalid_request");
  }
  return value;
}

function pdfUpload(maxBytes: number) {
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 4 },
  }).single("file");

  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        next(new HttpError(413, "The file is larger than the upload limit.", "file_too_large"));
        return;
      }
      if (error) {
        next(new HttpError(400, "The upload could not be read.", "invalid_upload"));
        return;
      }
      next();
    });
  };
}

function limitUploads(rateLimiter: RateLimiter) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requestUser(req);
      const result = await rateLimiter.consume(`upload:user:${user.id}`, UPLOAD_POLICY);
      if (!result.allowed) {
        throw new HttpError(429, "Too many uploads. Try again later.", "rate_limited", result.retryAfterSeconds);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createDocumentsRouter(options: { storage: ObjectStorage; rateLimiter: RateLimiter }): Router {
  const router = Router();
  const documents = createDocumentService({
    storage: options.storage,
    maxUploadBytes: env.MAX_UPLOAD_BYTES,
  });
  const upload = pdfUpload(env.MAX_UPLOAD_BYTES);
  const limit = limitUploads(options.rateLimiter);

  router.get("/documents", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const listed = await documents.listDocuments(user.id);
      res.status(200).json({ documents: listed });
    } catch (error) {
      next(error);
    }
  });

  router.post("/documents", requireSession, requireAllowedOrigin, limit, upload, async (req, res, next) => {
    try {
      const user = requestUser(req);
      if (!req.file) {
        throw new HttpError(400, "Choose a PDF to upload.", "invalid_request");
      }
      const document = await documents.createDocument(user.id, {
        filename: req.file.originalname,
        bytes: req.file.buffer,
        title: readTitle(req.body?.title),
      });
      res.status(201).json({ document });
    } catch (error) {
      next(error);
    }
  });

  router.get("/documents/:documentId", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const document = await documents.getDocument(user.id, routeId(req.params.documentId));
      res.status(200).json({ document });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/documents/:documentId/versions",
    requireSession,
    requireAllowedOrigin,
    limit,
    upload,
    async (req, res, next) => {
      try {
        const user = requestUser(req);
        if (!req.file) {
          throw new HttpError(400, "Choose a PDF to upload.", "invalid_request");
        }
        const document = await documents.addVersion(user.id, routeId(req.params.documentId), {
          filename: req.file.originalname,
          bytes: req.file.buffer,
        });
        res.status(201).json({ document });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/documents/:documentId/ingestion/retry", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const document = await documents.retryProcessing(user.id, routeId(req.params.documentId));
      res.status(200).json({ document });
    } catch (error) {
      next(error);
    }
  });

  router.get("/documents/:documentId/download", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const file = await documents.readFile(
        user.id,
        routeId(req.params.documentId),
        readVersionId(req.query.versionId),
      );
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", contentDisposition(file.fileName));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200).send(file.bytes);
    } catch (error) {
      next(error);
    }
  });

  router.delete("/documents/:documentId", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const user = requestUser(req);
      await documents.deleteDocument(user.id, routeId(req.params.documentId));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

import {
  addCollectionDocumentSchema,
  collectionListResponseSchema,
  collectionResponseSchema,
  createCollectionSchema,
  renameCollectionSchema,
} from "@virallens/shared";
import { Router } from "express";
import { requestUser } from "../auth/request-user.js";
import { createCollectionService } from "../collections/collection-service.js";
import { HttpError } from "../http/http-error.js";
import { requireAllowedOrigin } from "../middleware/require-allowed-origin.js";
import { requireSession } from "../middleware/require-session.js";

function routeId(value: string | string[] | undefined, message: string): string {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) {
    throw new HttpError(404, message, "not_found");
  }
  return id;
}

export function createCollectionsRouter() {
  const router = Router();
  const collections = createCollectionService();

  router.get("/collections", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      res.json(collectionListResponseSchema.parse({ collections: await collections.list(user.id) }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/collections", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const parsed = createCollectionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Enter a collection name of 1 to 200 characters.", "invalid_request");
      }
      const user = requestUser(req);
      const collection = await collections.create(user.id, parsed.data.name);
      res.status(201).json(collectionResponseSchema.parse({ collection }));
    } catch (error) {
      next(error);
    }
  });

  router.get("/collections/:collectionId", requireSession, async (req, res, next) => {
    try {
      const user = requestUser(req);
      const collection = await collections.get(user.id, routeId(req.params.collectionId, "Collection not found."));
      res.json(collectionResponseSchema.parse({ collection }));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/collections/:collectionId", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const parsed = renameCollectionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Enter a collection name of 1 to 200 characters.", "invalid_request");
      }
      const user = requestUser(req);
      const collection = await collections.rename(
        user.id,
        routeId(req.params.collectionId, "Collection not found."),
        parsed.data.name,
      );
      res.json(collectionResponseSchema.parse({ collection }));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/collections/:collectionId", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const user = requestUser(req);
      await collections.delete(user.id, routeId(req.params.collectionId, "Collection not found."));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post("/collections/:collectionId/documents", requireSession, requireAllowedOrigin, async (req, res, next) => {
    try {
      const parsed = addCollectionDocumentSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "Invalid request.", "invalid_request");
      }
      const user = requestUser(req);
      const document = await collections.addDocument(
        user.id,
        routeId(req.params.collectionId, "Collection not found."),
        parsed.data.documentId,
      );
      res.status(201).json({ document });
    } catch (error) {
      next(error);
    }
  });

  router.delete(
    "/collections/:collectionId/documents/:documentId",
    requireSession,
    requireAllowedOrigin,
    async (req, res, next) => {
      try {
        const user = requestUser(req);
        await collections.removeDocument(
          user.id,
          routeId(req.params.collectionId, "Collection not found."),
          routeId(req.params.documentId, "Document not found."),
        );
        res.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

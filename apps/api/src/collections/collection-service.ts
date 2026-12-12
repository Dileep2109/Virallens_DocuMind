import type { CollectionDetail, CollectionDocumentSummary, CollectionSummary } from "@virallens/shared";
import { Prisma } from "../generated/prisma/client.js";
import { getPrismaClient } from "../db/client.js";
import { HttpError } from "../http/http-error.js";

function summary(collection: {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  _count: { documents: number };
}): CollectionSummary {
  return {
    id: collection.id,
    name: collection.name,
    documentCount: collection._count.documents,
    createdAt: collection.createdAt.toISOString(),
    updatedAt: collection.updatedAt.toISOString(),
  };
}

async function ownedCollection(userId: string, collectionId: string) {
  const collection = await getPrismaClient().collection.findFirst({
    where: { id: collectionId, userId },
    include: {
      _count: { select: { documents: true } },
      documents: {
        orderBy: { createdAt: "asc" },
        select: {
          document: { select: { id: true, title: true, originalFilename: true } },
        },
      },
    },
  });
  if (!collection) {
    throw new HttpError(404, "Collection not found.", "not_found");
  }
  return collection;
}

function detailOf(collection: Awaited<ReturnType<typeof ownedCollection>>): CollectionDetail {
  const documents: CollectionDocumentSummary[] = collection.documents.map((membership) => ({
    id: membership.document.id,
    title: membership.document.title,
    originalFilename: membership.document.originalFilename,
  }));
  return { ...summary(collection), documents };
}

export function createCollectionService() {
  return {
    async list(userId: string): Promise<CollectionSummary[]> {
      const collections = await getPrismaClient().collection.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { documents: true } } },
      });
      return collections.map(summary);
    },

    async create(userId: string, name: string): Promise<CollectionDetail> {
      const created = await getPrismaClient().collection.create({
        data: { userId, name },
        include: {
          _count: { select: { documents: true } },
          documents: {
            select: { document: { select: { id: true, title: true, originalFilename: true } } },
          },
        },
      });
      return detailOf(created);
    },

    async get(userId: string, collectionId: string): Promise<CollectionDetail> {
      return detailOf(await ownedCollection(userId, collectionId));
    },

    async rename(userId: string, collectionId: string, name: string): Promise<CollectionDetail> {
      await ownedCollection(userId, collectionId);
      await getPrismaClient().collection.update({ where: { id: collectionId }, data: { name } });
      return this.get(userId, collectionId);
    },

    async delete(userId: string, collectionId: string): Promise<void> {
      const result = await getPrismaClient().collection.deleteMany({ where: { id: collectionId, userId } });
      if (result.count !== 1) {
        throw new HttpError(404, "Collection not found.", "not_found");
      }
    },

    async addDocument(userId: string, collectionId: string, documentId: string): Promise<CollectionDocumentSummary> {
      await ownedCollection(userId, collectionId);
      const document = await getPrismaClient().document.findFirst({
        where: { id: documentId, userId },
        select: { id: true, title: true, originalFilename: true },
      });
      if (!document) {
        throw new HttpError(404, "Document not found.", "not_found");
      }
      try {
        await getPrismaClient().collectionDocument.create({
          data: { collectionId, documentId },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new HttpError(409, "This document is already in the collection.", "duplicate_membership");
        }
        throw error;
      }
      return document;
    },

    async removeDocument(userId: string, collectionId: string, documentId: string): Promise<void> {
      await ownedCollection(userId, collectionId);
      const removed = await getPrismaClient().collectionDocument.deleteMany({
        where: { collectionId, documentId, document: { userId } },
      });
      if (removed.count !== 1) {
        throw new HttpError(404, "That document is not in this collection.", "not_found");
      }
    },
  };
}

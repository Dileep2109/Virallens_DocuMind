-- Collection conversations keep their scope after the collection is deleted.
ALTER TYPE "ConversationScopeType" ADD VALUE IF NOT EXISTS 'COLLECTION';

ALTER TABLE "Conversation" ADD COLUMN "scopeDocumentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Conversation" ADD COLUMN "collectionId" TEXT;

CREATE INDEX "Conversation_collectionId_idx" ON "Conversation"("collectionId");

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Message" ADD COLUMN "sequence" INTEGER;

UPDATE "Message" AS message
SET "sequence" = numbered.row_number
FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "conversationId" ORDER BY "createdAt", "id") AS row_number
    FROM "Message"
) AS numbered
WHERE message."id" = numbered."id";

ALTER TABLE "Message" ALTER COLUMN "sequence" SET NOT NULL;

CREATE UNIQUE INDEX "Message_conversationId_sequence_key" ON "Message"("conversationId", "sequence");

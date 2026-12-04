-- ECOM-02: atributos de variação e registro de importações CSV. Migração aditiva; não altera saldos.
-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "attributes" JSONB;

-- CreateTable
CREATE TABLE "ProductImport" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL,
    "unchangedCount" INTEGER NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductImport_orgId_createdAt_idx" ON "ProductImport"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductImport_orgId_entryKey_key" ON "ProductImport"("orgId", "entryKey");

-- AddForeignKey
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity guards (not expressible in Prisma).
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_attributes_check" CHECK (
  "attributes" IS NULL OR (jsonb_typeof("attributes") = 'object' AND "kind" = 'VARIANT')
);
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_counts_check" CHECK (
  "rowCount" > 0 AND "createdCount" >= 0 AND "unchangedCount" >= 0
  AND "createdCount" + "unchangedCount" = "rowCount"
);

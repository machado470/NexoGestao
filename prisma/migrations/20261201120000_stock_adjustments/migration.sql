-- ECOM-04: estoque avariado separado do vendável e ajustes auditáveis. Migração aditiva:
-- onHand continua sendo o saldo vendável; reservas existentes não são afetadas.
-- CreateEnum
CREATE TYPE "StockBucket" AS ENUM ('SELLABLE', 'DAMAGED');

-- CreateEnum
CREATE TYPE "StockAdjustmentKind" AS ENUM ('COUNT', 'MARK_DAMAGED', 'RESTORE', 'WRITE_OFF');

-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "damagedQuantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "bucket" "StockBucket" NOT NULL DEFAULT 'SELLABLE',
ADD COLUMN     "stockAdjustmentId" TEXT;

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "kind" "StockAdjustmentKind" NOT NULL,
    "reason" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockAdjustmentLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "adjustmentId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "bucket" "StockBucket" NOT NULL,
    "previousQuantity" INTEGER NOT NULL,
    "newQuantity" INTEGER NOT NULL,

    CONSTRAINT "StockAdjustmentLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockAdjustment_orgId_createdAt_idx" ON "StockAdjustment"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockAdjustment_orgId_entryKey_key" ON "StockAdjustment"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "StockAdjustment_id_orgId_key" ON "StockAdjustment"("id", "orgId");

-- CreateIndex
CREATE INDEX "StockAdjustmentLine_orgId_productId_idx" ON "StockAdjustmentLine"("orgId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "StockAdjustmentLine_adjustmentId_productId_bucket_key" ON "StockAdjustmentLine"("adjustmentId", "productId", "bucket");

-- CreateIndex
CREATE INDEX "StockMovement_stockAdjustmentId_orgId_idx" ON "StockMovement"("stockAdjustmentId", "orgId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_stockAdjustmentId_orgId_fkey" FOREIGN KEY ("stockAdjustmentId", "orgId") REFERENCES "StockAdjustment"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustmentLine" ADD CONSTRAINT "StockAdjustmentLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustmentLine" ADD CONSTRAINT "StockAdjustmentLine_adjustmentId_orgId_fkey" FOREIGN KEY ("adjustmentId", "orgId") REFERENCES "StockAdjustment"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustmentLine" ADD CONSTRAINT "StockAdjustmentLine_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity guards (not expressible in Prisma).
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_damagedQuantity_check"
  CHECK ("damagedQuantity" >= 0);
ALTER TABLE "StockAdjustmentLine" ADD CONSTRAINT "StockAdjustmentLine_values_check" CHECK (
  "previousQuantity" >= 0 AND "newQuantity" >= 0 AND "previousQuantity" <> "newQuantity"
);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_adjustment_origin_check" CHECK (
  "stockAdjustmentId" IS NULL OR (
    "serviceOrderId" IS NULL AND "salesOrderId" IS NULL
    AND "purchaseReceiptId" IS NULL AND "salesReturnId" IS NULL
  )
);

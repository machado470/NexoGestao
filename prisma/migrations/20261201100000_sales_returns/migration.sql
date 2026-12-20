-- ECOM-12: devoluções de pedidos expedidos. Migração aditiva.
-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('SELLABLE', 'DAMAGED');

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "returnedQuantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "salesReturnId" TEXT;

-- CreateTable
CREATE TABLE "SalesReturn" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "creditCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesReturnLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "creditCents" INTEGER NOT NULL,

    CONSTRAINT "SalesReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesReturn_orgId_salesOrderId_idx" ON "SalesReturn"("orgId", "salesOrderId");

-- CreateIndex
CREATE INDEX "SalesReturn_orgId_createdAt_idx" ON "SalesReturn"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_orgId_entryKey_key" ON "SalesReturn"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_id_orgId_key" ON "SalesReturn"("id", "orgId");

-- CreateIndex
CREATE INDEX "SalesReturnLine_orgId_productId_idx" ON "SalesReturnLine"("orgId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturnLine_returnId_orderLineId_condition_key" ON "SalesReturnLine"("returnId", "orderLineId", "condition");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderLine_id_orgId_key" ON "SalesOrderLine"("id", "orgId");

-- CreateIndex
CREATE INDEX "StockMovement_salesReturnId_orgId_idx" ON "StockMovement"("salesReturnId", "orgId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_salesReturnId_orgId_fkey" FOREIGN KEY ("salesReturnId", "orgId") REFERENCES "SalesReturn"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_returnId_orgId_fkey" FOREIGN KEY ("returnId", "orgId") REFERENCES "SalesReturn"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_orderLineId_orgId_fkey" FOREIGN KEY ("orderLineId", "orgId") REFERENCES "SalesOrderLine"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity guards (not expressible in Prisma).
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_returned_check" CHECK (
  "returnedQuantity" >= 0 AND "returnedQuantity" <= "quantity"
);
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_values_check" CHECK ("creditCents" >= 0);
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_values_check" CHECK (
  "quantity" > 0 AND "creditCents" >= 0
);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_return_origin_check" CHECK (
  "salesReturnId" IS NULL OR ("serviceOrderId" IS NULL AND "purchaseReceiptId" IS NULL)
);

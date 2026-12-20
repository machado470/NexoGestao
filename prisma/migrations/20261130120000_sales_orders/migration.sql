-- ECOM-07: pedidos de venda de mercadorias reutilizando reservas e movimentações de estoque.
-- Migração aditiva: colunas novas são opcionais e reservas existentes de O.S. permanecem válidas.
-- CreateEnum
CREATE TYPE "SalesOrderStatus" AS ENUM ('OPEN', 'FULFILLED', 'CANCELED');

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "salesOrderId" TEXT;

-- AlterTable
ALTER TABLE "StockReservation" ADD COLUMN     "salesOrderId" TEXT,
ALTER COLUMN "serviceOrderId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "SalesOrder" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "customerId" TEXT,
    "entryKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'INTERNAL',
    "status" "SalesOrderStatus" NOT NULL DEFAULT 'OPEN',
    "currency" TEXT NOT NULL,
    "subtotalCents" INTEGER NOT NULL,
    "discountCents" INTEGER NOT NULL DEFAULT 0,
    "shippingCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL,
    "notes" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fulfilledAt" TIMESTAMP(3),
    "fulfilledByUserId" TEXT,
    "canceledAt" TIMESTAMP(3),
    "canceledByUserId" TEXT,
    "cancelReason" TEXT,

    CONSTRAINT "SalesOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesOrderLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "unitCostCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,

    CONSTRAINT "SalesOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesOrder_orgId_status_createdAt_idx" ON "SalesOrder"("orgId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SalesOrder_orgId_createdAt_idx" ON "SalesOrder"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_orgId_entryKey_key" ON "SalesOrder"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_id_orgId_key" ON "SalesOrder"("id", "orgId");

-- CreateIndex
CREATE INDEX "SalesOrderLine_orgId_productId_idx" ON "SalesOrderLine"("orgId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderLine_salesOrderId_productId_key" ON "SalesOrderLine"("salesOrderId", "productId");

-- CreateIndex
CREATE INDEX "StockMovement_salesOrderId_orgId_idx" ON "StockMovement"("salesOrderId", "orgId");

-- CreateIndex
CREATE INDEX "StockReservation_orgId_salesOrderId_releasedAt_idx" ON "StockReservation"("orgId", "salesOrderId", "releasedAt");

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_customerId_orgId_fkey" FOREIGN KEY ("customerId", "orgId") REFERENCES "Customer"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity guards (not expressible in Prisma).
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_single_origin_check"
  CHECK (("serviceOrderId" IS NULL) <> ("salesOrderId" IS NULL));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_single_order_origin_check"
  CHECK ("serviceOrderId" IS NULL OR "salesOrderId" IS NULL);
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_amounts_check" CHECK (
  "subtotalCents" >= 0 AND "discountCents" >= 0 AND "shippingCents" >= 0
  AND "discountCents" <= "subtotalCents"
  AND "totalCents" = "subtotalCents" - "discountCents" + "shippingCents"
);
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_status_dates_check" CHECK (
  ("status" = 'OPEN' AND "fulfilledAt" IS NULL AND "canceledAt" IS NULL)
  OR ("status" = 'FULFILLED' AND "fulfilledAt" IS NOT NULL AND "canceledAt" IS NULL)
  OR ("status" = 'CANCELED' AND "canceledAt" IS NOT NULL AND "fulfilledAt" IS NULL)
);
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_values_check" CHECK (
  "quantity" > 0 AND "unitPriceCents" >= 0 AND "unitCostCents" >= 0
  AND "totalCents" = "quantity" * "unitPriceCents"
);

-- ECOM-05: fornecedores, ordens de compra e recebimentos. Migração aditiva.
-- CreateEnum
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELED');

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "purchaseReceiptId" TEXT;

-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "document" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierProduct" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "supplierSku" TEXT,
    "leadTimeDays" INTEGER,
    "lastCostCents" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'OPEN',
    "currency" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "expectedAt" TIMESTAMP(3),
    "notes" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "canceledByUserId" TEXT,
    "cancelReason" TEXT,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantityOrdered" INTEGER NOT NULL,
    "quantityReceived" INTEGER NOT NULL DEFAULT 0,
    "unitCostCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,

    CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseReceipt" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "invoiceKey" TEXT,
    "valueCents" INTEGER NOT NULL,
    "notes" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseReceiptLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "PurchaseReceiptLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Supplier_orgId_active_name_idx" ON "Supplier"("orgId", "active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_orgId_document_key" ON "Supplier"("orgId", "document");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_id_orgId_key" ON "Supplier"("id", "orgId");

-- CreateIndex
CREATE INDEX "SupplierProduct_orgId_productId_idx" ON "SupplierProduct"("orgId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierProduct_supplierId_productId_key" ON "SupplierProduct"("supplierId", "productId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_orgId_status_createdAt_idx" ON "PurchaseOrder"("orgId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_orgId_entryKey_key" ON "PurchaseOrder"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_id_orgId_key" ON "PurchaseOrder"("id", "orgId");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_orgId_productId_idx" ON "PurchaseOrderLine"("orgId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrderLine_purchaseOrderId_productId_key" ON "PurchaseOrderLine"("purchaseOrderId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrderLine_id_orgId_key" ON "PurchaseOrderLine"("id", "orgId");

-- CreateIndex
CREATE INDEX "PurchaseReceipt_orgId_purchaseOrderId_idx" ON "PurchaseReceipt"("orgId", "purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReceipt_orgId_entryKey_key" ON "PurchaseReceipt"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReceipt_orgId_invoiceKey_key" ON "PurchaseReceipt"("orgId", "invoiceKey");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReceipt_id_orgId_key" ON "PurchaseReceipt"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReceiptLine_receiptId_lineId_key" ON "PurchaseReceiptLine"("receiptId", "lineId");

-- CreateIndex
CREATE INDEX "StockMovement_purchaseReceiptId_orgId_idx" ON "StockMovement"("purchaseReceiptId", "orgId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_purchaseReceiptId_orgId_fkey" FOREIGN KEY ("purchaseReceiptId", "orgId") REFERENCES "PurchaseReceipt"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_supplierId_orgId_fkey" FOREIGN KEY ("supplierId", "orgId") REFERENCES "Supplier"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_orgId_fkey" FOREIGN KEY ("supplierId", "orgId") REFERENCES "Supplier"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_purchaseOrderId_orgId_fkey" FOREIGN KEY ("purchaseOrderId", "orgId") REFERENCES "PurchaseOrder"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReceipt" ADD CONSTRAINT "PurchaseReceipt_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReceipt" ADD CONSTRAINT "PurchaseReceipt_purchaseOrderId_orgId_fkey" FOREIGN KEY ("purchaseOrderId", "orgId") REFERENCES "PurchaseOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReceiptLine" ADD CONSTRAINT "PurchaseReceiptLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReceiptLine" ADD CONSTRAINT "PurchaseReceiptLine_receiptId_orgId_fkey" FOREIGN KEY ("receiptId", "orgId") REFERENCES "PurchaseReceipt"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReceiptLine" ADD CONSTRAINT "PurchaseReceiptLine_lineId_orgId_fkey" FOREIGN KEY ("lineId", "orgId") REFERENCES "PurchaseOrderLine"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity guards (not expressible in Prisma).
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_values_check" CHECK (
  "quantityOrdered" > 0 AND "quantityReceived" >= 0 AND "quantityReceived" <= "quantityOrdered"
  AND "unitCostCents" >= 0 AND "totalCents" = "quantityOrdered" * "unitCostCents"
);
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_values_check" CHECK ("totalCents" >= 0);
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_status_dates_check" CHECK (
  ("status" = 'CANCELED') = ("canceledAt" IS NOT NULL)
  AND ("status" = 'RECEIVED') = ("receivedAt" IS NOT NULL)
);
ALTER TABLE "PurchaseReceipt" ADD CONSTRAINT "PurchaseReceipt_values_check" CHECK (
  "valueCents" >= 0 AND ("invoiceKey" IS NULL OR "invoiceKey" ~ '^[0-9]{44}$')
);
ALTER TABLE "PurchaseReceiptLine" ADD CONSTRAINT "PurchaseReceiptLine_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "SupplierProduct" ADD CONSTRAINT "SupplierProduct_values_check" CHECK (
  ("leadTimeDays" IS NULL OR "leadTimeDays" BETWEEN 0 AND 3650)
  AND ("lastCostCents" IS NULL OR "lastCostCents" >= 0)
);
-- A movement has at most one commercial origin.
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_purchase_origin_check" CHECK (
  "purchaseReceiptId" IS NULL OR ("serviceOrderId" IS NULL AND "salesOrderId" IS NULL)
);

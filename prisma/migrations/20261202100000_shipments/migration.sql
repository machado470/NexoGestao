-- ECOM-11: envios parciais e totais de pedidos de venda sobre as reservas existentes. Migração aditiva.
-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "shippedQuantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "shipmentId" TEXT;

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "carrier" TEXT,
    "trackingCode" TEXT,
    "notes" TEXT,
    "actorUserId" TEXT NOT NULL,
    "shippedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "ShipmentLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shipment_orgId_shippedAt_idx" ON "Shipment"("orgId", "shippedAt");

-- CreateIndex
CREATE INDEX "Shipment_orgId_salesOrderId_idx" ON "Shipment"("orgId", "salesOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_orgId_entryKey_key" ON "Shipment"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_id_orgId_key" ON "Shipment"("id", "orgId");

-- CreateIndex
CREATE INDEX "ShipmentLine_orgId_orderLineId_idx" ON "ShipmentLine"("orgId", "orderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentLine_shipmentId_orderLineId_key" ON "ShipmentLine"("shipmentId", "orderLineId");

-- CreateIndex
CREATE INDEX "StockMovement_shipmentId_orgId_idx" ON "StockMovement"("shipmentId", "orgId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_shipmentId_orgId_fkey" FOREIGN KEY ("shipmentId", "orgId") REFERENCES "Shipment"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_shipmentId_orgId_fkey" FOREIGN KEY ("shipmentId", "orgId") REFERENCES "Shipment"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_orderLineId_orgId_fkey" FOREIGN KEY ("orderLineId", "orgId") REFERENCES "SalesOrderLine"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: orders already shipped in full (before partial shipments existed) shipped every unit.
UPDATE "SalesOrderLine" l SET "shippedQuantity" = l.quantity
FROM "SalesOrder" o
WHERE o.id = l."salesOrderId" AND o."orgId" = l."orgId" AND o.status = 'FULFILLED';

-- Integrity guards (not expressible in Prisma).
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_shipped_check" CHECK (
  "shippedQuantity" >= 0 AND "shippedQuantity" <= "quantity" AND "returnedQuantity" <= "shippedQuantity"
);
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_text_check" CHECK (
  ("carrier" IS NULL OR length("carrier") <= 80) AND ("trackingCode" IS NULL OR length("trackingCode") <= 100)
);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_shipment_origin_check" CHECK (
  "shipmentId" IS NULL OR ("salesOrderId" IS NOT NULL AND "serviceOrderId" IS NULL)
);

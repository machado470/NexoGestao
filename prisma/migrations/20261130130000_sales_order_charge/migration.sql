-- ECOM-13: cobrança originada de pedido de venda, reutilizando Charge. Migração aditiva.
-- AlterTable
ALTER TABLE "Charge" ADD COLUMN     "salesOrderId" TEXT;

-- CreateIndex
CREATE INDEX "Charge_salesOrderId_orgId_idx" ON "Charge"("salesOrderId", "orgId");

-- AddForeignKey
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A charge cannot belong to a service order and a sales order at the same time.
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_single_order_origin_check"
  CHECK ("serviceOrderId" IS NULL OR "salesOrderId" IS NULL);
-- At most one non-cancelled charge per sales order (prevents duplicate billing under concurrency).
CREATE UNIQUE INDEX "Charge_one_active_per_sales_order"
  ON "Charge"("salesOrderId") WHERE "salesOrderId" IS NOT NULL AND "status" <> 'CANCELED';

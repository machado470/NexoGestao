-- ECOM-15: índice para relatórios por data de expedição (curva ABC e indicadores). Migração aditiva.
-- CreateIndex
CREATE INDEX "SalesOrder_orgId_status_fulfilledAt_idx" ON "SalesOrder"("orgId", "status", "fulfilledAt");


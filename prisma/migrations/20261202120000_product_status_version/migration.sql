-- ECOM-01: status ativo/inativo e versão de cadastro. Migração aditiva; produtos existentes ficam ativos.
-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;


ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_version_check" CHECK ("version" >= 0);
CREATE INDEX "InventoryProduct_orgId_active_idx" ON "InventoryProduct"("orgId", "active");

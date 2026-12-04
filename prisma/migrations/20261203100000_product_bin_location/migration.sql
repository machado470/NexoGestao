-- ECOM-19: endereço físico de separação por SKU. Migração aditiva; não cria depósitos.
-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "binLocation" TEXT;

-- CreateIndex
CREATE INDEX "InventoryProduct_orgId_binLocation_idx" ON "InventoryProduct"("orgId", "binLocation");


ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_binLocation_check" CHECK (
  "binLocation" IS NULL OR (
    "binLocation" ~ '^[A-Z0-9][A-Z0-9./ -]{0,31}$'
    AND "kind" IN ('SIMPLE', 'VARIANT', 'RAW_MATERIAL')
  )
);

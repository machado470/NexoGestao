-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "brandId" TEXT;

-- CreateTable
CREATE TABLE "ProductBrand" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductBrand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductBrand_orgId_active_idx" ON "ProductBrand"("orgId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBrand_orgId_normalizedName_key" ON "ProductBrand"("orgId", "normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBrand_id_orgId_key" ON "ProductBrand"("id", "orgId");

-- CreateIndex
CREATE INDEX "InventoryProduct_orgId_brandId_idx" ON "InventoryProduct"("orgId", "brandId");

-- AddForeignKey
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_brandId_orgId_fkey" FOREIGN KEY ("brandId", "orgId") REFERENCES "ProductBrand"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProductBrand" ADD CONSTRAINT "ProductBrand_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ECOM-01: nome de marca aparado, de 2 a 60 caracteres (mesma regra da categoria).
ALTER TABLE "ProductBrand" ADD CONSTRAINT "ProductBrand_name_check"
  CHECK (char_length("name") BETWEEN 2 AND 60 AND "name" = btrim("name") AND char_length("normalizedName") >= 1);

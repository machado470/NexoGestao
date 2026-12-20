-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "heightMm" INTEGER,
ADD COLUMN     "lengthMm" INTEGER,
ADD COLUMN     "weightGrams" INTEGER,
ADD COLUMN     "widthMm" INTEGER;

-- CreateTable
CREATE TABLE "ProductCategory" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductCategory_orgId_active_idx" ON "ProductCategory"("orgId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCategory_orgId_normalizedName_key" ON "ProductCategory"("orgId", "normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCategory_id_orgId_key" ON "ProductCategory"("id", "orgId");

-- CreateIndex
CREATE INDEX "InventoryProduct_orgId_categoryId_idx" ON "InventoryProduct"("orgId", "categoryId");

-- AddForeignKey
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_categoryId_orgId_fkey" FOREIGN KEY ("categoryId", "orgId") REFERENCES "ProductCategory"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ECOM-01/11: peso em gramas (1 g a 1 t) e dimensões em milímetros (1 mm a 10 m), todas ou nenhuma.
-- IS NOT NULL explícito: em CHECK, "NULL BETWEEN ..." resulta em NULL e seria aceito.
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_weightGrams_check"
  CHECK ("weightGrams" IS NULL OR "weightGrams" BETWEEN 1 AND 1000000);
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_dimensions_check"
  CHECK (
    ("lengthMm" IS NULL AND "widthMm" IS NULL AND "heightMm" IS NULL)
    OR ("lengthMm" IS NOT NULL AND "widthMm" IS NOT NULL AND "heightMm" IS NOT NULL
        AND "lengthMm" BETWEEN 1 AND 10000 AND "widthMm" BETWEEN 1 AND 10000 AND "heightMm" BETWEEN 1 AND 10000)
  );

-- ECOM-01: nome de categoria aparado, de 2 a 60 caracteres; chave normalizada não vazia.
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_name_check"
  CHECK (char_length("name") BETWEEN 2 AND 60 AND "name" = btrim("name") AND char_length("normalizedName") >= 1);

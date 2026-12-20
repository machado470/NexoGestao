-- AlterTable
ALTER TABLE "InventoryProduct" ADD COLUMN     "additionalInfo" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "seoDescription" TEXT,
ADD COLUMN     "seoTitle" TEXT,
ADD COLUMN     "shortDescription" TEXT,
ADD COLUMN     "technicalSheet" JSONB;


-- ECOM-02: limites de tamanho no banco (NULL = não informado, sempre aceito) e ficha técnica como lista de até 50 itens.
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_content_check" CHECK (
  ("shortDescription" IS NULL OR char_length("shortDescription") BETWEEN 1 AND 280)
  AND ("description" IS NULL OR char_length("description") BETWEEN 1 AND 5000)
  AND ("additionalInfo" IS NULL OR char_length("additionalInfo") BETWEEN 1 AND 2000)
  AND ("seoTitle" IS NULL OR char_length("seoTitle") BETWEEN 1 AND 70)
  AND ("seoDescription" IS NULL OR char_length("seoDescription") BETWEEN 1 AND 160)
);
ALTER TABLE "InventoryProduct" ADD CONSTRAINT "InventoryProduct_technical_sheet_check" CHECK (
  "technicalSheet" IS NULL OR (jsonb_typeof("technicalSheet") = 'array' AND jsonb_array_length("technicalSheet") BETWEEN 1 AND 50)
);

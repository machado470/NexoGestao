-- ECOM-06: histórico de custo com vigência (somente inserção). Migração aditiva.
-- CreateEnum
CREATE TYPE "ProductCostSource" AS ENUM ('BASELINE', 'CREATED', 'IMPORTED', 'RECEIPT', 'MANUAL_EDIT');

-- CreateTable
CREATE TABLE "ProductCostRevision" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "orgId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "costCents" INTEGER NOT NULL,
    "previousCostCents" INTEGER,
    "source" "ProductCostSource" NOT NULL,
    "purchaseReceiptId" TEXT,
    "actorUserId" TEXT,
    "reason" TEXT,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCostRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductCostRevision_orgId_productId_effectiveAt_idx" ON "ProductCostRevision"("orgId", "productId", "effectiveAt");

-- CreateIndex
CREATE INDEX "ProductCostRevision_purchaseReceiptId_orgId_idx" ON "ProductCostRevision"("purchaseReceiptId", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCostRevision_sequence_key" ON "ProductCostRevision"("sequence");

-- AddForeignKey
ALTER TABLE "ProductCostRevision" ADD CONSTRAINT "ProductCostRevision_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCostRevision" ADD CONSTRAINT "ProductCostRevision_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCostRevision" ADD CONSTRAINT "ProductCostRevision_purchaseReceiptId_orgId_fkey" FOREIGN KEY ("purchaseReceiptId", "orgId") REFERENCES "PurchaseReceipt"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ProductCostRevision" ADD CONSTRAINT "ProductCostRevision_values_check" CHECK (
  "costCents" >= 0 AND ("previousCostCents" IS NULL OR "previousCostCents" >= 0)
  AND ("source" <> 'RECEIPT' OR "purchaseReceiptId" IS NOT NULL)
  AND ("reason" IS NULL OR length("reason") <= 500)
);

-- Baseline: the cost in effect when the history was enabled (no invented past values).
INSERT INTO "ProductCostRevision" ("id", "orgId", "productId", "costCents", "source", "reason")
SELECT gen_random_uuid()::text, p."orgId", p.id, p."costCents", 'BASELINE', 'Custo vigente na ativação do histórico'
FROM "InventoryProduct" p
WHERE p.kind IN ('SIMPLE', 'VARIANT', 'RAW_MATERIAL');

-- Revisions are append-only.
CREATE FUNCTION "product_cost_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Revisões de custo não podem ser alteradas' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "ProductCostRevision_no_update"
BEFORE UPDATE ON "ProductCostRevision"
FOR EACH ROW EXECUTE FUNCTION "product_cost_revision_immutable"();

-- Any change of a product's cost must leave a matching latest revision at commit time,
-- so no code path can change cost without recording history.
CREATE FUNCTION "ensure_product_cost_revision"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_cost integer;
  latest_cost integer;
BEGIN
  SELECT "costCents" INTO current_cost FROM "InventoryProduct" WHERE id = NEW.id AND "orgId" = NEW."orgId";
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT "costCents" INTO latest_cost FROM "ProductCostRevision"
  WHERE "productId" = NEW.id AND "orgId" = NEW."orgId"
  ORDER BY "sequence" DESC LIMIT 1;
  IF latest_cost IS DISTINCT FROM current_cost THEN
    RAISE EXCEPTION 'Custo do produto % alterado sem revisão no histórico', NEW.id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "InventoryProduct_cost_history"
AFTER UPDATE OF "costCents" ON "InventoryProduct"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD."costCents" IS DISTINCT FROM NEW."costCents")
EXECUTE FUNCTION "ensure_product_cost_revision"();

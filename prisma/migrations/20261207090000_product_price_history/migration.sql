-- CreateEnum
CREATE TYPE "ProductPriceSource" AS ENUM ('BASELINE', 'CREATED', 'IMPORTED', 'VARIANTS', 'MANUAL_EDIT');

-- CreateTable
CREATE TABLE "ProductPriceRevision" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "orgId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "previousPriceCents" INTEGER,
    "source" "ProductPriceSource" NOT NULL,
    "actorUserId" TEXT,
    "reason" TEXT,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductPriceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductPriceRevision_orgId_productId_effectiveAt_idx" ON "ProductPriceRevision"("orgId", "productId", "effectiveAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPriceRevision_sequence_key" ON "ProductPriceRevision"("sequence");

-- AddForeignKey
ALTER TABLE "ProductPriceRevision" ADD CONSTRAINT "ProductPriceRevision_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPriceRevision" ADD CONSTRAINT "ProductPriceRevision_productId_orgId_fkey" FOREIGN KEY ("productId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "ProductPriceRevision" ADD CONSTRAINT "ProductPriceRevision_values_check" CHECK (
  "priceCents" >= 0 AND ("previousPriceCents" IS NULL OR "previousPriceCents" >= 0)
  AND ("reason" IS NULL OR length("reason") <= 500)
  AND "effectiveAt" = "createdAt"
);

-- Vigência = momento da gravação: o banco ignora qualquer data enviada pela aplicação,
-- então não há revisão retroativa nem agendada.
CREATE FUNCTION "product_price_revision_stamp"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."effectiveAt" := CURRENT_TIMESTAMP;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProductPriceRevision_stamp"
BEFORE INSERT ON "ProductPriceRevision"
FOR EACH ROW EXECUTE FUNCTION "product_price_revision_stamp"();

-- Baseline: o preço vigente quando o histórico foi ativado (nenhum valor passado é inventado).
INSERT INTO "ProductPriceRevision" ("id", "orgId", "productId", "priceCents", "source", "reason")
SELECT gen_random_uuid()::text, p."orgId", p.id, p."saleCents", 'BASELINE', 'Preço vigente na ativação do histórico'
FROM "InventoryProduct" p
WHERE p.kind IN ('SIMPLE', 'VARIANT', 'KIT');

-- Revisões são somente inserção.
CREATE FUNCTION "product_price_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Revisões de preço não podem ser alteradas' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "ProductPriceRevision_no_update"
BEFORE UPDATE ON "ProductPriceRevision"
FOR EACH ROW EXECUTE FUNCTION "product_price_revision_immutable"();

-- Qualquer mudança de preço precisa deixar, no commit, a última revisão igual ao preço atual:
-- nenhum caminho de código consegue alterar preço sem histórico.
CREATE FUNCTION "ensure_product_price_revision"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_price integer;
  latest_price integer;
BEGIN
  SELECT "saleCents" INTO current_price FROM "InventoryProduct" WHERE id = NEW.id AND "orgId" = NEW."orgId";
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT "priceCents" INTO latest_price FROM "ProductPriceRevision"
  WHERE "productId" = NEW.id AND "orgId" = NEW."orgId"
  ORDER BY "sequence" DESC LIMIT 1;
  IF latest_price IS DISTINCT FROM current_price THEN
    RAISE EXCEPTION 'Preço do produto % alterado sem revisão no histórico', NEW.id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "InventoryProduct_price_history"
AFTER UPDATE OF "saleCents" ON "InventoryProduct"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD."saleCents" IS DISTINCT FROM NEW."saleCents")
EXECUTE FUNCTION "ensure_product_price_revision"();

-- CreateEnum
CREATE TYPE "KitCompositionSource" AS ENUM ('BASELINE', 'CREATED', 'EDIT');

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "kitRevisionId" TEXT;

-- CreateTable
CREATE TABLE "KitCompositionRevision" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kitId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "source" "KitCompositionSource" NOT NULL,
    "entryKey" TEXT,
    "requestHash" TEXT,
    "reason" TEXT,
    "actorUserId" TEXT,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KitCompositionRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitCompositionRevisionComponent" (
    "orgId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "KitCompositionRevisionComponent_pkey" PRIMARY KEY ("revisionId","componentId")
);

-- CreateIndex
CREATE INDEX "KitCompositionRevision_orgId_kitId_effectiveAt_idx" ON "KitCompositionRevision"("orgId", "kitId", "effectiveAt");

-- CreateIndex
CREATE UNIQUE INDEX "KitCompositionRevision_kitId_version_key" ON "KitCompositionRevision"("kitId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "KitCompositionRevision_id_orgId_key" ON "KitCompositionRevision"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "KitCompositionRevision_orgId_entryKey_key" ON "KitCompositionRevision"("orgId", "entryKey");

-- CreateIndex
CREATE INDEX "KitCompositionRevisionComponent_orgId_componentId_idx" ON "KitCompositionRevisionComponent"("orgId", "componentId");

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_kitRevisionId_orgId_fkey" FOREIGN KEY ("kitRevisionId", "orgId") REFERENCES "KitCompositionRevision"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "KitCompositionRevision" ADD CONSTRAINT "KitCompositionRevision_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitCompositionRevision" ADD CONSTRAINT "KitCompositionRevision_kitId_orgId_fkey" FOREIGN KEY ("kitId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitCompositionRevisionComponent" ADD CONSTRAINT "KitCompositionRevisionComponent_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitCompositionRevisionComponent" ADD CONSTRAINT "KitCompositionRevisionComponent_revisionId_orgId_fkey" FOREIGN KEY ("revisionId", "orgId") REFERENCES "KitCompositionRevision"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitCompositionRevisionComponent" ADD CONSTRAINT "KitCompositionRevisionComponent_componentId_orgId_fkey" FOREIGN KEY ("componentId", "orgId") REFERENCES "InventoryProduct"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ECOM-03: valores válidos. entryKey/requestHash só existem nas edições (idempotência); NULL nas demais origens.
ALTER TABLE "KitCompositionRevision" ADD CONSTRAINT "KitCompositionRevision_values_check" CHECK (
  "version" >= 1 AND "effectiveAt" = "createdAt"
  AND ("reason" IS NULL OR char_length("reason") <= 500)
  AND (("source" = 'EDIT') = ("entryKey" IS NOT NULL AND "requestHash" IS NOT NULL))
);
ALTER TABLE "KitCompositionRevisionComponent" ADD CONSTRAINT "KitCompositionRevisionComponent_quantity_check"
  CHECK ("quantity" BETWEEN 1 AND 1000000000);

-- Vigência carimbada pelo banco: sem revisão retroativa nem agendada.
CREATE FUNCTION "kit_composition_revision_stamp"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."effectiveAt" := CURRENT_TIMESTAMP;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "KitCompositionRevision_stamp" BEFORE INSERT ON "KitCompositionRevision"
  FOR EACH ROW EXECUTE FUNCTION "kit_composition_revision_stamp"();

-- Histórico imutável.
CREATE FUNCTION "kit_composition_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Revisões de composição de kit não podem ser alteradas.' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "KitCompositionRevision_no_update" BEFORE UPDATE ON "KitCompositionRevision"
  FOR EACH ROW EXECUTE FUNCTION "kit_composition_revision_immutable"();
CREATE TRIGGER "KitCompositionRevisionComponent_no_update" BEFORE UPDATE ON "KitCompositionRevisionComponent"
  FOR EACH ROW EXECUTE FUNCTION "kit_composition_revision_immutable"();

-- Componentes só entram na transação que criou a revisão (depois disso a revisão é fechada), somente produtos
-- simples (restrição atual dos kits) e nunca o próprio kit.
CREATE FUNCTION "kit_composition_component_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rev record;
  component_kind text;
BEGIN
  SELECT "kitId", "createdAt" INTO rev FROM "KitCompositionRevision" WHERE id = NEW."revisionId" AND "orgId" = NEW."orgId";
  IF rev."createdAt" <> CURRENT_TIMESTAMP::timestamp(3) THEN
    RAISE EXCEPTION 'A revisão de composição já foi fechada.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."componentId" = rev."kitId" THEN
    RAISE EXCEPTION 'O kit não pode ser componente de si mesmo.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT kind INTO component_kind FROM "InventoryProduct" WHERE id = NEW."componentId" AND "orgId" = NEW."orgId";
  IF component_kind IS DISTINCT FROM 'SIMPLE' THEN
    RAISE EXCEPTION 'Use apenas produtos simples como componentes de kit.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "KitCompositionRevisionComponent_guard" BEFORE INSERT ON "KitCompositionRevisionComponent"
  FOR EACH ROW EXECUTE FUNCTION "kit_composition_component_guard"();

-- Baseline: a composição vigente na ativação do histórico. Até esta migração a composição de um kit era imutável
-- desde a criação, então ela é exatamente a composição de qualquer operação anterior (evidência, não estimativa).
INSERT INTO "KitCompositionRevision" (id, "orgId", "kitId", version, source, reason)
SELECT gen_random_uuid()::text, p."orgId", p.id, 1, 'BASELINE', 'Composição vigente na ativação do histórico'
FROM "InventoryProduct" p
WHERE p.kind = 'KIT' AND EXISTS (SELECT 1 FROM "InventoryKitComponent" kc WHERE kc."kitId" = p.id AND kc."orgId" = p."orgId");
INSERT INTO "KitCompositionRevisionComponent" ("orgId", "revisionId", "componentId", quantity)
SELECT kc."orgId", r.id, kc."componentId", kc.quantity
FROM "InventoryKitComponent" kc JOIN "KitCompositionRevision" r ON r."kitId" = kc."kitId" AND r."orgId" = kc."orgId" AND r.version = 1;
UPDATE "SalesOrderLine" l SET "kitRevisionId" = r.id
FROM "KitCompositionRevision" r WHERE r."kitId" = l."productId" AND r."orgId" = l."orgId" AND r.version = 1;

-- Linha de venda: um kit registra a revisão vigente; a revisão informada pela aplicação precisa ser a vigente
-- (protege contra composição alterada entre o cálculo da reserva e a gravação); demais produtos não têm revisão.
CREATE FUNCTION "sales_order_line_capture_kit_revision"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  product_kind text;
  latest text;
BEGIN
  SELECT kind INTO product_kind FROM "InventoryProduct" WHERE id = NEW."productId" AND "orgId" = NEW."orgId";
  IF product_kind = 'KIT' THEN
    SELECT id INTO latest FROM "KitCompositionRevision" WHERE "kitId" = NEW."productId" AND "orgId" = NEW."orgId" ORDER BY version DESC LIMIT 1;
    IF NEW."kitRevisionId" IS NULL THEN
      NEW."kitRevisionId" := latest;
    ELSIF NEW."kitRevisionId" IS DISTINCT FROM latest THEN
      RAISE EXCEPTION 'A composição do kit mudou durante a operação. Revise e tente novamente.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kitRevisionId" IS NOT NULL THEN
    RAISE EXCEPTION 'Somente kits têm revisão de composição.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrderLine_capture_kit_revision" BEFORE INSERT ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_capture_kit_revision"();

CREATE FUNCTION "sales_order_line_kit_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kitRevisionId" IS DISTINCT FROM OLD."kitRevisionId" THEN
    RAISE EXCEPTION 'A composição registrada na venda não pode ser alterada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrderLine_kit_revision_immutable" BEFORE UPDATE OF "kitRevisionId" ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_kit_revision_immutable"();

-- Uma única composição vigente: no commit, a composição materializada (InventoryKitComponent) precisa ser igual à
-- revisão de maior versão. Kits sem nenhuma revisão (só existem por escrita direta no banco) não são verificados.
CREATE FUNCTION "ensure_kit_composition_matches"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kit text;
  org text;
  latest text;
  differs boolean;
BEGIN
  IF TG_TABLE_NAME = 'InventoryKitComponent' THEN
    kit := COALESCE(NEW."kitId", OLD."kitId"); org := COALESCE(NEW."orgId", OLD."orgId");
  ELSIF TG_TABLE_NAME = 'KitCompositionRevision' THEN
    kit := NEW."kitId"; org := NEW."orgId";
  ELSE
    SELECT "kitId", "orgId" INTO kit, org FROM "KitCompositionRevision" WHERE id = NEW."revisionId" AND "orgId" = NEW."orgId";
  END IF;
  SELECT id INTO latest FROM "KitCompositionRevision" WHERE "kitId" = kit AND "orgId" = org ORDER BY version DESC LIMIT 1;
  IF latest IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT EXISTS (
    (SELECT "componentId", quantity FROM "InventoryKitComponent" WHERE "kitId" = kit AND "orgId" = org
     EXCEPT SELECT "componentId", quantity FROM "KitCompositionRevisionComponent" WHERE "revisionId" = latest AND "orgId" = org)
    UNION ALL
    (SELECT "componentId", quantity FROM "KitCompositionRevisionComponent" WHERE "revisionId" = latest AND "orgId" = org
     EXCEPT SELECT "componentId", quantity FROM "InventoryKitComponent" WHERE "kitId" = kit AND "orgId" = org)
  ) INTO differs;
  IF differs THEN
    RAISE EXCEPTION 'A composição do kit % difere da revisão vigente.', kit USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "InventoryKitComponent_matches_revision"
  AFTER INSERT OR UPDATE OR DELETE ON "InventoryKitComponent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ensure_kit_composition_matches"();
CREATE CONSTRAINT TRIGGER "KitCompositionRevision_matches_components"
  AFTER INSERT ON "KitCompositionRevision"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ensure_kit_composition_matches"();
CREATE CONSTRAINT TRIGGER "KitCompositionRevisionComponent_matches_components"
  AFTER INSERT ON "KitCompositionRevisionComponent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ensure_kit_composition_matches"();

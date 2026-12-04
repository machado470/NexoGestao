-- AlterTable
ALTER TABLE "ProductCategory" ADD COLUMN     "parentId" TEXT;

-- CreateIndex
CREATE INDEX "ProductCategory_orgId_parentId_idx" ON "ProductCategory"("orgId", "parentId");

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_parentId_orgId_fkey" FOREIGN KEY ("parentId", "orgId") REFERENCES "ProductCategory"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- ECOM-01: sem autorreferência. Com parentId NULL (categoria principal) o CHECK é verdadeiro por definição.
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_parent_check" CHECK ("parentId" IS NULL OR "parentId" <> id);

-- Hierarquia consistente mesmo sob concorrência: um lock transacional por empresa serializa as mudanças da árvore;
-- com ele, a segunda operação concorrente enxerga a primeira já confirmada e o ciclo é detectado.
CREATE FUNCTION "product_category_tree_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  depth integer;
  cycle boolean;
  height integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('product-category-tree:' || NEW."orgId"));
  IF NEW."parentId" IS NOT NULL THEN
    WITH RECURSIVE up(id, parent, level) AS (
      SELECT c.id, c."parentId", 1 FROM "ProductCategory" c WHERE c.id = NEW."parentId" AND c."orgId" = NEW."orgId"
      UNION ALL
      SELECT c.id, c."parentId", up.level + 1 FROM "ProductCategory" c JOIN up ON c.id = up.parent AND c."orgId" = NEW."orgId"
      WHERE up.level < 50
    )
    SELECT bool_or(id = NEW.id), max(level) INTO cycle, depth FROM up;
    IF cycle THEN
      RAISE EXCEPTION 'A categoria não pode ficar abaixo dela mesma ou de uma subcategoria sua.' USING ERRCODE = 'check_violation';
    END IF;
    -- Altura da subárvore da própria categoria (ao mover uma categoria com subcategorias).
    IF TG_OP = 'UPDATE' THEN
      WITH RECURSIVE down(id, level) AS (
        SELECT c.id, 1 FROM "ProductCategory" c WHERE c."parentId" = NEW.id AND c."orgId" = NEW."orgId"
        UNION ALL
        SELECT c.id, down.level + 1 FROM "ProductCategory" c JOIN down ON c."parentId" = down.id AND c."orgId" = NEW."orgId"
        WHERE down.level < 50
      )
      SELECT COALESCE(max(level), 0) INTO height FROM down;
    END IF;
    IF depth + 1 + height > 5 THEN
      RAISE EXCEPTION 'A hierarquia de categorias admite até 5 níveis.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.active AND EXISTS (SELECT 1 FROM "ProductCategory" p WHERE p.id = NEW."parentId" AND p."orgId" = NEW."orgId" AND NOT p.active) THEN
      RAISE EXCEPTION 'A categoria principal está inativa. Reative-a antes.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.active AND NOT NEW.active
     AND EXISTS (SELECT 1 FROM "ProductCategory" c WHERE c."parentId" = NEW.id AND c."orgId" = NEW."orgId" AND c.active) THEN
    RAISE EXCEPTION 'Inative antes as subcategorias ativas desta categoria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ProductCategory_tree_guard"
  BEFORE INSERT OR UPDATE OF "parentId", active ON "ProductCategory"
  FOR EACH ROW EXECUTE FUNCTION "product_category_tree_guard"();

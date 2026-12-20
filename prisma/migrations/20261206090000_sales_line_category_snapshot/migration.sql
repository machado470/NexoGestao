-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "categoryCaptured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "categoryId" TEXT;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_categoryId_orgId_fkey" FOREIGN KEY ("categoryId", "orgId") REFERENCES "ProductCategory"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- ECOM-15: snapshot da categoria na linha de venda.
-- Linhas existentes ficam com categoryCaptured = false (vendas anteriores ao registro): NÃO há preenchimento
-- retroativo, para não atribuir a vendas passadas uma categoria que talvez não fosse a vigente na época.
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_category_snapshot_check"
  CHECK ("categoryCaptured" OR "categoryId" IS NULL);

-- Toda linha nova grava a categoria vigente do produto (a variação sem categoria herda a do pai),
-- qualquer que seja o caminho de criação; o valor enviado pela aplicação é ignorado.
CREATE FUNCTION "sales_order_line_capture_category"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  SELECT COALESCE(p."categoryId", pp."categoryId")
    INTO NEW."categoryId"
    FROM "InventoryProduct" p
    LEFT JOIN "InventoryProduct" pp ON pp.id = p."parentId" AND pp."orgId" = p."orgId"
   WHERE p.id = NEW."productId" AND p."orgId" = NEW."orgId";
  NEW."categoryCaptured" := true;
  RETURN NEW;
END $$;

CREATE TRIGGER "SalesOrderLine_capture_category"
  BEFORE INSERT ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_capture_category"();

-- O snapshot é histórico comercial: não pode ser alterado depois da venda.
CREATE FUNCTION "sales_order_line_category_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."categoryId" IS DISTINCT FROM OLD."categoryId" OR NEW."categoryCaptured" IS DISTINCT FROM OLD."categoryCaptured" THEN
    RAISE EXCEPTION 'A categoria registrada na venda não pode ser alterada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "SalesOrderLine_category_immutable"
  BEFORE UPDATE OF "categoryId", "categoryCaptured" ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_category_immutable"();

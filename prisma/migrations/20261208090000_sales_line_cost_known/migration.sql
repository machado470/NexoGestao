-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "unitCostKnown" BOOLEAN NOT NULL DEFAULT false;


-- Regra única de custo conhecido (a mesma usada no custo de kits, ECOM-03): custo atual positivo ou
-- custo informado alguma vez (qualquer origem que não seja o baseline da ativação do histórico).
CREATE FUNCTION "nexo_product_cost_known"(p_org text, p_product text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "InventoryProduct" p WHERE p.id = p_product AND p."orgId" = p_org AND p."costCents" > 0)
      OR EXISTS (SELECT 1 FROM "ProductCostRevision" r WHERE r."productId" = p_product AND r."orgId" = p_org AND r."source" <> 'BASELINE');
$$;

-- Linhas existentes: o indicador só é marcado com evidência; nenhum custo gravado é alterado.
-- Kit: conhecido apenas se o custo gravado for positivo (antes do ECOM-03 ele era 0 por defeito) e todos os
-- componentes tiverem custo conhecido. Demais: custo gravado positivo, ou custo informado antes do pedido.
UPDATE "SalesOrderLine" l SET "unitCostKnown" = CASE
  WHEN p.kind = 'KIT' THEN l."unitCostCents" > 0
    AND EXISTS (SELECT 1 FROM "InventoryKitComponent" kc WHERE kc."kitId" = p.id AND kc."orgId" = p."orgId")
    AND NOT EXISTS (
      SELECT 1 FROM "InventoryKitComponent" kc WHERE kc."kitId" = p.id AND kc."orgId" = p."orgId"
        AND NOT "nexo_product_cost_known"(kc."orgId", kc."componentId"))
  ELSE l."unitCostCents" > 0 OR EXISTS (
    SELECT 1 FROM "ProductCostRevision" r JOIN "SalesOrder" o ON o.id = l."salesOrderId" AND o."orgId" = l."orgId"
    WHERE r."productId" = l."productId" AND r."orgId" = l."orgId" AND r."source" <> 'BASELINE' AND r."effectiveAt" <= o."createdAt")
END
FROM "InventoryProduct" p WHERE p.id = l."productId" AND p."orgId" = l."orgId";

-- Linhas novas: o banco decide pelo estado do cadastro no momento da venda, em qualquer caminho de criação.
CREATE FUNCTION "sales_order_line_capture_cost_known"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  product_kind text;
BEGIN
  SELECT kind INTO product_kind FROM "InventoryProduct" WHERE id = NEW."productId" AND "orgId" = NEW."orgId";
  IF product_kind = 'KIT' THEN
    NEW."unitCostKnown" := EXISTS (SELECT 1 FROM "InventoryKitComponent" kc WHERE kc."kitId" = NEW."productId" AND kc."orgId" = NEW."orgId")
      AND NOT EXISTS (
        SELECT 1 FROM "InventoryKitComponent" kc WHERE kc."kitId" = NEW."productId" AND kc."orgId" = NEW."orgId"
          AND NOT "nexo_product_cost_known"(kc."orgId", kc."componentId"));
  ELSE
    NEW."unitCostKnown" := COALESCE("nexo_product_cost_known"(NEW."orgId", NEW."productId"), false);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrderLine_capture_cost_known"
  BEFORE INSERT ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_capture_cost_known"();

-- O custo capturado e o seu indicador são histórico financeiro: imutáveis após a venda.
CREATE FUNCTION "sales_order_line_cost_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."unitCostCents" IS DISTINCT FROM OLD."unitCostCents" OR NEW."unitCostKnown" IS DISTINCT FROM OLD."unitCostKnown" THEN
    RAISE EXCEPTION 'O custo registrado na venda não pode ser alterado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrderLine_cost_immutable"
  BEFORE UPDATE OF "unitCostCents", "unitCostKnown" ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_line_cost_immutable"();

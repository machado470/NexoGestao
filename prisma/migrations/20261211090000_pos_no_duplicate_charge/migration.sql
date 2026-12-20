-- ============================================================================
-- §26 — Autoridade financeira única para vendas do PDV (guarda, sem mudar o financeiro).
-- Uma venda do PDV já foi recebida no caixa (PosPayment). Vincular uma cobrança (Charge) a ela contaria a receita
-- duas vezes. Enquanto a ADR 0005 (integração financeira do PDV) não for aprovada, o banco recusa esse vínculo.
-- Pedidos de outros canais seguem exatamente como antes. Nenhum dado existente é alterado.
-- ============================================================================
CREATE OR REPLACE FUNCTION "charge_refuses_pos_sales_order"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."salesOrderId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "SalesOrder" o WHERE o.id = NEW."salesOrderId" AND o."orgId" = NEW."orgId" AND o.channel = 'POS'
  ) THEN
    RAISE EXCEPTION 'Venda do PDV já foi recebida no caixa; não gere cobrança para ela.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Charge_refuses_pos_sales_order" BEFORE INSERT OR UPDATE OF "salesOrderId" ON "Charge"
  FOR EACH ROW EXECUTE FUNCTION "charge_refuses_pos_sales_order"();

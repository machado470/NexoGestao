-- CreateEnum
CREATE TYPE "CashSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashMovementKind" AS ENUM ('SUPPLY', 'WITHDRAWAL');

-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "cashSessionId" TEXT;

-- CreateTable
CREATE TABLE "CashRegisterSession" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "operatorUserId" TEXT NOT NULL,
    "status" "CashSessionStatus" NOT NULL DEFAULT 'OPEN',
    "currency" TEXT NOT NULL,
    "openingCashCents" INTEGER NOT NULL,
    "openEntryKey" TEXT NOT NULL,
    "openingNotes" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedByUserId" TEXT,
    "expectedCashCents" INTEGER,
    "countedCashCents" INTEGER,
    "differenceCents" INTEGER,
    "closingNotes" TEXT,

    CONSTRAINT "CashRegisterSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosPayment" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "tenderedCents" INTEGER,
    "changeCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashRegisterSession_orgId_openedAt_idx" ON "CashRegisterSession"("orgId", "openedAt");

-- CreateIndex
CREATE INDEX "CashRegisterSession_orgId_operatorUserId_status_idx" ON "CashRegisterSession"("orgId", "operatorUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CashRegisterSession_orgId_openEntryKey_key" ON "CashRegisterSession"("orgId", "openEntryKey");

-- CreateIndex
CREATE UNIQUE INDEX "CashRegisterSession_id_orgId_key" ON "CashRegisterSession"("id", "orgId");

-- CreateIndex
CREATE INDEX "CashMovement_orgId_sessionId_idx" ON "CashMovement"("orgId", "sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "CashMovement_orgId_entryKey_key" ON "CashMovement"("orgId", "entryKey");

-- CreateIndex
CREATE INDEX "PosPayment_orgId_sessionId_idx" ON "PosPayment"("orgId", "sessionId");

-- CreateIndex
CREATE INDEX "PosPayment_salesOrderId_orgId_idx" ON "PosPayment"("salesOrderId", "orgId");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_cashSessionId_orgId_fkey" FOREIGN KEY ("cashSessionId", "orgId") REFERENCES "CashRegisterSession"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_sessionId_orgId_fkey" FOREIGN KEY ("sessionId", "orgId") REFERENCES "CashRegisterSession"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_sessionId_orgId_fkey" FOREIGN KEY ("sessionId", "orgId") REFERENCES "CashRegisterSession"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- ============================================================================
-- ECOM-20 — PDV: guardas do banco (manual).
-- ============================================================================

-- Sessão: valores, transição e fechamento coerentes (NULL tratado explicitamente).
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_values_check" CHECK (
  "openingCashCents" >= 0
  AND ("openingNotes" IS NULL OR char_length("openingNotes") <= 500)
  AND ("closingNotes" IS NULL OR char_length("closingNotes") <= 500)
  AND char_length("openEntryKey") BETWEEN 8 AND 100
);
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_state_check" CHECK (
  ("status" = 'OPEN' AND "closedAt" IS NULL AND "closedByUserId" IS NULL AND "expectedCashCents" IS NULL
     AND "countedCashCents" IS NULL AND "differenceCents" IS NULL AND "closingNotes" IS NULL)
  OR
  ("status" = 'CLOSED' AND "closedAt" IS NOT NULL AND "closedByUserId" IS NOT NULL AND "expectedCashCents" IS NOT NULL
     AND "countedCashCents" IS NOT NULL AND "countedCashCents" >= 0 AND "differenceCents" IS NOT NULL
     AND "differenceCents" = "countedCashCents" - "expectedCashCents")
);
-- Uma sessão aberta por operador na empresa.
CREATE UNIQUE INDEX "CashRegisterSession_one_open_per_operator" ON "CashRegisterSession"("orgId", "operatorUserId") WHERE "status" = 'OPEN';

ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_values_check" CHECK (
  "amountCents" > 0 AND char_length(btrim("reason")) BETWEEN 3 AND 200 AND char_length("entryKey") BETWEEN 8 AND 100
);
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_values_check" CHECK (
  "amountCents" > 0
  AND "changeCents" >= 0
  AND (
    ("method" = 'CASH' AND "tenderedCents" IS NOT NULL AND "tenderedCents" >= "amountCents" AND "changeCents" = "tenderedCents" - "amountCents")
    OR ("method" = 'CASH' AND "tenderedCents" IS NULL AND "changeCents" = 0)
    OR ("method" <> 'CASH' AND "tenderedCents" IS NULL AND "changeCents" = 0)
  )
);
-- Venda presencial sempre tem sessão; demais canais nunca.
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_pos_session_check" CHECK (("channel" = 'POS') = ("cashSessionId" IS NOT NULL));

-- Dinheiro esperado na gaveta: abertura + suprimentos − sangrias + pagamentos em dinheiro (já líquidos de troco).
CREATE OR REPLACE FUNCTION "nexo_cash_expected"(p_session TEXT) RETURNS BIGINT LANGUAGE sql STABLE AS $$
  SELECT s."openingCashCents"::bigint
       + COALESCE((SELECT SUM(CASE WHEN m.kind = 'SUPPLY' THEN m."amountCents" ELSE -m."amountCents" END) FROM "CashMovement" m WHERE m."sessionId" = s.id), 0)
       + COALESCE((SELECT SUM(p."amountCents") FROM "PosPayment" p WHERE p."sessionId" = s.id AND p.method = 'CASH'), 0)
  FROM "CashRegisterSession" s WHERE s.id = p_session
$$;

-- Sessão: datas carimbadas pelo banco; só OPEN → CLOSED com o esperado calculado pelo banco; fechada é imutável.
CREATE OR REPLACE FUNCTION "cash_session_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa deve ser aberta antes de ser fechada.'; END IF;
    NEW."openedAt" := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;
  IF OLD.status = 'CLOSED' THEN RAISE EXCEPTION 'Sessão de caixa fechada não pode ser alterada.'; END IF;
  IF NEW.id <> OLD.id OR NEW."orgId" <> OLD."orgId" OR NEW."operatorUserId" <> OLD."operatorUserId" OR NEW.currency <> OLD.currency
     OR NEW."openingCashCents" <> OLD."openingCashCents" OR NEW."openEntryKey" <> OLD."openEntryKey"
     OR NEW."openedAt" <> OLD."openedAt" OR NEW."openingNotes" IS DISTINCT FROM OLD."openingNotes" THEN
    RAISE EXCEPTION 'Dados de abertura da sessão de caixa não podem ser alterados.';
  END IF;
  IF NEW.status = 'CLOSED' THEN
    NEW."closedAt" := CURRENT_TIMESTAMP;
    IF NEW."expectedCashCents"::bigint <> "nexo_cash_expected"(OLD.id) THEN
      RAISE EXCEPTION 'O valor esperado no caixa mudou. Recarregue antes de fechar.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CashRegisterSession_guard" BEFORE INSERT OR UPDATE ON "CashRegisterSession"
  FOR EACH ROW EXECUTE FUNCTION "cash_session_guard"();

-- Suprimento/sangria e pagamentos: só em sessão aberta (trava a sessão contra fechamento concorrente), imutáveis.
CREATE OR REPLACE FUNCTION "cash_movement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s_status TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Lançamentos de caixa não podem ser alterados.'; END IF;
  SELECT status::text INTO s_status FROM "CashRegisterSession" WHERE id = NEW."sessionId" AND "orgId" = NEW."orgId" FOR SHARE;
  IF s_status IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa não está aberta.'; END IF;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  IF NEW.kind = 'WITHDRAWAL' AND "nexo_cash_expected"(NEW."sessionId") < NEW."amountCents" THEN
    RAISE EXCEPTION 'A sangria excede o dinheiro esperado no caixa.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CashMovement_guard" BEFORE INSERT OR UPDATE ON "CashMovement" FOR EACH ROW EXECUTE FUNCTION "cash_movement_guard"();

CREATE OR REPLACE FUNCTION "pos_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s_status TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Lançamentos de caixa não podem ser alterados.'; END IF;
  SELECT status::text INTO s_status FROM "CashRegisterSession" WHERE id = NEW."sessionId" AND "orgId" = NEW."orgId" FOR SHARE;
  IF s_status IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa não está aberta.'; END IF;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  IF NOT EXISTS (
    SELECT 1 FROM "SalesOrder" o WHERE o.id = NEW."salesOrderId" AND o."orgId" = NEW."orgId" AND o."cashSessionId" = NEW."sessionId"
  ) THEN
    RAISE EXCEPTION 'O pagamento deve pertencer a uma venda desta sessão de caixa.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PosPayment_guard" BEFORE INSERT OR UPDATE ON "PosPayment" FOR EACH ROW EXECUTE FUNCTION "pos_payment_guard"();

-- Venda presencial: sessão aberta, mesma moeda; sessão da venda imutável.
CREATE OR REPLACE FUNCTION "sales_order_pos_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."cashSessionId" IS DISTINCT FROM OLD."cashSessionId" OR NEW.channel <> OLD.channel THEN
      RAISE EXCEPTION 'O canal e a sessão de caixa de um pedido não podem ser alterados.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."cashSessionId" IS NOT NULL THEN
    SELECT status::text AS status, currency INTO s FROM "CashRegisterSession" WHERE id = NEW."cashSessionId" AND "orgId" = NEW."orgId" FOR SHARE;
    IF s.status IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa não está aberta.'; END IF;
    IF s.currency <> NEW.currency THEN RAISE EXCEPTION 'A moeda da venda difere da moeda do caixa.'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrder_pos_guard" BEFORE INSERT OR UPDATE OF "cashSessionId", channel ON "SalesOrder"
  FOR EACH ROW EXECUTE FUNCTION "sales_order_pos_guard"();

-- No commit: venda presencial concluída (estoque baixado) e paga exatamente pelo total.
CREATE OR REPLACE FUNCTION "ensure_pos_sale_settled"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o RECORD; paid BIGINT; order_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'PosPayment' THEN
    order_id := NEW."salesOrderId";
  ELSE
    order_id := NEW.id;
  END IF;
  SELECT id, status::text AS status, "totalCents", channel INTO o FROM "SalesOrder" WHERE id = order_id;
  IF o.id IS NULL OR o.channel <> 'POS' THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM("amountCents"), 0) INTO paid FROM "PosPayment" WHERE "salesOrderId" = o.id;
  IF paid <> o."totalCents" THEN RAISE EXCEPTION 'Os pagamentos da venda presencial devem somar exatamente o total.'; END IF;
  IF o.status <> 'FULFILLED' THEN RAISE EXCEPTION 'A venda presencial deve ser concluída com a baixa do estoque.'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SalesOrder_pos_settled" AFTER INSERT ON "SalesOrder" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.channel = 'POS') EXECUTE FUNCTION "ensure_pos_sale_settled"();
CREATE CONSTRAINT TRIGGER "PosPayment_settled" AFTER INSERT ON "PosPayment" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ensure_pos_sale_settled"();

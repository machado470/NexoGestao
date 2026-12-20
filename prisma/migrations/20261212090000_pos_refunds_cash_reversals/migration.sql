-- CreateEnum
CREATE TYPE "PosRefundStatus" AS ENUM ('PENDING_CONFIRMATION', 'CONFIRMED', 'CANCELED');

-- AlterEnum
ALTER TYPE "CashMovementKind" ADD VALUE 'REVERSAL';

-- AlterTable
ALTER TABLE "CashMovement" ADD COLUMN     "reversesMovementId" TEXT;

-- CreateTable
CREATE TABLE "PosRefund" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "salesReturnId" TEXT NOT NULL,
    "sessionId" TEXT,
    "method" "PaymentMethod" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" "PosRefundStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "authorizedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByUserId" TEXT,
    "confirmationRef" TEXT,
    "canceledAt" TIMESTAMP(3),
    "canceledByUserId" TEXT,
    "cancelReason" TEXT,

    CONSTRAINT "PosRefund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosRefund_orgId_salesOrderId_idx" ON "PosRefund"("orgId", "salesOrderId");

-- CreateIndex
CREATE INDEX "PosRefund_orgId_status_createdAt_idx" ON "PosRefund"("orgId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PosRefund_orgId_sessionId_idx" ON "PosRefund"("orgId", "sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "PosRefund_orgId_entryKey_key" ON "PosRefund"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "CashMovement_id_orgId_key" ON "CashMovement"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "CashMovement_reversesMovementId_orgId_key" ON "CashMovement"("reversesMovementId", "orgId");

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_reversesMovementId_orgId_fkey" FOREIGN KEY ("reversesMovementId", "orgId") REFERENCES "CashMovement"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_salesReturnId_orgId_fkey" FOREIGN KEY ("salesReturnId", "orgId") REFERENCES "SalesReturn"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_sessionId_orgId_fkey" FOREIGN KEY ("sessionId", "orgId") REFERENCES "CashRegisterSession"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- ============================================================================
-- ADR 0005 fase 1 — reembolsos compensatórios do PDV e estornos de lançamento de caixa (manual).
-- Nada existente é alterado: Charge/Payment, estoque e vendas seguem com as mesmas regras.
-- (O novo valor REVERSAL do enum só é comparado como texto nesta migração.)
-- ============================================================================

ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_reversal_check" CHECK (("kind"::text = 'REVERSAL') = ("reversesMovementId" IS NOT NULL));

ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_values_check" CHECK (
  "amountCents" > 0
  AND char_length(btrim("reason")) BETWEEN 3 AND 200
  AND char_length("entryKey") BETWEEN 8 AND 100
  AND ("confirmationRef" IS NULL OR char_length("confirmationRef") <= 120)
  AND ("cancelReason" IS NULL OR char_length(btrim("cancelReason")) BETWEEN 3 AND 200)
);
-- Dinheiro sai de uma sessão de caixa e é confirmado na hora; as demais formas não têm sessão.
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_method_check" CHECK (
  ("method" = 'CASH' AND "sessionId" IS NOT NULL AND "status" = 'CONFIRMED')
  OR ("method" <> 'CASH' AND "sessionId" IS NULL)
);
ALTER TABLE "PosRefund" ADD CONSTRAINT "PosRefund_state_check" CHECK (
  ("status" = 'PENDING_CONFIRMATION' AND "confirmedAt" IS NULL AND "confirmedByUserId" IS NULL AND "confirmationRef" IS NULL
     AND "canceledAt" IS NULL AND "canceledByUserId" IS NULL AND "cancelReason" IS NULL)
  OR ("status" = 'CONFIRMED' AND "confirmedAt" IS NOT NULL AND "confirmedByUserId" IS NOT NULL
     AND "canceledAt" IS NULL AND "canceledByUserId" IS NULL AND "cancelReason" IS NULL)
  OR ("status" = 'CANCELED' AND "canceledAt" IS NOT NULL AND "canceledByUserId" IS NOT NULL AND "cancelReason" IS NOT NULL
     AND "confirmedAt" IS NULL AND "confirmedByUserId" IS NULL AND "confirmationRef" IS NULL)
);

-- Dinheiro esperado: abertura + suprimentos − sangrias ± estornos (efeito inverso do lançamento estornado)
-- + pagamentos em dinheiro − reembolsos em dinheiro desta sessão.
CREATE OR REPLACE FUNCTION "nexo_cash_expected"(p_session TEXT) RETURNS BIGINT LANGUAGE sql STABLE AS $$
  SELECT s."openingCashCents"::bigint
       + COALESCE((
           SELECT SUM(CASE m.kind::text
                        WHEN 'SUPPLY' THEN m."amountCents"
                        WHEN 'WITHDRAWAL' THEN -m."amountCents"
                        ELSE CASE o.kind::text WHEN 'SUPPLY' THEN -m."amountCents" ELSE m."amountCents" END
                      END)
           FROM "CashMovement" m LEFT JOIN "CashMovement" o ON o.id = m."reversesMovementId"
           WHERE m."sessionId" = s.id), 0)
       + COALESCE((SELECT SUM(p."amountCents") FROM "PosPayment" p WHERE p."sessionId" = s.id AND p.method = 'CASH'), 0)
       - COALESCE((SELECT SUM(r."amountCents") FROM "PosRefund" r WHERE r."sessionId" = s.id AND r.method = 'CASH' AND r.status::text <> 'CANCELED'), 0)
  FROM "CashRegisterSession" s WHERE s.id = p_session
$$;

-- Lançamentos de caixa: sessão aberta, imutáveis; estorno só de suprimento/sangria da mesma sessão, pelo mesmo
-- valor, uma única vez, sem deixar a gaveta negativa.
CREATE OR REPLACE FUNCTION "cash_movement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s_status TEXT; original RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Lançamentos de caixa não podem ser alterados.'; END IF;
  SELECT status::text INTO s_status FROM "CashRegisterSession" WHERE id = NEW."sessionId" AND "orgId" = NEW."orgId" FOR SHARE;
  IF s_status IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa não está aberta.'; END IF;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  IF NEW.kind::text = 'REVERSAL' THEN
    SELECT id, kind::text AS kind, "amountCents", "sessionId" INTO original FROM "CashMovement"
     WHERE id = NEW."reversesMovementId" AND "orgId" = NEW."orgId";
    IF original.id IS NULL OR original."sessionId" <> NEW."sessionId" OR original.kind NOT IN ('SUPPLY', 'WITHDRAWAL') THEN
      RAISE EXCEPTION 'Só é possível estornar suprimento ou sangria desta sessão de caixa.';
    END IF;
    IF original."amountCents" <> NEW."amountCents" THEN RAISE EXCEPTION 'O estorno deve ter o mesmo valor do lançamento original.'; END IF;
    IF original.kind = 'SUPPLY' AND "nexo_cash_expected"(NEW."sessionId") < NEW."amountCents" THEN
      RAISE EXCEPTION 'O estorno excede o dinheiro esperado no caixa.';
    END IF;
  ELSIF NEW.kind::text = 'WITHDRAWAL' AND "nexo_cash_expected"(NEW."sessionId") < NEW."amountCents" THEN
    RAISE EXCEPTION 'A sangria excede o dinheiro esperado no caixa.';
  END IF;
  RETURN NEW;
END $$;

-- Reembolso: venda do PDV, devolução da mesma venda, limites pela devolução e pelo pago em cada forma;
-- dinheiro só de sessão aberta e sem deixar a gaveta negativa. Depois, imutável exceto a confirmação/cancelamento.
CREATE OR REPLACE FUNCTION "pos_refund_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o RECORD; credit INT; refunded_return BIGINT; paid_method BIGINT; refunded_method BIGINT; s RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status::text <> 'PENDING_CONFIRMATION' THEN RAISE EXCEPTION 'Reembolso já confirmado ou cancelado não pode ser alterado.'; END IF;
    IF NEW.id <> OLD.id OR NEW."orgId" <> OLD."orgId" OR NEW."salesOrderId" <> OLD."salesOrderId" OR NEW."salesReturnId" <> OLD."salesReturnId"
       OR NEW."sessionId" IS DISTINCT FROM OLD."sessionId" OR NEW.method <> OLD.method OR NEW."amountCents" <> OLD."amountCents"
       OR NEW.reason <> OLD.reason OR NEW."entryKey" <> OLD."entryKey" OR NEW."requestHash" <> OLD."requestHash"
       OR NEW."authorizedByUserId" <> OLD."authorizedByUserId" OR NEW."createdAt" <> OLD."createdAt" THEN
      RAISE EXCEPTION 'Dados do reembolso não podem ser alterados.';
    END IF;
    IF NEW.status::text = 'CONFIRMED' THEN NEW."confirmedAt" := CURRENT_TIMESTAMP;
    ELSIF NEW.status::text = 'CANCELED' THEN NEW."canceledAt" := CURRENT_TIMESTAMP;
    ELSE RAISE EXCEPTION 'Transição de reembolso inválida.';
    END IF;
    RETURN NEW;
  END IF;

  NEW."createdAt" := CURRENT_TIMESTAMP;
  IF NEW.method = 'CASH' THEN
    NEW.status := 'CONFIRMED'; NEW."confirmedAt" := NEW."createdAt"; NEW."confirmedByUserId" := NEW."authorizedByUserId";
  ELSE
    NEW.status := 'PENDING_CONFIRMATION'; NEW."confirmedAt" := NULL; NEW."confirmedByUserId" := NULL; NEW."confirmationRef" := NULL;
  END IF;
  -- Serializa reembolsos da mesma venda.
  SELECT id, channel, currency INTO o FROM "SalesOrder" WHERE id = NEW."salesOrderId" AND "orgId" = NEW."orgId" FOR UPDATE;
  IF o.id IS NULL OR o.channel <> 'POS' THEN RAISE EXCEPTION 'Reembolso compensatório só se aplica a vendas do PDV.'; END IF;
  SELECT "creditCents" INTO credit FROM "SalesReturn" WHERE id = NEW."salesReturnId" AND "orgId" = NEW."orgId" AND "salesOrderId" = NEW."salesOrderId";
  IF credit IS NULL THEN RAISE EXCEPTION 'A devolução não pertence a esta venda.'; END IF;
  SELECT COALESCE(SUM("amountCents"), 0) INTO refunded_return FROM "PosRefund"
   WHERE "salesReturnId" = NEW."salesReturnId" AND status::text <> 'CANCELED';
  IF refunded_return + NEW."amountCents" > credit THEN RAISE EXCEPTION 'O reembolso excede o valor devolvido.'; END IF;
  SELECT COALESCE(SUM("amountCents"), 0) INTO paid_method FROM "PosPayment" WHERE "salesOrderId" = NEW."salesOrderId" AND method = NEW.method;
  SELECT COALESCE(SUM("amountCents"), 0) INTO refunded_method FROM "PosRefund"
   WHERE "salesOrderId" = NEW."salesOrderId" AND method = NEW.method AND status::text <> 'CANCELED';
  IF refunded_method + NEW."amountCents" > paid_method THEN RAISE EXCEPTION 'O reembolso excede o valor pago nesta forma de pagamento.'; END IF;
  IF NEW.method = 'CASH' THEN
    SELECT status::text AS status, currency INTO s FROM "CashRegisterSession" WHERE id = NEW."sessionId" AND "orgId" = NEW."orgId" FOR SHARE;
    IF s.status IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A sessão de caixa não está aberta.'; END IF;
    IF s.currency <> o.currency THEN RAISE EXCEPTION 'A moeda do caixa difere da moeda da venda.'; END IF;
    IF "nexo_cash_expected"(NEW."sessionId") < NEW."amountCents" THEN RAISE EXCEPTION 'O reembolso excede o dinheiro esperado no caixa.'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PosRefund_guard" BEFORE INSERT OR UPDATE ON "PosRefund" FOR EACH ROW EXECUTE FUNCTION "pos_refund_guard"();

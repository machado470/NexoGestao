-- CreateEnum
CREATE TYPE "ReceiptOrigin" AS ENUM ('CHARGES', 'POS');

-- CreateEnum
CREATE TYPE "ReceiptSourceType" AS ENUM ('CHARGE_PAYMENT', 'CHARGE_REFUND', 'CHARGE_REFUND_REVERSAL', 'POS_PAYMENT', 'POS_REFUND');

-- CreateEnum
CREATE TYPE "ReceiptEntryKind" AS ENUM ('RECEIPT', 'REFUND', 'REFUND_REVERSAL');

-- CreateEnum
CREATE TYPE "ReceiptRecordedVia" AS ENUM ('LIVE', 'BACKFILL');

-- CreateEnum
CREATE TYPE "ReceiptSettlementStatus" AS ENUM ('ACTIVE', 'VOIDED');

-- CreateEnum
CREATE TYPE "LedgerKpiSource" AS ENUM ('LEGACY', 'LEDGER');

-- CreateTable
CREATE TABLE "FinancialReceiptEntry" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "origin" "ReceiptOrigin" NOT NULL,
    "sourceType" "ReceiptSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "kind" "ReceiptEntryKind" NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedVia" "ReceiptRecordedVia" NOT NULL,
    "chargeId" TEXT,
    "salesOrderId" TEXT,
    "cashSessionId" TEXT,

    CONSTRAINT "FinancialReceiptEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceiptSettlement" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "grossCents" INTEGER NOT NULL,
    "feeCents" INTEGER NOT NULL,
    "netCents" INTEGER NOT NULL,
    "settledAt" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "status" "ReceiptSettlementStatus" NOT NULL DEFAULT 'ACTIVE',
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedByUserId" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "ReceiptSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialLedgerSetting" (
    "orgId" TEXT NOT NULL,
    "kpiSource" "LedgerKpiSource" NOT NULL DEFAULT 'LEGACY',
    "switchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "switchedByUserId" TEXT NOT NULL,
    "reconciliationSnapshot" JSONB,

    CONSTRAINT "FinancialLedgerSetting_pkey" PRIMARY KEY ("orgId")
);

-- CreateIndex
CREATE INDEX "FinancialReceiptEntry_orgId_occurredAt_idx" ON "FinancialReceiptEntry"("orgId", "occurredAt");

-- CreateIndex
CREATE INDEX "FinancialReceiptEntry_orgId_origin_kind_occurredAt_idx" ON "FinancialReceiptEntry"("orgId", "origin", "kind", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialReceiptEntry_orgId_sourceType_sourceId_key" ON "FinancialReceiptEntry"("orgId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialReceiptEntry_id_orgId_key" ON "FinancialReceiptEntry"("id", "orgId");

-- CreateIndex
CREATE INDEX "ReceiptSettlement_orgId_settledAt_idx" ON "ReceiptSettlement"("orgId", "settledAt");

-- CreateIndex
CREATE INDEX "ReceiptSettlement_orgId_entryId_idx" ON "ReceiptSettlement"("orgId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "ReceiptSettlement_orgId_entryKey_key" ON "ReceiptSettlement"("orgId", "entryKey");

-- AddForeignKey
ALTER TABLE "FinancialReceiptEntry" ADD CONSTRAINT "FinancialReceiptEntry_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptSettlement" ADD CONSTRAINT "ReceiptSettlement_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptSettlement" ADD CONSTRAINT "ReceiptSettlement_entryId_orgId_fkey" FOREIGN KEY ("entryId", "orgId") REFERENCES "FinancialReceiptEntry"("id", "orgId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FinancialLedgerSetting" ADD CONSTRAINT "FinancialLedgerSetting_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ============================================================================
-- ADR 0005 fase 2 — razão único de recebimentos (manual).
-- Fontes: Payment, PaymentRefund (estorno e reversão), PosPayment, PosRefund confirmado. Cada documento gera UMA
-- entrada (único por origem), na MESMA transação, por trigger — qualquer caminho de escrita fica coberto. Os
-- documentos de origem continuam sendo as autoridades (Finance, caixa, estoque); o razão nunca os altera.
-- ============================================================================

ALTER TABLE "FinancialReceiptEntry" ADD CONSTRAINT "FinancialReceiptEntry_values_check" CHECK (
  "amountCents" > 0 AND char_length("currency") = 3 AND char_length("sourceId") BETWEEN 1 AND 100
);
ALTER TABLE "FinancialReceiptEntry" ADD CONSTRAINT "FinancialReceiptEntry_type_check" CHECK (
  ("sourceType" = 'CHARGE_PAYMENT' AND "kind" = 'RECEIPT' AND "origin" = 'CHARGES')
  OR ("sourceType" = 'CHARGE_REFUND' AND "kind" = 'REFUND' AND "origin" = 'CHARGES')
  OR ("sourceType" = 'CHARGE_REFUND_REVERSAL' AND "kind" = 'REFUND_REVERSAL' AND "origin" = 'CHARGES')
  OR ("sourceType" = 'POS_PAYMENT' AND "kind" = 'RECEIPT' AND "origin" = 'POS')
  OR ("sourceType" = 'POS_REFUND' AND "kind" = 'REFUND' AND "origin" = 'POS')
);
ALTER TABLE "ReceiptSettlement" ADD CONSTRAINT "ReceiptSettlement_values_check" CHECK (
  "grossCents" > 0 AND "feeCents" >= 0 AND "feeCents" <= "grossCents" AND "netCents" = "grossCents" - "feeCents"
  AND ("reference" IS NULL OR char_length("reference") <= 120)
  AND char_length("entryKey") BETWEEN 8 AND 100
);
ALTER TABLE "ReceiptSettlement" ADD CONSTRAINT "ReceiptSettlement_state_check" CHECK (
  ("status" = 'ACTIVE' AND "voidedAt" IS NULL AND "voidedByUserId" IS NULL AND "voidReason" IS NULL)
  OR ("status" = 'VOIDED' AND "voidedAt" IS NOT NULL AND "voidedByUserId" IS NOT NULL AND "voidReason" IS NOT NULL
      AND char_length(btrim("voidReason")) BETWEEN 3 AND 200)
);
CREATE UNIQUE INDEX "ReceiptSettlement_one_active_per_entry" ON "ReceiptSettlement"("entryId") WHERE "status" = 'ACTIVE';

-- Entrada: só com documento de origem existente na mesma empresa, mesmo valor, moeda e data; imutável.
CREATE OR REPLACE FUNCTION "receipt_entry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Entradas do razão de recebimentos não podem ser alteradas.'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  IF NEW."sourceType" = 'CHARGE_PAYMENT' THEN
    SELECT TRUE INTO ok FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
     WHERE p.id = NEW."sourceId" AND p."orgId" = NEW."orgId" AND p."amountCents" = NEW."amountCents"
       AND p."paidAt" = NEW."occurredAt" AND p.method = NEW.method AND upper(c.currency) = NEW.currency;
  ELSIF NEW."sourceType" IN ('CHARGE_REFUND', 'CHARGE_REFUND_REVERSAL') THEN
    SELECT TRUE INTO ok FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId"
     WHERE r.id = NEW."sourceId" AND r."orgId" = NEW."orgId" AND r."amountCents" = NEW."amountCents" AND upper(r.currency) = NEW.currency
       AND p.method = NEW.method
       AND ((NEW."sourceType" = 'CHARGE_REFUND' AND r."refundedAt" = NEW."occurredAt")
         OR (NEW."sourceType" = 'CHARGE_REFUND_REVERSAL' AND r."reversedAt" = NEW."occurredAt"));
  ELSIF NEW."sourceType" = 'POS_PAYMENT' THEN
    SELECT TRUE INTO ok FROM "PosPayment" p JOIN "CashRegisterSession" s ON s.id = p."sessionId" AND s."orgId" = p."orgId"
     WHERE p.id = NEW."sourceId" AND p."orgId" = NEW."orgId" AND p."amountCents" = NEW."amountCents" AND p.method = NEW.method
       AND p."createdAt" = NEW."occurredAt" AND s.currency = NEW.currency;
  ELSE
    SELECT TRUE INTO ok FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId"
     WHERE r.id = NEW."sourceId" AND r."orgId" = NEW."orgId" AND r.status = 'CONFIRMED' AND r."amountCents" = NEW."amountCents"
       AND r.method = NEW.method AND r."confirmedAt" = NEW."occurredAt" AND o.currency = NEW.currency;
  END IF;
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Entrada do razão sem documento de origem verificado (%: %).', NEW."sourceType", NEW."sourceId"; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FinancialReceiptEntry_guard" BEFORE INSERT OR UPDATE ON "FinancialReceiptEntry"
  FOR EACH ROW EXECUTE FUNCTION "receipt_entry_guard"();

-- Documentos de origem: os campos que o razão registra não podem mudar depois (nenhum código os altera).
CREATE OR REPLACE FUNCTION "payment_ledger_fields_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."amountCents" <> OLD."amountCents" OR NEW."paidAt" <> OLD."paidAt" OR NEW.method <> OLD.method
     OR NEW."chargeId" <> OLD."chargeId" OR NEW."orgId" <> OLD."orgId" THEN
    RAISE EXCEPTION 'Valor, data, forma e cobrança de um pagamento registrado não podem ser alterados.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payment_ledger_fields_guard" BEFORE UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "payment_ledger_fields_guard"();

CREATE OR REPLACE FUNCTION "payment_refund_ledger_fields_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."amountCents" <> OLD."amountCents" OR NEW."refundedAt" <> OLD."refundedAt" OR NEW."paymentId" <> OLD."paymentId"
     OR NEW."orgId" <> OLD."orgId" OR upper(NEW.currency) <> upper(OLD.currency)
     OR (OLD."reversedAt" IS NOT NULL AND NEW."reversedAt" IS DISTINCT FROM OLD."reversedAt") THEN
    RAISE EXCEPTION 'Estorno registrado não pode ser alterado (somente a reversão, uma única vez).';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PaymentRefund_ledger_fields_guard" BEFORE UPDATE ON "PaymentRefund" FOR EACH ROW EXECUTE FUNCTION "payment_refund_ledger_fields_guard"();

-- Lançamento no razão na mesma transação do documento.
CREATE OR REPLACE FUNCTION "ledger_record_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cur TEXT;
BEGIN
  SELECT upper(currency) INTO cur FROM "Charge" WHERE id = NEW."chargeId" AND "orgId" = NEW."orgId";
  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
  VALUES (gen_random_uuid()::text, NEW."orgId", 'CHARGES', 'CHARGE_PAYMENT', NEW.id, 'RECEIPT', NEW.method, NEW."amountCents", cur, NEW."paidAt", 'LIVE', NEW."chargeId");
  RETURN NULL;
END $$;
CREATE TRIGGER "Payment_ledger_record" AFTER INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION "ledger_record_payment"();

CREATE OR REPLACE FUNCTION "ledger_record_payment_refund"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pay RECORD;
BEGIN
  SELECT method, "chargeId" INTO pay FROM "Payment" WHERE id = NEW."paymentId" AND "orgId" = NEW."orgId";
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
    VALUES (gen_random_uuid()::text, NEW."orgId", 'CHARGES', 'CHARGE_REFUND', NEW.id, 'REFUND', pay.method, NEW."amountCents", upper(NEW.currency), NEW."refundedAt", 'LIVE', pay."chargeId");
  ELSIF OLD."reversedAt" IS NULL AND NEW."reversedAt" IS NOT NULL THEN
    INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
    VALUES (gen_random_uuid()::text, NEW."orgId", 'CHARGES', 'CHARGE_REFUND_REVERSAL', NEW.id, 'REFUND_REVERSAL', pay.method, NEW."amountCents", upper(NEW.currency), NEW."reversedAt", 'LIVE', pay."chargeId");
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "PaymentRefund_ledger_record" AFTER INSERT OR UPDATE OF "reversedAt" ON "PaymentRefund" FOR EACH ROW EXECUTE FUNCTION "ledger_record_payment_refund"();

CREATE OR REPLACE FUNCTION "ledger_record_pos_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cur TEXT;
BEGIN
  SELECT currency INTO cur FROM "CashRegisterSession" WHERE id = NEW."sessionId" AND "orgId" = NEW."orgId";
  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "salesOrderId", "cashSessionId")
  VALUES (gen_random_uuid()::text, NEW."orgId", 'POS', 'POS_PAYMENT', NEW.id, 'RECEIPT', NEW.method, NEW."amountCents", cur, NEW."createdAt", 'LIVE', NEW."salesOrderId", NEW."sessionId");
  RETURN NULL;
END $$;
CREATE TRIGGER "PosPayment_ledger_record" AFTER INSERT ON "PosPayment" FOR EACH ROW EXECUTE FUNCTION "ledger_record_pos_payment"();

CREATE OR REPLACE FUNCTION "ledger_record_pos_refund"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cur TEXT;
BEGIN
  IF NEW.status::text <> 'CONFIRMED' OR (TG_OP = 'UPDATE' AND OLD.status::text = 'CONFIRMED') THEN RETURN NULL; END IF;
  SELECT currency INTO cur FROM "SalesOrder" WHERE id = NEW."salesOrderId" AND "orgId" = NEW."orgId";
  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "salesOrderId", "cashSessionId")
  VALUES (gen_random_uuid()::text, NEW."orgId", 'POS', 'POS_REFUND', NEW.id, 'REFUND', NEW.method, NEW."amountCents", cur, NEW."confirmedAt", 'LIVE', NEW."salesOrderId", NEW."sessionId");
  RETURN NULL;
END $$;
CREATE TRIGGER "PosRefund_ledger_record" AFTER INSERT OR UPDATE OF status ON "PosRefund" FOR EACH ROW EXECUTE FUNCTION "ledger_record_pos_refund"();

-- Liquidação manual: só recebimento não em dinheiro, pelo valor bruto da entrada, data plausível; imutável exceto anular.
CREATE OR REPLACE FUNCTION "receipt_settlement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status::text <> 'ACTIVE' OR NEW.status::text <> 'VOIDED' THEN RAISE EXCEPTION 'Liquidação anulada não pode ser alterada.'; END IF;
    IF NEW."entryId" <> OLD."entryId" OR NEW."grossCents" <> OLD."grossCents" OR NEW."feeCents" <> OLD."feeCents" OR NEW."netCents" <> OLD."netCents"
       OR NEW."settledAt" <> OLD."settledAt" OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW."entryKey" <> OLD."entryKey"
       OR NEW."actorUserId" <> OLD."actorUserId" OR NEW."createdAt" <> OLD."createdAt" OR NEW."orgId" <> OLD."orgId" THEN
      RAISE EXCEPTION 'Dados da liquidação não podem ser alterados; anule e registre outra.';
    END IF;
    NEW."voidedAt" := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;
  SELECT kind::text AS kind, method::text AS method, "amountCents", "occurredAt" INTO e FROM "FinancialReceiptEntry"
   WHERE id = NEW."entryId" AND "orgId" = NEW."orgId" FOR UPDATE;
  IF e.kind IS DISTINCT FROM 'RECEIPT' OR e.method = 'CASH' THEN RAISE EXCEPTION 'Somente recebimentos Pix, cartão, transferência ou outros são liquidados.'; END IF;
  IF NEW."grossCents" <> e."amountCents" THEN RAISE EXCEPTION 'O valor bruto da liquidação deve ser o valor recebido.'; END IF;
  IF NEW."settledAt" < date_trunc('day', e."occurredAt") OR NEW."settledAt" > CURRENT_TIMESTAMP + interval '1 day' THEN
    RAISE EXCEPTION 'Data de liquidação fora do intervalo permitido.';
  END IF;
  NEW."createdAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "ReceiptSettlement_guard" BEFORE INSERT OR UPDATE ON "ReceiptSettlement" FOR EACH ROW EXECUTE FUNCTION "receipt_settlement_guard"();

-- Backfill somente com documentos verificados (mesma empresa e vínculos válidos), idempotente (NOT EXISTS por origem).
-- Registros que não passarem pela verificação ficam de fora e aparecem como "sem entrada" na conciliação — o que
-- bloqueia a troca dos KPIs. A função pode ser reexecutada com segurança (por empresa ou para todas).
CREATE OR REPLACE FUNCTION "nexo_ledger_backfill"(p_org TEXT DEFAULT NULL) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE total INTEGER := 0; n INTEGER;
BEGIN
  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
  SELECT gen_random_uuid()::text, p."orgId", 'CHARGES', 'CHARGE_PAYMENT', p.id, 'RECEIPT', p.method, p."amountCents", upper(c.currency), p."paidAt", 'BACKFILL', p."chargeId"
  FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
  WHERE p."amountCents" > 0 AND char_length(c.currency) = 3 AND (p_org IS NULL OR p."orgId" = p_org)
    AND NOT EXISTS (SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = p."orgId" AND e."sourceType" = 'CHARGE_PAYMENT' AND e."sourceId" = p.id);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
  SELECT gen_random_uuid()::text, r."orgId", 'CHARGES', 'CHARGE_REFUND', r.id, 'REFUND', p.method, r."amountCents", upper(r.currency), r."refundedAt", 'BACKFILL', p."chargeId"
  FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId"
  WHERE r."amountCents" > 0 AND char_length(r.currency) = 3 AND (p_org IS NULL OR r."orgId" = p_org)
    AND NOT EXISTS (SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = r."orgId" AND e."sourceType" = 'CHARGE_REFUND' AND e."sourceId" = r.id);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "chargeId")
  SELECT gen_random_uuid()::text, r."orgId", 'CHARGES', 'CHARGE_REFUND_REVERSAL', r.id, 'REFUND_REVERSAL', p.method, r."amountCents", upper(r.currency), r."reversedAt", 'BACKFILL', p."chargeId"
  FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId"
  WHERE r."reversedAt" IS NOT NULL AND r."amountCents" > 0 AND char_length(r.currency) = 3 AND (p_org IS NULL OR r."orgId" = p_org)
    AND NOT EXISTS (SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = r."orgId" AND e."sourceType" = 'CHARGE_REFUND_REVERSAL' AND e."sourceId" = r.id);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "salesOrderId", "cashSessionId")
  SELECT gen_random_uuid()::text, p."orgId", 'POS', 'POS_PAYMENT', p.id, 'RECEIPT', p.method, p."amountCents", s.currency, p."createdAt", 'BACKFILL', p."salesOrderId", p."sessionId"
  FROM "PosPayment" p JOIN "CashRegisterSession" s ON s.id = p."sessionId" AND s."orgId" = p."orgId"
  JOIN "SalesOrder" o ON o.id = p."salesOrderId" AND o."orgId" = p."orgId" AND o.channel = 'POS'
  WHERE (p_org IS NULL OR p."orgId" = p_org)
    AND NOT EXISTS (SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = p."orgId" AND e."sourceType" = 'POS_PAYMENT' AND e."sourceId" = p.id);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  INSERT INTO "FinancialReceiptEntry" (id, "orgId", origin, "sourceType", "sourceId", kind, method, "amountCents", currency, "occurredAt", "recordedVia", "salesOrderId", "cashSessionId")
  SELECT gen_random_uuid()::text, r."orgId", 'POS', 'POS_REFUND', r.id, 'REFUND', r.method, r."amountCents", o.currency, r."confirmedAt", 'BACKFILL', r."salesOrderId", r."sessionId"
  FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" AND o.channel = 'POS'
  WHERE r.status = 'CONFIRMED' AND r."confirmedAt" IS NOT NULL AND (p_org IS NULL OR r."orgId" = p_org)
    AND NOT EXISTS (SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = r."orgId" AND e."sourceType" = 'POS_REFUND' AND e."sourceId" = r.id);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  RETURN total;
END $$;

SELECT "nexo_ledger_backfill"(NULL);

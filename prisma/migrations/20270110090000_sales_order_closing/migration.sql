-- Comercial · Lote A (fechamento do pedido). Só acrescenta: nenhum dado existente muda. As travas no fim valem para
-- qualquer versão do código e são o que torna seguro voltar à versão mínima (Plano Mestre, seção 27).

-- 1. Itens cancelados: unidades que não serão enviadas, por item, sem apagar o que o cliente pediu.
ALTER TABLE "SalesOrderLine" ADD COLUMN "canceledQuantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SalesOrderLine" ADD COLUMN "pendingQuantity" INTEGER NOT NULL GENERATED ALWAYS AS (quantity - "shippedQuantity" - "canceledQuantity") STORED;
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_canceled_check" CHECK ("canceledQuantity" >= 0 AND "shippedQuantity" + "canceledQuantity" <= quantity);

CREATE TABLE "SalesOrderCancellation" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "salesOrderId" TEXT NOT NULL,
  "entryKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "valueCents" INTEGER NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesOrderCancellation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalesOrderCancellation_values_check" CHECK ("valueCents" >= 0 AND length(btrim("reason")) >= 3)
);
CREATE UNIQUE INDEX "SalesOrderCancellation_orgId_entryKey_key" ON "SalesOrderCancellation"("orgId", "entryKey");
CREATE UNIQUE INDEX "SalesOrderCancellation_id_orgId_key" ON "SalesOrderCancellation"("id", "orgId");
CREATE INDEX "SalesOrderCancellation_orgId_salesOrderId_idx" ON "SalesOrderCancellation"("orgId", "salesOrderId");
ALTER TABLE "SalesOrderCancellation" ADD CONSTRAINT "SalesOrderCancellation_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesOrderCancellation" ADD CONSTRAINT "SalesOrderCancellation_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SalesOrderCancellationLine" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "cancellationId" TEXT NOT NULL,
  "orderLineId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "valueCents" INTEGER NOT NULL,
  CONSTRAINT "SalesOrderCancellationLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalesOrderCancellationLine_values_check" CHECK (quantity > 0 AND "valueCents" >= 0)
);
CREATE UNIQUE INDEX "SalesOrderCancellationLine_cancellationId_orderLineId_key" ON "SalesOrderCancellationLine"("cancellationId", "orderLineId");
CREATE INDEX "SalesOrderCancellationLine_orgId_orderLineId_idx" ON "SalesOrderCancellationLine"("orgId", "orderLineId");
ALTER TABLE "SalesOrderCancellationLine" ADD CONSTRAINT "SalesOrderCancellationLine_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesOrderCancellationLine" ADD CONSTRAINT "SalesOrderCancellationLine_cancellationId_orgId_fkey" FOREIGN KEY ("cancellationId", "orgId") REFERENCES "SalesOrderCancellation"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesOrderCancellationLine" ADD CONSTRAINT "SalesOrderCancellationLine_orderLineId_orgId_fkey" FOREIGN KEY ("orderLineId", "orgId") REFERENCES "SalesOrderLine"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Reembolso manual no mesmo registro que o razão, os Indicadores e o Financeiro já leem.
ALTER TABLE "PaymentRefund" ALTER COLUMN "providerRefundId" DROP NOT NULL;
ALTER TABLE "PaymentRefund" ALTER COLUMN "providerEventId" DROP NOT NULL;
ALTER TABLE "PaymentRefund" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'PROVIDER';
ALTER TABLE "PaymentRefund" ADD COLUMN "entryKey" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "requestHash" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "reason" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "actorUserId" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "reversedByUserId" TEXT;
CREATE UNIQUE INDEX "PaymentRefund_orgId_entryKey_key" ON "PaymentRefund"("orgId", "entryKey");
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_source_check" CHECK (
  ("source" = 'PROVIDER' AND "providerRefundId" IS NOT NULL AND "providerEventId" IS NOT NULL)
  OR ("source" = 'MANUAL' AND "providerRefundId" IS NULL AND "entryKey" IS NOT NULL AND "requestHash" IS NOT NULL
      AND "actorUserId" IS NOT NULL AND "reason" IS NOT NULL AND length(btrim("reason")) >= 3
      AND ("reversedAt" IS NULL OR ("reversedByUserId" IS NOT NULL AND "reversalReason" IS NOT NULL AND length(btrim("reversalReason")) >= 3)))
);

-- 3. Links de pagamento emitidos: sem o identificador não há como encerrar o link quando a cobrança muda.
CREATE TABLE "ChargePaymentLink" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "chargeId" TEXT NOT NULL,
  "providerSessionId" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "actorUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "ChargePaymentLink_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ChargePaymentLink_values_check" CHECK ("amountCents" > 0 AND "status" IN ('OPEN', 'CLOSING', 'CLOSED', 'PAID'))
);
CREATE UNIQUE INDEX "ChargePaymentLink_providerSessionId_key" ON "ChargePaymentLink"("providerSessionId");
CREATE INDEX "ChargePaymentLink_orgId_chargeId_idx" ON "ChargePaymentLink"("orgId", "chargeId");
CREATE UNIQUE INDEX "ChargePaymentLink_one_open_per_charge" ON "ChargePaymentLink"("chargeId") WHERE "status" = 'OPEN';
ALTER TABLE "ChargePaymentLink" ADD CONSTRAINT "ChargePaymentLink_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChargePaymentLink" ADD CONSTRAINT "ChargePaymentLink_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "Charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. Travas. Quanto uma cobrança do pedido pode valer: o valor líquido menos o que as outras cobranças já receberam,
--    e nunca menos do que ela mesma já recebeu. É a mesma conta de common/finance/order-money.ts.
CREATE FUNCTION sales_order_charge_limit(order_id TEXT, org_id TEXT, charge_id TEXT) RETURNS BIGINT AS $$
  SELECT GREATEST(
    CASE WHEN o.status = 'CANCELED' THEN 0 ELSE
      o."totalCents"::bigint
      - COALESCE((SELECT sum(r."creditCents") FROM "SalesReturn" r WHERE r."salesOrderId" = o.id AND r."orgId" = o."orgId"), 0)
      - COALESCE((SELECT sum(x."valueCents") FROM "SalesOrderCancellation" x WHERE x."salesOrderId" = o.id AND x."orgId" = o."orgId"), 0)
    END
    - COALESCE((SELECT sum(p."amountCents") FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" WHERE c."salesOrderId" = o.id AND c."orgId" = o."orgId" AND c.id <> charge_id), 0),
    COALESCE((SELECT sum(p."amountCents") FROM "Payment" p WHERE p."chargeId" = charge_id AND p."orgId" = o."orgId"), 0)
  )::bigint
  FROM "SalesOrder" o WHERE o.id = order_id AND o."orgId" = org_id
$$ LANGUAGE sql STABLE;

CREATE FUNCTION charge_within_sales_order() RETURNS trigger AS $$
BEGIN
  IF NEW."salesOrderId" IS NULL OR NEW.status = 'CANCELED' OR (TG_OP = 'UPDATE' AND NEW."amountCents" = OLD."amountCents") THEN RETURN NEW; END IF;
  IF NEW."amountCents" > sales_order_charge_limit(NEW."salesOrderId", NEW."orgId", NEW.id) THEN
    RAISE EXCEPTION 'A cobrança passa do valor do pedido, já sem o que foi devolvido ou cancelado.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "Charge_within_sales_order" BEFORE INSERT OR UPDATE OF "amountCents", "salesOrderId" ON "Charge" FOR EACH ROW EXECUTE FUNCTION charge_within_sales_order();

-- Pagamento do provedor (com referência externa) já aconteceu: é sempre registrado. O manual não passa do correto.
CREATE FUNCTION manual_payment_within_sales_order() RETURNS trigger AS $$
DECLARE c RECORD;
BEGIN
  IF NEW."externalRef" IS NOT NULL THEN RETURN NEW; END IF;
  SELECT "salesOrderId" INTO c FROM "Charge" WHERE id = NEW."chargeId" AND "orgId" = NEW."orgId";
  IF c."salesOrderId" IS NULL THEN RETURN NEW; END IF;
  IF NEW."amountCents" + COALESCE((SELECT sum(p."amountCents") FROM "Payment" p WHERE p."chargeId" = NEW."chargeId" AND p."orgId" = NEW."orgId"), 0)
     > sales_order_charge_limit(c."salesOrderId", NEW."orgId", NEW."chargeId") THEN
    RAISE EXCEPTION 'O pagamento passa do valor do pedido, já sem o que foi devolvido ou cancelado.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "Payment_within_sales_order" BEFORE INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION manual_payment_within_sales_order();

CREATE FUNCTION payment_refund_within_payment() RETURNS trigger AS $$
DECLARE pay RECORD;
BEGIN
  SELECT "amountCents", "externalRef" INTO pay FROM "Payment" WHERE id = NEW."paymentId" AND "orgId" = NEW."orgId";
  IF NEW."source" = 'MANUAL' AND pay."externalRef" IS NOT NULL THEN
    RAISE EXCEPTION 'Pagamento recebido pelo provedor é reembolsado no provedor.';
  END IF;
  IF NEW."amountCents" + COALESCE((SELECT sum(r."amountCents") FROM "PaymentRefund" r WHERE r."paymentId" = NEW."paymentId" AND r."orgId" = NEW."orgId" AND r."reversedAt" IS NULL), 0) > pay."amountCents" THEN
    RAISE EXCEPTION 'O reembolso passa do pagamento.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "PaymentRefund_within_payment" BEFORE INSERT ON "PaymentRefund" FOR EACH ROW EXECUTE FUNCTION payment_refund_within_payment();

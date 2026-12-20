-- §36 (G1): contestações (chargebacks) informadas pelo provedor. Tabela nova, aditiva; registro e alerta sem efeito
-- contábil (não entra em resultado, razão ou conciliação até decisão do proprietário — ADR 0007).
CREATE TABLE "PaymentDispute" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "providerDisputeId" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "openedAt" TIMESTAMPTZ(6) NOT NULL,
    "closedAt" TIMESTAMPTZ(6),
    "lastProviderEventId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentDispute_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentDispute_amount_positive" CHECK ("amountCents" > 0),
    CONSTRAINT "PaymentDispute_currency_upper" CHECK ("currency" ~ '^[A-Z]{3}$')
);

CREATE UNIQUE INDEX "PaymentDispute_providerDisputeId_key" ON "PaymentDispute"("providerDisputeId");
CREATE INDEX "PaymentDispute_orgId_closedAt_idx" ON "PaymentDispute"("orgId", "closedAt");
CREATE INDEX "PaymentDispute_orgId_paymentId_idx" ON "PaymentDispute"("orgId", "paymentId");

ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentDispute" ADD CONSTRAINT "PaymentDispute_paymentId_orgId_fkey" FOREIGN KEY ("paymentId", "orgId") REFERENCES "Payment"("id", "orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- §31 — limites configuráveis dos alertas financeiros (liquidação atrasada e reembolso pendente antigo).
-- Somente configuração: nenhum documento ou entrada do razão é alterado.
CREATE TABLE "FinancialAlertSetting" (
    "orgId" TEXT NOT NULL,
    "settlementOverdueDays" INTEGER NOT NULL DEFAULT 7,
    "pendingRefundDays" INTEGER NOT NULL DEFAULT 3,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedByUserId" TEXT NOT NULL,

    CONSTRAINT "FinancialAlertSetting_pkey" PRIMARY KEY ("orgId"),
    CONSTRAINT "FinancialAlertSetting_days_range" CHECK ("settlementOverdueDays" BETWEEN 1 AND 365 AND "pendingRefundDays" BETWEEN 1 AND 365)
);

ALTER TABLE "FinancialAlertSetting" ADD CONSTRAINT "FinancialAlertSetting_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

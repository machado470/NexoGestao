-- §32 (AUD-24) — relatórios financeiros periódicos: agenda por empresa, destinatários com preferências de canal,
-- conteúdo congelado por período e registro de entregas. Só tabelas novas: nenhum documento financeiro, entrada do
-- razão, liquidação ou evento de auditoria existente é alterado.
-- CreateTable
CREATE TABLE "FinancialReportSchedule" (
    "orgId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "frequency" TEXT NOT NULL DEFAULT 'WEEKLY',
    "hourLocal" INTEGER NOT NULL DEFAULT 8,
    "weekday" INTEGER,
    "monthDay" INTEGER,
    "includeSummary" BOOLEAN NOT NULL DEFAULT true,
    "includeAlerts" BOOLEAN NOT NULL DEFAULT true,
    "includeDiagnostics" BOOLEAN NOT NULL DEFAULT true,
    "skipWhenEmpty" BOOLEAN NOT NULL DEFAULT false,
    "activeSince" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedByUserId" TEXT NOT NULL,

    CONSTRAINT "FinancialReportSchedule_pkey" PRIMARY KEY ("orgId")
);

-- CreateTable
CREATE TABLE "FinancialReportRecipient" (
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "inApp" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "immediateAlerts" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialReportRecipient_pkey" PRIMARY KEY ("orgId","userId")
);

-- CreateTable
CREATE TABLE "FinancialReportRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialReportDelivery" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "notificationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialReportDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinancialReportRecipient_userId_idx" ON "FinancialReportRecipient"("userId");

-- CreateIndex
CREATE INDEX "FinancialReportRun_orgId_createdAt_idx" ON "FinancialReportRun"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialReportRun_orgId_periodKey_key" ON "FinancialReportRun"("orgId", "periodKey");

-- CreateIndex
CREATE INDEX "FinancialReportDelivery_orgId_createdAt_idx" ON "FinancialReportDelivery"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialReportDelivery_runId_userId_channel_key" ON "FinancialReportDelivery"("runId", "userId", "channel");

-- AddForeignKey
ALTER TABLE "FinancialReportSchedule" ADD CONSTRAINT "FinancialReportSchedule_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialReportRecipient" ADD CONSTRAINT "FinancialReportRecipient_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "FinancialReportSchedule"("orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialReportRecipient" ADD CONSTRAINT "FinancialReportRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialReportRun" ADD CONSTRAINT "FinancialReportRun_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialReportDelivery" ADD CONSTRAINT "FinancialReportDelivery_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FinancialReportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Valores permitidos (o serviço valida antes; o banco garante).
ALTER TABLE "FinancialReportSchedule" ADD CONSTRAINT "FinancialReportSchedule_valid" CHECK (
  "frequency" IN ('DAILY', 'WEEKLY', 'MONTHLY')
  AND "hourLocal" BETWEEN 0 AND 23
  AND ("weekday" IS NULL OR "weekday" BETWEEN 0 AND 6)
  AND ("monthDay" IS NULL OR "monthDay" BETWEEN 1 AND 28)
  AND ("frequency" <> 'WEEKLY' OR "weekday" IS NOT NULL)
  AND ("frequency" <> 'MONTHLY' OR "monthDay" IS NOT NULL)
);
ALTER TABLE "FinancialReportRun" ADD CONSTRAINT "FinancialReportRun_kind_valid" CHECK ("kind" IN ('DAILY', 'WEEKLY', 'MONTHLY', 'LEDGER_MONITOR'));
ALTER TABLE "FinancialReportDelivery" ADD CONSTRAINT "FinancialReportDelivery_valid" CHECK (
  "channel" IN ('IN_APP', 'EMAIL')
  AND "status" IN ('SENT', 'EMAIL_DISABLED', 'NOT_ELIGIBLE', 'SKIPPED_EMPTY')
);

-- Isolamento entre empresas: destinatário só da própria empresa; entrega só na empresa do relatório.
CREATE OR REPLACE FUNCTION nexo_financial_report_recipient_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = NEW."userId" AND u."orgId" = NEW."orgId") THEN
    RAISE EXCEPTION 'Destinatário de relatório financeiro deve pertencer à empresa.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FinancialReportRecipient_same_org" BEFORE INSERT OR UPDATE ON "FinancialReportRecipient"
  FOR EACH ROW EXECUTE FUNCTION nexo_financial_report_recipient_same_org();

CREATE OR REPLACE FUNCTION nexo_financial_report_delivery_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "FinancialReportRun" r WHERE r.id = NEW."runId" AND r."orgId" = NEW."orgId") THEN
    RAISE EXCEPTION 'Entrega de relatório financeiro fora da empresa do relatório.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FinancialReportDelivery_same_org" BEFORE INSERT OR UPDATE ON "FinancialReportDelivery"
  FOR EACH ROW EXECUTE FUNCTION nexo_financial_report_delivery_same_org();

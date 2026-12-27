-- TL-03: repetições do executor em uma linha por ação parada. Tabela nova; nenhuma linha existente muda.
-- CreateTable
CREATE TABLE "ExecutionDiagnostic" (
    "orgId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "occurrences" INTEGER NOT NULL DEFAULT 0,
    "suppressed" INTEGER NOT NULL DEFAULT 0,
    "recorded" INTEGER NOT NULL DEFAULT 0,
    "lastRecordedAt" TIMESTAMP(3) NOT NULL,
    "nextRecordAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExecutionDiagnostic_pkey" PRIMARY KEY ("orgId","fingerprint")
);

-- CreateIndex
CREATE INDEX "ExecutionDiagnostic_orgId_lastAt_idx" ON "ExecutionDiagnostic"("orgId", "lastAt");

-- AddForeignKey
ALTER TABLE "ExecutionDiagnostic" ADD CONSTRAINT "ExecutionDiagnostic_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


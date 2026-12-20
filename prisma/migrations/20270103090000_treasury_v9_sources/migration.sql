-- V9 Lote 7: source-backed treasury credits and evidence links. No backfill or automatic postings.
CREATE UNIQUE INDEX "FinancialReceiptEntry_treasury_scope_key" ON "FinancialReceiptEntry"("id","orgId","currency");
CREATE UNIQUE INDEX "ReceiptSettlement_treasury_scope_key" ON "ReceiptSettlement"("id","orgId","entryId");
CREATE UNIQUE INDEX "Expense_treasury_scope_key" ON "Expense"("id","orgId");

CREATE TABLE "TreasuryReceiptCredit" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "currency" TEXT NOT NULL,
  "accountId" TEXT NOT NULL, "entryId" TEXT NOT NULL, "settlementId" TEXT NOT NULL,
  "netCents" INTEGER NOT NULL, "entryKey" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL, "reference" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryReceiptCredit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryReceiptCredit_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND "netCents" > 0 AND length(btrim("entryKey")) BETWEEN 1 AND 120 AND length(btrim("reference")) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX "TreasuryReceiptCredit_scope_key" ON "TreasuryReceiptCredit"("id","orgId","currency");
CREATE UNIQUE INDEX "TreasuryReceiptCredit_entry_key" ON "TreasuryReceiptCredit"("entryId","orgId","currency");
CREATE UNIQUE INDEX "TreasuryReceiptCredit_settlement_key" ON "TreasuryReceiptCredit"("settlementId","orgId","entryId");
CREATE UNIQUE INDEX "TreasuryReceiptCredit_replay_key" ON "TreasuryReceiptCredit"("orgId","entryKey");
CREATE INDEX "TreasuryReceiptCredit_orgId_accountId_currency_idx" ON "TreasuryReceiptCredit"("orgId","accountId","currency");
ALTER TABLE "TreasuryReceiptCredit" ADD CONSTRAINT "TreasuryReceiptCredit_account_fkey" FOREIGN KEY ("accountId","orgId","currency") REFERENCES "TreasuryAccount"("id","orgId","currency") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "TreasuryReceiptCredit" ADD CONSTRAINT "TreasuryReceiptCredit_entry_fkey" FOREIGN KEY ("entryId","orgId","currency") REFERENCES "FinancialReceiptEntry"("id","orgId","currency") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "TreasuryReceiptCredit" ADD CONSTRAINT "TreasuryReceiptCredit_settlement_fkey" FOREIGN KEY ("settlementId","orgId","entryId") REFERENCES "ReceiptSettlement"("id","orgId","entryId") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE TABLE "TreasuryReceiptCompensation" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "currency" TEXT NOT NULL,
  "creditId" TEXT NOT NULL, "entryKey" TEXT NOT NULL, "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL, "reason" TEXT NOT NULL, "reference" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryReceiptCompensation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryReceiptCompensation_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND length(btrim("reason")) BETWEEN 10 AND 200 AND length(btrim("reference")) BETWEEN 1 AND 200 AND length(btrim("entryKey")) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX "TreasuryReceiptCompensation_credit_key" ON "TreasuryReceiptCompensation"("creditId","orgId","currency");
CREATE UNIQUE INDEX "TreasuryReceiptCompensation_replay_key" ON "TreasuryReceiptCompensation"("orgId","entryKey");
CREATE INDEX "TreasuryReceiptCompensation_orgId_createdAt_idx" ON "TreasuryReceiptCompensation"("orgId","createdAt");
ALTER TABLE "TreasuryReceiptCompensation" ADD CONSTRAINT "TreasuryReceiptCompensation_credit_fkey" FOREIGN KEY ("creditId","orgId","currency") REFERENCES "TreasuryReceiptCredit"("id","orgId","currency") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE TABLE "TreasuryExpenseLink" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "currency" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL, "payableId" TEXT NOT NULL, "amountCents" INTEGER NOT NULL,
  "entryKey" TEXT NOT NULL, "requestHash" TEXT NOT NULL, "actorUserId" TEXT NOT NULL,
  "reference" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryExpenseLink_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryExpenseLink_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountCents" > 0 AND length(btrim("entryKey")) BETWEEN 1 AND 120 AND length(btrim("reference")) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX "TreasuryExpenseLink_expense_key" ON "TreasuryExpenseLink"("expenseId","orgId");
CREATE UNIQUE INDEX "TreasuryExpenseLink_payable_key" ON "TreasuryExpenseLink"("payableId","orgId","currency");
CREATE UNIQUE INDEX "TreasuryExpenseLink_replay_key" ON "TreasuryExpenseLink"("orgId","entryKey");
ALTER TABLE "TreasuryExpenseLink" ADD CONSTRAINT "TreasuryExpenseLink_expense_fkey" FOREIGN KEY ("expenseId","orgId") REFERENCES "Expense"("id","orgId") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "TreasuryExpenseLink" ADD CONSTRAINT "TreasuryExpenseLink_payable_fkey" FOREIGN KEY ("payableId","orgId","currency") REFERENCES "TreasuryPayable"("id","orgId","currency") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE TRIGGER "TreasuryReceiptCredit_no_update" BEFORE UPDATE ON "TreasuryReceiptCredit" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();
CREATE TRIGGER "TreasuryReceiptCompensation_no_update" BEFORE UPDATE ON "TreasuryReceiptCompensation" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();
CREATE TRIGGER "TreasuryExpenseLink_no_update" BEFORE UPDATE ON "TreasuryExpenseLink" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();

-- Financeiro V9 lote 3: additive treasury foundation. No historical balance backfill.
CREATE TYPE "TreasuryMovementKind" AS ENUM ('TRANSFER', 'PAYABLE_PAYMENT');

CREATE TABLE "TreasuryAccount" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "openingBalanceCents" INTEGER NOT NULL,
  "entryKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryAccount_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND "openingBalanceCents" >= 0 AND length(btrim("name")) > 0 AND length(btrim("entryKey")) > 0)
);
CREATE UNIQUE INDEX "TreasuryAccount_scope_key" ON "TreasuryAccount"("id", "orgId", "currency");
CREATE UNIQUE INDEX "TreasuryAccount_entry_key" ON "TreasuryAccount"("orgId", "entryKey");
CREATE INDEX "TreasuryAccount_orgId_currency_idx" ON "TreasuryAccount"("orgId", "currency");

CREATE TABLE "TreasuryPayable" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "dueDate" DATE NOT NULL,
  "batchKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "installmentNumber" INTEGER NOT NULL,
  "installmentCount" INTEGER NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryPayable_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryPayable_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountCents" > 0 AND "installmentCount" BETWEEN 1 AND 60 AND "installmentNumber" BETWEEN 1 AND "installmentCount" AND length(btrim("title")) > 0 AND length(btrim("batchKey")) > 0)
);
CREATE UNIQUE INDEX "TreasuryPayable_scope_key" ON "TreasuryPayable"("id", "orgId", "currency");
CREATE UNIQUE INDEX "TreasuryPayable_batch_key" ON "TreasuryPayable"("orgId", "batchKey", "installmentNumber");
CREATE INDEX "TreasuryPayable_orgId_currency_dueDate_idx" ON "TreasuryPayable"("orgId", "currency", "dueDate");

CREATE TABLE "TreasuryMovement" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "kind" "TreasuryMovementKind" NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "fromAccountId" TEXT NOT NULL,
  "toAccountId" TEXT,
  "payableId" TEXT,
  "entryKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryMovement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryMovement_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountCents" > 0 AND length(btrim("entryKey")) > 0 AND length(btrim("reference")) > 0 AND (
    ("kind" = 'TRANSFER' AND "toAccountId" IS NOT NULL AND "toAccountId" <> "fromAccountId" AND "payableId" IS NULL) OR
    ("kind" = 'PAYABLE_PAYMENT' AND "payableId" IS NOT NULL AND "toAccountId" IS NULL)
  ))
);
CREATE UNIQUE INDEX "TreasuryMovement_entry_key" ON "TreasuryMovement"("orgId", "entryKey");
CREATE INDEX "TreasuryMovement_orgId_fromAccountId_createdAt_idx" ON "TreasuryMovement"("orgId", "fromAccountId", "createdAt");
CREATE INDEX "TreasuryMovement_orgId_toAccountId_createdAt_idx" ON "TreasuryMovement"("orgId", "toAccountId", "createdAt");
CREATE INDEX "TreasuryMovement_orgId_payableId_idx" ON "TreasuryMovement"("orgId", "payableId");

ALTER TABLE "TreasuryAccount" ADD CONSTRAINT "TreasuryAccount_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TreasuryPayable" ADD CONSTRAINT "TreasuryPayable_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TreasuryMovement" ADD CONSTRAINT "TreasuryMovement_from_fkey" FOREIGN KEY ("fromAccountId", "orgId", "currency") REFERENCES "TreasuryAccount"("id", "orgId", "currency") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "TreasuryMovement" ADD CONSTRAINT "TreasuryMovement_to_fkey" FOREIGN KEY ("toAccountId", "orgId", "currency") REFERENCES "TreasuryAccount"("id", "orgId", "currency") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "TreasuryMovement" ADD CONSTRAINT "TreasuryMovement_payable_fkey" FOREIGN KEY ("payableId", "orgId", "currency") REFERENCES "TreasuryPayable"("id", "orgId", "currency") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Corrections need new compensating events, not rewriting history. Physical deletion
-- for retention/disposable test cleanup is not a public operation; a lifecycle policy
-- must be approved before activating these tables in tenant-facing workflows.
CREATE FUNCTION treasury_reject_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Treasury records cannot be updated' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "TreasuryAccount_no_update" BEFORE UPDATE ON "TreasuryAccount" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();
CREATE TRIGGER "TreasuryPayable_no_update" BEFORE UPDATE ON "TreasuryPayable" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();
CREATE TRIGGER "TreasuryMovement_no_update" BEFORE UPDATE ON "TreasuryMovement" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();

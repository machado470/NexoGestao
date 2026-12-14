-- V9: full compensating events without rewriting original movements.
CREATE UNIQUE INDEX "TreasuryMovement_scope_key" ON "TreasuryMovement"("id","orgId","currency");
CREATE TABLE "TreasuryReversal" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "movementId" TEXT NOT NULL,
  "entryKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TreasuryReversal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TreasuryReversal_valid" CHECK ("currency" ~ '^[A-Z]{3}$' AND length(btrim("reason")) BETWEEN 10 AND 200 AND length(btrim("reference")) BETWEEN 1 AND 200 AND length(btrim("entryKey")) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX "TreasuryReversal_movement_key" ON "TreasuryReversal"("movementId","orgId","currency");
CREATE UNIQUE INDEX "TreasuryReversal_entry_key" ON "TreasuryReversal"("orgId","entryKey");
CREATE INDEX "TreasuryReversal_orgId_createdAt_idx" ON "TreasuryReversal"("orgId","createdAt");
ALTER TABLE "TreasuryReversal" ADD CONSTRAINT "TreasuryReversal_movement_fkey" FOREIGN KEY ("movementId","orgId","currency") REFERENCES "TreasuryMovement"("id","orgId","currency") ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE TRIGGER "TreasuryReversal_no_update" BEFORE UPDATE ON "TreasuryReversal" FOR EACH ROW EXECUTE FUNCTION treasury_reject_update();

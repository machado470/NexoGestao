-- F2 · Lote 7.1: condição de pagamento da compra e vínculo da conta a pagar com o recebimento.
-- Colunas novas e opcionais; nenhuma linha existente é alterada (as tabelas da tesouraria rejeitam UPDATE).
CREATE TYPE "PurchasePaymentCondition" AS ENUM ('PREPAID', 'ON_RECEIPT');

ALTER TABLE "PurchaseOrder"
  ADD COLUMN "paymentCondition" "PurchasePaymentCondition",
  ADD COLUMN "installmentCount" INTEGER,
  ADD COLUMN "firstDueDays" INTEGER,
  ADD COLUMN "intervalDays" INTEGER,
  ADD CONSTRAINT "PurchaseOrder_payment_terms_valid" CHECK (
    ("paymentCondition" IS NULL AND "installmentCount" IS NULL AND "firstDueDays" IS NULL AND "intervalDays" IS NULL)
    OR ("paymentCondition" = 'PREPAID' AND "installmentCount" IS NULL AND "firstDueDays" IS NULL AND "intervalDays" IS NULL)
    OR ("paymentCondition" = 'ON_RECEIPT' AND "installmentCount" BETWEEN 1 AND 60 AND "firstDueDays" BETWEEN 0 AND 365
        AND (("installmentCount" = 1 AND "intervalDays" IS NULL) OR ("installmentCount" > 1 AND "intervalDays" BETWEEN 1 AND 180)))
  );

ALTER TABLE "TreasuryPayable" ADD COLUMN "purchaseReceiptId" TEXT;
CREATE INDEX "TreasuryPayable_orgId_purchaseReceiptId_idx" ON "TreasuryPayable"("orgId", "purchaseReceiptId");
ALTER TABLE "TreasuryPayable" ADD CONSTRAINT "TreasuryPayable_purchaseReceiptId_orgId_fkey"
  FOREIGN KEY ("purchaseReceiptId", "orgId") REFERENCES "PurchaseReceipt"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

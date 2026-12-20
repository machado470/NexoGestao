-- ADR 0005 fase 2 — rollback do razão de recebimentos SEM perda de dados (§29).
-- Pré-requisito: KPIs de todas as empresas na fonte LEGACY (tela "Razão e conciliação" ou POST /finance/ledger/kpi-source).
-- Efeito: novos documentos deixam de gerar entradas; documentos voltam a aceitar alterações; entradas, liquidações e
-- configurações existentes permanecem como histórico somente leitura. NÃO apague FinancialReceiptEntry/ReceiptSettlement.
BEGIN;
UPDATE "FinancialLedgerSetting" SET "kpiSource" = 'LEGACY', "switchedAt" = CURRENT_TIMESTAMP WHERE "kpiSource" = 'LEDGER';
DROP TRIGGER IF EXISTS "Payment_ledger_record" ON "Payment";
DROP TRIGGER IF EXISTS "PaymentRefund_ledger_record" ON "PaymentRefund";
DROP TRIGGER IF EXISTS "PosPayment_ledger_record" ON "PosPayment";
DROP TRIGGER IF EXISTS "PosRefund_ledger_record" ON "PosRefund";
DROP TRIGGER IF EXISTS "Payment_ledger_fields_guard" ON "Payment";
DROP TRIGGER IF EXISTS "PaymentRefund_ledger_fields_guard" ON "PaymentRefund";
COMMIT;

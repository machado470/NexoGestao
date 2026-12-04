-- ADR 0005 fase 2 — reativação do razão após um rollback (§29). Idempotente.
-- Recria os triggers (as funções da migração 20261213090000 continuam no banco) e completa as entradas dos documentos
-- registrados durante o rollback com o backfill verificado. Depois, conciliar antes de voltar os KPIs para o razão.
BEGIN;
DROP TRIGGER IF EXISTS "Payment_ledger_record" ON "Payment";
DROP TRIGGER IF EXISTS "PaymentRefund_ledger_record" ON "PaymentRefund";
DROP TRIGGER IF EXISTS "PosPayment_ledger_record" ON "PosPayment";
DROP TRIGGER IF EXISTS "PosRefund_ledger_record" ON "PosRefund";
DROP TRIGGER IF EXISTS "Payment_ledger_fields_guard" ON "Payment";
DROP TRIGGER IF EXISTS "PaymentRefund_ledger_fields_guard" ON "PaymentRefund";
CREATE TRIGGER "Payment_ledger_fields_guard" BEFORE UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "payment_ledger_fields_guard"();
CREATE TRIGGER "PaymentRefund_ledger_fields_guard" BEFORE UPDATE ON "PaymentRefund" FOR EACH ROW EXECUTE FUNCTION "payment_refund_ledger_fields_guard"();
CREATE TRIGGER "Payment_ledger_record" AFTER INSERT ON "Payment" FOR EACH ROW EXECUTE FUNCTION "ledger_record_payment"();
CREATE TRIGGER "PaymentRefund_ledger_record" AFTER INSERT OR UPDATE OF "reversedAt" ON "PaymentRefund" FOR EACH ROW EXECUTE FUNCTION "ledger_record_payment_refund"();
CREATE TRIGGER "PosPayment_ledger_record" AFTER INSERT ON "PosPayment" FOR EACH ROW EXECUTE FUNCTION "ledger_record_pos_payment"();
CREATE TRIGGER "PosRefund_ledger_record" AFTER INSERT OR UPDATE OF status ON "PosRefund" FOR EACH ROW EXECUTE FUNCTION "ledger_record_pos_refund"();
SELECT "nexo_ledger_backfill"(NULL) AS entradas_completadas;
COMMIT;

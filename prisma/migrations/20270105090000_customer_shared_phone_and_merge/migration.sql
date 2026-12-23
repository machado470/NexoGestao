-- F2 · Lote 10 (complemento): telefone compartilhado com confirmação e unificação de clientes.
-- 1) O telefone deixa de ser único por empresa (família, empresa e sócios podem dividir o número).
--    O índice único vira um índice comum equivalente: a busca do WhatsApp por telefone continua indexada.
DROP INDEX "Customer_orgId_phone_key";
CREATE INDEX "Customer_orgId_phone_idx" ON "Customer"("orgId", "phone");

-- 2) Cadastro unificado: aponta para o cliente principal da mesma empresa e não pode ser reativado.
ALTER TABLE "Customer" ADD COLUMN "mergedIntoId" TEXT, ADD COLUMN "mergedAt" TIMESTAMP(3);
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_mergedIntoId_orgId_fkey"
  FOREIGN KEY ("mergedIntoId", "orgId") REFERENCES "Customer"("id", "orgId") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_merge_state_valid" CHECK (
  ("mergedIntoId" IS NULL AND "mergedAt" IS NULL)
  OR ("mergedIntoId" IS NOT NULL AND "mergedIntoId" <> "id" AND "mergedAt" IS NOT NULL AND "active" = false)
);

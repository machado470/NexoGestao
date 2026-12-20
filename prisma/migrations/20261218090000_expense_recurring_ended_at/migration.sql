-- §35: encerramento de despesa recorrente sem apagar o histórico. Aditiva e sem backfill: despesas recorrentes já
-- arquivadas antes desta migração continuam fora de todos os meses (comportamento anterior) até decisão do proprietário.
ALTER TABLE "Expense" ADD COLUMN "endedAt" TIMESTAMPTZ(6);

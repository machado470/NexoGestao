-- Lote 6 — auditoria de pagamentos manuais digitados em centavos. SOMENTE LEITURA.
-- Executar por pessoa autorizada: psql "$URL_SOMENTE_LEITURA" -f scripts/audits/manual-payments-consistency.sql
-- Não retorna nome, telefone, e-mail nem observação: só identificadores internos, datas e valores.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

\echo '1. Totais por origem (externalRef vazio = registro manual)'
SELECT (p."externalRef" IS NULL) AS manual, c.currency, count(*) AS pagamentos, sum(p."amountCents") AS total_centavos,
       min(p."createdAt") AS primeiro, max(p."createdAt") AS ultimo
FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
GROUP BY 1, 2 ORDER BY 1, 2;

\echo '2. Pagamento diferente da cobrança (esperado: nenhuma linha). razao 100 = reais digitados como centavos'
SELECT p.id AS pagamento, p."orgId" AS empresa, p."chargeId" AS cobranca, p."createdAt", p.method,
       p."amountCents" AS pago_centavos, c."amountCents" AS cobranca_centavos,
       round(c."amountCents"::numeric / nullif(p."amountCents", 0), 2) AS razao, c.status
FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
WHERE p."amountCents" <> c."amountCents" ORDER BY p."createdAt";

\echo '3. Cobrança paga sem pagamento, com mais de um, ou com soma diferente (esperado: nenhuma linha)'
SELECT c.id AS cobranca, c."orgId" AS empresa, c."amountCents" AS cobranca_centavos, count(p.id) AS pagamentos, coalesce(sum(p."amountCents"), 0) AS soma_centavos
FROM "Charge" c LEFT JOIN "Payment" p ON p."chargeId" = c.id AND p."orgId" = c."orgId"
WHERE c.status = 'PAID' GROUP BY c.id HAVING count(p.id) <> 1 OR coalesce(sum(p."amountCents"), 0) <> c."amountCents";

\echo '4. Razão diferente do pagamento (esperado: nenhuma linha)'
SELECT p.id AS pagamento, p."orgId" AS empresa, p."amountCents" AS pago_centavos, e."amountCents" AS razao_centavos
FROM "Payment" p LEFT JOIN "FinancialReceiptEntry" e
  ON e."orgId" = p."orgId" AND e."sourceType" = 'CHARGE_PAYMENT' AND e."sourceId" = p.id
WHERE e.id IS NULL OR e."amountCents" <> p."amountCents";

\echo '5. Cobrança cem vezes menor que a O.S. (valor digitado errado na origem; conferir caso a caso)'
SELECT c.id AS cobranca, c."orgId" AS empresa, c."createdAt", c."amountCents" AS cobranca_centavos, s."amountCents" AS ordem_centavos, c.status
FROM "Charge" c JOIN "ServiceOrder" s ON s.id = c."serviceOrderId" AND s."orgId" = c."orgId"
WHERE c."amountCents"::bigint * 100 = s."amountCents";
ROLLBACK;

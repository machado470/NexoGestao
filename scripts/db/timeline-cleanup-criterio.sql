-- Fonte única do critério: relatório, manifesto, limpeza, conferência e volta leem este arquivo.
-- p.de, p.ate e p.motivo vêm da consulta de fora, que percorre UMA HORA por vez: ordenar a tabela
-- inteira gravava 1,6 GB de temporários no mesmo volume do banco. A primeira de cada grupo (posicao 1) fica.
SELECT e.id, e."orgId", e.metadata->>'actionId' AS categoria, pg_column_size(e.*) AS bytes,
       hashtextextended(e::text, 0)::numeric AS conteudo,
       row_number() OVER (
         PARTITION BY e."orgId", e."customerId", e.description, md5((e.metadata - 'correlationId' - 'timestamp')::text)
         ORDER BY e."createdAt", e.id COLLATE "C"
       ) AS posicao
FROM "TimelineEvent" e
WHERE e.action = 'EXECUTION_EVENT'
  AND e.metadata->>'eventType' = 'EXECUTION_BLOCKED'
  AND e.metadata->>'status' = 'blocked'
  AND e.metadata->>'reasonCode' = p.motivo
  AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
  AND e."appointmentId" IS NULL AND e."chargeId" IS NULL
  AND e."createdAt" >= p.de AND e."createdAt" < p.ate

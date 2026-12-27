-- Relatório da limpeza. Somente leitura: o próprio PostgreSQL recusa qualquer gravação.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10min';
\echo 'Banco, horário e tamanho'
SELECT current_database() AS banco, date_trunc('second', now()) AS agora,
       pg_size_pretty(pg_database_size(current_database())) AS banco_total,
       pg_size_pretty(pg_table_size('"TimelineEvent"')) AS linhas_timeline,
       pg_size_pretty(pg_indexes_size('"TimelineEvent"')) AS indices_timeline;

\echo 'Tudo o que existe na Timeline, por tipo (só o motivo escolhido pode ser apagado)'
SELECT action AS acao, metadata->>'eventType' AS evento, metadata->>'status' AS situacao, metadata->>'reasonCode' AS motivo,
       count(*) AS linhas, min("createdAt") AS primeira, max("createdAt") AS ultima
FROM "TimelineEvent" GROUP BY 1, 2, 3, 4 ORDER BY linhas DESC LIMIT 60;

-- O critério desta consulta e o de timeline-cleanup-execute.sql precisam ser iguais; o teste compara os dois.
\echo 'Resultado da limpeza'
WITH alvo AS (
  SELECT e.id, e."orgId", e."createdAt", pg_column_size(e.*) AS bytes,
  -- criterio:inicio
  row_number() OVER (
    PARTITION BY date_trunc('hour', e."createdAt"), e."orgId", e."customerId", e.description,
                 md5((e.metadata - 'correlationId' - 'timestamp')::text)
    ORDER BY e."createdAt", e.id
  ) AS posicao
  FROM "TimelineEvent" e
  WHERE e.action = 'EXECUTION_EVENT'
    AND e.metadata->>'eventType' = 'EXECUTION_BLOCKED'
    AND e.metadata->>'status' = 'blocked'
    AND e.metadata->>'reasonCode' = :'reason'
    AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
    AND e."appointmentId" IS NULL AND e."chargeId" IS NULL
  -- criterio:fim
    AND e."createdAt" < date_trunc('hour', (now() AT TIME ZONE 'UTC') - make_interval(hours => :hours))
)
SELECT (SELECT count(*) FROM "TimelineEvent") AS linhas_hoje,
       count(*) FILTER (WHERE posicao > 1) AS a_apagar,
       (SELECT count(*) FROM "TimelineEvent") - count(*) FILTER (WHERE posicao > 1) AS ficam,
       count(*) FILTER (WHERE posicao = 1) AS bloqueios_que_ficam_como_historico,
       count(DISTINCT "orgId") AS empresas,
       pg_size_pretty(coalesce(sum(bytes) FILTER (WHERE posicao > 1), 0)) AS dados_repetidos,
       count(DISTINCT date_trunc('hour', "createdAt")) AS lotes
FROM alvo;

\echo 'Autorização: a limpeza só aceita este corte e este total, sem margem'
SELECT 'corte=' || to_char(date_trunc('hour', (now() AT TIME ZONE 'UTC') - make_interval(hours => :hours)), 'YYYY-MM-DD"T"HH24:MI:SS') AS autorizar;

\echo 'Ritmo dos últimos 10 minutos (mais de 3 por ação = a correção ainda não está publicada)'
SELECT count(*) AS eventos, coalesce(max(n), 0) AS maior_repeticao FROM (
  SELECT count(*) AS n FROM "TimelineEvent"
  WHERE action = 'EXECUTION_EVENT' AND metadata->>'status' = 'blocked'
    AND "createdAt" >= (now() AT TIME ZONE 'UTC') - interval '10 minutes'
  GROUP BY "orgId", metadata->>'actionId', metadata->>'entityId', metadata->>'reasonCode') g;
ROLLBACK;

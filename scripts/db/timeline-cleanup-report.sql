-- Relatório da limpeza. Somente leitura: o próprio PostgreSQL recusa qualquer gravação.
\ir timeline-cleanup-sessao.sql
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

SET LOCAL enable_seqscan = off;
\echo 'Elegíveis por empresa (só o identificador), categoria e mês'
WITH horas AS (
  SELECT de, least(de + interval '1 hour', :'cutoff'::timestamp) AS ate, :'reason'::text AS motivo
  FROM generate_series((SELECT date_trunc('hour', min("createdAt")) FROM "TimelineEvent" WHERE action = 'EXECUTION_EVENT'),
                       :'cutoff'::timestamp - interval '1 hour', interval '1 hour') de)
SELECT c."orgId" AS empresa, c.categoria, to_char(p.de, 'YYYY-MM') AS mes,
       count(*) FILTER (WHERE posicao > 1) AS apagar, count(*) FILTER (WHERE posicao = 1) AS ficam_como_historico,
       pg_size_pretty(coalesce(sum(bytes) FILTER (WHERE posicao > 1), 0)) AS dados_repetidos,
       min(p.de) AS primeira_hora, max(p.de) AS ultima_hora
FROM horas p CROSS JOIN LATERAL (:criterio) c GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

\echo 'Resultado da limpeza'
WITH horas AS (
  SELECT de, least(de + interval '1 hour', :'cutoff'::timestamp) AS ate, :'reason'::text AS motivo
  FROM generate_series((SELECT date_trunc('hour', min("createdAt")) FROM "TimelineEvent" WHERE action = 'EXECUTION_EVENT'),
                       :'cutoff'::timestamp - interval '1 hour', interval '1 hour') de
), total AS (SELECT count(*) AS linhas FROM "TimelineEvent")
SELECT max(linhas) AS linhas_hoje, count(*) FILTER (WHERE posicao > 1) AS a_apagar,
       max(linhas) - count(*) FILTER (WHERE posicao > 1) AS ficam,
       count(*) FILTER (WHERE posicao = 1) AS bloqueios_que_ficam_como_historico,
       count(DISTINCT c."orgId") AS empresas,
       pg_size_pretty(coalesce(sum(bytes) FILTER (WHERE posicao > 1), 0)) AS dados_repetidos,
       count(DISTINCT p.de) AS lotes
FROM total LEFT JOIN (horas p CROSS JOIN LATERAL (:criterio) c) ON true;

\echo 'Autorização: a limpeza só aceita este corte e este total, sem margem'
SELECT 'corte=' || :'cutoff' AS autorizar;

\echo 'Ritmo dos últimos 10 minutos (mais de 3 por ação = a correção ainda não está publicada)'
SELECT count(*) AS eventos, coalesce(max(n), 0) AS maior_repeticao FROM (
  SELECT count(*) AS n FROM "TimelineEvent"
  WHERE action = 'EXECUTION_EVENT' AND metadata->>'status' = 'blocked'
    AND "createdAt" >= (now() AT TIME ZONE 'UTC') - interval '10 minutes'
  GROUP BY "orgId", metadata->>'actionId', metadata->>'entityId', metadata->>'reasonCode') g;
ROLLBACK;

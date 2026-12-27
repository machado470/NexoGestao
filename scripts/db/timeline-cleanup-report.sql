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
-- Primeiro uma linha por hora e empresa, depois o total. Contar valores distintos direto sobre as linhas
-- ordenaria todas elas em disco: count(DISTINCT) ignora enable_sort.
WITH horas AS (
  SELECT de, least(de + interval '1 hour', :'cutoff'::timestamp) AS ate, :'reason'::text AS motivo
  FROM generate_series((SELECT date_trunc('hour', min("createdAt")) FROM "TimelineEvent" WHERE action = 'EXECUTION_EVENT'),
                       :'cutoff'::timestamp - interval '1 hour', interval '1 hour') de
), grupos AS MATERIALIZED (
  SELECT p.de, c."orgId", count(*) FILTER (WHERE posicao > 1) AS apagar, count(*) FILTER (WHERE posicao = 1) AS ficam,
         coalesce(sum(bytes) FILTER (WHERE posicao > 1), 0) AS bytes
  FROM horas p CROSS JOIN LATERAL (:criterio) c GROUP BY 1, 2
), total AS (SELECT count(*) AS linhas FROM "TimelineEvent"),
soma AS (SELECT coalesce(sum(apagar), 0) AS apagar, coalesce(sum(ficam), 0) AS ficam, coalesce(sum(bytes), 0) AS bytes FROM grupos)
SELECT linhas AS linhas_hoje, apagar AS a_apagar, linhas - apagar AS ficam, ficam AS bloqueios_que_ficam_como_historico,
       (SELECT count(*) FROM (SELECT FROM grupos GROUP BY "orgId") e) AS empresas,
       pg_size_pretty(bytes) AS dados_repetidos,
       (SELECT count(*) FROM (SELECT FROM grupos GROUP BY de) h) AS lotes
FROM total, soma;

\echo 'Autorização: a limpeza só aceita este corte e este total, sem margem'
SELECT 'corte=' || :'cutoff' AS autorizar;

\echo 'Ritmo dos últimos 10 minutos (mais de 3 por ação = a correção ainda não está publicada)'
SELECT count(*) AS eventos, coalesce(max(n), 0) AS maior_repeticao FROM (
  SELECT count(*) AS n FROM "TimelineEvent"
  WHERE action = 'EXECUTION_EVENT' AND metadata->>'status' = 'blocked'
    AND "createdAt" >= (now() AT TIME ZONE 'UTC') - interval '10 minutes'
  GROUP BY "orgId", metadata->>'actionId', metadata->>'entityId', metadata->>'reasonCode') g;
ROLLBACK;

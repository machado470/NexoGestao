-- Conferência em qualquer momento: antes, no meio, depois da limpeza ou depois da volta.
-- Só cria tabelas temporárias da própria sessão; nada do sistema é gravado.
\ir timeline-cleanup-sessao.sql
\ir timeline-cleanup-estado.sql
\echo 'Situação por empresa (só o identificador)'
SELECT "orgId" AS empresa, sum(autorizado) AS autorizadas, sum(autorizado) - sum(restante) AS ja_apagadas, sum(restante) AS restantes,
       count(*) FILTER (WHERE situacao = 'intacta') AS horas_intactas, count(*) FILTER (WHERE situacao = 'limpa') AS horas_limpas,
       count(*) FILTER (WHERE situacao = 'divergente') AS horas_divergentes
FROM estado GROUP BY 1 ORDER BY 1;
SELECT 'CONFERÊNCIA: autorizadas=' || coalesce(sum(autorizado), 0) || ' restantes=' || coalesce(sum(restante), 0)
       || ' divergentes=' || count(*) FILTER (WHERE situacao = 'divergente') AS resumo FROM estado \gset
\echo :resumo
SELECT pg_size_pretty(pg_database_size(current_database())) AS banco, pg_size_pretty(pg_total_relation_size('"TimelineEvent"')) AS timeline;

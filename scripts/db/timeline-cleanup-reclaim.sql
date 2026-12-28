-- Devolve o espaço ao disco. VACUUM FULL reescreve a tabela e trava leitura e gravação nela.
-- Só é seguro DEPOIS da limpeza, quando sobra pouco para copiar; por isso o limite abaixo.
\ir timeline-cleanup-sessao.sql
SELECT set_config('cleanup.confirm', :'confirm', false) \g /dev/null
\echo 'Autorização:' :who
\ir timeline-cleanup-schema.sql
DO $$
DECLARE live bigint; needed bigint;
BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  -- A mesma trava da limpeza, até o fim desta sessão: as duas nunca rodam juntas.
  IF NOT pg_try_advisory_lock(hashtextextended('nexo:timeline-cleanup', 0)) THEN
    RAISE EXCEPTION 'RECUSADO: a limpeza ainda está em andamento';
  END IF;
  SELECT count(*), coalesce(sum(pg_column_size(e.*)), 0) INTO live, needed FROM "TimelineEvent" e;
  IF live > 200000 OR needed > 200 * 1024 * 1024 THEN
    RAISE EXCEPTION 'RECUSADO: ainda há % linhas (%); reescrever agora travaria a tabela por tempo demais. Rode a limpeza antes', live, pg_size_pretty(needed);
  END IF;
  RAISE NOTICE '% linhas vivas, % de dados a copiar', live, pg_size_pretty(needed);
END $$;
SELECT pg_size_pretty(pg_total_relation_size('"TimelineEvent"')) AS timeline_antes, pg_size_pretty(pg_database_size(current_database())) AS banco_antes;
-- Conteúdo de tudo o que já existia um minuto antes; o que a API gravar durante a operação fica de fora.
SELECT (now() AT TIME ZONE 'UTC') - interval '1 minute' AS ate \gset
SELECT count(*) AS linhas_antes, coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) AS conteudo_antes
FROM "TimelineEvent" t WHERE t."createdAt" < :'ate' \gset
-- Sem a trava em 5 s, desiste e não deixa fila de requisições esperando; basta repetir.
SET lock_timeout = '5s';
SET statement_timeout = '60s';
\timing on
VACUUM (FULL, ANALYZE) "TimelineEvent";
\timing off
SELECT pg_size_pretty(pg_total_relation_size('"TimelineEvent"')) AS timeline_depois, pg_size_pretty(pg_database_size(current_database())) AS banco_depois;
SELECT count(*) AS linhas_depois, coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) AS conteudo_depois
FROM "TimelineEvent" t WHERE t."createdAt" < :'ate' \gset
SELECT :linhas_antes = :linhas_depois AND :conteudo_antes = :conteudo_depois AS igual \gset
\if :igual
  \echo 'RESULTADO: espaço devolvido;' :linhas_depois 'linhas com o mesmo conteúdo'
\else
  \echo 'CONFERÊNCIA FALHOU: linhas' :linhas_antes '->' :linhas_depois '. Pare e avalie o backup'
  DO $$ BEGIN RAISE EXCEPTION 'CONFERÊNCIA FALHOU na recuperação de espaço'; END $$;
\endif

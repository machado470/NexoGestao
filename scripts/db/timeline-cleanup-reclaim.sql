-- Devolve o espaço ao disco. VACUUM FULL reescreve a tabela e trava leitura e gravação nela.
-- Só é seguro DEPOIS da limpeza, quando sobra pouco para copiar; por isso o limite abaixo.
SELECT set_config('cleanup.confirm', :'confirm', false) \g /dev/null
\echo 'Autorização:' :who
DO $$
DECLARE live bigint; needed bigint;
BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  SELECT count(*), coalesce(sum(pg_column_size(e.*)), 0) INTO live, needed FROM "TimelineEvent" e;
  IF live > 200000 OR needed > 200 * 1024 * 1024 THEN
    RAISE EXCEPTION 'RECUSADO: ainda há % linhas (%); reescrever agora travaria a tabela por tempo demais. Rode a limpeza antes', live, pg_size_pretty(needed);
  END IF;
  RAISE NOTICE '% linhas vivas, % de dados a copiar', live, pg_size_pretty(needed);
END $$;
SELECT pg_size_pretty(pg_total_relation_size('"TimelineEvent"')) AS timeline_antes, pg_size_pretty(pg_database_size(current_database())) AS banco_antes;
-- Sem a trava em 5 s, desiste e não deixa fila de requisições esperando; basta repetir.
SET lock_timeout = '5s';
SET statement_timeout = '60s';
\timing on
VACUUM (FULL, ANALYZE) "TimelineEvent";
\timing off
SELECT pg_size_pretty(pg_total_relation_size('"TimelineEvent"')) AS timeline_depois, pg_size_pretty(pg_database_size(current_database())) AS banco_depois;

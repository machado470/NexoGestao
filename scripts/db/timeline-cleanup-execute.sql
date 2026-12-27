-- Chamado por timeline-cleanup.sh --execute, que confere backup, banco e autorização antes.
-- Uma hora de eventos por transação. Parou no meio? Rode de novo com o mesmo manifesto: as horas já limpas são
-- reconhecidas pelo conteúdo e puladas. Nenhum controle fica gravado no banco.
\ir timeline-cleanup-sessao.sql
SELECT set_config('cleanup.hours', :'hours', false), set_config('cleanup.reason', :'reason', false),
       set_config('cleanup.max_rows', :'max_rows', false), set_config('cleanup.max_minutes', :'max_minutes', false),
       set_config('cleanup.pause_ms', :'pause_ms', false), set_config('cleanup.confirm', :'confirm', false),
       set_config('cleanup.expected', :'expected', false), set_config('cleanup.cutoff', :'cutoff', false),
       set_config('cleanup.max_growth', :'max_growth', false), set_config('cleanup.criterio', :'criterio', false) \g /dev/null
\echo 'Autorização:' :who '| backup' :sha 'de' :backup_at
DO $$
DECLARE
  cutoff timestamp := current_setting('cleanup.cutoff')::timestamp; busiest bigint;
BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  IF cutoff <> date_trunc('hour', cutoff) OR cutoff > (now() AT TIME ZONE 'UTC') - make_interval(hours => current_setting('cleanup.hours')::int) THEN
    RAISE EXCEPTION 'RECUSADO: o corte % não é o de um relatório com esta idade mínima', cutoff;
  END IF;
  IF NOT pg_try_advisory_lock(hashtextextended('nexo:timeline-cleanup', 0)) THEN
    RAISE EXCEPTION 'RECUSADO: outra limpeza está em andamento';
  END IF;
  -- Com o executor antigo no ar, limpar é enxugar gelo: as linhas voltam a 43 mil por dia.
  SELECT coalesce(max(n), 0) INTO busiest FROM (
    SELECT count(*) AS n FROM "TimelineEvent"
    WHERE action = 'EXECUTION_EVENT' AND metadata->>'status' = 'blocked'
      AND "createdAt" >= (now() AT TIME ZONE 'UTC') - interval '10 minutes'
    GROUP BY "orgId", metadata->>'actionId', metadata->>'entityId', metadata->>'reasonCode') g;
  IF busiest > 3 THEN
    RAISE EXCEPTION 'RECUSADO: o banco ainda recebe bloqueios repetidos (% em 10 min). Publique a correção ou pare o executor antes', busiest;
  END IF;
END $$;
\ir timeline-cleanup-schema.sql
\ir timeline-cleanup-estado.sql
DO $$
DECLARE
  cutoff timestamp := current_setting('cleanup.cutoff')::timestamp;
  reason text := current_setting('cleanup.reason');
  expected bigint := current_setting('cleanup.expected')::bigint;
  max_rows bigint := current_setting('cleanup.max_rows')::bigint;
  max_growth bigint := current_setting('cleanup.max_growth')::bigint * 1000000;
  deadline timestamptz := clock_timestamp() + make_interval(mins => current_setting('cleanup.max_minutes')::int);
  pause double precision := current_setting('cleanup.pause_ms')::double precision / 1000;
  comando text := format('WITH p AS (SELECT $1::timestamp AS de, $2::timestamp AS ate, $3::text AS motivo),
    alvo AS (SELECT c.id FROM p CROSS JOIN LATERAL (%s) c WHERE c.posicao > 1),
    saiu AS (DELETE FROM "TimelineEvent" t USING alvo WHERE t.id = alvo.id RETURNING hashtextextended(t::text, 0)::numeric AS h)
    SELECT count(*), coalesce(sum(h), 0) FROM saiu', current_setting('cleanup.criterio'));
  authorized bigint; pending bigint; divergent bigint; batch record; stop_reason text;
  protected_before bigint; protected_hash numeric; protected_after bigint; protected_hash_after numeric;
  wal_mark pg_lsn; can_checkpoint boolean := pg_has_role(current_user, 'pg_checkpoint', 'USAGE');
  can_measure boolean := pg_has_role(current_user, 'pg_monitor', 'USAGE');
  size_start bigint := 0; size_now bigint := 0; size_peak bigint := 0;
  deleted bigint; deleted_hash numeric; total bigint := 0; batches int := 0;
BEGIN
  SELECT coalesce(sum(autorizado), 0), coalesce(sum(restante), 0), count(*) FILTER (WHERE situacao = 'divergente')
    INTO authorized, pending, divergent FROM estado;
  IF divergent > 0 THEN
    RAISE EXCEPTION 'RECUSADO: % horas não são iguais às do backup provado. Nada foi apagado agora; faça outro backup', divergent;
  END IF;
  -- Autorizado é exatamente o conjunto do manifesto. Uma linha a mais, a menos ou diferente já é outro conjunto.
  IF authorized <> expected THEN
    RAISE EXCEPTION 'RECUSADO: o manifesto tem % linhas e o autorizado foi %', authorized, expected;
  END IF;
  -- Tudo o que NÃO pode mudar, por quantidade e conteúdo (id e todas as colunas): de novo no fim.
  SELECT count(*), coalesce(sum(hashtextextended(e::text, 0)::numeric), 0) INTO protected_before, protected_hash FROM "TimelineEvent" e
  WHERE e."createdAt" < cutoff AND NOT (
    e.action = 'EXECUTION_EVENT' AND coalesce(e.metadata->>'eventType' = 'EXECUTION_BLOCKED', false)
    AND coalesce(e.metadata->>'status' = 'blocked', false) AND coalesce(e.metadata->>'reasonCode' = reason, false)
    AND e."personId" IS NULL AND e."serviceOrderId" IS NULL AND e."appointmentId" IS NULL AND e."chargeId" IS NULL);
  RAISE NOTICE 'Início: % autorizadas, % já apagadas antes, % a apagar agora, % outras linhas protegidas', authorized, authorized - pending, pending, protected_before;
  IF NOT can_measure THEN RAISE NOTICE 'Sem permissão para medir o log de transações: acompanhe o volume no painel'; END IF;
  COMMIT;
  wal_mark := pg_current_wal_lsn();
  IF can_measure THEN
    SELECT (SELECT sum(pg_database_size(oid)) FROM pg_database) + (SELECT coalesce(sum(size), 0) FROM pg_ls_waldir()) INTO size_start;
    size_peak := size_start;
  END IF;

  PERFORM set_config('enable_seqscan', 'off', false);
  FOR batch IN SELECT hora, sum(restante)::bigint AS linhas, sum(autorizado_hash) AS conteudo FROM estado
               WHERE situacao = 'intacta' AND restante > 0 GROUP BY hora ORDER BY hora LOOP
    IF clock_timestamp() > deadline THEN stop_reason := 'limite de tempo'; EXIT; END IF;
    IF total + batch.linhas > max_rows THEN stop_reason := 'limite de linhas'; EXIT; END IF;
    IF can_measure THEN
      SELECT (SELECT sum(pg_database_size(oid)) FROM pg_database) + (SELECT coalesce(sum(size), 0) FROM pg_ls_waldir()) INTO size_now;
      size_peak := greatest(size_peak, size_now);
      IF size_now - size_start > max_growth THEN stop_reason := 'o disco cresceu além do limite'; EXIT; END IF;
    END IF;
    EXECUTE comando INTO deleted, deleted_hash USING batch.hora, least(batch.hora + interval '1 hour', cutoff), reason;
    -- A conferência é da mesma transação: se não for idêntico ao backup, esta hora volta inteira.
    IF deleted <> batch.linhas OR deleted_hash <> batch.conteudo THEN
      RAISE EXCEPTION 'PAROU: a hora % mudou durante a limpeza e foi desfeita. Apagadas nesta execução: %', batch.hora, total;
    END IF;
    COMMIT;
    total := total + deleted; batches := batches + 1;
    -- Um checkpoint a cada 128 MB deixa o PostgreSQL reaproveitar o log de transações.
    IF can_checkpoint AND pg_wal_lsn_diff(pg_current_wal_lsn(), wal_mark) > 128 * 1024 * 1024 THEN
      EXECUTE 'CHECKPOINT'; wal_mark := pg_current_wal_lsn();
    END IF;
    IF batches % 100 = 0 THEN RAISE NOTICE '% lotes, % linhas apagadas, até %', batches, total, batch.hora; END IF;
    PERFORM pg_sleep(pause);
  END LOOP;
  PERFORM set_config('enable_seqscan', 'on', false);

  SELECT count(*), coalesce(sum(hashtextextended(e::text, 0)::numeric), 0) INTO protected_after, protected_hash_after FROM "TimelineEvent" e
  WHERE e."createdAt" < cutoff AND NOT (
    e.action = 'EXECUTION_EVENT' AND coalesce(e.metadata->>'eventType' = 'EXECUTION_BLOCKED', false)
    AND coalesce(e.metadata->>'status' = 'blocked', false) AND coalesce(e.metadata->>'reasonCode' = reason, false)
    AND e."personId" IS NULL AND e."serviceOrderId" IS NULL AND e."appointmentId" IS NULL AND e."chargeId" IS NULL);
  IF (protected_after, protected_hash_after) IS DISTINCT FROM (protected_before, protected_hash) THEN
    RAISE EXCEPTION 'CONFERÊNCIA FALHOU: linhas protegidas % -> %, mesmo conteúdo: %. Pare. Se só o conteúdo mudou, veja antes se alguém unificou clientes durante a limpeza',
      protected_before, protected_after, protected_hash_after = protected_hash;
  END IF;
  IF can_measure THEN RAISE NOTICE 'Crescimento máximo do disco: % MB', greatest(0, size_peak - size_start) / 1000000; END IF;
  IF stop_reason IS NOT NULL THEN
    RAISE EXCEPTION 'INTERROMPIDA (%): % linhas apagadas agora, faltam %. Protegidas intactas. Rode de novo para retomar', stop_reason, total, pending - total;
  END IF;
  IF total <> pending THEN RAISE EXCEPTION 'CONFERÊNCIA FALHOU: apagadas % linhas, previstas %. Pare e investigue', total, pending; END IF;
  RAISE NOTICE 'RESULTADO: terminou; % linhas apagadas agora em % lotes, % no total autorizado; % outras linhas intactas, com o mesmo conteúdo', total, batches, authorized, protected_after;
END $$;
-- Prova final, refeita do zero: nada autorizado restou e o histórico que fica é idêntico ao do backup.
DROP TABLE manifesto, estado;
\ir timeline-cleanup-estado.sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM estado WHERE restante > 0 OR situacao = 'divergente') THEN
    RAISE EXCEPTION 'CONFERÊNCIA FALHOU: o banco não ficou como o manifesto prevê. Pare e investigue';
  END IF;
  RAISE NOTICE 'CONFERIDO: 0 restantes; histórico igual ao do backup em % grupos', (SELECT count(*) FROM estado);
END $$;

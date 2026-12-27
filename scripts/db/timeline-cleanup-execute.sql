-- Chamado por timeline-cleanup.sh --execute, que confere backup, banco e autorização antes.
SET lock_timeout = '2s';
SET idle_in_transaction_session_timeout = '60s';
-- Sem isto, fechar o terminal ou o túnel não para nada: o servidor seguiria apagando sozinho até o fim.
SET client_connection_check_interval = '2s';
-- Apagar e depois reler a tabela grava imagens de página no log de transações, que divide o volume com o
-- banco. Comprimidas só nesta sessão, ocupam uma fração. Sem permissão, segue sem comprimir.
DO $$ BEGIN
  PERFORM set_config('wal_compression', 'lz4', false);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Log de transações sem compressão (%): confira a folga do volume', SQLERRM;
END $$;
SELECT set_config('cleanup.hours', :'hours', false), set_config('cleanup.reason', :'reason', false),
       set_config('cleanup.max_rows', :'max_rows', false), set_config('cleanup.max_minutes', :'max_minutes', false),
       set_config('cleanup.pause_ms', :'pause_ms', false), set_config('cleanup.confirm', :'confirm', false),
       set_config('cleanup.expected', :'expected', false), set_config('cleanup.cutoff', :'cutoff', false) \g /dev/null
\echo 'Autorização:' :who '| backup' :sha 'de' :backup_at
DO $$
DECLARE
  -- O corte é o do relatório, fixo: com o relógio andando, o conjunto autorizado mudaria.
  cutoff timestamp := current_setting('cleanup.cutoff')::timestamp;
  reason text := current_setting('cleanup.reason');
  expected bigint := current_setting('cleanup.expected')::bigint;
  max_rows bigint := current_setting('cleanup.max_rows')::bigint;
  deadline timestamptz := clock_timestamp() + make_interval(mins => current_setting('cleanup.max_minutes')::int);
  pause double precision := current_setting('cleanup.pause_ms')::double precision / 1000;
  hour_start timestamp; hour_next timestamp;
  protected_before bigint; protected_after bigint; protected_hash numeric; protected_hash_after numeric;
  first_before bigint; first_after bigint; first_hash numeric; first_hash_after numeric;
  wal_mark pg_lsn; can_checkpoint boolean := pg_has_role(current_user, 'pg_checkpoint', 'USAGE');
  deleted bigint; total bigint := 0; batches int := 0; busiest bigint; stop_reason text := 'terminou';
BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  IF cutoff <> date_trunc('hour', cutoff) OR cutoff > date_trunc('hour', (now() AT TIME ZONE 'UTC') - make_interval(hours => current_setting('cleanup.hours')::int)) THEN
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

  -- Referência: tudo o que NÃO pode mudar, por quantidade e pelo conteúdo de cada linha (id e todas as
  -- colunas entram no hash). É conferido de novo no fim.
  SELECT count(*), coalesce(sum(hashtextextended(e::text, 0)::numeric), 0) INTO protected_before, protected_hash FROM "TimelineEvent" e
  WHERE e."createdAt" < cutoff AND NOT (
    e.action = 'EXECUTION_EVENT' AND coalesce(e.metadata->>'eventType' = 'EXECUTION_BLOCKED', false)
    AND coalesce(e.metadata->>'status' = 'blocked', false) AND coalesce(e.metadata->>'reasonCode' = reason, false)
    AND e."personId" IS NULL AND e."serviceOrderId" IS NULL AND e."appointmentId" IS NULL AND e."chargeId" IS NULL);
  SELECT count(*), count(*) - count(DISTINCT (hora, "orgId", "customerId", description, conteudo)) INTO first_before, deleted FROM (
    SELECT date_trunc('hour', e."createdAt") AS hora, e."orgId", e."customerId", e.description,
           md5((e.metadata - 'correlationId' - 'timestamp')::text) AS conteudo
    FROM "TimelineEvent" e
    WHERE e.action = 'EXECUTION_EVENT' AND e.metadata->>'eventType' = 'EXECUTION_BLOCKED' AND e.metadata->>'status' = 'blocked'
      AND e.metadata->>'reasonCode' = reason AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
      AND e."appointmentId" IS NULL AND e."chargeId" IS NULL AND e."createdAt" < cutoff) x;
  first_before := first_before - deleted;
  -- As linhas exatas que ficam (a primeira de cada hora), não só quantas.
  SELECT count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) INTO first_after, first_hash FROM "TimelineEvent" t JOIN (
    SELECT e.id, row_number() OVER (
      PARTITION BY date_trunc('hour', e."createdAt"), e."orgId", e."customerId", e.description,
                   md5((e.metadata - 'correlationId' - 'timestamp')::text)
      ORDER BY e."createdAt", e.id
    ) AS posicao
    FROM "TimelineEvent" e
    WHERE e.action = 'EXECUTION_EVENT' AND e.metadata->>'eventType' = 'EXECUTION_BLOCKED' AND e.metadata->>'status' = 'blocked'
      AND e.metadata->>'reasonCode' = reason AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
      AND e."appointmentId" IS NULL AND e."chargeId" IS NULL AND e."createdAt" < cutoff
  ) k ON k.id = t.id AND k.posicao = 1;
  IF first_after <> first_before THEN
    RAISE EXCEPTION 'RECUSADO: as duas contagens do que fica divergem (% e %)', first_before, first_after;
  END IF;
  -- Autorizado é exatamente o que o relatório mostrou. Uma linha a mais ou a menos já é outro conjunto.
  IF deleted <> expected THEN
    RAISE EXCEPTION 'RECUSADO: agora seriam % linhas e o autorizado foi %. Rode o relatório de novo', deleted, expected;
  END IF;
  RAISE NOTICE 'Início: % linhas repetidas, % bloqueios ficam, % outras linhas protegidas', deleted, first_before, protected_before;
  COMMIT;
  wal_mark := pg_current_wal_lsn();

  SELECT date_trunc('hour', min("createdAt")) INTO hour_start FROM "TimelineEvent"
  WHERE action = 'EXECUTION_EVENT' AND "createdAt" < cutoff;
  WHILE hour_start IS NOT NULL AND hour_start < cutoff LOOP
    IF clock_timestamp() > deadline THEN stop_reason := 'parou no limite de tempo'; EXIT; END IF;
    WITH alvo AS (
      SELECT e.id,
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
        AND e.metadata->>'reasonCode' = reason
        AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
        AND e."appointmentId" IS NULL AND e."chargeId" IS NULL
      -- criterio:fim
        AND e."createdAt" >= hour_start AND e."createdAt" < hour_start + interval '1 hour'
    )
    DELETE FROM "TimelineEvent" t USING alvo WHERE t.id = alvo.id AND alvo.posicao > 1;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF total + deleted > expected THEN
      ROLLBACK; RAISE EXCEPTION 'PAROU: o próximo lote passaria do total autorizado (%). Apagadas até aqui: %', expected, total;
    END IF;
    IF total + deleted > max_rows THEN
      ROLLBACK; stop_reason := 'parou no limite de linhas'; EXIT;
    END IF;
    COMMIT;
    total := total + deleted; batches := batches + 1;
    -- O log de transações disputa o mesmo volume. Um checkpoint a cada 256 MB deixa o PostgreSQL reciclá-lo.
    IF can_checkpoint AND pg_wal_lsn_diff(pg_current_wal_lsn(), wal_mark) > 256 * 1024 * 1024 THEN
      EXECUTE 'CHECKPOINT'; wal_mark := pg_current_wal_lsn();
    END IF;
    IF batches % 100 = 0 THEN RAISE NOTICE '% lotes, % linhas apagadas, até %', batches, total, hour_start; END IF;
    SELECT date_trunc('hour', min("createdAt")) INTO hour_next FROM "TimelineEvent"
    WHERE action = 'EXECUTION_EVENT' AND "createdAt" >= hour_start + interval '1 hour' AND "createdAt" < cutoff;
    hour_start := hour_next;
    IF deleted > 0 THEN PERFORM pg_sleep(pause); END IF;
  END LOOP;

  IF stop_reason = 'terminou' AND total <> expected THEN
    RAISE EXCEPTION 'CONFERÊNCIA FALHOU: apagadas % linhas, autorizadas %. Pare e investigue', total, expected;
  END IF;

  SELECT count(*), coalesce(sum(hashtextextended(e::text, 0)::numeric), 0) INTO protected_after, protected_hash_after FROM "TimelineEvent" e
  WHERE e."createdAt" < cutoff AND NOT (
    e.action = 'EXECUTION_EVENT' AND coalesce(e.metadata->>'eventType' = 'EXECUTION_BLOCKED', false)
    AND coalesce(e.metadata->>'status' = 'blocked', false) AND coalesce(e.metadata->>'reasonCode' = reason, false)
    AND e."personId" IS NULL AND e."serviceOrderId" IS NULL AND e."appointmentId" IS NULL AND e."chargeId" IS NULL);
  SELECT count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) INTO first_after, first_hash_after FROM "TimelineEvent" t JOIN (
    SELECT e.id, row_number() OVER (
      PARTITION BY date_trunc('hour', e."createdAt"), e."orgId", e."customerId", e.description,
                   md5((e.metadata - 'correlationId' - 'timestamp')::text)
      ORDER BY e."createdAt", e.id
    ) AS posicao
    FROM "TimelineEvent" e
    WHERE e.action = 'EXECUTION_EVENT' AND e.metadata->>'eventType' = 'EXECUTION_BLOCKED' AND e.metadata->>'status' = 'blocked'
      AND e.metadata->>'reasonCode' = reason AND e."personId" IS NULL AND e."serviceOrderId" IS NULL
      AND e."appointmentId" IS NULL AND e."chargeId" IS NULL AND e."createdAt" < cutoff
  ) k ON k.id = t.id AND k.posicao = 1;
  IF protected_after <> protected_before OR first_after <> first_before
     OR protected_hash_after <> protected_hash OR first_hash_after <> first_hash THEN
    RAISE EXCEPTION 'CONFERÊNCIA FALHOU: protegidas % -> %, histórico % -> %. conteúdo protegido igual: %, histórico igual: %. Pare. Se só o conteúdo mudou, veja antes se alguém unificou clientes durante a limpeza', protected_before, protected_after, first_before, first_after, protected_hash = protected_hash_after, first_hash = first_hash_after;
  END IF;
  RAISE NOTICE 'RESULTADO: %; % linhas apagadas em % lotes; % outras linhas e % bloqueios de histórico intactos, com o mesmo conteúdo', stop_reason, total, batches, protected_after, first_after;
END $$;

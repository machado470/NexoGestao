-- Prepara a sessão do destino. Só INSERE o que falta: nunca atualiza nem apaga, então o que nasceu depois do
-- backup não é tocado. Tudo aqui é temporário, desta sessão.
\ir timeline-cleanup-sessao.sql
-- Cada linha é procurada pela chave. Sem isto, o plano escolhido com a tabela vazia montaria em memória a
-- tabela inteira conforme ela volta a crescer, e o excesso iria para o disco do banco.
SET enable_hashjoin = off;
SET enable_mergejoin = off;
SET enable_seqscan = off;
SELECT set_config('cleanup.confirm', :'confirm', false), set_config('volta.org', :'org', false),
       set_config('volta.max_growth', :'max_growth', false) \g /dev/null
\echo 'Autorização:' :who '| backup' :sha
DO $$ BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  IF NOT pg_try_advisory_lock(hashtextextended('nexo:timeline-cleanup', 0)) THEN
    RAISE EXCEPTION 'RECUSADO: há limpeza ou volta em andamento';
  END IF;
END $$;
\ir timeline-cleanup-schema.sql
CREATE TEMP TABLE lote (LIKE "TimelineEvent") ON COMMIT DELETE ROWS;
CREATE TEMP TABLE volta (lidas bigint, devolvidas bigint, ja_existiam bigint, empresa_removida bigint, sem_cliente bigint);
CREATE TEMP TABLE disco (inicio bigint, log pg_lsn);
DO $$ BEGIN
  IF pg_has_role(current_user, 'pg_monitor', 'USAGE') THEN
    INSERT INTO disco SELECT (SELECT sum(pg_database_size(oid)) FROM pg_database) + (SELECT coalesce(sum(size), 0) FROM pg_ls_waldir()), pg_current_wal_lsn();
  ELSE RAISE NOTICE 'Sem permissão para medir o disco: acompanhe o volume no painel'; END IF;
END $$;
CREATE PROCEDURE pg_temp.devolver() LANGUAGE plpgsql AS $$
DECLARE
  empresa text := current_setting('volta.org');
  lidas bigint; conteudo numeric; estranhas bigint; diferentes bigint; existentes bigint; sem_empresa bigint; sem_cliente bigint; novas bigint; cresceu bigint;
BEGIN
  -- O que chegou é o que o manifesto descreve.
  SELECT count(*), coalesce(sum(hashtextextended(l::text, 0)::numeric), 0) INTO lidas, conteudo FROM lote l;
  IF lidas <> current_setting('volta.linhas')::bigint OR conteudo <> current_setting('volta.conteudo')::numeric THEN
    RAISE EXCEPTION 'PAROU: o lote chegou diferente do manifesto; nada deste lote foi gravado';
  END IF;
  SELECT count(*) INTO estranhas FROM lote WHERE empresa <> '' AND "orgId" <> empresa;
  IF estranhas > 0 THEN RAISE EXCEPTION 'PAROU: % linhas são de outra empresa', estranhas; END IF;
  -- Mesmo identificador com outro conteúdo não é a mesma linha: parar, nunca sobrescrever.
  -- O cliente pode ter mudado de propósito (unificação ou remoção), e o valor atual prevalece.
  SELECT count(*), count(*) FILTER (WHERE (t.action, t.description, t.metadata, t."createdAt", t."orgId", t."personId", t."serviceOrderId", t."appointmentId", t."chargeId")
      IS DISTINCT FROM (l.action, l.description, l.metadata, l."createdAt", l."orgId", l."personId", l."serviceOrderId", l."appointmentId", l."chargeId"))
    INTO existentes, diferentes FROM lote l JOIN "TimelineEvent" t ON t.id = l.id;
  IF diferentes > 0 THEN RAISE EXCEPTION 'PAROU: % linhas já existem com outro conteúdo', diferentes; END IF;
  SELECT count(*) INTO sem_empresa FROM lote l WHERE NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id = l."orgId");
  DELETE FROM lote l WHERE NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id = l."orgId");
  -- Cliente removido depois do backup não volta: a linha volta sem o vínculo.
  UPDATE lote l SET "customerId" = NULL WHERE l."customerId" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = l."customerId" AND c."orgId" = l."orgId");
  GET DIAGNOSTICS sem_cliente = ROW_COUNT;
  INSERT INTO "TimelineEvent" (id, action, "personId", description, "customerId", "serviceOrderId", "appointmentId", "chargeId", metadata, "createdAt", "orgId")
  SELECT id, action, "personId", description, "customerId", "serviceOrderId", "appointmentId", "chargeId", metadata, "createdAt", "orgId" FROM lote
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS novas = ROW_COUNT;
  IF novas + existentes + sem_empresa <> lidas THEN
    RAISE EXCEPTION 'PAROU: % lidas, % gravadas, % já existiam, % sem empresa: a conta não fecha', lidas, novas, existentes, sem_empresa;
  END IF;
  INSERT INTO volta VALUES (lidas, novas, existentes, sem_empresa, sem_cliente);
  IF EXISTS (SELECT 1 FROM disco) THEN
    SELECT (SELECT sum(pg_database_size(oid)) FROM pg_database) + (SELECT coalesce(sum(size), 0) FROM pg_ls_waldir()) - inicio INTO cresceu FROM disco;
    IF cresceu > current_setting('volta.max_growth')::bigint * 1000000 THEN
      RAISE EXCEPTION 'INTERROMPIDA: o disco cresceu % MB, além do limite. O que já voltou fica; rode de novo para continuar', cresceu / 1000000;
    END IF;
    IF pg_has_role(current_user, 'pg_checkpoint', 'USAGE') AND (SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), log) FROM disco) > 128 * 1024 * 1024 THEN
      EXECUTE 'CHECKPOINT'; UPDATE disco SET log = pg_current_wal_lsn();
    END IF;
  END IF;
END $$;

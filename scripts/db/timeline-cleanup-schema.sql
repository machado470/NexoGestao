-- Só segue no esquema para o qual foi feito: o publicado em produção (c721fe00) e o desta PR têm estas mesmas
-- colunas. Gatilho, tabela dependente ou coluna nova mudaria o efeito de apagar ou devolver uma linha.
DO $$
DECLARE colunas text; achado text;
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'RECUSADO: exige PostgreSQL 15 ou mais novo'; END IF;
  SELECT string_agg(column_name || ':' || data_type, ',' ORDER BY column_name COLLATE "C") INTO colunas
  FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'TimelineEvent';
  IF colunas IS DISTINCT FROM 'action:text,appointmentId:text,chargeId:text,createdAt:timestamp without time zone,customerId:text,description:text,id:text,metadata:jsonb,orgId:text,personId:text,serviceOrderId:text' THEN
    RAISE EXCEPTION 'RECUSADO: as colunas da Timeline não são as esperadas: %', colunas;
  END IF;
  SELECT string_agg(tgname, ', ') INTO achado FROM pg_trigger WHERE tgrelid = '"TimelineEvent"'::regclass AND NOT tgisinternal;
  IF achado IS NOT NULL THEN RAISE EXCEPTION 'RECUSADO: há gatilhos na Timeline: %', achado; END IF;
  SELECT string_agg(conrelid::regclass::text, ', ') INTO achado FROM pg_constraint WHERE confrelid = '"TimelineEvent"'::regclass;
  IF achado IS NOT NULL THEN RAISE EXCEPTION 'RECUSADO: outras tabelas dependem da Timeline: %', achado; END IF;
  SELECT string_agg(indexrelid::regclass::text, ', ') INTO achado FROM pg_index WHERE indrelid = '"TimelineEvent"'::regclass AND NOT indisvalid;
  IF achado IS NOT NULL THEN RAISE EXCEPTION 'RECUSADO: há índice inválido ou em construção: %', achado; END IF;
  IF to_regclass('public."TimelineEvent_action_createdAt_idx"') IS NULL THEN
    RAISE EXCEPTION 'RECUSADO: falta o índice por ação e data; sem ele, cada lote leria a tabela inteira';
  END IF;
END $$;

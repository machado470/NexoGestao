-- Confere o banco e pega a trava que impede limpeza, recuperação e volta de rodarem juntas.
-- Quem termina bem a solta no último comando. Quem cai só a solta quando o servidor encerra a sessão, e isso
-- demora com o disco ocupado: por isso a espera, curta. Se outra etapa estiver mesmo rodando, recusa.
DO $$
DECLARE deadline timestamptz := clock_timestamp() + interval '30 seconds';
BEGIN
  IF current_database() <> current_setting('cleanup.confirm') THEN
    RAISE EXCEPTION 'RECUSADO: o banco conectado é "%", não "%"', current_database(), current_setting('cleanup.confirm');
  END IF;
  WHILE NOT pg_try_advisory_lock(hashtextextended('nexo:timeline-cleanup', 0)) LOOP
    IF clock_timestamp() > deadline THEN
      RAISE EXCEPTION 'RECUSADO: há limpeza, recuperação ou volta em andamento';
    END IF;
    PERFORM pg_sleep(0.2);
  END LOOP;
END $$;

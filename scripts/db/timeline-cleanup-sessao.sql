-- Limites desta sessão, iguais em todas as etapas. Nada aqui altera a configuração do servidor.
SET lock_timeout = '2s';
SET idle_in_transaction_session_timeout = '60s';
-- Sem isto, fechar o terminal ou o túnel não para nada: o servidor seguiria sozinho até o fim.
SET client_connection_check_interval = '2s';
-- O conteúdo de cada linha é comparado como texto: precisa sair igual em qualquer servidor.
SET datestyle = 'ISO, YMD';
SET timezone = 'UTC';
SET jit = off;
SET max_parallel_workers_per_gather = 0;
SET work_mem = '16MB';
-- Agrupa em memória em vez de ordenar em disco. O critério, hora a hora, liga também a leitura só por índice.
SET enable_sort = off;
DO $$ BEGIN
  -- Se algum plano escapar do previsto, a consulta falha em vez de encher o volume.
  PERFORM set_config('temp_file_limit', '128MB', false);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Sem permissão para limitar arquivos temporários (%)', SQLERRM;
END $$;
DO $$ BEGIN
  -- O log de transações divide o volume com o banco; comprimido, ocupa uma fração.
  PERFORM set_config('wal_compression', 'lz4', false);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Log de transações sem compressão (%)', SQLERRM;
END $$;
\set criterio `cat "$CLEANUP_DIR/timeline-cleanup-criterio.sql"`

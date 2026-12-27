-- Manifesto: o que será apagado, por hora e empresa, com quantidade e hash do conteúdo. Sai da CÓPIA
-- restaurada do backup; a limpeza só apaga linhas idênticas a estas, então tudo o que sai pode voltar.
-- Não contém conteúdo nem nome: hora, identificador da empresa, contagens e somas de hash.
\ir timeline-cleanup-sessao.sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL enable_seqscan = off;
SELECT '#corte=' || :'cutoff' || ' motivo=' || :'reason';
WITH horas AS (
  SELECT de, least(de + interval '1 hour', :'cutoff'::timestamp) AS ate, :'reason'::text AS motivo
  FROM generate_series((SELECT date_trunc('hour', min("createdAt")) FROM "TimelineEvent" WHERE action = 'EXECUTION_EVENT'),
                       :'cutoff'::timestamp - interval '1 hour', interval '1 hour') de
), grupos AS (
  SELECT p.de, c."orgId", count(*) FILTER (WHERE posicao > 1) AS apagar, coalesce(sum(conteudo) FILTER (WHERE posicao > 1), 0) AS apagar_hash,
         count(*) FILTER (WHERE posicao = 1) AS ficam, coalesce(sum(conteudo) FILTER (WHERE posicao = 1), 0) AS ficam_hash
  FROM horas p CROSS JOIN LATERAL (:criterio) c GROUP BY 1, 2)
SELECT concat_ws(',', to_char(de, 'YYYY-MM-DD"T"HH24:MI:SS'), "orgId", apagar, apagar_hash, ficam, ficam_hash)
FROM grupos ORDER BY de, "orgId";
ROLLBACK;

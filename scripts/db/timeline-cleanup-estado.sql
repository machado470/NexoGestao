-- Compara o banco com o manifesto, hora a hora e por empresa. As duas tabelas são temporárias, da sessão.
--   intacta     o que há para apagar é idêntico ao manifesto
--   limpa       as repetições já saíram e o histórico que fica é idêntico ao manifesto
--   divergente  qualquer outra coisa: ninguém mexe
\set manifesto_texto `cat "$CLEANUP_MANIFEST"`
CREATE TEMP TABLE manifesto (hora timestamp, "orgId" text, apagar bigint, apagar_hash numeric, ficam bigint, ficam_hash numeric);
INSERT INTO manifesto
SELECT split_part(l, ',', 1)::timestamp, split_part(l, ',', 2), split_part(l, ',', 3)::bigint, split_part(l, ',', 4)::numeric,
       split_part(l, ',', 5)::bigint, split_part(l, ',', 6)::numeric
FROM regexp_split_to_table(:'manifesto_texto', E'\r?\n') l WHERE l <> '' AND l NOT LIKE '#%';
SELECT split_part(:'manifesto_texto', E'\n', 1) = '#corte=' || :'cutoff' || ' motivo=' || :'reason' AS mesmo_corte \gset
\if :mesmo_corte
\else
  DO $$ BEGIN RAISE EXCEPTION 'RECUSADO: o manifesto é de outro corte ou de outro motivo'; END $$;
\endif
SET enable_seqscan = off;
CREATE TEMP TABLE estado AS
WITH horas AS (
  SELECT de, least(de + interval '1 hour', :'cutoff'::timestamp) AS ate, :'reason'::text AS motivo
  FROM generate_series(least((SELECT date_trunc('hour', min("createdAt")) FROM "TimelineEvent" WHERE action = 'EXECUTION_EVENT'),
                             (SELECT min(hora) FROM manifesto)),
                       :'cutoff'::timestamp - interval '1 hour', interval '1 hour') de
), atual AS (
  SELECT p.de AS hora, c."orgId", count(*) FILTER (WHERE posicao > 1) AS apagar, coalesce(sum(conteudo) FILTER (WHERE posicao > 1), 0) AS apagar_hash,
         count(*) FILTER (WHERE posicao = 1) AS ficam, coalesce(sum(conteudo) FILTER (WHERE posicao = 1), 0) AS ficam_hash
  FROM horas p CROSS JOIN LATERAL (:criterio) c GROUP BY 1, 2)
SELECT hora, "orgId", coalesce(m.apagar, 0) AS autorizado, coalesce(a.apagar, 0) AS restante, coalesce(m.apagar_hash, 0) AS autorizado_hash,
       CASE WHEN m.ficam IS NULL OR a.ficam IS NULL OR (m.ficam, m.ficam_hash) IS DISTINCT FROM (a.ficam, a.ficam_hash) THEN 'divergente'
            WHEN (m.apagar, m.apagar_hash) IS NOT DISTINCT FROM (a.apagar, a.apagar_hash) THEN 'intacta'
            WHEN a.apagar = 0 THEN 'limpa' ELSE 'divergente' END AS situacao
FROM manifesto m FULL JOIN atual a USING (hora, "orgId");
RESET enable_seqscan;

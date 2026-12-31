-- Roda na CÓPIA isolada do backup e escreve na saída o roteiro que o destino executa: uma hora por transação.
\ir timeline-cleanup-sessao.sql
\ir timeline-cleanup-estado.sql
-- A cópia precisa ser idêntica ao manifesto, inteira; senão não serve de fonte.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM estado WHERE situacao <> 'intacta') THEN
    RAISE EXCEPTION 'RECUSADO: o backup não corresponde ao manifesto';
  END IF;
END $$;
SET enable_seqscan = off;
CREATE TEMP VIEW escolhidas AS SELECT * FROM estado WHERE autorizado > 0 AND (:'org' = '' OR "orgId" = :'org')
  AND to_char(hora, 'YYYY-MM-DD"T"HH24') = ANY (string_to_array(:'horas', ','));
SELECT format('SELECT %L', format(E'BEGIN;\nSELECT set_config(''volta.linhas'', ''%s'', true), set_config(''volta.conteudo'', ''%s'', true) \\g /dev/null\nCOPY lote (id, action, "personId", description, "customerId", "serviceOrderId", "appointmentId", "chargeId", metadata, "createdAt", "orgId") FROM stdin;',
         sum(autorizado), sum(autorizado_hash))),
       format('COPY (WITH p AS (SELECT %L::timestamp AS de, least(%L::timestamp + interval ''1 hour'', %L::timestamp) AS ate, %L::text AS motivo) SELECT t.id, t.action, t."personId", t.description, t."customerId", t."serviceOrderId", t."appointmentId", t."chargeId", t.metadata, t."createdAt", t."orgId" FROM p CROSS JOIN LATERAL (%s) c JOIN "TimelineEvent" t ON t.id = c.id WHERE c.posicao > 1 AND (%L = '''' OR c."orgId" = %L)) TO STDOUT',
         hora, hora, :'cutoff', :'reason', :'criterio', :'org', :'org'),
       format('SELECT %L', E'\\.\nCALL pg_temp.devolver();\nCOMMIT;')
FROM escolhidas GROUP BY hora ORDER BY hora
\gexec
-- Última linha: quem recebe o arquivo conta as horas e as linhas e compara. Sem ela, o arquivo está incompleto.
SELECT format('-- FIM horas=%s linhas=%s', count(DISTINCT hora), coalesce(sum(autorizado), 0)) FROM escolhidas;

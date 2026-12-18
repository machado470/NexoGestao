-- Como table-fingerprint.sql, mas só com as colunas que existiam antes da migração (tabela rehearsal_columns).
SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended(row(%s)::text, 0)::numeric), 0) FROM %I;', t.table_name,
  string_agg(format('%I', c.column_name), ',' ORDER BY c.ordinal_position), t.table_name)
FROM information_schema.tables t JOIN information_schema.columns c USING (table_schema, table_name)
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name NOT IN ('_prisma_migrations', 'rehearsal_columns')
  AND (t.table_name, c.column_name) IN (SELECT * FROM rehearsal_columns)
GROUP BY t.table_name ORDER BY t.table_name COLLATE "C" \gexec

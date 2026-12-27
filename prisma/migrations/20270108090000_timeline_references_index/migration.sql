-- TL-06: vínculos guardados só no JSON (cliente, O.S., execução, aviso do WhatsApp) deixam de exigir a leitura da
-- Timeline inteira da empresa. CONCURRENTLY não bloqueia gravações, e por isso o arquivo tem um único comando.
-- Se a criação for interrompida, o índice fica inválido: `DROP INDEX CONCURRENTLY "TimelineEvent_metadata_references_idx"`,
-- `prisma migrate resolve --rolled-back 20270108090000_timeline_references_index` e publicar de novo.
CREATE INDEX CONCURRENTLY "TimelineEvent_metadata_references_idx" ON "TimelineEvent" USING gin ((array_remove(ARRAY["metadata"->>'customerId', "metadata"->>'serviceOrderId', "metadata"->>'entityId', "metadata"->>'executionId', "metadata"->>'dedupeKey', "metadata"->>'messageId'], NULL)));

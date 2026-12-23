-- Depois das migrações da PR: dados preservados e regras novas valendo.
SELECT 'clientes=' || count(*) FROM "Customer" WHERE "orgId" = '00000000-0000-4000-8000-000000000001';
SELECT 'cpf_antigo_preservado=' || ("cpfCnpj" = '12345678901') FROM "Customer" WHERE id = '00000000-0000-4000-8000-000000000030';
SELECT 'sem_unificados=' || count(*) FROM "Customer" WHERE "mergedIntoId" IS NOT NULL;
SELECT 'cobrancas=' || count(*) FROM "Charge";
SELECT 'sessoes=' || count(*) FROM "UserSession";
SELECT 'indice_telefone=' || indexname FROM pg_indexes WHERE tablename = 'Customer' AND indexname LIKE 'Customer_orgId_phone%';
-- Telefone compartilhado agora é aceito pelo banco (a confirmação fica na aplicação).
INSERT INTO "Customer" (id, "orgId", name, phone, active, "updatedAt") VALUES ('00000000-0000-4000-8000-000000000033', '00000000-0000-4000-8000-000000000001', 'Mesmo telefone', '11999990000', true, now());
SELECT 'telefone_compartilhado_aceito=' || count(*) FROM "Customer" WHERE phone = '11999990000';
-- Unificado não pode ser reativado (restrição nova).
DO $$ BEGIN
  UPDATE "Customer" SET active = false, "mergedIntoId" = '00000000-0000-4000-8000-000000000030', "mergedAt" = now() WHERE id = '00000000-0000-4000-8000-000000000033';
  BEGIN
    UPDATE "Customer" SET active = true WHERE id = '00000000-0000-4000-8000-000000000033';
    RAISE NOTICE 'reativacao_bloqueada=false';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'reativacao_bloqueada=true';
  END;
END $$;
SELECT 'compras_condicao_nula_ok=' || count(*) FROM "PurchaseOrder" WHERE "paymentCondition" IS NULL;
SELECT 'migracoes_pr=' || string_agg(migration_name, ',' ORDER BY migration_name) FROM _prisma_migrations WHERE migration_name >= '20270104';

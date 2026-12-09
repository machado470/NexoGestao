-- Lote G (09/12/2026): troca oficial da política de acesso de uma organização, para a ativação
-- gradual do MOD-03b e para o rollback. Só funções: nenhuma tabela, coluna ou linha muda, e nada
-- chama estas funções hoje (a política de todos os clientes continua LEGACY_FULL_ACCESS).
--
-- Uso previsto (somente com autorização do proprietário, pelo roteiro de ativação):
--   SELECT "commercial_append_policy_snapshot"('<orgId>', 'MODULAR_ENFORCED', 'MOD-03b/<data>', 'POLICY_CHANGED');
--   SELECT "commercial_append_policy_snapshot"('<orgId>', 'LEGACY_FULL_ACCESS', 'ROLLBACK/<data>', 'POLICY_ROLLBACK');
--
-- A política vale pelo snapshot mais recente da organização; as trocas de plano seguintes a herdam
-- (20261222090000_commercial_snapshot_policy_inheritance). Snapshots continuam só de inserção.

-- Políticas conhecidas. Precisa ser igual a COMMERCIAL_ENTITLEMENT_POLICIES
-- (apps/api/src/common/commercial/commercial-entitlements.ts); o teste confere.
CREATE OR REPLACE FUNCTION "commercial_known_entitlement_policies"()
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['LEGACY_FULL_ACCESS', 'MODULAR_ENFORCED']::TEXT[]
$$;

CREATE OR REPLACE FUNCTION "commercial_append_policy_snapshot"(
  p_org_id TEXT, p_policy TEXT, p_migration_key TEXT, p_reason TEXT
) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
  sub_id TEXT;
  sub_plan TEXT;
  new_id TEXT;
BEGIN
  IF p_policy IS NULL OR NOT (p_policy = ANY ("commercial_known_entitlement_policies"())) THEN
    RAISE EXCEPTION 'Política comercial desconhecida: %', p_policy USING ERRCODE = '23514';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('POLICY_CHANGED', 'POLICY_ROLLBACK') THEN
    RAISE EXCEPTION 'Motivo inválido para troca de política: %', p_reason USING ERRCODE = '23514';
  END IF;
  IF p_migration_key IS NULL OR length(btrim(p_migration_key)) < 3 THEN
    RAISE EXCEPTION 'Chave de migração obrigatória para troca de política' USING ERRCODE = '23514';
  END IF;

  -- Trava a assinatura: uma troca de plano concorrente (UPDATE do planId) espera esta transação e
  -- então herda a política nova; uma troca de política concorrente vê o plano já atualizado.
  SELECT s."id", s."planId" INTO sub_id, sub_plan
  FROM "Subscription" s WHERE s."orgId" = p_org_id
  FOR UPDATE;
  IF sub_id IS NULL THEN
    RAISE EXCEPTION 'Organização sem assinatura: %', p_org_id USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO "SubscriptionCommercialSnapshot" (
    "subscriptionId", "orgId", "planId", "planName", "planDisplayName", "priceCents",
    "limitsJson", "featuresJson", "catalogVersionId", "entitlementPolicy", "migrationKey", "reason", "capturedAt"
  )
  SELECT sub_id, p_org_id, p."id", p."name", p."displayName", p."priceCents",
    p."limitsJson", p."featuresJson",
    (SELECT v."id" FROM "CommercialCatalogVersion" v WHERE v."status" = 'PUBLISHED' AND v."effectiveUntil" IS NULL LIMIT 1),
    p_policy, btrim(p_migration_key), p_reason, clock_timestamp()
  FROM "Plan" p WHERE p."id" = sub_plan
  RETURNING "id" INTO new_id;
  RETURN new_id;
END;
$$;

-- A troca de plano não muda: o UPDATE do planId já trava a linha da assinatura antes do gatilho
-- (20261222090000) ler a política herdada. Com o FOR UPDATE acima, troca de plano e troca de
-- política concorrentes ficam em série, e a mais recente sempre vê a anterior.

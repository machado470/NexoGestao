-- Nexo Modular, Lote F: a política de acesso dos snapshots comerciais passa a ser HERDADA.
--
-- Antes: toda assinatura nova e toda troca de plano gravavam LEGACY_FULL_ACCESS. Quando uma
-- organização tiver outra política (aplicada no MOD-03b), trocar de plano ou assinar de novo
-- reabriria o acesso integral.
-- Agora: o snapshot novo herda a política do snapshot mais recente da própria assinatura e, na
-- falta dele, da organização (assinatura nova depois de um cancelamento). Sem histórico, usa a
-- política padrão, que continua LEGACY_FULL_ACCESS até o MOD-03b (D4).
--
-- Só substitui funções: não altera nenhuma linha de "Subscription", "Plan" ou dos snapshots, e
-- não muda o resultado para os clientes de hoje (todo snapshot existente é LEGACY_FULL_ACCESS).

-- Política para assinatura sem histórico. Mudá-la é decisão do MOD-03b, numa migração própria.
CREATE OR REPLACE FUNCTION "commercial_default_entitlement_policy"()
RETURNS TABLE ("entitlementPolicy" TEXT, "migrationKey" TEXT)
LANGUAGE sql IMMUTABLE AS $$
  SELECT 'LEGACY_FULL_ACCESS'::TEXT, 'MOD-02b/2026-12-07'::TEXT
$$;

CREATE OR REPLACE FUNCTION "subscription_commercial_snapshot"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inherited_policy TEXT;
  inherited_key TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."planId" IS NOT DISTINCT FROM OLD."planId" THEN
    RETURN NULL;
  END IF;

  -- Mesma assinatura primeiro; depois a organização. Só a própria organização é consultada.
  SELECT s."entitlementPolicy", s."migrationKey" INTO inherited_policy, inherited_key
  FROM "SubscriptionCommercialSnapshot" s
  WHERE s."orgId" = NEW."orgId"
  ORDER BY (s."subscriptionId" = NEW."id") DESC, s."capturedAt" DESC
  LIMIT 1;

  IF inherited_policy IS NULL THEN
    SELECT d."entitlementPolicy", d."migrationKey" INTO inherited_policy, inherited_key
    FROM "commercial_default_entitlement_policy"() d;
  END IF;

  INSERT INTO "SubscriptionCommercialSnapshot" (
    "subscriptionId", "orgId", "planId", "planName", "planDisplayName", "priceCents",
    "limitsJson", "featuresJson", "catalogVersionId", "entitlementPolicy", "migrationKey", "reason",
    "capturedAt"
  )
  SELECT NEW."id", NEW."orgId", p."id", p."name", p."displayName", p."priceCents",
    p."limitsJson", p."featuresJson",
    (SELECT v."id" FROM "CommercialCatalogVersion" v WHERE v."status" = 'PUBLISHED' AND v."effectiveUntil" IS NULL LIMIT 1),
    inherited_policy, inherited_key,
    CASE WHEN TG_OP = 'INSERT' THEN 'SUBSCRIPTION_CREATED' ELSE 'PLAN_CHANGED' END,
    -- Horário real (não o do início da transação): duas trocas na mesma transação ficam ordenadas.
    clock_timestamp()
  FROM "Plan" p WHERE p."id" = NEW."planId";
  RETURN NULL;
END;
$$;

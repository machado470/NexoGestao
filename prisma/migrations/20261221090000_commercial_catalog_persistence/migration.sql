-- Nexo Modular, MOD-02b: catálogo comercial persistente e versionado, histórico de preços,
-- descontos, estados de publicação e snapshots das condições contratadas.
-- Aditiva: não altera nenhum valor de "Plan" nem de "Subscription". Os preços existentes são
-- registrados como linha de base do histórico, exatamente como estão no banco.

-- CreateEnum
CREATE TYPE "CommercialCatalogStatus" AS ENUM ('DRAFT', 'PROPOSAL', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "CommercialItemKind" AS ENUM ('PLAN', 'CORE', 'MODULE', 'ADDON');

-- CreateEnum
CREATE TYPE "CommercialPriceSource" AS ENUM ('CATALOG_VERSION', 'PLAN_BASELINE', 'PLAN_UPDATE');

-- CreateTable
CREATE TABLE "CommercialCatalogVersion" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "version" TEXT NOT NULL,
    "status" "CommercialCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "definitionJson" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(6),
    "effectiveUntil" TIMESTAMPTZ(6),
    "publishedAt" TIMESTAMPTZ(6),
    "retiredAt" TIMESTAMPTZ(6),
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialCatalogVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialPriceRevision" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "catalogVersionId" TEXT,
    "itemKind" "CommercialItemKind" NOT NULL,
    "itemKey" TEXT NOT NULL,
    "amountCents" INTEGER,
    "previousAmountCents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "source" "CommercialPriceSource" NOT NULL,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialPriceRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialDiscount" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "catalogVersionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "percentOffBps" INTEGER NOT NULL,
    "appliesTo" TEXT[],
    "validFrom" TIMESTAMPTZ(6),
    "validUntil" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialDiscount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionCommercialSnapshot" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "subscriptionId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planName" "PlanName" NOT NULL,
    "planDisplayName" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "limitsJson" JSONB,
    "featuresJson" JSONB,
    "catalogVersionId" TEXT,
    "entitlementPolicy" TEXT NOT NULL,
    "migrationKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "capturedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionCommercialSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommercialCatalogVersion_version_key" ON "CommercialCatalogVersion"("version");

-- CreateIndex
CREATE INDEX "CommercialCatalogVersion_status_effectiveFrom_idx" ON "CommercialCatalogVersion"("status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialPriceRevision_catalogVersionId_itemKind_itemKey_key" ON "CommercialPriceRevision"("catalogVersionId", "itemKind", "itemKey");

-- CreateIndex
CREATE INDEX "CommercialPriceRevision_itemKind_itemKey_recordedAt_idx" ON "CommercialPriceRevision"("itemKind", "itemKey", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialDiscount_catalogVersionId_code_key" ON "CommercialDiscount"("catalogVersionId", "code");

-- CreateIndex
CREATE INDEX "SubscriptionCommercialSnapshot_subscriptionId_capturedAt_idx" ON "SubscriptionCommercialSnapshot"("subscriptionId", "capturedAt");

-- CreateIndex
CREATE INDEX "SubscriptionCommercialSnapshot_orgId_capturedAt_idx" ON "SubscriptionCommercialSnapshot"("orgId", "capturedAt");

-- AddForeignKey
ALTER TABLE "CommercialPriceRevision" ADD CONSTRAINT "CommercialPriceRevision_catalogVersionId_fkey" FOREIGN KEY ("catalogVersionId") REFERENCES "CommercialCatalogVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialDiscount" ADD CONSTRAINT "CommercialDiscount_catalogVersionId_fkey" FOREIGN KEY ("catalogVersionId") REFERENCES "CommercialCatalogVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCommercialSnapshot" ADD CONSTRAINT "SubscriptionCommercialSnapshot_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCommercialSnapshot" ADD CONSTRAINT "SubscriptionCommercialSnapshot_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCommercialSnapshot" ADD CONSTRAINT "SubscriptionCommercialSnapshot_catalogVersionId_fkey" FOREIGN KEY ("catalogVersionId") REFERENCES "CommercialCatalogVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Integridade ──────────────────────────────────────────────────────────────

ALTER TABLE "CommercialCatalogVersion" ADD CONSTRAINT "CommercialCatalogVersion_publication_check" CHECK (
  "contentHash" ~ '^[0-9a-f]{64}$'
  AND ("status" <> 'PUBLISHED' OR ("effectiveFrom" IS NOT NULL AND "publishedAt" IS NOT NULL))
  AND ("effectiveUntil" IS NULL OR ("effectiveFrom" IS NOT NULL AND "effectiveUntil" > "effectiveFrom"))
);

-- No máximo uma versão publicada em aberto (sem fim de vigência), mesmo com publicações concorrentes.
CREATE UNIQUE INDEX "CommercialCatalogVersion_one_open_published" ON "CommercialCatalogVersion"("status") WHERE "status" = 'PUBLISHED' AND "effectiveUntil" IS NULL;

ALTER TABLE "CommercialPriceRevision" ADD CONSTRAINT "CommercialPriceRevision_values_check" CHECK (
  ("amountCents" IS NULL OR "amountCents" >= 0)
  AND ("previousAmountCents" IS NULL OR "previousAmountCents" >= 0)
  AND "currency" ~ '^[A-Z]{3}$'
  AND (
    ("source" IN ('CATALOG_VERSION', 'PLAN_BASELINE') AND "catalogVersionId" IS NOT NULL)
    OR ("source" = 'PLAN_UPDATE' AND "catalogVersionId" IS NULL AND "itemKind" = 'PLAN')
  )
);

ALTER TABLE "CommercialDiscount" ADD CONSTRAINT "CommercialDiscount_values_check" CHECK (
  "percentOffBps" BETWEEN 1 AND 10000
  AND ("validUntil" IS NULL OR "validFrom" IS NULL OR "validUntil" > "validFrom")
);

ALTER TABLE "SubscriptionCommercialSnapshot" ADD CONSTRAINT "SubscriptionCommercialSnapshot_values_check" CHECK (
  "priceCents" >= 0 AND "currency" ~ '^[A-Z]{3}$'
);

-- Versões: conteúdo imutável fora de DRAFT; transições DRAFT→PROPOSAL→PUBLISHED→RETIRED
-- (ou →RETIRED a partir de DRAFT/PROPOSAL); vigência publicada fixa; fim de vigência gravado uma vez;
-- exclusão só de rascunhos.
CREATE FUNCTION "commercial_catalog_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Versão % do catálogo não pode ser excluída fora de rascunho', OLD."version" USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" <> 'DRAFT' AND (
    NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."definitionJson" IS DISTINCT FROM OLD."definitionJson"
    OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'Conteúdo da versão % do catálogo é imutável fora de rascunho', OLD."version" USING ERRCODE = '23514';
  END IF;

  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" IN ('PROPOSAL', 'RETIRED'))
    OR (OLD."status" = 'PROPOSAL' AND NEW."status" IN ('PUBLISHED', 'RETIRED'))
    OR (OLD."status" = 'PUBLISHED' AND NEW."status" = 'RETIRED')
  ) THEN
    RAISE EXCEPTION 'Transição inválida do catálogo: % -> %', OLD."status", NEW."status" USING ERRCODE = '23514';
  END IF;

  IF OLD."status" IN ('PUBLISHED', 'RETIRED') AND (
    NEW."effectiveFrom" IS DISTINCT FROM OLD."effectiveFrom"
    OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt"
  ) THEN
    RAISE EXCEPTION 'Vigência publicada da versão % não pode ser alterada', OLD."version" USING ERRCODE = '23514';
  END IF;

  IF OLD."effectiveUntil" IS NOT NULL AND NEW."effectiveUntil" IS DISTINCT FROM OLD."effectiveUntil" THEN
    RAISE EXCEPTION 'Fim de vigência da versão % já registrado', OLD."version" USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialCatalogVersion_guard"
BEFORE UPDATE OR DELETE ON "CommercialCatalogVersion"
FOR EACH ROW EXECUTE FUNCTION "commercial_catalog_version_guard"();

-- Preços e descontos de versão: somente inserção, e só enquanto a versão é rascunho.
-- Exclusão apenas em cascata (rascunho excluído); pg_trigger_depth() > 1 identifica a cascata.
CREATE FUNCTION "commercial_catalog_child_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  version_status "CommercialCatalogStatus";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% é somente inserção', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() <= 1 THEN
      RAISE EXCEPTION '% é somente inserção', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."catalogVersionId" IS NOT NULL THEN
    SELECT "status" INTO version_status FROM "CommercialCatalogVersion" WHERE "id" = NEW."catalogVersionId" FOR SHARE;
    IF version_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'Itens só podem ser incluídos em versão do catálogo em rascunho' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialPriceRevision_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "CommercialPriceRevision"
FOR EACH ROW EXECUTE FUNCTION "commercial_catalog_child_guard"();
CREATE TRIGGER "CommercialDiscount_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "CommercialDiscount"
FOR EACH ROW EXECUTE FUNCTION "commercial_catalog_child_guard"();

-- Qualquer criação ou mudança de preço de plano fica no histórico, venha de onde vier.
CREATE FUNCTION "plan_price_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."priceCents" IS NOT DISTINCT FROM OLD."priceCents" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "CommercialPriceRevision" ("itemKind", "itemKey", "amountCents", "previousAmountCents", "source")
  VALUES ('PLAN', NEW."name"::text, NEW."priceCents", CASE WHEN TG_OP = 'UPDATE' THEN OLD."priceCents" END, 'PLAN_UPDATE');
  RETURN NULL;
END;
$$;
CREATE TRIGGER "Plan_price_history"
AFTER INSERT OR UPDATE OF "priceCents" ON "Plan"
FOR EACH ROW EXECUTE FUNCTION "plan_price_history"();

-- Snapshot das condições comerciais ao criar a assinatura ou trocar de plano, por qualquer caminho
-- (checkout, webhook, simulação, onboarding). D4: até o MOD-03, toda assinatura preserva o acesso
-- integral de hoje (LEGACY_FULL_ACCESS); nenhuma restrição retroativa.
CREATE FUNCTION "subscription_commercial_snapshot"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."planId" IS NOT DISTINCT FROM OLD."planId" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "SubscriptionCommercialSnapshot" (
    "subscriptionId", "orgId", "planId", "planName", "planDisplayName", "priceCents",
    "limitsJson", "featuresJson", "catalogVersionId", "entitlementPolicy", "migrationKey", "reason"
  )
  SELECT NEW."id", NEW."orgId", p."id", p."name", p."displayName", p."priceCents",
    p."limitsJson", p."featuresJson",
    (SELECT v."id" FROM "CommercialCatalogVersion" v WHERE v."status" = 'PUBLISHED' AND v."effectiveUntil" IS NULL LIMIT 1),
    'LEGACY_FULL_ACCESS', 'MOD-02b/2026-12-07',
    CASE WHEN TG_OP = 'INSERT' THEN 'SUBSCRIPTION_CREATED' ELSE 'PLAN_CHANGED' END
  FROM "Plan" p WHERE p."id" = NEW."planId";
  RETURN NULL;
END;
$$;
CREATE TRIGGER "Subscription_commercial_snapshot"
AFTER INSERT OR UPDATE OF "planId" ON "Subscription"
FOR EACH ROW EXECUTE FUNCTION "subscription_commercial_snapshot"();

-- Snapshots são imutáveis; só saem em cascata com a assinatura.
CREATE FUNCTION "subscription_commercial_snapshot_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'Snapshots comerciais são imutáveis' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "SubscriptionCommercialSnapshot_guard"
BEFORE UPDATE OR DELETE ON "SubscriptionCommercialSnapshot"
FOR EACH ROW EXECUTE FUNCTION "subscription_commercial_snapshot_guard"();

-- ─── Dados iniciais ───────────────────────────────────────────────────────────

-- Versão semente = definição do código (apps/api/src/common/commercial/commercial-catalog.ts),
-- JSON canônico e hash conferidos pelo teste commercial-catalog-migration.spec.ts.
-- Entra como rascunho para receber os preços e passa a PROPOSAL: exibida como proposta, não vendável.
INSERT INTO "CommercialCatalogVersion" ("version", "status", "definitionJson", "contentHash", "notes")
VALUES (
  '2026-12-07.modular-v2',
  'DRAFT',
  $catalog${"addons":[{"availability":"available","billing":"recurring","id":"usuario_adicional","name":"Usuário adicional","priceCents":990,"unit":"usuário/mês"},{"availability":"unavailable","billing":"usage","id":"creditos_whatsapp","name":"Créditos de WhatsApp","priceCents":null,"unit":"pacote"},{"availability":"unavailable","billing":"usage","id":"emissao_fiscal","name":"Emissão fiscal","priceCents":null,"unit":"documento"},{"availability":"unavailable","billing":"recurring","id":"armazenamento_adicional","name":"Armazenamento adicional","priceCents":null,"unit":"GB/mês"},{"availability":"unavailable","billing":"recurring","id":"empresa_adicional","name":"Empresa adicional","priceCents":null,"unit":"empresa/mês"},{"availability":"unavailable","billing":"recurring","id":"integracoes_premium","name":"Integrações premium","priceCents":null,"unit":"integração/mês"},{"availability":"unavailable","billing":"usage","id":"creditos_ia","name":"Créditos de inteligência artificial","priceCents":null,"unit":"pacote"},{"availability":"unavailable","billing":"usage","id":"implantacao_assistida","name":"Implantação assistida","priceCents":null,"unit":"projeto"}],"billingInterval":"month","core":{"description":"Base obrigatória do plano personalizado.","id":"core","includedUsers":2,"includes":["Dois usuários","Infraestrutura da plataforma","Segurança e autenticação","Configurações da empresa","Permissões fundamentais","Isolamento de dados","Auditoria interna","Acesso à plataforma","Cadastro básico de clientes"],"name":"Nexo Core","priceCents":3990},"currency":"BRL","modules":[{"availability":"partial","availabilityNote":"Funil de oportunidades e leads ainda não disponível.","description":"Orçamentos, indicações e relacionamento com clientes.","id":"comercial_crm","includes":["/quotes","/referrals"],"name":"Comercial e CRM","priceCents":1990,"requires":[]},{"availability":"available","description":"Agenda, ordens de serviço, aceite, retornos e catálogo de serviços.","id":"gestao_servicos","includes":["/appointments","/calendar","/service-orders","/service-catalog"],"name":"Gestão de serviços","priceCents":2490,"requires":[]},{"availability":"available","availabilityNote":"Pagamentos integrados dependem de provedor configurado.","description":"Cobranças, pagamentos, despesas, faturas, razão e saúde financeira.","id":"financeiro","includes":["/finance","/expenses","/invoices","/financial-ledger","/financial-health"],"name":"Financeiro","priceCents":2990,"requires":[]},{"availability":"available","description":"Produtos, variações, kits, contagens, movimentações e histórico de preço e custo.","id":"estoque_produtos","includes":["/inventory"],"name":"Estoque e produtos","priceCents":2490,"requires":[]},{"availability":"available","description":"Fornecedores, pedidos de compra e recebimentos.","id":"compras_fornecedores","includes":["/purchases"],"name":"Compras e fornecedores","priceCents":1990,"requires":["estoque_produtos"]},{"availability":"available","availabilityNote":"Validado em ambiente local; homologação pendente. Cobrança do pedido usa o Financeiro, se contratado.","description":"Pedidos de venda, caixa, separação, expedição, devoluções e monitor de vendas.","id":"vendas_pdv","includes":["/sales-orders","/pos","/picking"],"name":"Vendas e PDV","priceCents":null,"requires":["estoque_produtos"]},{"availability":"partial","availabilityNote":"Sem emissão: a emissão por provedor é cobrada por consumo, à parte.","description":"Organização de documentos fiscais: rascunhos e notas de entrada vinculadas às compras.","id":"gestao_fiscal","includes":["/fiscal"],"name":"Gestão fiscal","priceCents":null,"requires":[]},{"availability":"unavailable","availabilityNote":"Em preparação. Ainda não há anúncios, canais nem integração com marketplaces.","description":"Anúncios e integração com marketplaces e lojas virtuais.","id":"ecommerce","includes":[],"name":"E-commerce","priceCents":3990,"requires":["vendas_pdv","financeiro"]},{"availability":"available","description":"Pessoas, atribuições, trilhas, avaliações e disponibilidade.","id":"gestao_equipe","includes":["/people"],"name":"Gestão de equipe","priceCents":1990,"requires":[]},{"availability":"partial","availabilityNote":"Os indicadores se limitam aos módulos contratados.","description":"Painel executivo, curva ABC e indicadores comerciais.","id":"inteligencia_empresarial","includes":["/executive-dashboard","/commercial-insights"],"name":"Inteligência empresarial","priceCents":2990,"requires":[]},{"availability":"available","description":"Rotinas de governança, risco e ações corretivas.","id":"governanca_avancada","includes":["/governance"],"name":"Governança avançada","priceCents":2490,"requires":["gestao_equipe"]},{"availability":"external_provider","availabilityNote":"Exige conta no provedor oficial.","description":"Conversas, modelos e mensagens ligadas à operação.","excludedCosts":"Tarifas das mensagens cobradas à parte, conforme o provedor.","id":"whatsapp","includes":["/whatsapp"],"name":"WhatsApp","priceCents":1990,"requires":[]}],"planComposition":[{"modules":["comercial_crm","gestao_servicos"],"plan":"FREE","validated":false},{"modules":["comercial_crm","gestao_servicos","financeiro","estoque_produtos","gestao_equipe"],"plan":"STARTER","validated":false},{"modules":["comercial_crm","gestao_servicos","financeiro","estoque_produtos","compras_fornecedores","vendas_pdv","gestao_fiscal","gestao_equipe","inteligencia_empresarial","whatsapp"],"plan":"PRO","validated":false},{"modules":["comercial_crm","gestao_servicos","financeiro","estoque_produtos","compras_fornecedores","vendas_pdv","gestao_fiscal","gestao_equipe","inteligencia_empresarial","governanca_avancada","whatsapp"],"plan":"BUSINESS","validated":false}],"trialDays":15,"users":{"max":100,"min":2},"version":"2026-12-07.modular-v2"}$catalog$::jsonb,
  '62e99b3a7a4f3fe5d97d741772920b65b347303955dd059dcd30e8c3e7dc3a27',
  'Proposta Nexo Modular V2 (MOD-02b). Valores sujeitos à auditoria econômica (MOD-08).'
);

INSERT INTO "CommercialPriceRevision" ("catalogVersionId", "itemKind", "itemKey", "amountCents", "source")
SELECT v."id", item.kind, item.key, item.amount, 'CATALOG_VERSION'
FROM "CommercialCatalogVersion" v
CROSS JOIN (VALUES
  ('CORE'::"CommercialItemKind", 'core', 3990),
  ('MODULE'::"CommercialItemKind", 'comercial_crm', 1990),
  ('MODULE'::"CommercialItemKind", 'gestao_servicos', 2490),
  ('MODULE'::"CommercialItemKind", 'financeiro', 2990),
  ('MODULE'::"CommercialItemKind", 'estoque_produtos', 2490),
  ('MODULE'::"CommercialItemKind", 'compras_fornecedores', 1990),
  ('MODULE'::"CommercialItemKind", 'vendas_pdv', NULL),
  ('MODULE'::"CommercialItemKind", 'gestao_fiscal', NULL),
  ('MODULE'::"CommercialItemKind", 'ecommerce', 3990),
  ('MODULE'::"CommercialItemKind", 'gestao_equipe', 1990),
  ('MODULE'::"CommercialItemKind", 'inteligencia_empresarial', 2990),
  ('MODULE'::"CommercialItemKind", 'governanca_avancada', 2490),
  ('MODULE'::"CommercialItemKind", 'whatsapp', 1990),
  ('ADDON'::"CommercialItemKind", 'usuario_adicional', 990),
  ('ADDON'::"CommercialItemKind", 'creditos_whatsapp', NULL),
  ('ADDON'::"CommercialItemKind", 'emissao_fiscal', NULL),
  ('ADDON'::"CommercialItemKind", 'armazenamento_adicional', NULL),
  ('ADDON'::"CommercialItemKind", 'empresa_adicional', NULL),
  ('ADDON'::"CommercialItemKind", 'integracoes_premium', NULL),
  ('ADDON'::"CommercialItemKind", 'creditos_ia', NULL),
  ('ADDON'::"CommercialItemKind", 'implantacao_assistida', NULL)
) AS item(kind, key, amount)
WHERE v."version" = '2026-12-07.modular-v2';

-- Linha de base dos planos tradicionais: os valores que estão no banco agora, sem alteração.
INSERT INTO "CommercialPriceRevision" ("catalogVersionId", "itemKind", "itemKey", "amountCents", "source")
SELECT v."id", 'PLAN', p."name"::text, p."priceCents", 'PLAN_BASELINE'
FROM "CommercialCatalogVersion" v CROSS JOIN "Plan" p
WHERE v."version" = '2026-12-07.modular-v2';

UPDATE "CommercialCatalogVersion" SET "status" = 'PROPOSAL' WHERE "version" = '2026-12-07.modular-v2';

-- D4: snapshot de linha de base de toda assinatura existente, com o plano e o preço persistidos hoje.
-- Não altera a assinatura, não cobra e não restringe acesso.
INSERT INTO "SubscriptionCommercialSnapshot" (
  "subscriptionId", "orgId", "planId", "planName", "planDisplayName", "priceCents",
  "limitsJson", "featuresJson", "catalogVersionId", "entitlementPolicy", "migrationKey", "reason"
)
SELECT s."id", s."orgId", p."id", p."name", p."displayName", p."priceCents",
  p."limitsJson", p."featuresJson", NULL, 'LEGACY_FULL_ACCESS', 'MOD-02b/2026-12-07', 'LEGACY_BASELINE'
FROM "Subscription" s JOIN "Plan" p ON p."id" = s."planId";

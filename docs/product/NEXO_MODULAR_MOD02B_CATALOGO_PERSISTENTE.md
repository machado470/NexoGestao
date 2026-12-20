# Nexo Modular — MOD-02b: catálogo comercial persistente

**Data:** 07/12/2026 (BRT)  
**Base:** branch empilhada sobre a PR #1311 (MOD-02a), que parte de `main` em `d8da7f7`. Ordem de merge: #1310 → #1311 → esta PR.  
**Migração:** `20261221090000_commercial_catalog_persistence` (a última existente é `20261220090000_product_image_url`; nenhuma PR aberta traz migração).

## 1. Verificações pedidas antes do lote

### 1.1 PRs #1310 e #1311

| PR | Conflitos | Dependência | CI real (GitHub Actions) |
|---|---|---|---|
| #1310 (docs MOD-01) | nenhum (`mergeable: true`) | nenhuma | `quality-gates`, `build`, `disposable-compose` e `disposable-railway` verdes em `855a694`. |
| #1311 (MOD-02a) | nenhum | nenhuma | **Falhou** em `da22841`: `apps/api typecheck` — `commercial-catalog.ts(433,22) TS2322`. A API compila sem `strictNullChecks`, e `if (!selection.ok)` não estreitava a união. Corrigido em `4d6bfa1` (narrowing por `in`). Todos os jobs ficaram verdes: suíte completa da API 2.046 testes aprovados (296 ignorados), web 175 arquivos aprovados, integração real 249 aprovados (33 ignorados). |

### 1.2 Preços persistidos em homologação e Stripe em modo teste — **não verificados**

Desta sessão não foi possível acessar a homologação: o proxy de rede recusou `web-homologacao-9ab00b54.up.railway.app`, a leitura web não retornou conteúdo, a extensão do Chrome estava desconectada, e não há credencial do banco nem da Stripe. Nenhum valor foi inferido.

Para fechar este item, rode o novo script **somente leitura** (recusa chave live e não grava nada):

```bash
DATABASE_URL=<homologação> STRIPE_SECRET_KEY=sk_test_... \
STRIPE_PRICE_STARTER=price_... STRIPE_PRICE_PRO=price_... STRIPE_PRICE_BUSINESS=price_... \
pnpm commercial:verify-prices
```

Ou, direto no banco: `SELECT name, "displayName", "priceCents" FROM "Plan" ORDER BY "priceCents";`

Resultado esperado se o deploy da #1308 chegou à homologação: 0 / 7990 / 13990 / 29990. Se a Stripe de teste ainda tiver 9900 / 19900 / 39900, o checkout desses planos está bloqueado pela proteção de preço divergente (comportamento seguro).

### 1.3 Efeitos do `upsert` em `PlansService.onModuleInit`

Até esta PR, a cada boot a API executava `plan.upsert` dos quatro planos com `update: { displayName, priceCents, limitsJson, featuresJson }` vindos de `default-plan-definitions.ts`. Consequências, pelo código:

1. **Preços trocados sem migração.** O commit `d92d5b6` (PR #1308) mudou 99/199/399 para 79,90/139,90/299,90; o primeiro boot depois do deploy gravou esses valores no banco. Não há como datar isso pelo banco, porque `Plan` não tem `updatedAt` nem histórico.
2. **Assinaturas existentes passaram a exibir o preço novo.** `Subscription` não guardava o preço contratado; tudo lia `Plan.priceCents`.
3. **Cobrança real não muda.** A Stripe cobra pelo `price` da assinatura; o webhook registra `amount_paid`/`amount_due` da fatura, não o preço do banco. O descompasso é de exibição e de checkout.
4. **Checkout novo pode estar bloqueado.** `createCheckoutSession` exige `unit_amount` da Stripe igual a `Plan.priceCents`.
5. **Ajustes manuais eram revertidos.** Qualquer mudança de preço, limite ou feature direto no banco voltava no deploy seguinte.
6. **Limites e features também eram regravados**, embora os valores atuais coincidam com os anteriores.

### 1.4 Comércio, PDV, pedidos, expedição e estoque — reconciliação

A auditoria MOD-01 dizia "E-commerce não existe no código". O Plano Mestre (§10.5 e seguintes) e o repositório mostram mais nuance:

| Frente (Plano Mestre §10) | Estado registrado | Evidência no repositório | Módulo |
|---|---|---|---|
| ECOM-01–06 catálogo, variações, kits, contagem, compras, custos | Validado localmente | `apps/api/src/commerce/*`, `InventoryProduct`, `Supplier`, `PurchaseOrder`, `ProductCostRevision` | Estoque e produtos; Compras e fornecedores |
| ECOM-07 pedidos de venda | Validado localmente; PR #1246 mergeada | `sales-orders.ts`, `SalesOrder*` | **Vendas e PDV** |
| ECOM-11 separação e envios | Validado localmente | `shipments`, `/picking` | **Vendas e PDV** |
| ECOM-12 devoluções | Validado localmente | `sales-returns`, `SalesReturn*` | **Vendas e PDV** |
| ECOM-13 cobrança do pedido | Validado localmente | `FinanceService.createCharge` | Vendas e PDV + Financeiro |
| ECOM-14 monitor de vendas | Validado localmente | `sales-monitor.ts` | **Vendas e PDV** |
| ECOM-15/16 ABC e indicadores | Validado localmente; aguarda aprovação visual | `/commercial-insights` | Inteligência empresarial |
| ECOM-18/19 reposição, endereço | Validado localmente | `commerce/*` | Estoque e produtos |
| ECOM-20 PDV e caixa | Validado localmente | `pos.ts` (usa `SalesOrdersService`), `CashRegisterSession` | **Vendas e PDV** |
| ECOM-21 saúde da Outbox | Validado localmente | Cockpit Operacional | Core |
| ECOM-08/09 anúncios e conectores de marketplace | **Não implementado** | — | **E-commerce (indisponível)** |
| ECOM-10 emissão fiscal por provedor | **Não implementado**; só `FiscalDraft` | `/fiscal` | Gestão fiscal (parcial) + Emissão fiscal (consumo) |
| ECOM-17 central analítica de canais | **Não implementado** | — | E-commerce |

Conclusão: o ciclo interno de mercadorias existe e foi validado localmente; falta o canal externo (anúncios, marketplaces, loja). Dependências auditadas: PDV é construído sobre `SalesOrdersService`; pedidos reservam e baixam estoque (`StockReservation`/`StockMovement`) → **Vendas e PDV exige Estoque e produtos**. A cobrança do pedido usa o Financeiro, mas é opcional → dependência não obrigatória. E-commerce exigirá Vendas e PDV e Financeiro.

## 2. Decisões adotadas (propostas de arquitetura)

| Decisão | Como entrou no catálogo |
|---|---|
| **D1** Cadastro básico de clientes no Core; recursos avançados no CRM | Core inclui "Cadastro básico de clientes"; CRM cobre orçamentos, indicações e o funil futuro (`/customers` saiu do CRM). |
| **D2** Vendas e PDV como módulo próprio | Novo módulo `vendas_pdv` (pedidos, caixa, separação, expedição, devoluções, monitor), disponível com validação local e homologação pendente, **preço a definir** (não selecionável). |
| **D3** Gestão fiscal separada da emissão tarifada | Módulo `gestao_fiscal` (parcial, preço a definir) e adicional de consumo `emissao_fiscal` (indisponível, depende de provedor). |
| **D4** Direitos existentes preservados, migração versionada | Snapshot imutável de cada assinatura com `entitlementPolicy = LEGACY_FULL_ACCESS` e `migrationKey = MOD-02b/2026-12-07`. Nenhum bloqueio, nenhuma cobrança, nenhuma alteração em `Plan`/`Subscription`. |
| **D5** Composição dos planos tradicionais | `planComposition` interna, `validated: false`, coerente com as dependências; não é exposta na API pública nem aplicada. O Core (segurança, isolamento, permissões, auditoria) vale para todos os planos. |

## 3. O que a PR implementa

- **Tabelas** `CommercialCatalogVersion`, `CommercialPriceRevision`, `CommercialDiscount`, `SubscriptionCommercialSnapshot` e enums de estado, item e origem de preço.
- **Estados de publicação** `DRAFT → PROPOSAL → PUBLISHED → RETIRED`, com vigência (`effectiveFrom`/`effectiveUntil`), `publishedAt` e `retiredAt`.
- **Garantias no banco** (não dependem do serviço):
  - conteúdo e hash imutáveis fora de rascunho;
  - transições validadas;
  - vigência publicada fixa e fim de vigência gravado uma única vez;
  - exclusão apenas de rascunho;
  - no máximo uma versão publicada em aberto (índice parcial);
  - histórico de preços e descontos somente inserção, e só em versão rascunho;
  - toda criação ou mudança de `Plan.priceCents` vira linha `PLAN_UPDATE` no histórico;
  - snapshot automático ao criar a assinatura ou trocar de plano, por qualquer caminho (checkout, webhook, simulação, onboarding);
  - snapshots imutáveis, removidos só em cascata com a assinatura.
- **Dados iniciais:** versão `2026-12-07.modular-v2` gravada como `PROPOSAL`, idêntica à definição do código (JSON canônico e SHA-256 conferidos por teste); histórico de 21 itens; linha de base `PLAN_BASELINE` com os preços **atuais** do banco; snapshot `LEGACY_BASELINE` de toda assinatura existente.
- **Fim da sobrescrita no boot:** `PlansService` só cria planos ausentes (`update: {}`).
- **`CommercialCatalogService`:** lê a publicação vigente, senão a proposta mais recente, e só na falta de linha íntegra usa a semente do código. Confere hash, versão e estrutura. Também registra proposta, publica sob advisory lock, retira versões e consulta o histórico de preços.
- **Fonte única:** `GET /billing/catalog` devolve a versão vigente do banco e os planos de `getPlanCatalog` (a mesma origem de `/billing/plans`, usada pela página de preços e pela área interna). O configurador lê dessa rota; não há preço no frontend.
- **Script** `pnpm commercial:verify-prices`, somente leitura.

Não há endpoint de escrita novo. Publicação e retirada ficam no serviço, para a administração comercial do MOD-07.

## 4. Testes

| Arquivo | O que cobre |
|---|---|
| `commercial-catalog.spec.ts` | Catálogo válido com D1–D3, composição D5, imutabilidade, serialização canônica, dependências, preço nulo não vendável, visão pública sem dados internos. |
| `commercial-catalog-migration.spec.ts` | A migração grava exatamente a definição do código (JSON + hash), o histórico de cada item e não tem `UPDATE`/`DELETE` em `Plan`/`Subscription`. |
| `commercial-catalog.service.spec.ts` | Precedência publicada > proposta > semente; recusa de linha adulterada; banco indisponível; publicação, conflito de vigência e lock. |
| `plans.service.spec.ts` | Boot não sobrescreve planos. |
| `billing.controller.spec.ts` | `/billing/catalog` público com planos e sem dados internos. |
| `permissions-inventory` | Rota pública registrada (lote MOD-02a). |
| `test/integration/commercial-catalog-postgres.integration.spec.ts` (PostgreSQL real no CI) | Versão semente íntegra; SQL direto barrado (conteúdo, transição, exclusão, histórico, descontos); histórico de preço de plano; snapshots na criação e na troca de plano, imutáveis, cascata; publicações concorrentes (uma vence, índice parcial barra a segunda sem o lock); retirada; exclusão de rascunho em cascata. |

## 5. Riscos

| Risco | Mitigação |
|---|---|
| Preço da homologação já trocado pela #1308 | Não revertido automaticamente (seria outra mudança sem política). A linha de base registra o valor atual; a decisão de corrigir fica com o proprietário depois do script de conferência. |
| Snapshot `LEGACY_BASELINE` usa o preço atual, possivelmente já sobrescrito | Documentado; o valor efetivamente cobrado está nas faturas da Stripe (`BillingEvent`). |
| Trigger em `Subscription` afeta todos os fluxos | Só insere; não bloqueia nem altera a assinatura. Coberto por teste real. |
| Índices parciais e triggers fora do schema Prisma | Mesmo padrão das migrações existentes (`CashRegisterSession_one_open_per_operator`, histórico de preço de produto); a checagem de drift do CI cobre o restante. |
| Catálogo do banco inválido ou indisponível | A API cai na semente do código, sinalizada por `source: "code"`, e registra o motivo no log. |

**Rollback:** a migração é aditiva. Para reverter, remover triggers, funções, índices e as quatro tabelas, nessa ordem. `Plan` e `Subscription` não foram alterados.

## 6. Próximo lote

**MOD-03** — itens de assinatura e direitos efetivos, só depois de esta PR ser mergeada e homologada, com a conferência de preços (1.2) concluída. O MOD-03 troca a política `LEGACY_FULL_ACCESS` por uma nova `migrationKey` versionada, sem retirar direitos de quem já assina.

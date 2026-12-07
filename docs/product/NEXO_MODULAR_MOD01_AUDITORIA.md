# Nexo Modular — MOD-01: auditoria comercial e arquitetura

**Data:** 07/12/2026 (BRT)  
**Base consultada:** `main` em `d8da7f7` (merge da PR #1309). PRs de referência #1307, #1308 e #1309, todas mergeadas.  
**Natureza:** leitura de código, schema e documentação. Nenhum ambiente, banco, Stripe ou fatura foi consultado. Onde a conclusão depende de produção ou homologação, isso está marcado como **verificar**.

Legenda de disponibilidade usada no catálogo e nesta matriz:

- **Disponível:** rotas, modelo de dados, API e tela existem e estão em uso.
- **Parcial:** existe uma parte relevante, mas o módulo, como vendido, promete mais do que o código entrega.
- **Indisponível:** não há implementação; não pode ser contratado nem anunciado como disponível.
- **Provedor externo:** o código existe, mas depende de conta, contrato ou tarifa de terceiro.

## 1. Estruturas comerciais existentes

| Estrutura | Onde | O que faz hoje | Achado |
|---|---|---|---|
| `Plan` | `prisma/schema.prisma` | `name` (enum FREE/STARTER/PRO/BUSINESS), `displayName`, `priceCents`, `limitsJson`, `featuresJson`. | Sem versão, vigência, moeda ou histórico. Só aceita os quatro planos do enum; não representa módulo nem adicional. |
| `Subscription` | `prisma/schema.prisma` | Uma por organização (`orgId @unique`), um único `planId`, status, período e referências do provedor. | Não comporta itens (módulos, usuários extras). Não guarda o preço contratado: o valor efetivo é sempre o preço atual do `Plan`. |
| `TenantFeatureOverride` | `prisma/schema.prisma` + `CommercialPolicyService.upsertFeatureOverride` | Liga/desliga uma feature por organização, com motivo. Rota `PATCH /admin/commercial/tenants/:orgId/features/:featureKey` restrita a administrador da plataforma. | Reaproveitável como "override administrativo autorizado" do MOD-03. Falta autor e expiração; a trilha de auditoria precisa ser confirmada. |
| `default-plan-definitions.ts` | `apps/api/src/common/commercial/` | Fonte de preço, limites comerciais e features dos quatro planos. | Mudou para 79,90 / 139,90 / 299,90 em `d92d5b6` (PR #1308). |
| `PlansService.onModuleInit` | `apps/api/src/plans/plans.service.ts` | Em **todo boot**, faz `upsert` dos quatro planos com os valores do código. | **Risco alto.** O banco nunca é a fonte: qualquer ajuste feito no banco é sobrescrito no próximo deploy, e o deploy da #1308 trocou o `priceCents` em produção/homologação sem migração nem política para assinantes. **Verificar** os valores atuais no banco e nos preços Stripe (`STRIPE_PRICE_*`). A proteção de checkout compara Stripe × `Plan.priceCents`, então, se a Stripe ainda tiver os valores antigos, o checkout fica bloqueado (comportamento seguro, mas indisponível). |
| `CommercialPolicyService` | `apps/api/src/common/commercial/commercial-policy.service.ts` | Contexto comercial (plano, limites, features, overrides), `canUseFeature`, `enforceMeter`, `assertMeterInTransaction` com advisory lock, visão administrativa por tenant. | Mantém **uma segunda cópia** dos limites e features (`defaultPolicies`) com nomes antigos ("Basic", "Enterprise"). Usada como fallback quando o JSON do plano é inválido ou o `displayName` está vazio. `canUseFeature` libera tudo em `NODE_ENV=development`. |
| `subscription-access.ts` | mesmo diretório | Regra única de admissão por status (ACTIVE, TRIALING válido; bloqueia SUSPENDED, CANCELED, PAST_DUE), inclusive no SQL do despacho de WhatsApp. | Bom ponto de reaproveitamento para o motor de direitos. |
| `QuotasService` + `PLAN_LIMITS` | `apps/api/src/quotas/quotas.service.ts` | Terceira tabela de limites (clientes, agendamentos, mensagens, O.S., usuários, armazenamento) com os **valores antigos**. | Contagens **cumulativas** (todo o histórico) para agendamentos, O.S. e mensagens, que deveriam ser mensais; `storage` tem limite mas **não é medido**; BUSINESS usa `999999` como "ilimitado". Mensagens são limitadas duas vezes, com regras diferentes (aqui cumulativo; em `message_sends`, mensal). |
| `PlanGuard` / `@RequireQuota` | `apps/api/src/common/guards/plan.guard.ts` | Guard declarativo de quota. | **Não é usado em nenhuma rota.** As quotas são chamadas diretamente nos controllers/serviços (clientes, agendamentos, O.S., WhatsApp, finanças, automação, orçamentos). |
| Medidores comerciais | `CommercialMeterKey` | `automation_executions`, `message_sends`, `finance_critical_actions`, `configurable_automations`, mensais por mês UTC. | `configurable_automations` depende de `automationRule`, que não existe no client: o medidor sempre responde "indisponível". |
| `UsageMetric` | `prisma/schema.prisma` | Eventos de uso por organização/usuário. | Não alimenta quotas nem cobrança. Pode servir de base para MOD-09. |
| `BillingService` + Stripe | `apps/api/src/billing/billing.service.ts` | Checkout de um único preço por plano (`STRIPE_PRICE_STARTER/PRO/BUSINESS`), validação de preço divergente, webhooks com idempotência por `providerEventId`, reconciliação, cancelamento e modo de simulação. | Assinatura de **um item**: lê `subscription.items.data[0]`. Precisa evoluir para múltiplos itens no MOD-10. A idempotência e a proteção contra preço divergente devem ser preservadas. |
| `BillingEvent` | `prisma/schema.prisma` | Histórico de eventos do provedor por assinatura. | Reaproveitável como histórico financeiro; não registra mudança de catálogo. |
| BFF `billing` | `apps/web/server/routers/billing.ts` | `plans` (público), `availability`, `status`, `limits`, `checkout`, `cancel`. | O catálogo de módulos não existe na API. |
| `PricingPage` / `BillingPage` | `apps/web/client/src/pages/` | Planos e comparador lidos de `/billing/plans`. | Visual aprovado; a tabela comparativa mostra os limites comerciais do `limitsJson`. |
| `PersonalizedPlan` | `apps/web/client/src/components/marketing/PersonalizedPlan.tsx` | Configurador em quatro etapas. | **Preços do Core, dos módulos e do usuário extra fixos no frontend.** Sem dependências, sem disponibilidade; aceita módulos inexistentes (E-commerce). Gera apenas pedido de proposta. |
| Papéis e permissões | `apps/web/client/src/lib/rbac.ts`, `apps/api/src/auth/*` | RBAC por papel (ADMIN, MANAGER, STAFF, VIEWER, CONTRACTOR) e permissões por área (`catalog:*`, `inventory:manage`, `pos:*`, `fiscal:manage`, `finance:*`…). | Independente do plano, como deve ser. O direito efetivo do MOD-03 = direito comercial ∩ permissão do papel. |

## 2. Fontes duplicadas e divergentes

| Dado | Fontes | Situação |
|---|---|---|
| Preço dos planos | `default-plan-definitions.ts` → banco (`upsert` no boot) → Stripe (`STRIPE_PRICE_*`) | O código manda no banco. A Stripe é independente e só é confrontada no checkout. |
| Nome de exibição | `default-plan-definitions.ts` ("Starter", "Business") × `CommercialPolicyService.defaultPolicies` ("Basic", "Enterprise") × Plano Mestre Fase 05 ("Basic", "Enterprise") | Divergente. Hoje o fallback raramente aparece porque o banco recebe o nome do código. |
| Limites comerciais e features | `default-plan-definitions.ts` × `CommercialPolicyService.defaultPolicies` | Mesmos números, duas cópias. |
| Quotas operacionais | `QuotasService.PLAN_LIMITS` × proposta da `POLITICA_COMERCIAL_LANCAMENTO_V1.md` | Valores antigos em vigor; proposta não aplicada (correto até o MOD-04). |
| Preços modulares | `PersonalizedPlan.tsx` | Só existem no frontend. |
| Preços e limites do Plano Mestre (Fase 05) | Documento | Desatualizados (129,90 / 249,90 / 449,90). Precisam ser marcados como substituídos. |

## 3. Áreas do sistema × módulos propostos

Levantamento a partir das rotas de `apps/web/client/src/App.tsx`, do menu em `MainLayout.tsx`, dos módulos Nest em `apps/api/src` e dos modelos Prisma.

| Módulo proposto | Áreas e evidências no código | Disponibilidade | Dependências técnicas obrigatórias |
|---|---|---|---|
| **Nexo Core** | Autenticação, sessão, convites, organização e configurações (`/settings`, `/settings/access`), usuários e papéis, auditoria (`/audit`, `AuditEvent`), Timeline (`/timeline`), notificações, perfil, planos (`/billing`), dashboard. | Disponível | — |
| Comercial e CRM | Clientes (`/customers`), orçamentos (`/quotes`, `ServiceQuote*`), indicações (`/referrals`). | **Parcial:** não há funil, oportunidades, leads nem pipeline. | Clientes (ver decisão D1). |
| Gestão de serviços | Agendamentos e calendário (`/appointments`, `/calendar`, `AppointmentSeries`), O.S. (`/service-orders`, aceite, retornos, checklist, evidências, anexos), catálogo de serviços (`/service-catalog`), execução. | Disponível | Clientes (D1). |
| Financeiro | Cobranças e pagamentos (`/finance`, `Charge`, `Payment`, disputas, reembolsos), despesas, faturas, lançamentos (`Launch`), razão e conciliação (`/financial-ledger`), saúde financeira, alertas e relatórios programados. | Disponível; pagamentos integrados dependem de provedor. | — |
| Estoque e produtos | `/inventory`, `InventoryProduct`, categorias, marcas, kits e revisões, reservas, movimentações, ajustes, importação, histórico de preço e custo. | Disponível | — |
| Compras e fornecedores | `/purchases`, `Supplier`, `SupplierProduct`, `PurchaseOrder`, recebimentos. | Disponível | Estoque e produtos (recebimento movimenta estoque). |
| E-commerce | Nenhuma loja virtual, anúncio ou integração com marketplace (ECOM-08/09/17 do Plano Mestre não implementados). O ciclo interno de mercadorias existe e foi para Vendas e PDV. | **Indisponível** | Vendas e PDV; Financeiro. |
| Gestão de equipe | `/people`, `Person`, atribuições, trilhas, avaliações, disponibilidade e exceções. | Disponível | — |
| Inteligência empresarial | `/executive-dashboard`, `/commercial-insights` (curva ABC), relatórios, risco. | **Parcial:** a profundidade dos indicadores depende dos módulos ativos; o dashboard executivo "new" ainda está em evolução. | Nenhuma obrigatória; os indicadores se limitam aos módulos contratados. |
| Governança avançada | `/governance`, `GovernanceRun`, `RiskSnapshot`, ações corretivas, motor de enforcement. | Disponível | Gestão de equipe (o motor de governança lê `Person`, trilhas e avaliações). |
| WhatsApp | `/whatsapp`, conversas, templates, mensagens, webhooks, conta de provedor. | **Provedor externo:** exige conta Meta/provedor e tarifas por mensagem, que **não** estão no valor do módulo. | — |

## 4. Funcionalidades existentes que a divisão não contempla

| Funcionalidade | Evidência | Recomendação |
|---|---|---|
| Cadastro de clientes | `Customer` é usado por serviços, financeiro, orçamentos, WhatsApp e fiscal. | **D1:** decidir se o cadastro básico fica no Core (recomendado) e o CRM cobre orçamentos, indicações e o futuro funil. Caso contrário, quase todo cliente seria obrigado a contratar o CRM. |
| PDV e caixa | `/pos`, `CashRegisterSession`, `CashMovement`, `PosPayment`, `PosRefund` (ECOM-20, validado localmente). | **D2 adotada:** módulo "Vendas e PDV". |
| Pedidos de venda, separação, expedição e devoluções | `/sales-orders`, `/picking`, `SalesOrder*`, `Shipment*`, `SalesReturn*` (ECOM-07, 11, 12, 14, validados localmente). | **D2 adotada:** "Vendas e PDV", que exige Estoque e produtos. Reconciliação completa no doc MOD-02b. |
| Notas fiscais | `/fiscal`, `FiscalDraft` (rascunho, sem emissão por provedor). | **D3:** tratar como adicional de consumo (MOD-09, "documentos fiscais") com emissão via provedor contratado. Hoje é **parcial/provedor externo**. |
| Automações configuráveis | `automation.service.ts` responde 503; medidor `configurable_automations` indisponível. | Não vender. Manter fora do catálogo até existir. |
| Webhooks e integrações | `WebhookEndpoint`, `WebhookDelivery`. | Encaixar em "Integrações premium" (MOD-09). |
| Usuários além de 2 | `User`, convites. | Adicional "Usuário extra" (proposta R$ 9,90). |
| Armazenamento | Limite declarado, não medido. | Implementar medição antes de vender adicional (MOD-04/MOD-09). |

## 5. Matriz atual por plano (o que o código aplica hoje)

| Direito | FREE | STARTER | PRO | BUSINESS | Onde é aplicado |
|---|---:|---:|---:|---:|---|
| Mensalidade no código | R$ 0 | R$ 79,90 | R$ 139,90 | R$ 299,90 | `default-plan-definitions.ts` → banco no boot |
| Clientes (total) | 5 | 30 | 100 | sem limite | `QuotasService` |
| Agendamentos (total, não mensal) | 20 | 200 | 2.000 | sem limite | `QuotasService` |
| O.S. (total, não mensal) | 10 | 100 | 1.000 | sem limite | `QuotasService` |
| Mensagens WhatsApp (total) | 50 | 500 | 5.000 | sem limite | `QuotasService` |
| Usuários | 2 | 5 | 10 | sem limite | `QuotasService` |
| Armazenamento (MB) | 100 | 500 | 5.000 | sem limite | declarado, **não medido** |
| Envios de mensagem/mês | 300 | 2.000 | 8.000 | 50.000 | `CommercialPolicyService` |
| Execuções de automação/mês | 200 | 2.500 | 15.000 | 100.000 | `CommercialPolicyService` |
| Ações financeiras críticas/mês | 100 | 800 | 4.000 | 20.000 | `CommercialPolicyService` |
| Automação avançada / integrações premium / limites altos | não | não | sim | sim | `featuresJson` |
| Suporte prioritário | não | não | não | sim | `featuresJson` (sem efeito técnico) |
| Acesso por área (serviços, estoque, PDV, fiscal…) | todas | todas | todas | todas | **Nenhum bloqueio por plano.** Só papel/permissão. |

A última linha é o ponto central para o MOD-03: hoje nenhum plano restringe áreas. Ligar a restrição por módulo afeta todos os clientes existentes e exige política de migração (grandfathering) antes de entrar em vigor.

## 6. Reaproveitar, corrigir, desenvolver

**Reaproveitar:** `Plan`, `Subscription`, `TenantFeatureOverride`, `subscriptionAccess`, advisory lock dos medidores, `BillingEvent` e idempotência de webhook, proteção contra preço divergente no checkout, rota pública `/billing/plans` e BFF, RBAC existente.

**Corrigir (sem mudar direitos):**

1. `PlansService` não deve sobrescrever preço no boot depois que o catálogo for persistido (MOD-02b). Até lá, documentar o comportamento.
2. Eliminar a cópia de defaults do `CommercialPolicyService` e os nomes "Basic"/"Enterprise" (MOD-02a).
3. Marcar no Plano Mestre a tabela da Fase 05 como substituída.
4. `PlanGuard` sem uso: remover ou adotar no MOD-03.

**Desenvolver:**

1. MOD-02a: catálogo modular oficial versionado no backend, exposto pela API, com o configurador lendo dele.
2. MOD-02b: persistência do catálogo (versões, vigência, histórico de preços) e fim do `upsert` no boot.
3. MOD-03: itens de assinatura e cálculo de direitos efetivos com verificação no backend.
4. MOD-04: quotas mensais × cumulativas, medição de armazenamento, limites propostos com migração.

## 7. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Preços do banco trocados no deploy da #1308 | Assinantes podem ver valor novo; checkout bloqueado se a Stripe estiver nos valores antigos. | Verificar homologação/produção; persistir o catálogo e parar o `upsert` no MOD-02b. |
| Ligar bloqueio por módulo | Clientes atuais perderiam áreas que usam. | Política de migração: assinaturas existentes recebem os módulos equivalentes ao plano atual. |
| E-commerce anunciado no configurador | Venda de algo inexistente. | Catálogo marca como indisponível; o configurador não permite seleção. |
| WhatsApp e fiscal com custo variável | Margem negativa por consumo. | Separar tarifas como consumo com limite e autorização (MOD-09). |
| Preço modular sem validação econômica | Margem abaixo da meta de 70%. | Catálogo publicado como `proposal`; aprovação depende do MOD-08. |

## 8. Decisões

Adotadas como proposta em 07/12/2026 — ver Plano Mestre §12.3. Texto original da pendência:

- **D1:** cadastro de clientes no Core ou no CRM.
- **D2:** PDV, pedidos de venda e expedição como módulo próprio ("Vendas e PDV") ou dentro de Estoque.
- **D3:** notas fiscais como adicional de consumo, módulo ou ambos.
- **D4:** política de migração das assinaturas atuais quando o bloqueio por módulo existir.
- **D5:** correspondência entre planos tradicionais e módulos (quais módulos cada plano inclui) — necessária para o comparador inteligente do MOD-11.

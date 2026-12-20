# Nexo Modular — MOD-03a: fundação dos direitos comerciais

**Data:** 08/12/2026 (BRT)
**Base:** `main` em `3a0dbef` (merge da PR #1314), homologada: deploys `05aa2cfc…` (api) e `21373596…` (web) com `SUCCESS`.
**Migração:** nenhuma. **Restrições comerciais aplicadas:** nenhuma.

## 1. Escopo

O MOD-03 foi dividido em dois lotes:

| Lote | Escopo | Efeito sobre clientes |
|---|---|---|
| **MOD-03a** (este) | Classificação de toda rota da API por área comercial. Cálculo de direitos (módulos, capacidades do plano, situação da assinatura, overrides e política de migração). Direito efetivo = comercial ∩ papel. Leitura para a organização e para a plataforma, incluindo a projeção da composição proposta. | **Nenhum.** Todo módulo existente continua liberado (`LEGACY_FULL_ACCESS`). |
| MOD-03b | Itens de assinatura, nova `migrationKey` que troca a política legada com a equivalência aprovada (D4/D5), guarda de API e de URL ligada por decisão do proprietário. | Só depois de aprovação explícita. |

## 2. O que foi reaproveitado (sem segundo sistema)

| Peça existente | Uso no MOD-03a |
|---|---|
| `CommercialPolicyService.getContext` | Assinatura, plano, capacidades (`featuresJson`), limites (`limitsJson`) e overrides. Ganhou o modo `readOnly`: sem assinatura, resolve o FREE em memória **sem gravar**. O padrão (criar FREE) não mudou. |
| `subscriptionAccess` | Admissão pela situação da assinatura (ACTIVE, TRIALING válido; PAST_DUE, SUSPENDED, CANCELED e trial expirado recusados). Só é **reportada**, não aplicada a módulos. |
| `CommercialCatalogService.getCurrent` (MOD-02b) | Módulos, disponibilidade, dependências e composição dos planos (D5), da versão vigente no banco. |
| `SubscriptionCommercialSnapshot` (MOD-02b) | Política de direitos (`LEGACY_FULL_ACCESS`, `MOD-02b/2026-12-07`) do snapshot mais recente da organização. |
| `TenantFeatureOverride` | Overrides de módulo com a chave `module:<id>`, na mesma tabela e na mesma rota de administração. `getContext` ignora chaves desconhecidas, então não há efeito colateral nas features. |
| RBAC (`@Roles`, `RolesGuard`, `JwtAuthGuard`) | Papéis por área lidos dos metadados reais das rotas (`controllerRoutes`, extraído do inventário §35). Rota sem `@Roles` vale para todo papel **exceto CONTRACTOR**, como no `JwtAuthGuard`. Rotas sem sessão de usuário (`@Public()` ou sem `JwtAuthGuard`) **não contam** (correção do apontamento P2 do Codex na #1315). |
| `PlatformAdminGuard` | Projeção e impacto só para operadores da plataforma. |

## 3. Implementação

- **`commercial-entitlements.ts`** (função pura):
  - `COMMERCIAL_AREA_RULES` / `classifyRoutePath`: cada rota pertence ao **Core** ou a um dos 11 módulos com rotas, seguindo D1 (clientes no Core), D2 (Vendas e PDV) e D3 (fiscal). O prefixo mais específico vence em `/commerce`.
  - `resolveEntitlements`: devolve o **efetivo** (com a política legada, todo módulo existente concedido; módulos `unavailable` não têm o que conceder) e o **projetado** (composição do plano + overrides + fecho de dependências). Também lista `projectedLosses` (o que a composição proposta tiraria).
  - Uma política desconhecida é marcada `supported: false` e **preserva** o acesso.
  - `buildAreaRoles` / `moduleRoleAccess`: direito comercial ∩ papel.
  - `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`.
- **`CommercialEntitlementsService`**: monta o registro de papéis por área no boot (`DiscoveryService`) e avisa se alguma rota ficar sem área. Oferece `resolve(orgId)`, `forTenant(orgId, role)` e `projectionImpact()`, todos somente leitura.
- **Rotas:**

| Rota | Quem | O que devolve |
|---|---|---|
| `GET /commercial/entitlements` | Sessão da própria organização (mesmas regras de `/commercial/context`: CONTRACTOR sem acesso; organização vinda da sessão; `orgId`/`x-org-id` divergentes recusados) | Política, admissão, plano (capacidades e limites) e, por módulo: `granted`, `roleAllowed`, `allowed`. **Sem projeção nem composição** (D5 não publicada). |
| `GET /admin/commercial/tenants/:orgId/entitlements` | Operador da plataforma | Resolução completa, com projeção. |
| `GET /admin/commercial/entitlements/impact?limit=&cursor=` | Operador da plataforma | Uma página de organizações (padrão 100, máximo 500, cursor = `id`): quem perderia o quê se a composição proposta fosse aplicada, com totais da página por plano e módulo. Insumo da D4. |
| `GET /admin/commercial/entitlements/impact/summary` | Operador da plataforma | Totais de todas as organizações por plano e por módulo, sem lista nominal. |

## 4. Testes e evidências (08/12/2026)

| Camada | Arquivo | Resultado |
|---|---|---|
| Unidade (pura) | `commercial-entitlements.spec.ts` | 20 testes: classificação; legado preserva tudo nos 4 planos; projeção, perdas, overrides, dependências transitivas; política padrão e desconhecida; admissão; papel ∩ comercial; CONTRACTOR. |
| Unidade (serviço) | `commercial-entitlements.service.spec.ts`, `commercial-policy.service.spec.ts` | Modo `readOnly` não cria assinatura (o padrão continua criando); a visão do tenant não expõe projeção; compatibilidade nos 4 planos; impacto; rotas sem área. |
| Autorização / isolamento HTTP | `commercial-entitlements.http.spec.ts`, `platform-admin-http.spec.ts` | JWT real + `TenantAccessInterceptor`: a própria organização só; `?orgId=` e `x-org-id` de outra organização → 403; CONTRACTOR → 403 (regra existente); anônimo/forjado → 401. ADMIN de organização, MANAGER e ex-operador → 403 nas rotas de projeção e impacto; allowlist vazia bloqueia todos. |
| Inventário (§35) | `permissions-inventory.spec.ts` | **Toda rota da API classificada numa área** (regra nova, quebra se uma rota futura ficar sem área). As 3 rotas novas estão no inventário revisado, e as de projeção são só da plataforma. Refatoração de `controllerRoutes` sem mudar a fotografia. |
| Integração (PostgreSQL 16 real) | `test/integration/commercial-entitlements-postgres.integration.spec.ts` | Política lida do snapshot criado pelo trigger do MOD-02b. Organização sem assinatura: nenhuma assinatura criada. Isolamento de overrides entre organizações. Impacto sem nenhuma escrita (contagens de assinaturas, snapshots e overrides iguais). |
| Suítes completas | API unitária e integração real (PostgreSQL + Redis), incluindo isolamento multi-tenant (`canonical-operational-workflow`) | Unitária: **2.140 aprovados**, 280 ignorados, 0 falhas. Integração real: **260 aprovados**, 33 ignorados, 0 falhas. `pnpm typecheck` e `nest build` sem erros. |
| Boot real | `node dist/main.js` com PostgreSQL e Redis locais | A API subiu sem aviso de rota sem área. As rotas novas respondem 401 sem sessão. |

## 4.1 Ajustes depois do merge (08/12/2026)

**Apontamento P2 do Codex (#1315):** rotas sem sessão entravam no cálculo de papéis por área e liberavam o módulo para todo papel:

- callbacks do WhatsApp (`@Public()` com `@Roles()` vazio);
- webhook da Stripe em `/payments/webhook/stripe`;
- links de cliente em `/quote-approval` e `/service-acceptance`.

Resultado: STAFF, MANAGER e VIEWER viam o WhatsApp como `allowed`, mas as rotas autenticadas do WhatsApp são só de ADMIN.

Correção:

- o inventário marca `authenticated` = JWT e não `@Public()`, por classe ou por método;
- `buildAreaRoles` ignora rotas sem sessão.

O teste de regressão usa as rotas reais e falha no código anterior: WhatsApp = `ADMIN`, Financeiro = `ADMIN, MANAGER`, e o mapa com todas as rotas é igual ao mapa só com as autenticadas.

**Escala do relatório de impacto:** o relatório fazia cerca de 4 consultas por organização, em sequência. Agora:

- é paginado;
- tem número fixo de consultas por página: organizações, `getContextsReadOnly` (assinaturas com plano e overrides em lote, plano FREE uma vez), snapshot mais recente por organização (`distinct`) e catálogo uma vez;
- devolve o mesmo resultado da resolução individual, conferido em PostgreSQL real.

**Script somente leitura:** `pnpm commercial:entitlements-impact` (ou `node scripts/commercial/entitlements-impact.mjs [--tenants]`, no container da API). Reusa o serviço compilado, roda em transação `READ ONLY` e não imprime nomes de organizações. Teste local com 1.203 organizações: 0,4 s, contagens iguais antes e depois, e escrita recusada pelo banco.

**Execução na homologação: bloqueada.** Três motivos:

- `PLATFORM_ADMIN_USER_IDS` não está configurada lá, e alterar variáveis é vedado;
- o PostgreSQL é privado;
- `railway ssh` exige registrar uma chave SSH na conta do proprietário.

Quem destrava é o proprietário, de uma de duas formas:

- rodar o script no serviço `api` da homologação, depois do deploy deste lote;
- configurar a allowlist e chamar `GET /v1/admin/commercial/entitlements/impact/summary`.

**Revisão da classificação (para D4/D5):**

- **Dashboard:** `/dashboard` é Core na API, mas o item **Dashboard** do web (`/executive-dashboard`) é Inteligência empresarial no catálogo. Definir o painel básico no Core antes do MOD-03b.
- **`/risk`:** é Governança na API, mas `/risk/explain/person` aparece na tela de Pessoas. Avaliar uma subárea antes de aplicar.
- **Rotas sem sessão** (webhooks, callbacks, links de cliente) ficam fora de qualquer guarda de módulo.
- **`/finance`:** o catálogo lista `/finance`, que é redirecionamento; a página é `/finances` (ver MOD-06a).

## 4.2 Isolamento multi-tenant do relatório de impacto (P2 do Codex na #1316)

**Defeito:** nas rotas HTTP da plataforma, o `OrgContextInterceptor` grava a organização do operador no CLS. O middleware do `PrismaService` então troca todo filtro `orgId` (inclusive `orgId: { in: [...] }`) pela organização do operador. Efeitos:

- o lote do relatório tratava as assinaturas das outras organizações como inexistentes (FREE);
- os overrides e snapshots dessas organizações eram descartados;
- o detalhe `GET /admin/commercial/tenants/:orgId/entitlements` mostrava os dados da organização do operador.

O script e os testes de integração usavam `PrismaClient` direto e não pegavam isso.

**Correção:**

1. **Contexto explícito de leitura entre organizações.** `@PlatformCrossTenantRead()` (`PlatformCrossTenantReadInterceptor`) grava `platformCrossTenantRead` no CLS. Só as três rotas de projeção da plataforma o usam. O interceptor confere de novo a allowlist (`isPlatformAdminUser`, a mesma regra do `PlatformAdminGuard`) e falha fechado.
2. **O middleware só libera leituras** (`findMany`, `findFirst`, `findUnique`, `count`, `aggregate`, `groupBy`) com a marca. **Escritas continuam presas** à organização da sessão.
3. **Falha fechada no serviço:**
   - `projectionImpact`, `projectionImpactSummary` e `resolveForPlatform` recusam (403) uma requisição HTTP sem a marca, em vez de devolver números errados;
   - `resolve` recusa outra organização no escopo do tenant.

   Fora de HTTP (script, jobs), não há escopo de tenant.
4. **Inventário (§35):** toda rota com o interceptor precisa ser `GET`, autenticada, `ADMIN` e com `PlatformAdminGuard`, e a lista é exatamente a das três rotas de projeção.

**Teste HTTP real** (`test/integration/commercial-impact-tenant-scope-http.integration.spec.ts`): PostgreSQL, `PrismaService`, `OrgContextInterceptor` global, `TenantAccessInterceptor` e JWT real. Organizações:

- A: operador, STARTER, override `module:whatsapp`;
- B: PRO, override `module:governanca_avancada`, snapshot do trigger;
- C: sem assinatura.

O que o teste prova:

- **o defeito:** o lote sem o contexto devolve B como FREE, e com o contexto, PRO;
- relatório paginado e resumo iguais ao banco (planos de todas as organizações);
- detalhe de B com plano, política do snapshot e override de B, sem o override de A;
- nada gravado, nem assinatura para C;
- escrita com a leitura liberada atinge só A;
- o tenant continua vendo só a própria organização, e `?orgId` de outra recebe 403;
- a marca não vaza para a requisição seguinte;
- ADMIN de organização, STAFF, anônimo e allowlist vazia são recusados;
- o decorador sem o guarda falha fechado.

Com o middleware anterior, 4 dos 9 testes falham.

## 4.3 Visão comercial da plataforma (`GET /admin/commercial/tenants`)

A rota tinha o mesmo defeito de escopo, com um agravante: não estava em modo de leitura. Sob o escopo do tenant, toda organização aparecia com a assinatura, as capacidades e o consumo do operador. Se o operador não tivesse assinatura, `ensureDefaultSubscription` criava uma.

Correção, reaproveitando a #1317:
- `@PlatformCrossTenantRead()` na rota;
- `assertPlatformCrossTenantRead` (agora em `prisma/tenant-scope.ts`, compartilhado) no serviço;
- contexto por `getContextsReadOnly`;
- consumo em lote (`readUsageBatch`, uma consulta agrupada por fonte e mesmas regras de `readUsage`).

Nenhuma assinatura é criada. O formato da resposta não mudou.

Teste: `test/integration/commercial-admin-tenants-scope-http.integration.spec.ts`. Com o código anterior, 4 dos 5 falham.

## 5. O que não muda

- Nenhum cliente perde acesso. `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`, e não há guarda de módulo registrada.
- Sem migração. `Plan`, `Subscription`, snapshots, preços e Stripe não foram alterados. Os endpoints não gravam.
- A conciliação de preços da Stripe (homologação: banco 99/199/399 × Stripe de teste PRO R$ 1,00; STARTER/BUSINESS sem `price`) **continua como tarefa separada**, por decisão do proprietário.

## 6. Próximos passos

1. **MOD-03b:**
   - itens de assinatura;
   - nova `migrationKey` com a equivalência aprovada (D4/D5);
   - guarda de API usando `classifyRoutePath` + `resolveEntitlements` + `moduleRoleAccess`;
   - guarda de URL no web.

   Depende de: validação da composição D5 e da política de migração D4 pelo proprietário, usando o relatório `GET /admin/commercial/entitlements/impact` da homologação; e da aprovação para ligar a aplicação.
2. **MOD-06** (sidebar e navegação por módulo) pode consumir `GET /commercial/entitlements` desde já, sem esconder nada enquanto todos os módulos estiverem concedidos.
3. **MOD-04** (quotas) continua dependendo do MOD-03.
4. **Tarefa separada:** conciliação de preços banco × Stripe na homologação e conferência equivalente na produção.

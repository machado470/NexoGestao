# Nexo Modular — MOD-06a: fundação da navegação modular

**Data:** 08/12/2026 (BRT)
**Base:** `main` em `8a74095` (merge da PR #1315, MOD-03a), homologada: deploys `968710c4…` (web) e `81f3eb9f…` (api) com `SUCCESS`.
**Migração:** nenhuma. **Restrições comerciais aplicadas:** nenhuma. **Mudança visível no menu:** nenhuma.

## 1. Escopo

O MOD-06 foi dividido:

| Lote | Escopo | Efeito para o cliente |
|---|---|---|
| **MOD-06a** (este) | O web lê os direitos efetivos da API e liga cada item do menu ao Core ou a um módulo. O estado comercial fica disponível na navegação. | **Nenhum.** Todo item continua visível conforme o RBAC. |
| MOD-06b | Dashboard, busca e menu organizados por módulo; ocultar ou sinalizar áreas fora do plano. | Só depois do MOD-03b ligado pelo proprietário. |

## 2. O que foi reaproveitado

| Peça existente | Uso |
|---|---|
| `GET /commercial/entitlements` (MOD-03a) | Fonte única dos direitos efetivos da organização, já cruzados com o papel. |
| Catálogo vigente (`includes` de cada módulo, MOD-02a/02b) | Rotas do web de cada módulo. A API passou a devolvê-las por módulo (`routes`). **Não há segundo mapa** no web. |
| BFF tRPC (`billing`) e `nexoFetch` | Nova leitura `billing.entitlements`, com a sessão do usuário e o mesmo tratamento de erros. |
| `MainLayout` / `MobileAppNavigation` e `rbac.ts` | Mesmos componentes, mesmas seções e o mesmo filtro por papel. Nenhum componente visual novo. |

## 3. Implementação

- **API:** `ModuleEntitlement.routes` (rotas do catálogo que começam com `/`) e o mesmo campo na visão do tenant. Sem projeção nem composição.
- **BFF:** `billing.entitlements` (`protectedProcedure`):
  - lê `GET /commercial/entitlements`;
  - o contrato de saída é estrito: aceita só `enforcement.active`, `policy.key`, `catalogVersion`, `plan.code/name` e, por módulo, `id`, `name`, `availability`, `routes`, `granted`, `roleAllowed` e `allowed`. Qualquer outro campo é descartado;
  - papel sem leitura (403 da API, como CONTRACTOR) → `null`. Outras falhas são repassadas como erro.
- **Web:** `client/src/lib/commercial-navigation.ts` (funções puras):
  - `findRouteModule`: o prefixo mais específico vence, com casamento **por segmento** (`/finances` não casa com `/finance`);
  - `NAVIGATION_ROUTE_ALIASES`: `/finances` ← `/finance`, `/launches`, `/invoices`, `/expenses`, os mesmos redirecionamentos do `App.tsx` (um teste confere);
  - `describeNavigationRoute`: o estado do item é `core`, `included`, `not_included` ou `unknown` (sem dados = falha aberta);
  - `isNavigationItemVisible`: devolve a decisão do RBAC. O estado comercial só passaria a contar com `COMMERCIAL_NAVIGATION_HIDES_ITEMS = true` **e** `enforcement.active` na API. Os dois estão desligados;
  - `annotateNavigationSections` e `navigationCommercialAttributes`.
- **Layout:** `MainLayout` consulta `billing.entitlements` (sem nova tentativa, cache de 5 min) e anota as seções. Os botões do menu lateral e do menu móvel recebem `data-commercial-area` e `data-commercial-state`, sem efeito visual.

### Itens do menu por área (catálogo `2026-12-07.modular-v2`)

| Área | Itens |
|---|---|
| Core | Clientes, Timeline, Planos, Auditoria, Perfil, Configurações |
| Gestão de serviços | Agendamentos, Catálogo de serviços, Ordens de serviço, Calendário |
| Comercial e CRM | Orçamentos |
| Financeiro | Financeiro (`/finances`, por apelido), Razão e conciliação, Saúde financeira |
| Estoque e produtos | Estoque |
| Vendas e PDV | PDV, Pedidos de venda, Separação e envio |
| Compras e fornecedores | Compras |
| Gestão fiscal | Notas fiscais |
| Inteligência empresarial | **Dashboard** (`/executive-dashboard`), Indicadores comerciais |
| Gestão de equipe | Pessoas |
| Governança avançada | Governança |
| WhatsApp | WhatsApp |

## 4. Pontos para decisão (D5), sem mudança de comportamento

1. **Dashboard:** é a tela inicial, mas o catálogo o coloca em Inteligência empresarial; as rotas `/dashboard` da API são Core. Antes de ocultar qualquer coisa (MOD-06b), definir se o painel básico fica no Core e o executivo no módulo.
2. **Financeiro:** o `includes` do catálogo lista `/finance` (redirecionamento), não `/finances`. Corrigir numa próxima versão do catálogo. O conteúdo publicado é imutável, e o hash é conferido.

## 5. Testes (08/12/2026)

| Camada | Arquivo | Cobertura |
|---|---|---|
| Web (puro e contrato) | `client/src/lib/commercial-navigation.test.ts` | Todo item do menu lateral classificado com o **catálogo real**; política legada sem item fora do plano; apelidos conferidos no `App.tsx`; casamento por segmento e prefixo mais específico; estados `not_included`/`unknown`; **nunca oculta**, nem com aplicação declarada ativa; anotação sem perder itens; o layout usa o BFF em falha aberta. |
| BFF | `server/billing-entitlements.test.ts` | Lê `/commercial/entitlements` sem `orgId`; descarta projeção e campos internos; 403 → `null`; 500 e payload malformado → erro; exige sessão. |
| API | `commercial-entitlements.service.spec.ts` | A visão do tenant traz `routes` por módulo e continua sem projeção. |
| Suítes completas | web (vitest) e API | Web: **1.626 aprovados** (177 arquivos), `typecheck` e lint do Operating System sem bloqueio. API: unitária **2.148**, integração real **261**, `typecheck`. |

## 6. Próximos passos

1. **MOD-06b**, depois do MOD-03b: menu, busca e dashboard por módulo; decidir entre ocultar e sinalizar, com o ponto 1 da seção 4 resolvido.
2. Nova versão do catálogo com `/finances` no Financeiro, pelo fluxo do MOD-07a.

# Nexo Modular — sequência das seis PRs de correção dos acoplamentos A1–A7

> **Situação:** planejamento. **Nenhuma PR desta sequência foi aberta.**
> **DB-1, FI-1 e GV-1 são recomendações prioritárias pendentes de aprovação formal.** As PRs 2, 3 e 4 só começam depois da aprovação da alternativa correspondente.
> Detalha a §9 de `docs/product/NEXO_MODULAR_D4_D5_MATRIZ_DECISAO.md`. Os acoplamentos A1–A8 estão descritos na §3 da matriz.

## 1. Regras comuns às seis PRs

1. **Nenhuma arquitetura nova.** Toda correção reaproveita o que já existe:
   - `COMMERCIAL_AREA_RULES` e `classifyRoutePath`, em `apps/api/src/common/commercial/commercial-entitlements.ts`;
   - o inventário §35, em `apps/api/src/auth/permissions-inventory.spec.ts`, com a fotografia revisada;
   - `apps/web/client/src/lib/commercial-navigation.ts` (MOD-06a);
   - o fluxo de versões do catálogo (MOD-07a/07b);
   - o script de impacto `scripts/commercial/entitlements-impact.mjs`.
2. **Nenhuma restrição é ativada.** Os três controles continuam desligados em todas as PRs, e nenhum teste ou PR os liga:
   - `COMMERCIAL_ENTITLEMENTS_ENFORCED` = `false`;
   - `COMMERCIAL_NAVIGATION_HIDES_ITEMS` = `false`;
   - `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` = `false`.
3. **Compatibilidade com os clientes atuais.** As garantias valem para todas as PRs:
   - Nenhuma rota da API muda de caminho, método, papéis ou resposta.
   - Nenhum endereço do web deixa de funcionar. Os apelidos (`/dashboard`, `/finance` etc.) continuam.
   - A tela inicial e o menu ficam **iguais** para quem está em `legacy_full_access`, ou seja, todos hoje.
4. **Testes de regressão obrigatórios em toda PR:**
   - `pnpm --filter ./apps/api test` (unitários, incluindo o inventário §35);
   - `pnpm --filter ./apps/web test`;
   - `typecheck` dos dois apps;
   - os quatro workflows (`ci`, `api-docker`, `Production Compose validation`, `pages`);
   - os três checks exigidos da main (`disposable-compose`, `quality-gates`, `disposable-railway`).
5. **Uma PR por etapa,** pequena e reversível com a reversão do commit. Merge e deploy só com autorização do proprietário. Cada PR atualiza o Plano Mestre §12.5.
6. **Fora do escopo de todas as PRs:**
   - preços, Stripe, assinaturas, variáveis e serviços da Railway;
   - produção;
   - MOD-03b e MOD-06b.

## 2. Pré-condição (etapa 0, sem código)

Nada desta sequência começa antes de:
- o relatório de impacto ser executado pela O1 (`docs/operations/homologacao-impacto-o1-railway-ssh.md`) e **validado**;
- o proprietário aprovar formalmente, uma a uma, **DB-1**, **FI-1**, **GV-1** e a alternativa de **D4**.

Cada aprovação é registrada no Plano Mestre §12.5. A PR 1 não depende de alternativa nenhuma e pode vir antes, se o proprietário autorizar.

## 3. As seis PRs

### PR 1 — A7: rotas sem sessão nunca recebem guarda de módulo

| Item | Conteúdo |
|---|---|
| Depende de | Nenhuma aprovação de alternativa: fixa uma premissa já adotada no MOD-03a. |
| Branch sugerida | `claude/mod-a7-public-routes-guard-rule` |
| Arquivos | `commercial-entitlements.ts` (função pura nova), `permissions-inventory.spec.ts`, `commercial-entitlements.spec.ts` |
| Mudança | Função pura `commercialGuardApplies(route)`. Devolve `false` para rota sem sessão (`@Public()`, webhooks da Stripe e do WhatsApp, links de aprovação e aceite do cliente) e para rota do Core; `true` só para rota autenticada de módulo. **Não é usada por guarda nenhuma ainda.** Será a única regra que o MOD-03b vai consultar, para não haver segunda implementação. |
| Testes | (a) Inventário: todo `!authenticated` dá `false`. (b) Os webhooks (`POST /payments/webhook/stripe`, callbacks do WhatsApp) e os links públicos (`POST /quote-approval/respond|view`, `POST /service-acceptance/respond|view`) aparecem explicitamente. (c) Unitários por caso. |
| Compatibilidade | Zero efeito em execução: nada chama a função fora dos testes. |

### PR 2 — A2 e A5: GV-1 (só depois da aprovação de GV-1)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-gv1-route-rules` |
| Arquivos | `commercial-entitlements.ts` (`COMMERCIAL_AREA_RULES`), `commercial-entitlements.spec.ts`, `permissions-inventory.spec.ts` (fotografia) |
| Mudança | Duas regras mais específicas, **antes** de `/governance` e `/risk` (a primeira regra que casa vence): `/governance/operational-state` → `core` e `/risk/explain/person` → `gestao_equipe`. Rotinas, motor de risco, ações corretivas e a tela Governança continuam em `governanca_avancada`. |
| Testes | `classifyRoutePath` para as duas subrotas e para vizinhas que **não** mudam (`/governance/runs`, `/governance/runs/latest`, `/risk/customers/...`). Papéis por área (`buildAreaRoles`) iguais aos de antes nas outras áreas. Fotografia do inventário atualizada e revisada. |
| Compatibilidade | Muda só a classificação comercial, usada na projeção e no relatório. Papéis e guardas atuais da API não mudam. **Efeito esperado no relatório:** nenhum plano perde o painel por causa da Governança. |

### PR 3 — A1 e A8: DB-1 (depois da aprovação de DB-1 e da PR 2)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-db1-core-home` |
| Arquivos | `apps/web/client/src/App.tsx`, `AuthContext.tsx` (destino pós-login), uma página nova de tela inicial básica, `commercial-navigation.ts`, testes do web |
| Mudança | Tela inicial básica do Core, montada **só** com procedimentos que já existem: `dashboard.kpis`, `dashboard.alerts` e `dashboard.operationalState`. **Sem BFF nem rota de API nova.** O destino pós-login passa a vir de uma função pura `homeRouteFor(entitlements)`: com `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`, ou com Inteligência empresarial concedida, devolve `/executive-dashboard` (comportamento atual); só sem o módulo e com a navegação restrita ligada devolve a tela básica. O painel executivo continua em Inteligência empresarial. `/dashboard` e `/analytics` da API continuam Core (A8 resolvido pela separação). |
| Decisão pendente | O endereço da tela básica. **Proposta: `/inicio`**, mantendo `/dashboard` como apelido do painel executivo para não quebrar favoritos. A alternativa da matriz é reaproveitar `/dashboard`. |
| Testes | `homeRouteFor` com flag desligada, módulo concedido e módulo ausente. Teste de rota do `App.tsx`. `commercial-navigation` classifica a tela nova como `core` e `/executive-dashboard` como `inteligencia_empresarial`. Teste de componente com os três procedimentos simulados, incluindo erro parcial. |
| Compatibilidade | **Ninguém vê diferença hoje:** a flag está `false`, então todos continuam indo para `/executive-dashboard`. |

### PR 4 — A3: FI-1 (depois da aprovação de FI-1)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-fi1-service-charge-rules` |
| Arquivos | `commercial-entitlements.ts`, `commercial-entitlements.spec.ts`, `permissions-inventory.spec.ts` |
| Mudança | Regras ordenadas antes de `/finance` e `/payments`. **Exceções que continuam em `financeiro`:** `/finance/charges/stats`, `/finance/charges/revenue-by-month`, `/finance/charges/export`, `/finance/charges/automation`. **Ciclo da cobrança da OS, em `gestao_servicos`:** `/finance/charges` (listar, criar, ver, editar, cancelar, excluir, `pay`, `remind`), `/finance/payments/:id` e `/payments/charges` (listar e `pay`). O restante continua em `financeiro`: `overview`, `operational-queue`, `ledger`, despesas, lançamentos, faturas, `payments/checkout`. `POST /service-orders/:id/generate-charge` já é `gestao_servicos`. Webhook da Stripe: sem sessão (PR 1). |
| A confirmar na PR | Se `POST /payments/checkout` (ADMIN) pertence ao ciclo da OS. Hipótese: fica em `financeiro`. |
| Testes | Classificação por subrota, incluindo cada exceção. Papéis por área: `gestao_servicos` ganha ADMIN/MANAGER por união; o teste "financial routes ... only for finance readers" continua verde, pois os papéis das rotas não mudam. Integração em PostgreSQL: o fluxo OS → cobrança → recebimento numa projeção sem `financeiro` não tem nenhuma rota do fluxo classificada fora de `gestao_servicos`/`core`. |
| Compatibilidade | Só classificação. As rotas, os papéis e o web continuam iguais. A página `/finances` continua no módulo Financeiro. |

### PR 5 — A6: nova proposta de catálogo com `/finances` e os `includes` de DB-1 e FI-1 (depois das PRs 3 e 4)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-a6-catalog-proposal-v3` |
| Arquivos | `commercial-catalog.ts` (nova definição, por exemplo `2026-12-xx.modular-v3`), migração Prisma nova que registra a versão como **`PROPOSAL`** (mesmo formato de `20261221090000_commercial_catalog_persistence`), testes do catálogo e do web |
| Mudança | Os `includes` ficam assim: Financeiro com `/finances`, mantendo `/finance` como apelido; Core com a tela básica de DB-1; Inteligência empresarial com `/executive-dashboard`; Gestão de serviços com a cobrança da OS. **Preços idênticos** aos da versão atual. A versão `modular-v2` continua sendo a lida até uma publicação. |
| Autorização extra | A migração roda no `preDeploy`: grava uma linha `PROPOSAL` no banco da homologação no deploy automático e, **na produção, no próximo deploy da produção**. Não muda nada para clientes, mas é uma escrita de dados. **Exige autorização explícita do proprietário para o merge.** Publicar a proposta é outra decisão, com `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` e a tela MOD-07b. |
| Testes | `validateCommercialCatalog` sem erros. Diferença de preços igual a zero (mesmo cálculo da tela MOD-07b). Teste de migração na base descartável. Apelidos do web conferidos contra as rotas do `App.tsx`. |
| Compatibilidade | Nenhuma: a versão em vigor não muda. |

### PR 6 — R6: medição de uso por módulo no mesmo relatório (depois das PRs 2 a 4)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-r6-usage-in-impact-report` |
| Arquivos | `commercial-entitlements.service.ts` (uma etapa a mais por página do relatório), `entitlements-impact.mjs` (flag `--usage`), `commercial-entitlements-postgres.integration.spec.ts` |
| Mudança | Para cada organização da página, contagem **em lote** dos registros recentes (90 dias) das tabelas principais de cada módulo. Exemplos: OS e agendamentos para serviços; cobranças para o ciclo FI-1; despesas e lançamentos para o financeiro; produtos e movimentações para o estoque; pessoas para a equipe; execuções de governança. Mostra quem **perderia um módulo que usa** e alimenta D4 (clientes sazonais e sem histórico, §5.1 da matriz). **Sem segundo relatório** e sem rota nova. |
| Testes | Integração em PostgreSQL real: contagens conferidas, transação `READ ONLY` mantida e paginação sem N+1 (uma consulta por tabela por página). |
| Compatibilidade | Só leitura. O resumo atual não muda quando `--usage` não é passado. |

## 4. Ordem e paralelismo

```
0 (relatório O1 validado + aprovações)
 ├─ PR 1 (A7) ─────────────── pode vir antes da etapa 0, com autorização
 ├─ PR 2 (GV-1) ─┐
 │               ├─ PR 3 (DB-1) ─┐
 ├─ PR 4 (FI-1) ─┼───────────────┴─ PR 5 (A6, proposta de catálogo)
 │               └─ PR 6 (R6, uso por módulo)
 └─ Relatório O1 de novo, com --usage → decisão sobre MOD-03b/MOD-06b (fora desta sequência)
```

- As PRs 2 e 4 são independentes entre si.
- A 3 espera a 2: o painel básico usa o estado operacional, que precisa estar no Core.
- A 5 espera a 3 e a 4: os `includes` refletem as duas.
- A 6 espera a 2 e a 4: as áreas precisam estar estáveis.

**Depois da sequência:** o relatório de impacto é rodado de novo pela O1, com `--usage`. As perdas projetadas devem cair para:
- FREE: 9 módulos menos o painel, o estado operacional e a cobrança, que passam a não contar mais como perda;
- STARTER: só módulos não contratados;
- PRO: só a Governança avançada.

Esse segundo relatório é a base para a aprovação de aplicar o MOD-03b/06b. **Os dois continuam bloqueados até lá.**

# Nexo Modular — sequência das seis PRs de correção dos acoplamentos A1–A7

> **Situação (09/12/2026):** PRs 1, 2, 4 e 4b mergeadas (#1323, #1328, #1329, #1330); análises da GV-1, FI-1 e DB-1 mergeadas (#1326, #1327, #1331). GV-1 e FI-1 aprovadas formalmente. **As PRs 3 (DB-1a), 5 (A6, só a definição em código) e 6 (R6) seguem num único lote, o Lote B (seção 5).** DB-1 ainda aguarda aprovação formal (7.1 e 7.2).
> **Estratégia desde 09/12/2026:** lotes coesos, uma PR por conjunto compatível; PR separada só com risco relevante, migração sensível ou dependência incompatível (Plano Mestre §12.4).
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
5. **Até 08/12/2026, uma PR por etapa;** desde 09/12/2026, um lote coeso por PR (Plano Mestre §12.4), com commits separados por etapa, reversíveis um a um. Merge e deploy só com autorização do proprietário. Cada PR atualiza o Plano Mestre §12.5.
6. **Fora do escopo de todas as PRs:**
   - preços, Stripe, assinaturas, variáveis e serviços da Railway;
   - produção;
   - MOD-03b e MOD-06b.

## 2. Pré-condição (etapa 0, sem código)

Nada desta sequência começa antes de:
- o relatório de impacto ser executado pela O1 (`docs/operations/homologacao-impacto-o1-railway-ssh.md`) e **validado**;
- o proprietário aprovar formalmente, uma a uma, **DB-1**, **FI-1**, **GV-1** e a alternativa de **D4**.

Cada aprovação é registrada no Plano Mestre §12.5. A PR 1 não depende de alternativa nenhuma e pode vir antes, se o proprietário autorizar.

**Preparação sem esperar o relatório** (orientação de 08/12/2026):
- As PRs podem ser **preparadas** antes do relatório: branch, código, testes e revisão do Codex.
- O que espera é a **aprovação formal** (DB-1, GV-1 e FI-1) e a **autorização de merge**:
  - as PRs 1 e 6 não dependem de alternativa;
  - as PRs 2, 3 e 4 ficam em revisão até a alternativa correspondente ser aprovada;
  - a PR 5, além disso, exige autorização para a migração.
- Se o relatório ou a aprovação mudar uma alternativa, a PR correspondente é ajustada ou fechada antes do merge.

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
| Critérios de aceitação | **Escopo:** só a função pura `commercialGuardApplies(route)`, com os testes que a cobrem.<br>**Inventário:** todas as rotas sem sessão do §35 dão `false`, e a lista confere com `PUBLIC` mais os callbacks do WhatsApp.<br>**Sem efeito em execução:** nenhum import da função fora de testes (conferido por `grep`), e a fotografia do inventário fica igual.<br>**Checks:** os quatro workflows e os três checks exigidos verdes. |

### PR 2 — A2 e A5: GV-1 (**aprovada em 08/12/2026; implementada, em revisão**)

> Análise técnica detalhada, com medições no inventário real: `docs/product/NEXO_MODULAR_PR2_GV1_ANALISE.md`.

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-gv1-route-rules` |
| Arquivos | `commercial-entitlements.ts` (`COMMERCIAL_AREA_RULES`), `commercial-entitlements.spec.ts`, `permissions-inventory.spec.ts` (testes explícitos; a fotografia §35 registra papéis e guardas, não áreas, e **não muda**) |
| Mudança | Duas regras mais específicas, **antes** de `/governance` e `/risk` (a primeira regra que casa vence): `/governance/operational-state` → `core` e `/risk/explain/person` → `gestao_equipe`. Rotinas, motor de risco, ações corretivas e a tela Governança continuam em `governanca_avancada`. |
| Testes | `classifyRoutePath` para as duas subrotas e para vizinhas que **não** mudam (`/governance/runs`, `/governance/runs/latest`, `/risk/customers/...`). Papéis por área (`buildAreaRoles`) iguais aos de antes nas outras áreas. Fotografia do §35 inalterada; as duas reclassificações ficam fixadas por teste explícito do inventário. |
| Compatibilidade | Muda só a classificação comercial, usada na projeção e no relatório. Papéis e guardas atuais da API não mudam. **Efeito esperado no relatório:** nenhum plano perde o painel por causa da Governança. |
| Critérios de aceitação | **Classificação:** `classifyRoutePath` devolve `core` para `/governance/operational-state` e `gestao_equipe` para `/risk/explain/person/:id`. Nenhuma outra rota muda de área: o teste do inventário lista exatamente essas duas rotas; fotografia do §35 inalterada.<br>**Papéis:** papéis e guardas da API iguais (os testes §34 e §37 verdes).<br>**Projeção:** a projeção de um tenant FREE inclui o estado operacional no Core.<br>**Checks:** verdes. |

### PR 3 — A1 e A8: DB-1 (**DB-1a aprovada em 09/12/2026 (7.1 e 7.2) e implementada no Lote B, #1332**)

> Análise técnica (recomenda DB-1a: a tela inicial atual vira Core, sem tela nova): `docs/product/NEXO_MODULAR_PR3_DB1_ANALISE.md`.

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-db1-core-home` |
| Arquivos | `apps/web/client/src/App.tsx`, `AuthContext.tsx` (destino pós-login), uma página nova de tela inicial básica, `commercial-navigation.ts`, testes do web |
| Mudança | Tela inicial básica do Core, montada **só** com procedimentos que já existem: `dashboard.kpis`, `dashboard.alerts` e `dashboard.operationalState`. **Sem BFF nem rota de API nova.** O destino pós-login passa a vir de uma função pura `homeRouteFor(entitlements)`: com `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`, ou com Inteligência empresarial concedida, devolve `/executive-dashboard` (comportamento atual); só sem o módulo e com a navegação restrita ligada devolve a tela básica. O painel executivo continua em Inteligência empresarial. `/dashboard` e `/analytics` da API continuam Core (A8 resolvido pela separação). |
| Decisão pendente | O endereço da tela básica. **Proposta: `/inicio`**, mantendo `/dashboard` como apelido do painel executivo para não quebrar favoritos. A alternativa da matriz é reaproveitar `/dashboard`. |
| Testes | `homeRouteFor` com flag desligada, módulo concedido e módulo ausente. Teste de rota do `App.tsx`. `commercial-navigation` classifica a tela nova como `core` e `/executive-dashboard` como `inteligencia_empresarial`. Teste de componente com os três procedimentos simulados, incluindo erro parcial. |
| Compatibilidade | **Ninguém vê diferença hoje:** a flag está `false`, então todos continuam indo para `/executive-dashboard`. |
| Critérios de aceitação | **Sem mudança para clientes atuais:** com a flag `false`, login, `/dashboard` e o menu levam ao mesmo destino de hoje. Há teste de rota e validação na homologação em desktop e celular.<br>**Reuso:** a tela básica usa só procedimentos existentes; nenhuma rota nova na API ou no BFF (contrato de rotas do BFF inalterado).<br>**Erro parcial:** falha de um procedimento mostra aviso local, sem quebrar a tela.<br>**Classificação:** `commercial-navigation` classifica a tela nova como `core`.<br>**Checks:** verdes. |

### PR 4 — A3: FI-1 (**aprovada em 08/12/2026, decisões 5.1 a 5.4; implementada, em revisão**)

> Análise técnica, com medições no inventário real e decisões pendentes: `docs/product/NEXO_MODULAR_PR4_FI1_ANALISE.md`.

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-fi1-service-charge-rules` |
| Arquivos | `commercial-entitlements.ts`, `commercial-entitlements.spec.ts`, `permissions-inventory.spec.ts` |
| Mudança | Regras ordenadas antes de `/finance` e `/payments`. **Exceções que continuam em `financeiro`:** `/finance/charges/stats`, `/finance/charges/revenue-by-month`, `/finance/charges/export`, `/finance/charges/automation`. **Ciclo da cobrança da OS, em `gestao_servicos`:** `/finance/charges` (listar, criar, ver, editar, cancelar, excluir, `pay`, `remind`), `/finance/payments/:id` e `/payments/charges` (listar e `pay`). O restante continua em `financeiro`: `overview`, `operational-queue`, `ledger`, despesas, lançamentos, faturas, `payments/checkout`. `POST /service-orders/:id/generate-charge` já é `gestao_servicos`. Webhook da Stripe: sem sessão (PR 1). |
| A confirmar na PR | Se `POST /payments/checkout` (ADMIN) pertence ao ciclo da OS. Hipótese: fica em `financeiro`. |
| Testes | Classificação por subrota, incluindo cada exceção. Papéis por área: `gestao_servicos` ganha ADMIN/MANAGER por união; o teste "financial routes ... only for finance readers" continua verde, pois os papéis das rotas não mudam. Integração em PostgreSQL: o fluxo OS → cobrança → recebimento numa projeção sem `financeiro` não tem nenhuma rota do fluxo classificada fora de `gestao_servicos`/`core`. |
| Compatibilidade | Só classificação. As rotas, os papéis e o web continuam iguais. A página `/finances` continua no módulo Financeiro. |
| Critérios de aceitação | **Exceções:** cada exceção (`stats`, `revenue-by-month`, `export`, `automation`) continua em `financeiro`, com teste.<br>**Ciclo da cobrança:** todo endpoint do ciclo OS → cobrança → recebimento fica em `gestao_servicos` ou `core`.<br>**Papéis:** papéis das rotas financeiras iguais.<br>**Fotografia:** a diferença da fotografia lista só as subrotas reclassificadas.<br>**Checks:** verdes. |

### PR 4b — Recebimento e cancelamento da cobrança na tela de OS (decisão 5.4)

| Item | Conteúdo |
|---|---|
| Situação | **Aprovada como pré-requisito obrigatório do MOD-06b** (08/12/2026). |
| Motivo | Achado 4.1 da análise FI-1: registrar o recebimento e cancelar a cobrança só existiam na tela Finanças, que o MOD-06b pode esconder de quem não tem o Financeiro. |
| Mudança | Componente compartilhado de recebimento e cancelamento, usado na tela de OS. Reaproveita os procedimentos do BFF que já existem (`finance.charges.pay` e `finance.charges.cancel`) e o fluxo de pagamento manual (`createManualPaymentFlow`). **Sem rota nova na API nem no BFF.** |
| Papéis | Os mesmos de hoje: ADMIN e MANAGER (`finance:update`, coerente com os papéis das rotas da API). |
| Dependência | Nenhuma de código. Pode ser mergeada antes ou depois da PR 4. |

### PR 5 — A6: nova proposta de catálogo com `/finances` e os `includes` de DB-1 e FI-1 (**definição em código no Lote B; registro `DRAFT` separado, com autorização**)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-a6-catalog-proposal-v3` |
| Arquivos | `commercial-catalog.ts` (nova definição, por exemplo `2026-12-xx.modular-v3`), migração Prisma nova que registra a versão como **`DRAFT`**, e **não** como `PROPOSAL` (ver "Isolamento do fallback"); teste de integração do `getCurrent`; testes do catálogo e do web |
| Mudança | Os `includes` ficam assim: Financeiro com `/finances`, mantendo `/finance` como apelido; Core com a tela básica de DB-1; Inteligência empresarial com `/executive-dashboard`; Gestão de serviços com a cobrança da OS. **Preços idênticos** aos da versão atual. A versão `modular-v2` continua sendo a lida até uma publicação autorizada. |
| Isolamento do fallback (P2 do Codex na #1322) | **Problema:** sem versão `PUBLISHED`, `CommercialCatalogService.getCurrent()` devolve a **`PROPOSAL` mais recente** (`orderBy createdAt desc`). Hoje a `modular-v2` é `PROPOSAL` e a publicação está desligada. Uma v3 gravada como `PROPOSAL` passaria a ser o catálogo de `GET /v1/billing/catalog`, do configurador e da projeção de direitos **sem publicação**.<br>**Regra adotada:** a PR 5 grava a v3 só como **`DRAFT`**. O fallback ignora `DRAFT` (só lê `PUBLISHED` e `PROPOSAL`). O rascunho aparece na tela MOD-07b com o rótulo "Rascunho", e o banco permite `DRAFT → PROPOSAL → PUBLISHED` (gatilho da migração `20261221090000`).<br>**Promoção:** a v3 só passa a `PROPOSAL` dentro da decisão de publicação autorizada, com `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` e aprovação do proprietário, numa transação que promove e publica. Isso fica fora da PR 5 e exige sua própria PR e aprovação. Enquanto não houver publicação, nenhuma PR promove outra versão a `PROPOSAL`.<br>**Alternativa descartada:** mudar o fallback para "a `PROPOSAL` mais antiga". Isso altera a semântica de leitura do MOD-02b sem necessidade. |
| Autorização extra | A migração roda no `preDeploy`: grava uma linha `DRAFT` no banco da homologação no deploy automático e, **na produção, no próximo deploy da produção**. Não muda nada para clientes, mas é uma escrita de dados. **Exige autorização explícita do proprietário para o merge.** Publicar a proposta é outra decisão, com `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` e a tela MOD-07b. |
| Testes | `validateCommercialCatalog` sem erros. Diferença de preços igual a zero (mesmo cálculo da tela MOD-07b). Teste de migração na base descartável. Apelidos do web conferidos contra as rotas do `App.tsx`. |
| Compatibilidade | Nenhuma: a versão em vigor não muda. |
| Critérios de aceitação | **Integridade:** a proposta passa em `validateCommercialCatalog` e o hash confere.<br>**Preços:** diferença de preços igual a zero para todos os itens.<br>**Versão em vigor:** teste de integração em PostgreSQL real com `modular-v2` em `PROPOSAL` e a v3 em `DRAFT`, em que `getCurrent()` devolve `modular-v2`. Depois do deploy na homologação, `GET /v1/billing/catalog` continua devolvendo `2026-12-07.modular-v2` com `status: proposal`, e a v3 aparece só na tela MOD-07b como "Rascunho". **Nenhum** `UPDATE ... SET status = 'PROPOSAL'` na migração.<br>**Migração:** a migração é idempotente e não toca `Plan`, assinaturas nem Stripe.<br>**Autorização:** há autorização explícita do proprietário antes do merge.<br>**Checks:** verdes. |

### PR 6 — R6: medição de uso por módulo e acesso às funcionalidades críticas no mesmo relatório (**implementada no Lote B, seção 5**)

| Item | Conteúdo |
|---|---|
| Branch sugerida | `claude/mod-r6-usage-in-impact-report` |
| Arquivos | `commercial-entitlements.service.ts` (uma etapa a mais por página do relatório), `entitlements-impact.mjs` (flag `--usage`), `commercial-entitlements-postgres.integration.spec.ts` |
| Mudança | Para cada organização da página, contagem **em lote** dos registros recentes (90 dias) das tabelas principais de cada módulo. Exemplos: OS e agendamentos para serviços; cobranças para o ciclo FI-1; despesas e lançamentos para o financeiro; produtos e movimentações para o estoque; pessoas para a equipe; execuções de governança. Acrescenta a seção `featureAccess` (seção 4): funcionalidades críticas → rota representativa → área → concedida ou não, por plano e por organização. Fica **separada** de `projectedLosses`, que não muda. Mostra quem **perderia um módulo que usa** e alimenta D4 (clientes sazonais e sem histórico, §5.1 da matriz). **Sem segundo relatório** e sem rota nova. |
| Testes | Integração em PostgreSQL real: contagens conferidas, transação `READ ONLY` mantida e paginação sem N+1 (uma consulta por tabela por página). |
| Compatibilidade | Só leitura. O resumo atual não muda quando `--usage` não é passado. |
| Critérios de aceitação | **Compatibilidade:** sem `--usage`, a saída é igual à atual, com teste de comparação.<br>**Funcionalidades críticas:** `featureAccess` existe ao lado de `projectedLosses`, sem alterá-lo. Teste unitário: num FREE sem overrides, as funcionalidades críticas ficam mantidas depois das PRs 2 a 4, e `projectedLosses` continua com 9 módulos.<br>**Uso:** com `--usage`, as contagens conferem em PostgreSQL real.<br>**Somente leitura:** a transação continua `READ ONLY`.<br>**Consultas:** número de consultas por página constante.<br>**Checks:** verdes. |

## 4. Ordem e paralelismo

**Ordem recomendada de implementação:**

| Ordem | PR | Por que nesta posição |
|---|---|---|
| 1 | PR 1 (A7) | Não depende de nenhuma alternativa e fixa a regra que todo o resto e o MOD-03b vão usar. |
| 2 | PR 2 (GV-1) | É a menor mudança e remove a dependência do painel em relação à Governança. É pré-requisito da PR 3. |
| 3 | PR 4 (FI-1) | É independente da GV-1 e fecha o ciclo serviço → cobrança do FREE. |
| 4 | PR 3 (DB-1) | É a única com tela nova. Vem depois da GV-1 para já nascer só com dados do Core. |
| 5 | PR 6 (R6) | Com as áreas estáveis, o uso medido já sai na classificação final. Pode ser preparada em paralelo com a PR 3. |
| 6 | PR 5 (A6) | Fecha a sequência e consolida os `includes` de DB-1 e FI-1 numa única proposta de catálogo, que exige autorização extra. |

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

**Depois da sequência:** o relatório de impacto é rodado de novo pela O1, com `--usage`.

**Perdas de módulo não mudam** (P2 do Codex na #1322). `projectedLosses` vem de `resolveEntitlements()`: é a lista de módulos concedidos hoje e ausentes da `planComposition` proposta. Ela não considera a classificação de rotas nem os `includes` do catálogo. Como Financeiro, Inteligência empresarial e Governança continuam fora do FREE, as contagens esperadas continuam **FREE 9, STARTER 6, PRO 1 e BUSINESS 0**. Uma queda nesses números seria sinal de erro, não de sucesso das PRs.

**O que muda é o acesso efetivo às funcionalidades críticas.** A PR 6 acrescenta ao mesmo relatório uma seção `featureAccess`, com:
- uma lista fixa e versionada de funcionalidades críticas. Cada uma tem uma rota representativa da API, classificada por `classifyRoutePath`. Exemplos: tela inicial básica, estado operacional, explicação de risco em Pessoas, emissão, consulta e recebimento de cobrança da OS;
- se a área dessa rota está concedida na projeção de cada plano;
- a contagem de organizações que **perderiam** cada funcionalidade.

Resultado esperado depois das PRs 2 a 4:

| Funcionalidade | FREE | STARTER | PRO | BUSINESS |
|---|---|---|---|---|
| Tela inicial e estado operacional | mantida | mantida | mantida | mantida |
| Cobrança da OS e recebimento | mantida | mantida | mantida | mantida |
| Explicação de risco em Pessoas (STARTER e PRO, que têm Gestão de equipe) | — | mantida | mantida | mantida |
| Financeiro completo, painel executivo e Governança avançada | continuam como perdas de módulo | — | — | — |

O critério de aprovação do MOD-03b/06b usa as duas medidas, cada uma com o seu esperado:
- **perdas de módulo:** inalteradas;
- **funcionalidades críticas:** nenhuma perdida.

Esse segundo relatório é a base para a aprovação de aplicar o MOD-03b/06b. **Os dois continuam bloqueados até lá.**

## 5. Lote B (09/12/2026): DB-1a, catálogo v3 em código e R6

Uma PR, três commits na ordem das dependências (cada um reversível sozinho):

| Commit | Etapa | O que entra | O que **não** entra |
|---|---|---|---|
| 1 | PR 5 (A6), parte de código | `getCommercialCatalogV3Draft()` e `COMMERCIAL_CATALOG_V3_DRAFT_VERSION = '2026-12-09.modular-v3'` em `commercial-catalog.ts`, derivada da v2 com só duas mudanças (`COMMERCIAL_CATALOG_V3_DRAFT_CHANGES`): Financeiro lista `/finances` (mantém `/finance`); `/executive-dashboard` sai de Inteligência empresarial, com a descrição "Curva ABC e indicadores comerciais." (DB-1a). Preços idênticos. | Migração, registro `DRAFT`, `PROPOSAL` ou publicação. O serviço do catálogo não lê a v3 (teste de fonte), e nenhuma migração cita `modular-v3` (teste). |
| 2 | PR 3 (DB-1a) | `commercial-home-route.test.ts`: os onze pontos de entrada da tela inicial (pós-login, sessão, callback, convite, onboarding, `/dashboard` e os dois logotipos) são lidos do código; nenhum é rota de módulo na v3. Teste de transição: na v2 em vigor, a tela ainda cai no módulo. | Mudança de comportamento, tela nova, redirecionamento, menu, BFF ou API. |
| 3 | PR 6 (R6) | `commercial-impact-usage.ts` e opções `usage`/`features` em `projectionImpact` e `projectionImpactSummary`; flags `--usage` e `--features` no script. | Rota nova, mudança na saída padrão, restrição. As rotas HTTP do relatório não mudam. |

**R6 em detalhe:**
- `featureAccess` (base: composição proposta): onze funcionalidades críticas, cada uma com rota real do inventário (teste), área por `classifyRoutePath` e requisitos extras (`commercialExtraRequirements`). FREE sem overrides: o ciclo operacional (clientes, tela inicial, agenda, orçamentos, OS, cobrança da OS, recebimento e cancelamento) fica mantido; só o lembrete de cobrança é negado, por depender do WhatsApp (decisão 5.2). `projectedLosses` continua com 9 módulos no FREE.
- `usage`: registros criados nos últimos 90 dias por módulo, com um `groupBy` por tabela por página (teste com 3 e 400 organizações). `lossesInUse` cruza com `projectedLosses`. Não medidos, com motivo: Inteligência empresarial (só leitura), Governança avançada (execuções criadas pelo agendador) e E-commerce (indisponível). A cobrança só conta em Gestão de serviços quando ligada a uma OS (FI-1).
- Sem as flags, a saída é idêntica: teste unitário e teste em PostgreSQL real numa transação `READ ONLY`.

**Separado deste lote, por ser escrita de dados (migração sensível):** o registro da v3 como `DRAFT` no banco (migração no `preDeploy`, que grava na homologação e depois na produção). Exige autorização explícita. A publicação continua outra decisão (MOD-07b, `COMMERCIAL_CATALOG_PUBLISHING_ENABLED`).

**Próximo passo de dados:** rodar o relatório O1 na homologação com `--usage --features` (somente leitura), quando a O1 for executada.

## 6. Lote C (09/12/2026): precisão da medição, jornada da OS e registro das aprovações

Uma PR, commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | Precisão da R6: pessoas sem o administrador; WhatsApp só recebido ou entregue; última atividade por módulo (`lastUsedAt`, todo o histórico) e `lossesInDormantUse`; uso por fonte (`tenantsUsingBySource`). Duas consultas agregadas por tabela por página. | Sem a correção, toda organização nova pareceria usar Gestão de equipe (a pessoa do administrador), e o FREE apareceria perdendo um módulo em uso que nunca usou. Lembretes automáticos sem provedor contavam como uso de WhatsApp. Clientes sazonais ficavam invisíveis fora dos 90 dias. |
| 2 | E2E em PostgreSQL real da jornada de recebimento e cancelamento pela OS (PR 4b). | A homologação confirmou o código publicado e as rotas, mas a jornada completa pela interface pede uma conta de QA (seção 7 do registro no Plano Mestre). O teste cobre a mesma jornada pela API. |
| 3 | Documentação: aprovação da DB-1a, situação da O1, leitura e limitações do relatório (roteiro O1 §8.1), Plano Mestre §12.5. | Centralizada na mesma entrega. |

**Fora do lote:** o relatório O1 (precisa da chave SSH do proprietário), a gravação da v3 como `DRAFT` (autorização específica) e qualquer mudança na produção.


## 7. Lote D (09/12/2026): entregas que não dependem do relatório O1

O relatório O1 continua com o proprietário (chave SSH). Este lote reúne tudo o que pode avançar sem ele, numa PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | `apps/api/src/demo/demo-inventory.ts` e a flag `--demo` no script do relatório. Na mesma transação `READ ONLY`, lista as empresas que geraram a demonstração oficial, com gestores ativos, OS ativas e cobranças de OS (em aberto, pagas, canceladas). Só ids e contagens. Testes unitário e em PostgreSQL real, que também prova que a transação recusa escrita. | Responder se há empresa de demonstração reaproveitável para validar a jornada da OS sem criar conta, empresa ou cobrança, e na mesma sessão SSH da O1. |
| 2 | `apps/web/client/src/lib/home-kpi-commercial.ts`: modelo da decisão 7.3, inativo, com testes sobre as composições da v3 e contrato com os cartões de `ExecutiveDashboard.tsx`. | Deixar a regra pronta e testada para o MOD-06b. A tela não muda. |
| 3 | Roteiro O1: alternativas investigadas, seção 5.4 (`--demo`) e seção 9 (PowerShell). Análise DB-1 §7.3, Plano Mestre §12.5 e política de deploy. | Documentação centralizada na mesma entrega. |

**Fora do lote:**
- **Execução da O1:** depende da chave SSH do proprietário.
- **Aprovação da 7.3** e a ligação à tela (MOD-06b, bloqueado).
- **Gravação da v3 como `DRAFT`:** pede autorização específica.
- **Unificação dos diálogos de recebimento e cancelamento** entre `FinancesPage.tsx` e a tela de OS: é melhoria de código, sem relação com o relatório, e mexe em testes de contrato da tela de Finanças. Fica no backlog, para um lote próprio de qualidade.

**Depende do relatório O1**, para o próximo lote:
- ajustes da composição D5 ou overrides de legado (M-C) para módulos em uso;
- conferência de `featureAccess`: só `lembrete_cobranca` negado no FREE e no STARTER;
- se `--demo` achar uma empresa reaproveitável, a validação da jornada da OS pela interface.

## 8. Lote E (09/12/2026): unificação, auditoria e preparação da contratação

Continua independente do relatório O1. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **Diálogos de recebimento unificados.** `FinancesPage.tsx` passa a usar `useChargeSettlement` (`ChargeSettlementDialogs.tsx`), o mesmo da tela de OS. Saem da página a segunda implementação do pagamento manual e do cancelamento e a lista duplicada de métodos. O teste de contrato passa a verificar as garantias no componente e proíbe a reimplementação na página. | Um único fluxo de recebimento e cancelamento: idempotência, valor exato, versão para concorrência, motivo auditável e proteção contra descarte. |
| 2 | **Decisão 7.3 aprovada**, com prioridade para a OS. O cartão cujo atalho é de módulo não contratado vai para a lista de OS quando ela está no plano. O modelo continua desligado. | Aprovação do proprietário de 09/12/2026. |
| 3 | **Auditoria das dependências entre módulos** (`commercial-module-dependencies.audit.test.ts` e `docs/product/NEXO_MODULAR_AUDITORIA_DEPENDENCIAS.md`). | Achar, antes do MOD-03b, as telas que quebrariam com as restrições ligadas. |
| 4 | **Jornada de contratação personalizada** (`commercial-plan-journey.test.ts`): o configurador do web e o cálculo oficial da API concordam em seleção e estimativa, em todas as combinações, na v2 e na v3; a jornada termina em pedido de proposta, sem cobrança. | Validar a jornada sem contratar nada. |
| 5 | **Mudança de plano.** O teste `commercial-plan-change.spec.ts` cobre todas as trocas entre FREE, STARTER, PRO e BUSINESS na v2 e na v3: efetivo igual, só ganhos ao subir, perdas ao descer, overrides e dependências. Um caso novo em PostgreSQL real mostra que a troca grava um snapshot `PLAN_CHANGED` de legado, sem alterar os anteriores. | Preparar o MOD-03b com o comportamento atual fixado. |
| 6 | Plano Mestre, análise DB-1 (§7.3 aprovada) e política de deploy. | Documentação na mesma entrega. |

**Achados que viram pré-requisito do MOD-03b:**
1. A leitura de responsáveis (`/people/assignees`) é de Gestão de equipe, mas a OS e a agenda do FREE dependem dela. É preciso reclassificá-la como Core.
2. Os materiais da OS (Estoque) precisam degradar sem o módulo.
3. O trigger do snapshot (MOD-02b) grava `LEGACY_FULL_ACCESS` em toda assinatura nova e em toda troca de plano. Antes de ligar as restrições, ele precisa gravar a política vigente; senão, toda troca reabre o acesso integral.
4. CRM, Financeiro e WhatsApp dependem da Gestão de serviços sem declarar isso. Afeta só o plano personalizado e entra na próxima versão do catálogo, com autorização.

**Fora do lote:**
- **Correções desses achados:** mexem na classificação da API e no catálogo, e a decisão é do proprietário.
- **Relatório O1:** continua com o proprietário.
- **Gravação ou publicação da v3.**

## 9. Lote F (09/12/2026): política nas mudanças de plano e desacoplamento entre módulos

Resolve os quatro achados do Lote E (§8), sem depender do relatório O1. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **Política herdada nas mudanças de plano** (migração `20261222090000_commercial_snapshot_policy_inheritance`, só funções). O trigger do snapshot herda a política e a chave de migração do snapshot mais recente da assinatura, ou da organização. Sem histórico, usa `LEGACY_FULL_ACCESS`, centralizado em `commercial_default_entitlement_policy()`. `capturedAt` usa `clock_timestamp()`. | Achado 3: uma troca de plano não reabre o acesso integral, e uma política restrita autorizada (ou exceção, por override) se mantém. Clientes atuais: resultado idêntico, porque todos estão no legado. |
| 2 | **CO-1:** `GET /people/assignees` passa ao Core. Os testes provam três coisas: a diferença sobre todas as rotas é só essa; o RBAC não muda; o direito efetivo por papel é idêntico. | Achado 1: OS e agenda escolhem responsável sem a Gestão de equipe. |
| 3 | **Gate de módulo** no web (`commercial-module-gate.tsx`), inativo pelo interruptor do MOD-06a. | Mecanismo único de degradação. Sem segunda leitura de direitos. |
| 4 | **OS e agenda sem Estoque e sem Gestão de equipe:** materiais da OS, aviso de carga e capacidade da equipe degradam. Um teste da API prova que a OS não depende de Estoque. | Achado 2. |
| 5 | **Desacoplamento de CRM, Financeiro, WhatsApp e Indicadores:** catálogo no orçamento, carteira de cobranças, contexto do cliente e envelhecimento de estoque degradam. A auditoria exige o gate em cada chamada cruzada. | Achado 4, por desacoplamento e não por `requires`. A v3 não muda. |
| 6 | Plano Mestre, auditoria (§5), esta sequência e política de deploy. | Documentação na mesma entrega. |

**Validação:**
- **Planos e políticas.** Upgrades e downgrades: matriz de planos, mais PostgreSQL real com política restrita herdada em BUSINESS → FREE → STARTER.
- **Exceções e isolamento.** Exceções autorizadas: o override sobrevive à troca. Multi-tenant: a organização vizinha continua no legado.
- **Permissões.** RBAC da CO-1 testado.
- **Jornada operacional.** Fluxo canônico ponta a ponta em PostgreSQL real.

**Continua bloqueado:** MOD-03b e MOD-06b, até a validação do O1. A v3 não é gravada nem publicada.

## 10. Lote G (09/12/2026): auditoria completa, ativação gradual e rollback

Parte da `main` `6766df7`: workflows verdes, homologação `SUCCESS` e migração do Lote F aplicada. As suítes da Fase 2.3C foram validadas em Docker local isolado. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **Telas do Core e busca global degradam sem os módulos.** A auditoria passou a cobrir também o Core e o layout. As correções estão em Clientes, Perfil e Auditoria (gate) e na busca global (BFF, 403 das OS vira lista vazia). | Com o MOD-03b, o Core de um plano sem módulos quebraria. A independência dos módulos vale também para o Core. |
| 2 | **Troca de política, ativação gradual e rollback (inativos).** Função `commercial_append_policy_snapshot` (migração só de funções, com trava da assinatura), registro de políticas e `commercialEnforcementMode` por estágio, com estágio `off`. | Ter o mecanismo oficial, testado e reversível antes do MOD-03b. A política não se troca à mão. |
| 3 | Roteiro de ativação gradual (`NEXO_MODULAR_ATIVACAO_GRADUAL.md`), auditoria §6, Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Correções de regressão no escopo:**
- **Busca global.** Ela caía inteira quando o papel não tinha acesso às OS. Agora devolve os clientes e uma lista de OS vazia.
- **Política desconhecida.** A decisão por política aceitava chaves herdadas do protótipo, como `constructor` e `__proto__`. Agora só aceita as chaves do registro.

**Continua bloqueado:**
- MOD-03b e MOD-06b, até a validação do O1;
- gravação e publicação da v3;
- qualquer mudança de estágio ou de política de cliente.

## 11. Lote H (09/12/2026): MOD-03b e MOD-06b preparados, sem integrar

Parte da `main` `1af5d20`: workflows verdes, homologação `SUCCESS` e migração do Lote G aplicada. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **MOD-03b preparado:** decisão por rota, contrato de recusa (403 `COMMERCIAL_MODULE_NOT_INCLUDED`, `details` só para esse código), guarda como interceptor **não registrado** e registrador do modo sombra (log, OTEL e instantâneo), com critérios de aceite. Matriz de transições de plano sobre todas as rotas. | Ter a guarda pronta, testada e auditada antes de qualquer decisão de ativação. |
| 2 | **MOD-06b preparado:** acesso direto por URL (`allow`/`upsell`), recusa comercial no BFF e no web, auditoria menu ⇔ URL ⇔ seções sobre todas as rotas do `App.tsx`. Correção dos apelidos na URL. | Mesmo contrato da API ao web, sem divergência entre menu, URL e seções. |
| 3 | `NEXO_MODULAR_MODO_SOMBRA.md`, ativação gradual, auditoria §7, Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Correção de regressão no escopo:** o apelido `/launches` do Financeiro, digitado na URL, era classificado como Core; com o MOD-06b ligado, escaparia do upsell e só cairia na tela depois do redirecionamento. Agora herda o módulo do destino.

**Continua bloqueado:** registrar a guarda, mudar o estágio, ligar os interruptores do web, gravar ou publicar a v3 e trocar a política de qualquer cliente.

## 12. Lote I (09/12/2026): O1 validável, fluxos assíncronos e ensaio da integração

Parte da `main` `77cf392`: workflows verdes e homologação conferida. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **Relatório O1 validável:** `validateImpactReport`, flag `--validate` e `validate-impact-report.mjs`; teste de ponta a ponta em PostgreSQL real (transação somente leitura comprovada, banco inalterado, sem nomes). | A O1 é o pré-requisito do modo sombra; a saída precisa ser conferível antes de qualquer decisão. |
| 2 | **Fluxos assíncronos e WhatsApp:** inventário completo, três pontos de verificação com a mesma decisão da guarda (`decideRequiredModules`), cobertura por organização/plano/módulo, `tenantEnforcementView` e ensaio HTTP da integração. | A guarda HTTP não vê agendadores e filas; duas lacunas reais foram achadas. |
| 3 | Coerência API ⇔ web (auditoria das rotas do `App.tsx` por estágio), documentação, Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Continua bloqueado:** executar a O1 na homologação (depende da chave SSH do proprietário), registrar a guarda, ligar os pontos assíncronos, mudar o estágio, ligar os interruptores do web, gravar ou publicar a v3 e trocar a política de qualquer cliente.

## 13. Lote J (09/12/2026): etapa I-1 — guarda comercial registrada com estágio `off`

Parte da `main` `9d7543f`: os quatro workflows verdes, homologação com web e api em `SUCCESS`, sem migrações pendentes, health, readiness e liveness ok; produção em `e84109a`. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **I-1:** registro da guarda no `AppModule` (depois do acesso do tenant), saída imediata em `off`, `useExisting` para ensaio nos testes, `exports` do `CommercialModule`; testes unitário e de integração na aplicação completa. | Primeira etapa autorizada da integração gradual, sem efeito em `off`. |
| 2 | Documentação: ativação gradual (§7), modo sombra (§7.4), Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Continua bloqueado:** O1 na homologação (pré-requisito do modo sombra), I-2, I-3, I-4, interruptores do web, catálogo v3 e troca de política de qualquer cliente.


## 14. Lote K (09/12/2026): etapa I-2 — pontos assíncronos ligados com estágio `off`

Parte da `main` `eb04df5`: os quatro workflows verdes, homologação com web e api em `SUCCESS` em `eb04df52`, sem migrações pendentes, health, readiness e liveness ok; produção em `e84109a`. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **I-2:** `CommercialAsyncGate` no `CommercialModule` (um só registrador para HTTP e assíncronos); pontos em `WhatsAppService.enqueueMessage`, `FinancialReportScheduleService.enqueueDue` (e alertas do monitor) e `EnforcementJob.run`; recusa automática sem exceção, 403 só no envio manual; testes unitário, estático e de integração na aplicação completa. | Segunda etapa autorizada da integração gradual, sem efeito em `off`; fecha as lacunas do relatório agendado e do motor de governança. |
| 2 | Documentação: ativação gradual (§4 e §8), modo sombra (§7.1 e §7.4), Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Continua bloqueado:** O1 na homologação (pré-requisito do modo sombra), I-3, I-4, interruptores do web, catálogo v3 e troca de política de qualquer cliente.

## 15. Lote L (09/12/2026): etapa I-3 — estado comercial por organização no web, com estágio `off`

Parte da `main` `d0291f7`: os quatro workflows verdes, homologação com web e api em `SUCCESS` em `d0291f7f`, sem migrações pendentes, health, readiness e liveness ok; produção em `e84109a`. É uma PR, com commits na ordem:

| Commit | O que entra | Por quê |
|---|---|---|
| 1 | **API:** `forTenant` com `tenantEnforcementView` (projeção só quando ativo, coerente com a guarda); correção do executor de ações (lembrete pulado deixa de ser sucesso); testes unitário e de integração. | Terceira etapa autorizada, sem efeito em `off`, e a correção apontada na revisão do Lote K. |
| 2 | **BFF e web:** `mode` no contrato, portão da URL no layout, recusa nas telas, aviso de upgrade, invalidação dos direitos; testes e auditoria. | Mesmos direitos no menu, na URL, nas seções e na API, com o interruptor desligado. |
| 3 | Documentação: ativação gradual (§1, §4, §6 e §9), modo sombra (§6 e §7.4), Plano Mestre e política de deploy. | Documentação na mesma entrega. |

**Continua bloqueado:** O1 na homologação (pré-requisito do modo sombra), I-4, interruptores do web, catálogo v3 e troca de política de qualquer cliente.

## 16. Lote M (09/12/2026): preparação da I-4, estágio `off`

Parte da `main` `40c26dc`: os quatro workflows verdes, homologação com web e api em `SUCCESS` em `40c26dc7`, sem migrações pendentes, health, readiness e liveness ok; produção em `e84109a`. São duas PRs independentes:

| PR | O que entra | Por quê |
|---|---|---|
| #1343 | Trava do motor de governança na mesma sessão PostgreSQL (trava de transação), com testes de concorrência, recuperação e liberação em PostgreSQL real. | Defeito anterior, encontrado no Lote L; separado por pedido do proprietário. |
| Lote M | Estágio no relatório O1 e validação exigindo `off`; resumo agregado e decisões protegidas no registrador da sombra; teste de coerência I-1/I-2/I-3; revisão dos critérios, da observabilidade e do rollback; Plano Mestre. | Deixar a I-4 pronta para começar quando houver O1 validado e autorização. |

**Continua bloqueado:** O1 na homologação, I-4, interruptores do web, catálogo v3 e troca de política de qualquer cliente.

## 17. Lote N (09/12/2026): validação final antes da I-4, estágio `off`

PR própria, sem mudança de estágio, de catálogo, de política ou de banco:

1. `commercial-shadow-recorder.ts`: `resolution_unavailable` conta como falha de resolução; resumo imediato no primeiro evento crítico de cada tipo; resumo com `stage`, `build`, `startedAt`, `at`, `seq` e `reason`; eventos com `instance` e `stage`; periodicidade desde o último resumo.
2. `commercial-shadow-aggregate.ts` (novo, puro): `aggregateShadowSummaries`, `evaluateShadowStage1` e `parseShadowLogLines`; script `scripts/commercial/shadow-acceptance-report.mjs`.
3. `enforcement.job.ts`: linha `governance.enforcement.run` por execução; teste que registra o agendador como não registrado.
4. `entitlements-impact.mjs --aggregates` e validação de relatório só de agregados.
5. Rollback `shadow` → `off` e agendador do motor fora do `AppModule`, provados em `commercial-guard-i1.integration.spec.ts`.
6. Documentação: `NEXO_MODULAR_MODO_SOMBRA.md` §8, `NEXO_MODULAR_ATIVACAO_GRADUAL.md` §11, runbook do O1 §11, política de deploy (#1343 e #1344) e Plano Mestre.

## 18. Lote O (10/12/2026): prontidão da I-4, estágio `off`

PR própria, sem mudança de estágio efetivo, de catálogo, de política ou de banco:

1. `commercial-impact-usage.ts` e `commercial-entitlements.service.ts`: fonte de uso da Governança avançada (ações de usuário executadas), `MODULE_USAGE_PARTIAL`, `lossesUnmeasured` e totais por plano; validador reconcilia e alerta.
2. `commercial-shadow-recorder.ts` e `commercial-shadow-aggregate.ts`: `byModule` limitado a ids de área; `outcome=protected` no OTEL; soma por instância e `summaries.withoutByModule`.
3. `commercial-traffic-baseline.ts`, `commercial-log-export.ts` e `commercial-i4-readiness.ts` (novos, puros); scripts `export-logs-sanitize.mjs`, `traffic-baseline.mjs` e `shadow-acceptance-report.mjs --criteria i4`.
4. `commercial-entitlements.ts`: `COMMERCIAL_ENFORCEMENT_STAGE_CODE`, `COMMERCIAL_STAGE_ENVIRONMENTS` e `effectiveCommercialStage`; linha de boot `commercial.stage` no `CommercialModule`.
5. Testes: unidade, integração em PostgreSQL (uso de governança), ponta a ponta dos scripts e regressão do estágio sobre o módulo compilado.
6. Documentação: `NEXO_MODULAR_MODO_SOMBRA.md` §9, `NEXO_MODULAR_ATIVACAO_GRADUAL.md` §12, runbook do O1 §12 (correção do SSH) e §14 (retenção e exportação), política de deploy (#1345, #1346 e estágio por ambiente), evidência da linha de base e Plano Mestre.


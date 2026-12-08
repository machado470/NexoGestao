# Nexo Modular — Matriz de decisão D4 e D5 (para aprovação do proprietário)

**Data:** 08/12/2026 (BRT)
**Base:** `main` em `7947536` (merge da PR #1319, MOD-07b).
**Catálogo analisado:** `2026-12-07.modular-v2` (semente do código, igual à versão persistida).
**Situação atual:** nenhuma restrição comercial aplicada:
- `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`;
- toda assinatura está na política `LEGACY_FULL_ACCESS` (`migrationKey MOD-02b/2026-12-07`);
- a navegação nunca oculta itens (`COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`).

Este documento **não muda comportamento**. Ele reúne o que o proprietário precisa decidir antes do MOD-03b (aplicação dos direitos) e do MOD-06b (navegação por módulo), que **continuam bloqueados**.

| Decisão | Pergunta |
|---|---|
| **D4** | O que acontece com os direitos dos clientes **existentes** quando a composição modular passar a valer? (migração, prazo, exceções) |
| **D5** | Que módulos cada plano tradicional (FREE, STARTER, PRO, BUSINESS) inclui, e o que fica no Core? |

## 1. Clientes existentes: o que se sabe e o que falta

| Item | Situação |
|---|---|
| Política de direitos | Todas as assinaturas têm snapshot `LEGACY_FULL_ACCESS`: **todo módulo existente liberado**, em qualquer plano. |
| Organizações sem assinatura | Leem o FREE em memória (`getContextsReadOnly`), sem gravar. |
| Quantidade por plano e perdas por módulo, na homologação e na produção | **Desconhecidas.** Dependem do relatório de impacto (seção 7), ainda não executado por falta de acesso (allowlist ausente, banco privado). |
| Uso real por módulo (quem usa Financeiro, Estoque, Governança...) | **Não medido.** O relatório atual mostra quem *perderia* o módulo, não quem *usa*. Recomendação R6 (seção 6). |

> Sem esses números, as recomendações abaixo valem como **estrutura de decisão**. Os números finais entram depois do relatório.

## 2. Matriz plano × módulo (composição proposta D5, `validated: false`)

Legenda: ✅ incluído na proposta · ➖ hoje liberado pela política legada, **perdido** na proposta · ⛔ indisponível (não há o que conceder).

| Módulo | Preço avulso | Depende de | FREE | STARTER | PRO | BUSINESS |
|---|---|---|---|---|---|---|
| Nexo Core (clientes, segurança, auditoria, timeline, configurações, plano) | R$ 39,90 (2 usuários) | — | ✅ | ✅ | ✅ | ✅ |
| Comercial e CRM (`partial`) | R$ 19,90 | — | ✅ | ✅ | ✅ | ✅ |
| Gestão de serviços | R$ 24,90 | — | ✅ | ✅ | ✅ | ✅ |
| Financeiro | R$ 29,90 | — | ➖ | ✅ | ✅ | ✅ |
| Estoque e produtos | R$ 24,90 | — | ➖ | ✅ | ✅ | ✅ |
| Compras e fornecedores | R$ 19,90 | Estoque | ➖ | ➖ | ✅ | ✅ |
| Vendas e PDV | sem preço | Estoque | ➖ | ➖ | ✅ | ✅ |
| Gestão fiscal (`partial`) | sem preço | — | ➖ | ➖ | ✅ | ✅ |
| Gestão de equipe | R$ 19,90 | — | ➖ | ✅ | ✅ | ✅ |
| Inteligência empresarial (`partial`) — **inclui o Dashboard** | R$ 29,90 | — | ➖ | ➖ | ✅ | ✅ |
| Governança avançada | R$ 24,90 | Gestão de equipe | ➖ | ➖ | ➖ | ✅ |
| WhatsApp (`external_provider`) | R$ 19,90 + tarifas | — | ➖ | ➖ | ✅ | ✅ |
| E-commerce | R$ 39,90 | Vendas e PDV, Financeiro | ⛔ | ⛔ | ⛔ | ⛔ |
| **Módulos perdidos frente ao legado** | | | **9** | **6** | **1** | **0** |

Capacidades e limites do plano (`featuresJson` e `limitsJson`) **não mudam** com a D5: automação avançada, integrações premium, limites altos e suporte prioritário continuam como hoje.

## 3. Dependências e acoplamentos encontrados no código

Além do `requires` do catálogo, a leitura do código mostrou acoplamentos que a composição proposta **quebraria** se fosse aplicada como está:

| # | Acoplamento | Onde | Efeito se aplicado como proposto |
|---|---|---|---|
| A1 | **Dashboard inicial = Inteligência empresarial.** Depois do login, a tela inicial é `/executive-dashboard` (`AuthContext`, `App.tsx`), e o catálogo a coloca em Inteligência empresarial. | web | **FREE e STARTER perderiam a tela inicial.** |
| A2 | **Dashboard lê a Governança.** O painel consulta `/governance/operational-state` (`dashboard.operationalState`) e trata a falha como erro parcial. | BFF `dashboard.ts` | **FREE, STARTER e PRO** veriam o painel com erro, mesmo com o item liberado. |
| A3 | **Ordem de serviço gera cobrança.** `ServiceOrdersService` usa o `FinanceService` para cobrar. | API | Gestão de serviços **sem** Financeiro (FREE) não fecha o ciclo "serviço → cobrança". |
| A4 | **Vendas e PDV cobram pelo Financeiro**, conforme a nota do próprio catálogo. | catálogo | Já coberto: PRO e BUSINESS têm os dois. |
| A5 | **Risco na tela de Pessoas.** `/risk/explain/person` é da Governança na API, mas aparece em Pessoas (Gestão de equipe). | API e web | STARTER e PRO perderiam a explicação de risco em Pessoas. |
| A6 | **Rotas do Financeiro.** O catálogo lista `/finance`, mas a página real é `/finances`. | catálogo | Já tratado no web com apelidos. Corrigir o `includes` exige nova versão do catálogo (fluxo MOD-07a/07b). |
| A7 | **Rotas sem sessão** (webhooks da Stripe e do WhatsApp, links de aprovação e aceite do cliente). | API | Não podem passar por guarda de módulo. Já excluídas do cálculo de papéis (MOD-03a). |
| A8 | **`/dashboard` e `/analytics` da API são Core**, mas a tela que as usa é de Inteligência empresarial. | API | Incoerência de classificação a resolver junto com A1. |

## 4. Pontos específicos: Dashboard, Finanças e Governança

> **Recomendações prioritárias: DB-1, FI-1 e GV-1.** Estado: **pendentes de aprovação formal do proprietário.** Sem elas, a composição D5 não pode ser aplicada sem quebrar a tela inicial, o painel e a cobrança das ordens de serviço (A1, A2, A3). Nada foi implementado; a ordem de implementação proposta está na seção 9.

### 4.1 Dashboard

| Alternativa | Descrição | Prós | Contras |
|---|---|---|---|
| **DB-1 (recomendada)** | **Painel básico no Core** (KPIs operacionais de `/dashboard`, alertas e estado operacional). **Painel executivo, curva ABC e indicadores comerciais** ficam em Inteligência empresarial. | Todo plano tem tela inicial. Resolve A1, A2 e A8. O valor do módulo pago fica claro. | Exige separar a tela inicial (`/dashboard` básico, com `/executive-dashboard` no módulo). Precisa de nova versão do catálogo (`includes`). |
| DB-2 | Dashboard inteiro no Core; o módulo vende só ABC e indicadores. | Simples. | O módulo Inteligência empresarial fica fraco. Reduz o valor do PRO. |
| DB-3 | Manter como está (Dashboard no módulo). | Nenhum trabalho. | **Inviável**: FREE e STARTER ficam sem tela inicial (A1). |

### 4.2 Finanças

| Alternativa | Descrição | Prós | Contras |
|---|---|---|---|
| **FI-1 (recomendada)** | **Cobrança da ordem de serviço e registro do recebimento** como subárea de Gestão de serviços. O **Financeiro completo** (despesas, lançamentos, faturas, razão, conciliação e saúde financeira) continua módulo. | Resolve A3: o FREE fecha o ciclo serviço → cobrança. Mantém o valor do Financeiro no STARTER. | Exige classificar subrotas de `/finance` (cobranças da OS) separadas do restante. Precisa de testes de guarda por subrota. |
| FI-2 | Financeiro incluído no FREE. | Nada quebra. | O FREE fica muito próximo do STARTER e perde o incentivo de upgrade. |
| FI-3 | FREE sem cobrança. | Diferenciação máxima. | O FREE vira demonstração de agenda, e as OS existentes perdem a cobrança. Alto risco de reclamação. |

Correção independente da alternativa escolhida: nova versão do catálogo com `/finances` no `includes` do Financeiro (A6).

### 4.3 Governança

| Alternativa | Descrição | Prós | Contras |
|---|---|---|---|
| **GV-1 (recomendada)** | **Estado operacional** (`/governance/operational-state`, só leitura) no **Core**. **Explicação de risco por pessoa** em Gestão de equipe. **Rotinas, motor de risco, ações corretivas e a tela Governança** no módulo (só BUSINESS). | Resolve A2 e A5. O módulo continua com o que é avançado. | Três regras de rota novas na classificação, com testes de inventário. |
| GV-2 | Governança também no PRO. | Menos perdas no PRO, que hoje perde só este módulo. | O BUSINESS passa a diferir do PRO só em suporte prioritário e limites. |
| GV-3 | Manter como está. | Nenhum trabalho. | **Quebra o Dashboard de todos os planos abaixo do BUSINESS** (A2). |

## 5. D4: migração dos clientes existentes

| Alternativa | Como funciona | Risco para o cliente | Risco para o negócio |
|---|---|---|---|
| **M-A: legado permanente** | Quem já é cliente mantém `LEGACY_FULL_ACCESS` para sempre. A composição vale só para novas assinaturas. | Nenhum. | Duas políticas para sempre. Clientes antigos sem incentivo de upgrade. |
| **M-B: legado com prazo** | Mantém o acesso total por um prazo (ex.: 90 dias), com aviso no app e por e-mail. Depois, troca de `migrationKey` para a composição do plano. | Perda de módulos ao fim do prazo, mesmo que em uso. | Reclamações e cancelamentos de quem usa módulos fora do plano. |
| **M-C: preservar o que está em uso** | Na migração, cada módulo **com uso real** recebe um override `module:<id>` de legado; o restante segue a composição. Sem cobrança extra. | Baixo: ninguém perde o que usa. | Exige medir uso por módulo (R6). Overrides a acompanhar. |
| M-D: migração imediata | Aplica a composição a todos de uma vez. | **Alto**: perda imediata de dados visíveis e de rotinas. | **Rejeitada.** Contraria a D4 já registrada (sem bloqueio retroativo). |

**Recomendação D4:** combinação **M-C + M-B**:
1. os módulos com uso nos últimos 90 dias ficam preservados por override de legado, sem prazo e sem cobrança;
2. os módulos sem uso seguem a composição depois de um aviso de 30 a 90 dias (prazo a definir);
3. a aplicação é por `migrationKey` nova, versionada e reversível (volta ao `LEGACY_FULL_ACCESS` sem perda de dados);
4. sem cobrança automática nem mudança de preço ou assinatura na Stripe.


### 5.1 Complementos da D4

O critério "uso nos últimos 90 dias" da recomendação M-C não cobre bem todos os perfis. Tratamento proposto:

| Perfil | Problema | Tratamento proposto |
|---|---|---|
| **Clientes novos** (assinatura criada depois da virada da `migrationKey`) | Não têm direitos legados a preservar. | Entram direto na composição do plano, sem overrides de legado. O teste grátis (`trialDays: 15`) segue a composição do plano escolhido. Quem assinou **antes** da virada é cliente existente, mesmo que ainda esteja no teste. |
| **Clientes sazonais** (uso concentrado em alguns meses: fim de ano, safra, temporada) | Uma janela de 90 dias pode não ver uso real e retirar um módulo que voltará a ser usado. | Janela de uso de **12 meses** para decidir a preservação, em vez de 90 dias. Um único mês com uso no período preserva o módulo. |
| **Clientes sem histórico suficiente** (conta com menos de 12 meses, ou menos de 90 dias) | Ausência de uso não prova que o módulo é dispensável: a implantação pode estar em andamento. | **Legado mantido até a conta completar a janela de observação** (12 meses ou o prazo aprovado). A decisão sobre o módulo é tomada quando a janela fecha, com o aviso prévio da M-B. |
| **Clientes com dados no módulo, mas sem uso recente** (ex.: notas, estoque ou lançamentos antigos) | Bloquear a tela esconde os dados do cliente. | Retirar o módulo **nunca apaga dados**. A recomendação é manter **leitura e exportação** dos dados do módulo retirado. Isso entra como requisito do MOD-03b. |
| **Clientes inadimplentes, suspensos ou cancelados** | A preservação não pode virar direito novo. | A admissão pela situação da assinatura (`subscriptionAccess`) continua valendo à frente dos overrides. O override preserva o módulo, não reativa a conta. |
| **Troca de plano** | Um override permanente se acumula com o plano novo. | Em **upgrade**, o override de um módulo que o plano novo já inclui é encerrado. Em **downgrade**, os overrides de legado **não** são recriados; vale a composição do plano escolhido, com o aviso prévio. |

#### Impacto financeiro dos overrides permanentes

Os overrides **não reduzem a receita atual**: os clientes já pagam o preço do plano e já têm acesso total. O custo é **valor de tabela não faturado** (oportunidade de upgrade) e manutenção. Referência por cliente, somando o preço avulso dos módulos que a composição tiraria (catálogo `2026-12-07.modular-v2`; Vendas e PDV e Gestão fiscal ainda sem preço, fora da soma):

| Plano | Módulos preservados no pior caso | Valor de tabela mensal por cliente (máximo) |
|---|---|---|
| FREE | Financeiro, Estoque, Compras, Vendas e PDV, Fiscal, Equipe, Inteligência, Governança, WhatsApp | R$ 169,30 |
| STARTER | Compras, Vendas e PDV, Fiscal, Inteligência, Governança, WhatsApp | R$ 94,60 |
| PRO | Governança | R$ 24,90 |
| BUSINESS | nenhum | R$ 0,00 |

**Fórmula para a decisão:** impacto mensal = Σ (clientes com override do módulo × preço avulso do módulo). Os números reais dependem do relatório de impacto com a medição de uso (R6).

**Recomendações:**
1. Override de legado **com data de revisão** (ex.: 12 meses), em vez de perpétuo. Na revisão, o módulo vira oferta de upgrade com aviso prévio, nunca bloqueio imediato.
2. O relatório do MOD-03b deve somar esse valor por plano e por módulo, sem nomes de clientes.
3. Os overrides são registrados com motivo e `migrationKey` na tabela existente (`TenantFeatureOverride`, chave `module:<id>`), sem tabela nova.

## 6. Riscos e recomendações

| # | Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|---|
| R1 | Aplicar a D5 como está quebra a tela inicial e o painel (A1, A2) | Alta, se aplicada sem ajuste | Alto | Aprovar **DB-1** e **GV-1** antes do MOD-03b. |
| R2 | FREE perde a cobrança das ordens de serviço (A3) | Alta | Alto | Aprovar **FI-1**. |
| R3 | Decidir sem números (relatório não executado) | Certa, hoje | Médio | Executar o relatório (seção 7) antes de aprovar a D4. |
| R4 | Cliente perde módulo em uso | Média | Alto | **M-C** (preservar o que está em uso). |
| R5 | Guarda de módulo bloqueia webhooks ou links de cliente | Baixa (já tratado) | Alto | Manter as rotas sem sessão fora das guardas, com teste de inventário. |
| R6 | Sem medida de uso por módulo | Certa, hoje | Médio | Acrescentar ao relatório de impacto a contagem de registros recentes por módulo (somente leitura) antes do MOD-03b. |
| R7 | Catálogo com rota errada (`/finance`) | Certa | Baixo | Nova versão do catálogo pelo fluxo MOD-07a/07b, junto com os ajustes de DB-1, FI-1 e GV-1. |
| R8 | Divergência de preços entre banco e Stripe na homologação (tarefa separada, já registrada) | Conhecida | Médio | Conciliação antes de qualquer venda modular. A D4 e a D5 não mudam preços. |

## 7. Relatório de impacto na homologação: como executar com segurança

Infraestrutura conferida em 08/12/2026, só leitura:
- serviço `api` construído pelo `apps/api/Dockerfile.railway` (`COPY . .`), então `scripts/commercial/entitlements-impact.mjs` e `apps/api/dist` estão na imagem;
- `Postgres` **sem proxy TCP público**;
- `PLATFORM_ADMIN_USER_IDS` ausente na API (conferido só pelo nome).

| Opção | O que o proprietário faz | Garantia de leitura | Efeitos colaterais | Avaliação |
|---|---|---|---|---|
| **O1: shell no container da API** | Registra uma chave SSH na própria conta Railway e roda `railway ssh` no serviço `api` da homologação. Depois: `cd /app && node scripts/commercial/entitlements-impact.mjs` (e `--tenants` para a lista por organização, sem nomes). | **Transação `READ ONLY` do PostgreSQL**: o banco recusa qualquer escrita. | Nenhum no ambiente: sem variável, sem deploy, sem serviço novo. A chave fica na conta do proprietário. | **Recomendada.** Mais forte garantia de leitura, zero mudança no serviço. |
| O2: rota HTTP da plataforma (procedimento em `docs/operations/homologacao-platform-admin-allowlist.md`) | Coloca o **próprio** id de usuário da homologação em `PLATFORM_ADMIN_USER_IDS` do serviço `api` (só homologação) e chama `GET /v1/admin/commercial/entitlements/impact/summary` com a sessão. | Leitura pela rota, com `@PlatformCrossTenantRead` (só leituras liberadas) e sem criar assinatura. | Mudar a variável gera um **redeploy** da API da homologação. Hoje não há tela para a rota, então a chamada exige um token de sessão. **A allowlist também libera escritas sem outra trava** (override de capacidade ou módulo e `POST /v1/plans` com preço; ver §2.1 do procedimento), proibidas pelo procedimento. | Boa, e **também destrava a validação autenticada da tela MOD-07b**. Exige mudança de variável, que só o proprietário pode fazer. |
| O3: proxy TCP no Postgres | Expõe o banco para conexão externa. | Depende de quem conecta. | Expõe o banco à internet e exige credenciais. | **Rejeitada.** |
| O4: alterar comando de início ou pré-deploy | Roda o script num deploy. | Depende. | Altera a configuração do serviço e faz deploy. | **Rejeitada** (fora das regras). |

Nenhuma opção cria serviço no Railway, nem muda preços, Stripe ou assinaturas. O1 e O2 dependem de uma ação do proprietário. Eu não posso registrar chaves nem alterar variáveis.

> Procedimento passo a passo da O1: `docs/operations/homologacao-impacto-o1-railway-ssh.md`.

## 8. Para aprovação do proprietário

- [ ] **Relatório de impacto:** executar por **O1** (recomendada) ou **O2**. Na O2, aprovar a variável na homologação.
- [ ] **D5, Dashboard:** DB-1 (recomendada), DB-2 ou DB-3.
- [ ] **D5, Finanças:** FI-1 (recomendada), FI-2 ou FI-3.
- [ ] **D5, Governança:** GV-1 (recomendada), GV-2 ou GV-3.
- [ ] **D5, composição:** manter a matriz da seção 2 com os ajustes acima, ou indicar mudanças por plano.
- [ ] **D4:** M-C + M-B (recomendada), M-A ou M-B. Na M-B, definir o prazo de aviso.
- [ ] **D4, complementos (§5.1):** janela de uso (12 meses recomendados), legado até completar a janela para contas novas, leitura e exportação dos dados de módulo retirado, overrides com data de revisão.
- [ ] **R6:** autorizar a medição de uso por módulo no relatório (somente leitura).
- [ ] **Nova versão do catálogo** com os ajustes aprovados, como proposta, pelo fluxo MOD-07a/07b. A publicação continua desligada até nova aprovação.

Com essas aprovações e o relatório validado, o MOD-03b pode ser planejado. **Até lá, MOD-03b e MOD-06b continuam bloqueados.**

## 9. Ordem de implementação das correções A1–A7 (depois das aprovações)

**Princípio:** nenhuma arquitetura nova. Toda correção reaproveita:
- `COMMERCIAL_AREA_RULES` e `classifyRoutePath`, a classificação de rotas da API;
- o `includes` do catálogo por nova versão (MOD-07a/07b) e `commercial-navigation.ts`, o web;
- o inventário §35, com testes de rota;
- `TenantFeatureOverride` (`module:<id>`), para exceções.

Nenhuma etapa liga restrição: `COMMERCIAL_ENTITLEMENTS_ENFORCED` e `COMMERCIAL_NAVIGATION_HIDES_ITEMS` continuam `false` até o MOD-03b ser aprovado.

| Ordem | Correção | Depende de | Onde | O que muda | Prova |
|---|---|---|---|---|---|
| 0 | Relatório de impacto executado e validado; DB-1, FI-1, GV-1 e D4 aprovadas | Proprietário | — | Nada no código. | Registro da aprovação no Plano Mestre. |
| 1 | **A7: rotas sem sessão** | — (já tratado no MOD-03a) | Inventário §35 | Regra nova: rota `@Public()` ou sem `JwtAuthGuard` nunca recebe guarda de módulo. Fixa a premissa antes de qualquer guarda existir. | Teste de inventário que falha se uma rota sem sessão ganhar área de módulo guardada. |
| 2 | **A2 e A5: GV-1** | Aprovação GV-1 | `COMMERCIAL_AREA_RULES` | Duas regras mais específicas **antes** de `/governance` e `/risk`: `/governance/operational-state` → `core`; `/risk/explain/person` → `gestao_equipe`. | `classifyRoutePath` (unitário), fotografia do inventário, papéis por área. O painel não depende mais do módulo Governança. |
| 3 | **A1 e A8: DB-1** | Aprovação DB-1; etapa 2 | Web (`App.tsx`, `AuthContext`, menu) e catálogo | Tela inicial básica no Core, montada com os procedimentos que já existem (`dashboard.kpis`, alertas e `operationalState`), **sem novo BFF**. O redirecionamento pós-login aponta para ela. `/executive-dashboard` fica no módulo. As rotas `/dashboard` e `/analytics` da API continuam Core. | Teste de rota no `App.tsx`, `commercial-navigation` classificando a tela nova como `core`, e o painel executivo como `inteligencia_empresarial`. |
| 4 | **A3: FI-1** | Aprovação FI-1 | `COMMERCIAL_AREA_RULES` e web | Regra específica para a cobrança da OS e o registro do recebimento (`/finance/charges` e o pagamento da cobrança), classificados em `gestao_servicos` **antes** de `/finance`. Estatísticas, receita por mês, despesas, lançamentos, faturas, razão e saúde financeira continuam em `financeiro`. | Teste de classificação por subrota e teste de papéis por área. O fluxo OS → cobrança → recebimento é testado sem o módulo Financeiro na projeção. |
| 5 | **A6: `/finances` no catálogo**, junto com os `includes` de DB-1 e FI-1 | Etapas 3 e 4 | Nova **proposta** de catálogo (migração ou serviço revisado em PR) | `includes` corrigidos. Os apelidos do web continuam como compatibilidade. A nova versão fica em `DRAFT`, e não em `PROPOSAL`: sem publicação, o `getCurrent()` devolve a `PROPOSAL` mais recente, e a v3 viraria o catálogo em vigor (P2 do Codex na #1322). **Promover e publicar dependem de outra aprovação** (`COMMERCIAL_CATALOG_PUBLISHING_ENABLED`). | Integridade e diferença de preços na tela MOD-07b (nenhuma mudança de preço). Teste de apelidos contra o `App.tsx`. |
| 6 | **Medição de uso por módulo (R6)** | Etapas 2 a 4 (áreas estáveis) | `CommercialEntitlementsService` e o script de impacto | Contagem de registros recentes por área, em lote, só leitura, no mesmo relatório paginado. Acesso efetivo às funcionalidades críticas (`featureAccess`), separado das perdas de módulo, que não mudam com as etapas 2 a 4. **Sem segundo relatório.** | Integração em PostgreSQL real, com contagens iguais antes e depois. |
| 7 | MOD-03b e MOD-06b | Tudo acima e aprovação para aplicar | — | Fora deste plano. | — |

Cada etapa de 1 a 6 é **uma PR pequena e independente**, sem efeito para o cliente, e reversível com a reversão do commit.

Detalhamento das seis PRs (arquivos, testes e compatibilidade): `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`.

# Nexo Modular — análise técnica da PR 3 (DB-1)

> **Aprovada em 09/12/2026:** o proprietário aprovou formalmente a **DB-1a** (7.1) e a descrição **"Curva ABC e indicadores comerciais"** (7.2). A decisão 7.3 continua pendente e fica para o MOD-06b.
> **Situação (09/12/2026):** a DB-1a está **implementada** no Lote B (#1332, mergeada) (sequência A1–A7, seção 5): a v3 em código, sem `/executive-dashboard` em Inteligência empresarial, e a invariante web do destino inicial. Nada muda para clientes, e a v3 não é gravada nem lida. O merge depende da aprovação formal da DB-1 (decisões 7.1 e 7.2).
> Sequência: PR 3 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`. Base: `main` `5b023c1`, já com GV-1 e com a FI-1 em revisão (#1329).
> Fontes: `App.tsx`, `AuthContext.tsx`, `MainLayout.tsx`, `ExecutiveDashboard.tsx`, BFF `server/routers/dashboard.ts`, `commercial-navigation.ts`, catálogo `2026-12-07.modular-v2` e inventário §35.

## 1. O problema (A1 e A8)

- A tela inicial depois do login é `/executive-dashboard` (`App.tsx:347-350` e `:431`, `AuthContext`, `MainLayout`: menu, logotipo e atalho do celular).
- O catálogo `modular-v2` coloca `/executive-dashboard` no módulo **Inteligência empresarial**, fora do FREE e do STARTER na D5. Com o MOD-06b, esses planos perderiam a tela inicial.
- A8: as rotas `/dashboard` e `/analytics` da API são Core, mas a tela que as usa é de um módulo.

## 2. Achado principal: a tela inicial atual já é feita só de dados do Core

O `ExecutiveDashboard` lê **apenas** quatro procedimentos do BFF, e todos chamam rotas que já são Core na API:

| Procedimento do BFF | Rota da API | Área na API | Papéis |
|---|---|---|---|
| `dashboard.kpis` | `GET /dashboard/metrics` | `core` | ADMIN, MANAGER, STAFF, VIEWER |
| `dashboard.alerts` | `GET /dashboard/alerts` | `core` | idem |
| `dashboard.operationalState` | `GET /governance/operational-state` | **`core` desde a GV-1** (#1328) | idem |
| `dashboard.history` (`DashboardHistoryCharts`) | `GET /dashboard/history` | `core` | idem |

O que a tela mostra:
- **Operação de hoje:** estado operacional e alertas;
- **Resumo empresarial:** recebido na semana, OS em aberto, caixa em risco, falhas de comunicação, clientes e agendamentos de hoje;
- **Histórico:** gráficos do histórico;
- **Ferramentas** e **Primeiros passos:** atalhos para cliente, agendamento e OS.

**Não há conteúdo exclusivo de Inteligência empresarial** nessa tela. O que o módulo tem de próprio está em `/commercial-insights` (`commerce.insights`, API `/commerce/insights` → `inteligencia_empresarial`): curva ABC e indicadores comerciais.

**Consequência:** a DB-1 original ("criar uma tela inicial básica no Core e manter o painel executivo no módulo") criaria uma **segunda tela com os mesmos dados**. Seria duplicação, contra o princípio da sequência.

## 3. Alternativas

| Alternativa | O que muda | Prós | Contras |
|---|---|---|---|
| **DB-1a (recomendada)**: a tela inicial atual passa a ser Core | No catálogo v3 (PR 5, `DRAFT`), `/executive-dashboard` sai do `includes` de Inteligência empresarial. A descrição do módulo passa a "curva ABC e indicadores comerciais". A tela, as rotas, o redirecionamento pós-login, o menu e o BFF **não mudam**. | Sem tela nova, sem duplicação, sem mudança para nenhum usuário. Resolve A1 e A8, porque tela e rotas da API passam a ser todas Core. | O módulo deixa de "vender" o painel e fica com ABC e indicadores comerciais. É coerente com o que a tela realmente é. |
| DB-1b (original): nova tela básica no Core, com o painel executivo no módulo | Página nova (por exemplo, `/inicio`) com os mesmos procedimentos, e destino pós-login condicionado ao módulo. | Mantém o nome "painel executivo" no módulo. | **Duplica a tela inteira**: as duas leriam os mesmos dados. Mexe no destino pós-login, em favoritos e no menu. Mais testes e mais risco. |
| DB-1c: enriquecer o painel executivo com conteúdo de módulo antes de separar | Mover ABC e indicadores para o painel, e só então separar. | Daria conteúdo real ao painel pago. | Projeto de produto novo, fora do escopo de corrigir acoplamentos. |

## 4. Implementação da DB-1a (para depois da aprovação)

A DB-1a **não tem PR de código própria na API**. Ela se divide assim:

1. **Catálogo, na PR 5 (A6, nova versão em `DRAFT`):**
   - remover `/executive-dashboard` de `inteligencia_empresarial.includes`, que fica `['/commercial-insights']`;
   - ajustar a descrição do módulo;
   - preços idênticos.
   - A `modular-v2` continua em vigor até uma publicação autorizada. O isolamento do fallback (P2 da #1322) garante que o `DRAFT` não vira a versão em vigor.
2. **Web, PR pequena de testes de regressão, sem mudança de comportamento:**
   - `commercial-navigation`: com o catálogo v3, `describeNavigationRoute('/executive-dashboard')` devolve `core`;
   - invariante nova: **o destino pós-login e o atalho do logotipo nunca podem ser rotas de módulo**. O teste lê os destinos em `App.tsx`, `AuthContext.tsx` e `MainLayout.tsx` e falha se algum deles cair num `includes` de módulo **do catálogo v3**;
   - **escopo durante a transição:** a invariante verifica só a v3. A `modular-v2`, ainda em vigor, inclui `/executive-dashboard` em Inteligência empresarial e não deve ser alterada: é a versão em vigor, e as versões do catálogo são imutáveis (só a próxima versão muda). Exigir a invariante também sobre o catálogo em vigor tornaria a PR vermelha sem antecipar a publicação;
   - a verificação do catálogo **em vigor** só entra junto com a publicação autorizada da v3 (ou de versão posterior), na mesma PR ou operação que a torna efetiva;
   - `/dashboard` continua como apelido de `/executive-dashboard` (`LegacyAliasRoute`).
3. **API:** nada muda. `/dashboard/*` e `/analytics/*` já são Core, e A8 fica coerente.

## 5. Pontos para o MOD-06b (não fazem parte da DB-1)

1. **Links dos cartões de KPI** (`ExecutiveDashboard.tsx:430`, `navigate(path)`) e da seção "Ferramentas" podem apontar para telas de módulos. Exemplos: "Recebido na semana" leva a Finanças; "Falhas de comunicação" leva ao WhatsApp. Com a navegação restrita, um link para tela não contratada deve aparecer **desabilitado, com explicação**, como no menu do MOD-06a.
2. **Os números dos cartões vêm da API e somam dados de toda a organização.** A nota do catálogo diz que "os indicadores se limitam aos módulos contratados". Hoje `/dashboard/metrics` não filtra por módulo. Se o proprietário quiser esconder números de módulos não contratados, por exemplo o caixa em risco para quem não tem o Financeiro, isso é uma decisão nova para o MOD-03b/06b, com teste próprio.

## 6. Testes e critérios de aceitação (DB-1a)

| Item | Prova |
|---|---|
| Classificação web | `/executive-dashboard` é `core` com o catálogo v3; `/commercial-insights` continua em `inteligencia_empresarial`. |
| Invariante do destino inicial | Teste falha se o destino pós-login ou o atalho do logotipo pertencer a algum `includes` de módulo **do catálogo v3**. A extensão ao catálogo em vigor entra só com a publicação autorizada. |
| Sem mudança de comportamento | Testes de rota do `App.tsx` iguais. Contrato de rotas do BFF igual. Suítes, typecheck e build verdes. |
| Catálogo | `validateCommercialCatalog` sem erros. Diferença de preços igual a zero. A v3 continua `DRAFT`. |
| API | Nenhum arquivo da API muda; fotografia do §35 inalterada. |

**Critérios de aceitação:**
1. Nenhuma tela nova.
2. Nenhuma mudança visível para usuários atuais.
3. A tela inicial é Core em qualquer plano no catálogo v3. No catálogo em vigor, isso passa a valer quando a v3 for publicada, com autorização.
4. Nenhuma flag comercial ligada.
5. A aprovação da DB-1 (com a escolha da alternativa) está registrada no Plano Mestre §12.5 antes do merge.

## 7. Decisões do proprietário

| # | Decisão | Recomendação |
|---|---|---|
| 7.1 | Alternativa da DB-1 | **DB-1a**: a tela inicial atual vira Core, sem tela nova. **Aprovada em 09/12/2026.** |
| 7.2 | Descrição do módulo Inteligência empresarial no catálogo v3 | "Curva ABC e indicadores comerciais". **Aprovada em 09/12/2026.** |
| 7.3 | KPIs de módulos não contratados na tela inicial (ponto 5.2) | **Aprovada em 09/12/2026 (Lote E):** cartões visíveis; valores exclusivos de módulos não contratados ocultos; contratação em `/billing`; **prioridade para a OS** quando a funcionalidade está no plano. Detalhes em 7.3 abaixo. |

### 7.3 Indicadores da tela inicial (aprovada em 09/12/2026)

> **Aprovação do proprietário (09/12/2026):** manter os cartões visíveis, ocultar valores exclusivos de módulos não contratados e usar `/billing` para a contratação, **priorizando o direcionamento para a OS quando a funcionalidade estiver disponível no plano**. Com isso, o ponto 3 abaixo foi resolvido pela alternativa da OS: no FREE, "Recebido na semana" e "Caixa em risco" levam à lista de OS. A contratação de Finanças só aparece quando nem a OS está no plano. O modelo continua desligado; a ligação à tela é do MOD-06b.

**Regra.** Cada cartão tem a **origem do número** (`core` ou o módulo que produz o dado) e o **atalho** (a tela que abre):

| Situação | Número | Atalho |
|---|---|---|
| Origem Core ou módulo contratado, atalho Core ou contratado | mostrado | como hoje |
| Origem de módulo **não contratado** | **oculto**, com "Disponível no módulo X" | opção de contratação (`/billing`) |
| Origem Core ou contratada, atalho para tela de módulo **não contratado** | mostrado | **a OS**, quando a mesma ação existe lá e a OS está no plano; senão, a contratação (`/billing`) |

**Cartões atuais** (`ExecutiveDashboard.tsx`) e o resultado com as composições da v3 (rascunho):

| Cartão | Origem do número | Atalho (módulo) | FREE | STARTER | PRO / BUSINESS |
|---|---|---|---|---|---|
| Recebido na semana | Gestão de serviços: recebimentos das cobranças da OS (FI-1) | `/finances` (Financeiro) | número; atalho → **lista de OS** | como hoje | como hoje |
| O.S. em aberto | Gestão de serviços | `/service-orders` | como hoje | como hoje | como hoje |
| Caixa em risco | Gestão de serviços: cobranças vencidas (FI-1) | `/finances` (Financeiro) | número; atalho → **lista de OS** | como hoje | como hoje |
| Falhas de comunicação | WhatsApp | `/whatsapp` | **oculto**, "Disponível no módulo WhatsApp", contratar | **oculto**, contratar | como hoje |
| Clientes | Core | `/customers` | como hoje | como hoje | como hoje |
| Agendamentos de hoje | Gestão de serviços | `/calendar` | como hoje | como hoje | como hoje |

**Garantias** (todas testadas em `home-kpi-commercial.test.ts`):
- inativa enquanto o interruptor `HOME_KPIS_APPLY_COMMERCIAL_STATE` for `false` **ou** a aplicação na API estiver desligada;
- sem direitos lidos (carregando, erro, papel sem leitura), nada é ocultado;
- nenhum número de origem Core ou Gestão de serviços some, em nenhum plano;
- um módulo ausente do catálogo não conta como falta de direito;
- teste de contrato: os rótulos e atalhos dos cartões da tela são os do modelo, então um cartão novo obriga a classificar sua origem.

**Pontos aprovados em 09/12/2026:**
1. A regra acima, com o cartão visível e o número oculto.
2. Contratação em `/billing`, a tela de assinatura de quem está logado. A página pública `/precos` fica para visitantes.
3. Atalho de Finanças no FREE: vai para a lista de OS, onde o FREE recebe e cancela cobranças (PR 4b). A contratação só aparece quando a OS também não está no plano.

**Fora desta decisão:**
- os números continuam vindo de `/dashboard/metrics` para toda a organização, sem filtro na API (ponto 5.2);
- a regra só esconde na tela. Ocultar também na resposta da API seria uma mudança no MOD-03b, com teste próprio.

**Ligação à tela:** no MOD-06b, que continua bloqueado. A tela não muda neste lote.

## 8. Esforço e reversão

- **DB-1a:** pequeno. Uma linha de `includes` e a descrição, dentro da PR 5, mais uma PR de testes no web com cerca de 60 linhas.
- **Reversão:** reverter os commits. O catálogo em `DRAFT` não tem efeito.
- **A implementação só começa depois da aprovação formal da DB-1.**

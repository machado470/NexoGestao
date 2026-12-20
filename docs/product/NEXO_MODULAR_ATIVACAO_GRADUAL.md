# Nexo Modular — ativação gradual, proteção do legado e rollback (Lote G, 09/12/2026)

> **Nada aqui está ativo.** O estágio global é `off`, todos os clientes estão em `LEGACY_FULL_ACCESS`, e as restrições e os interruptores continuam desligados. O MOD-03b e o MOD-06b continuam bloqueados até a validação do relatório O1. O catálogo v3 não é gravado nem publicado. Executar qualquer passo deste documento exige autorização explícita do proprietário.

## 1. Peças já prontas (inativas)

| Peça | Onde | O que faz |
|---|---|---|
| Política por organização | `SubscriptionCommercialSnapshot.entitlementPolicy` (snapshot mais recente da organização) | Define se a organização é legado ou modular. Histórico só de acréscimo e imutável. |
| Herança nas trocas de plano | Gatilho `subscription_commercial_snapshot` (Lote F) | Subir ou descer de plano mantém a política vigente. Uma troca nunca reabre o acesso integral, e um rollback nunca é desfeito por uma troca. |
| Troca oficial de política | Função `commercial_append_policy_snapshot(orgId, política, chave, motivo)` (Lote G) | Aceita só as políticas conhecidas e os motivos `POLICY_CHANGED` e `POLICY_ROLLBACK`. Trava a assinatura para ficar em série com trocas de plano concorrentes. |
| Registro de políticas | `COMMERCIAL_ENTITLEMENT_POLICIES` (API) = `commercial_known_entitlement_policies()` (banco) | `LEGACY_FULL_ACCESS` nunca recebe restrição. `MODULAR_ENFORCED` pode receber. O teste exige as duas listas iguais. |
| Decisão por estágio | `commercialEnforcementMode(política, estágio)` | `off`: ninguém. `shadow`: só calcula e registra. `enforce`: restringe só `MODULAR_ENFORCED`. Política desconhecida nunca restringe. |
| Classificação das rotas | `COMMERCIAL_AREA_RULES`, `commercialGuardApplies` (MOD-03a, GV-1, FI-1, CO-1) | Rotas do Core e sem sessão nunca recebem guarda de módulo. |
| Degradação no web | `useModuleAvailable` (Lotes F e G) | Seções que consultam outro módulo somem ou dão lugar a um aviso. Cobre telas de módulos e do Core, o layout e a busca global. |
| Navegação | `isNavigationItemVisible` (MOD-06a) | Mesmo interruptor `COMMERCIAL_NAVIGATION_HIDES_ITEMS` do gate. |
| Guarda do MOD-03b (Lote H) | `CommercialModuleInterceptor`, `commercialAccessDecision`, `CommercialShadowRecorder` | **Registrada no `AppModule` desde o Lote J (I-1), com estágio `off`**: segue direto para o handler, sem consulta, registro ou recusa. Decide `allow`/`would_deny`/`deny`, recusa com 403 `COMMERCIAL_MODULE_NOT_INCLUDED` e registra a sombra quando o estágio mudar. Detalhes em `NEXO_MODULAR_MODO_SOMBRA.md`. |
| URL direta e recusa no web (Lotes H e L) | `commercialRouteAccess`, `commercialDenialFromError`, `CommercialRouteGate`, `CommercialUpgradeNotice`, `reportCommercialDenial` | **Integrados desde o Lote L (I-3), sem efeito com o estágio `off`**: toda tela do layout passa pelo `CommercialRouteGate` (depois do RBAC), as telas mostram o aviso de upgrade na recusa e o cache global dos direitos é invalidado. Mesma regra do menu e do gate. |
| Fluxos assíncronos (Lotes I e K) | `commercialAsyncDecision`, `COMMERCIAL_ASYNC_FLOWS`, `CommercialAsyncGate` | **Ligados desde o Lote K (I-2), com estágio `off`**: os pontos `whatsapp.outbound` (`WhatsAppService.enqueueMessage`), `financeiro.report_schedule` (`FinancialReportScheduleService.enqueueDue` e alertas do monitor) e `governanca.enforcement_run` (`EnforcementJob.run`) chamam a porta, que em `off` segue sem consulta. Mesma decisão e mesmo registrador da guarda HTTP. |
| Modo por organização (Lotes I e L) | `tenantEnforcementView` | **Usado pelo `forTenant` desde o Lote L (I-3).** Sombra nunca muda a tela; só `enforce` com política modular liga o web, e só então `granted` passa a ser a projeção (a mesma da guarda). |
| Validação do O1 (Lote I) | `entitlements-impact.mjs --validate`, `validate-impact-report.mjs` | Confere garantia de leitura, totais, ids, privacidade e cobertura. |

## 2. Proteção dos clientes legados

1. **Ninguém muda sozinho.** Todo cliente atual está em `LEGACY_FULL_ACCESS`, e nada no código troca a política. Uma organização só passa a `MODULAR_ENFORCED` pela função oficial, com chave de migração e autorização.
2. **Legado é imune ao estágio.** `commercialEnforcementMode(LEGACY_FULL_ACCESS, 'enforce')` devolve `off` (`legacy_protected`). Ligar o estágio global não restringe nenhum cliente legado.
3. **Trocas de plano preservam o legado.** Herança testada em PostgreSQL real, inclusive depois de um rollback.
4. **Falha segura.** Política desconhecida, ausente ou malformada nunca restringe, o que inclui chaves herdadas do protótipo, como `constructor` e `__proto__`. Sem direitos lidos, o web considera o módulo disponível.
5. **Exceções autorizadas.** Overrides `module:<id>` atravessam trocas de plano e de política.
6. **Assinaturas não são apagadas.** Nenhum código de produção apaga `Subscription`, e o teste falha se aparecer um. A exclusão levaria o histórico da política em cascata.

## 3. Ativação gradual (ordem proposta)

Cada etapa só começa com o critério da anterior cumprido e autorização do proprietário.

| Etapa | O que muda | Critério para avançar | Rollback |
|---|---|---|---|
| **0. Pré-requisitos** (hoje) | Nada. | **(a)** Relatório O1 validado (`--usage --features --demo --validate`, com `validation.valid = true`). **(b)** Guarda do MOD-03b implementada e testada (Lote H) e **registrada no `AppModule` com estágio `off` (Lote J, I-1, feito)**. **(c)** Catálogo v3 gravado e publicado com autorização. **(d)** Comunicação aos clientes. | — |
| **1. Sombra global** | Estágio `shadow`. A guarda calcula e registra as recusas que faria para organizações `MODULAR_ENFORCED`, e nenhuma requisição é recusada. Ainda não há organização modular, então o registro deve ficar vazio. | Zero erros. Registro de recusas vazio, com `protectedDecisions > 0` no resumo `commercial.shadow.summary` (guarda ativa). Latência da guarda desprezível. Mínimo de 7 dias. Critérios da etapa 1: `NEXO_MODULAR_MODO_SOMBRA.md` §5 (Lote M); o aceite numérico (amostra ≥ 1.000) é da etapa 2. | Estágio `off` (nova versão). |
| **2. Piloto interno** | Uma organização de demonstração ou da equipe passa a `MODULAR_ENFORCED` pela função oficial. Ainda em `shadow`. | Recusas registradas iguais às esperadas pelo relatório de impacto. Nenhuma tela do Core quebra (gates e auditoria do Lote G). | `POLICY_ROLLBACK` para a organização. |
| **3. Aplicação no piloto** | Estágio `enforce` (restringe só o piloto) e, juntos, `COMMERCIAL_NAVIGATION_HIDES_ITEMS` e `HOME_KPIS_APPLY_COMMERCIAL_STATE` (MOD-06b). | Jornada operacional completa do piloto sem erro. Contratação por `/billing`. | Organização: `POLICY_ROLLBACK`. Global: estágio `off`. |
| **4. Novos clientes** | Assinaturas novas passam a nascer `MODULAR_ENFORCED`. É uma decisão à parte, que exige mudar `commercial_default_entitlement_policy()` por migração. | Semanas sem incidentes no piloto. | Migração que volta o padrão ao legado. Clientes já criados: `POLICY_ROLLBACK`. |
| **5. Legados, por adesão** | Um legado só passa a modular quando aceita a nova condição comercial (D4: sem restrição retroativa). | Aceite registrado. | `POLICY_ROLLBACK`. |

## 4. Rollback

**De uma organização.** Volta ao acesso integral na próxima leitura dos direitos:
- a API lê o snapshot a cada resolução, sem cache;
- o web relê os direitos em até 5 minutos (`staleTime` do layout) ou ao recarregar a página.

```sql
SELECT "commercial_append_policy_snapshot"('<orgId>', 'LEGACY_FULL_ACCESS', 'ROLLBACK/<data>', 'POLICY_ROLLBACK');
```

- O histórico fica completo: o snapshot anterior não é apagado nem alterado.
- Trocas de plano seguintes mantêm o legado (testado).

**Global.** `COMMERCIAL_ENFORCEMENT_STAGE = 'off'` (e os interruptores do web em `false`) numa nova versão. Nenhuma organização é restringida, qualquer que seja a política.

**Do registro da guarda (I-1).** Remover do `AppModule` as duas linhas `CommercialModuleInterceptor` e `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER`. Desde o Lote K, o `CommercialShadowRecorder` vem do `CommercialModule` (um só registrador para a guarda HTTP e os pontos assíncronos). Não há dado, migração nem variável envolvidos. Com o estágio `off`, as respostas com e sem o registro são idênticas (provado na aplicação completa).

**Dos pontos assíncronos (I-2).** Duas opções, sem dado, migração ou variável:
- remover o `CommercialAsyncGate` dos `providers` do `CommercialModule`: os três serviços recebem a porta como dependência opcional e voltam ao comportamento anterior à I-2 (`admitOrProceed` sem porta segue sempre);
- ou remover as três chamadas a `admitOrProceed` (WhatsApp, agenda financeira, motor de governança).

Uma recusa nunca grava nada: a mensagem não é reservada nem criada, a agenda não é alterada e a execução de governança não é aberta. Por isso, ao voltar para `off` (ou devolver o módulo), o período pulado da agenda é enfileirado exatamente uma vez (chave idempotente por período, provado com dois ciclos concorrentes).

**Da exposição por organização (I-3), nas três camadas.** Sem dado, migração ou variável; cada camada volta sozinha:
- **API:** no `CommercialEntitlementsService.forTenant`, voltar `enforcement` para `resolved.enforcement`, `granted` para `module.effective.granted` e `allowed` para `access.allowed`. Com `off`, a saída é a mesma, exceto pelo campo novo `enforcement.mode` (`inactive`), que o BFF aceita ausente;
- **BFF:** o esquema `tenantEnforcementSchema` (`apps/web/server/routers/billing.ts`) trata `mode` ausente como `inactive` e só aceita `active` com `mode = enforce`. Remover o `transform` devolve o contrato anterior;
- **web:** `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false` (já é o valor) desliga tudo; para retirar a integração, trocar `<CommercialRouteGate><Page /></CommercialRouteGate>` por `<Page />` no `withMainLayout` do `App.tsx`. A recusa nas telas e o aviso só aparecem com uma resposta 403 `COMMERCIAL_MODULE_NOT_INCLUDED`, que não existe em `off`.

A ordem segura é web, BFF e API, mas qualquer uma, sozinha, já deixa o cliente com o acesso integral (provado por teste em cada camada).

**Do banco.** As migrações dos Lotes F e G são só funções.
- Desfazer a do Lote G significa remover as duas funções novas. Nada as chama.
- Desfazer a do Lote F significa voltar o gatilho a gravar sempre o legado, o que reabriria o acesso integral nas trocas de plano. **Não é recomendado** depois que houver alguma organização modular.

## 5. Monitoramento sugerido (etapas 1 a 3)

- Recusas por módulo, rota, organização e papel, só em `shadow` ou `enforce`: log `commercial.shadow.would_deny` e contador `nexo_commercial_shadow_decisions_total` (Lote H; `NEXO_MODULAR_MODO_SOMBRA.md` §4).
- Erros 403 nas telas do Core: devem ser zero, porque toda chamada do Core a módulo degrada.
- Trocas de política (`POLICY_CHANGED` e `POLICY_ROLLBACK`) e de plano por organização, lidas do histórico de snapshots.

## 6. Provas automatizadas

| Teste | Garante |
|---|---|
| `apps/api/src/common/commercial/commercial-enforcement-activation.spec.ts` | Estágio `off`, legado protegido, falha segura, registro igual ao do banco, nenhuma exclusão de assinatura, migração só de funções e com trava. |
| `apps/api/test/integration/commercial-policy-change.integration.spec.ts` | Em PostgreSQL real: ativação piloto, trocas de plano, rollback, histórico imutável, validações, isolamento e corridas nos dois sentidos. As corridas foram provadas por mutação: sem a trava, falham. |
| `apps/api/test/integration/commercial-snapshot-policy.integration.spec.ts` | Herança nas trocas de plano (Lote F). |
| `apps/web/server/commercial-module-dependencies.audit.test.ts` | Toda chamada entre módulos e do Core a módulo degrada. |
| `apps/web/client/src/lib/commercial-module-gate.test.tsx` e `FinancesPage.module-gate.test.tsx` | Comportamento do gate e da tela degradada. |
| `apps/web/server/routers/global-search.module-degrade.test.ts` | A busca global sobrevive à recusa das OS. |
| `apps/api/src/common/commercial/commercial-module-guard.spec.ts` (Lotes H e J) | Decisão, contrato de recusa e modo sombra sobre todas as rotas da API; a guarda registrada só no `AppModule`, nenhum módulo fornece o estágio, e em `off` o contexto nem é lido. |
| `apps/api/test/integration/commercial-guard-i1.integration.spec.ts` (Lote J) | Aplicação completa em PostgreSQL real: em `off`, nenhuma recusa, consulta de direitos ou registro, mesmo para organização modular sem os módulos; respostas idênticas à aplicação sem a guarda; RBAC antes do comercial; registro efetivo (`enforce` só no teste) e volta a `off`. |
| `apps/api/src/common/commercial/commercial-async-gate.spec.ts` (Lote K) | Porta assíncrona: `off` não consulta nem registra; `shadow` registra e segue; `enforce` só recusa a organização modular sem o módulo; falha ao resolver nunca bloqueia; isolamento por organização. Estático: os três pontos estão no método indicado pelo inventário, só eles usam a porta, a do WhatsApp fica depois da idempotência e antes da reserva, e as recusas automáticas não lançam. |
| `apps/api/test/integration/commercial-async-i2.integration.spec.ts` (Lote K) | Aplicação completa em PostgreSQL real: em `off`, os três pontos seguem sem consulta nem registro; com `enforce` só no teste, a organização modular é pulada sem gravar (WhatsApp, agenda, monitor e governança), o envio manual recebe o 403 comercial, a mensagem já admitida continua devolvida e o legado segue; de volta a `off`, o período pulado é enfileirado uma única vez. |
| `apps/api/src/common/commercial/commercial-plan-transitions.spec.ts` (Lote H) | Upgrade, downgrade, contratação personalizada, legado e rollback sobre todas as rotas, em v2 e v3. |
| `apps/web/server/commercial-route-access.audit.test.ts` (Lotes H e L) | URL direta, recusa no BFF/web e coerência menu ⇔ URL ⇔ seções sobre todas as rotas do `App.tsx`; desde o Lote L, toda tela do `withMainLayout` passa pelo portão, dentro do `ProtectedRoute` (RBAC antes). Provado por mutação. |
| `apps/api/src/common/commercial/commercial-tenant-view.spec.ts` (Lote L) | `forTenant`: `off` idêntico para toda política; `shadow` não muda nada; `enforce` liga só a política modular; isolamento entre organizações; troca de política e rollback na leitura seguinte; `granted` igual à decisão da guarda (`decideRequiredModules`). Provado por mutação. |
| `apps/web/server/billing-entitlements.test.ts` (Lote L) | BFF: `mode` repassado, ausente vira `inactive` (rollback da API), `active` só com `enforce`, modo desconhecido recusado. |
| `apps/web/client/src/lib/commercial-route-gate.test.tsx` (Lote L) | Portão da URL: DOM idêntico em `off` e `shadow` (inclusive com o interruptor ligado), aviso de upgrade só em `enforce` sem o módulo, Core e `/billing` sempre liberados, papel sem `settings:manage` sem botão de contratação, rollback do web, recusa nas seções, invalidação dos direitos e nenhuma retentativa de recusa comercial. |
| `apps/api/src/execution/execution.runner.commercial-skip.spec.ts` (Lote L) | Lembrete e link de pagamento pulados por falta do módulo viram bloqueio `commercial_module_not_included`, nunca sucesso; o envio enfileirado continua sucesso. Provado por mutação. |
| `apps/api/src/common/commercial/commercial-stage-coherence.spec.ts` (Lote M) | I-1, I-2 e I-3 concordam em todo estágio × política × plano × módulo: o que a guarda recusa, o ponto assíncrono do mesmo módulo recusa e o web mostra como não contratado; sombra só projeta; `off` não lê direitos. Provado por mutação. |
| `apps/api/src/common/commercial/commercial-module-guard.spec.ts` (Lote M) | Resumo agregado `commercial.shadow.summary` sem dados de organização, decisões protegidas e silêncio total em `off`. |

## 7. Lote J (09/12/2026): etapa I-1 — guarda registrada com estágio `off`

| Item | Situação |
|---|---|
| Registro | `CommercialModuleInterceptor` como `APP_INTERCEPTOR` (`useExisting`), no `AppModule`, **depois** do `TENANT_ACCESS_INTERCEPTOR_PROVIDER`. O `CommercialModule` exporta o `CommercialEntitlementsService`. |
| Estágio | `off`, só pela constante versionada `COMMERCIAL_ENFORCEMENT_STAGE`. Nenhum módulo fornece o token de estágio (teste estático). |
| Custo em `off` | O primeiro passo de `intercept` devolve o handler: sem leitura de rota, sem consulta de direitos, sem registro. Provado por mutação: sem esse passo, o teste falha. |
| RBAC | Guardas rodam antes de qualquer interceptor no Nest; a recusa do RBAC (403 sem código comercial) prevalece mesmo com `enforce` no teste. |
| Clientes | Todos continuam em `LEGACY_FULL_ACCESS`; nenhuma política foi trocada. |
| Rollback | Remover as três linhas do `AppModule` (ver §4); com `off`, respostas idênticas. |

**Pendência obrigatória antes da I-4 (estágio `shadow`):** executar o relatório O1 na homologação pelo `railway ssh`, com `--usage --features --demo --validate`, e obter `validation.valid = true`. A I-2 foi feita no Lote K (§8).

## 8. Lote K (09/12/2026): etapa I-2 — pontos assíncronos ligados com estágio `off`

| Item | Situação |
|---|---|
| Porta | `CommercialAsyncGate.admit(ação, orgId)` (`commercial-async-gate.ts`), no `CommercialModule`, exportada para WhatsApp, Finanças e Governança. Reutiliza `commercialAsyncDecision` e `COMMERCIAL_ASYNC_CHECKPOINTS` do Lote I. |
| Estágio | `off` pela constante versionada. O primeiro passo da porta devolve "segue" sem consultar direitos nem registrar (provado por mutação e na aplicação completa). |
| WhatsApp (9 origens) | Ponto único em `enqueueMessage`, depois da idempotência por `messageKey` e antes de criar a conversa de um telefone novo, da reserva de fila e da gravação. Em `enforce` sem o módulo, os fluxos automáticos (OS, agenda, cobrança, demonstração, automação) recebem `{ created: false, message: null, commercialSkipped }` **sem exceção**: o Core já gravou o próprio fluxo e nada é tentado de novo. `sendManualMessage` (tela, modelos e ações da conversa) converte o pulo no 403 `COMMERCIAL_MODULE_NOT_INCLUDED`. O lembrete de cobrança devolve `skipped/commercial_module` em vez da falha transitória (503). |
| Relatório financeiro agendado | Lacuna do Lote I corrigida: `enqueueDue` passa pela porta só para agendas vencidas e conta `commercialSkipped`, sem alterar a agenda; os alertas imediatos do monitor (`FINANCIAL_LEDGER_MONITOR_CHANGED`), que não passam por `enqueueDue`, devolvem `COMMERCIAL_SKIPPED` sem lançar (o outbox não repete). |
| Motor de governança | Lacuna do Lote I corrigida: `EnforcementJob.run` consulta a porta por organização, depois do debounce e antes de abrir a execução; a organização pulada não muda nada e as demais seguem. `GovernanceRunJob.runAllOrgs` continua sem chamadores; a execução manual é HTTP e passa pela guarda. |
| 13 fluxos | Inventário inalterado e validado: 3 `checkpoint` (ligados), demais `upstream_gated`, `core` ou `platform` (sem verificação própria). |
| Isolamento | Decisão por `orgId` a cada chamada, sem cache; recusa de uma organização não afeta a seguinte no mesmo ciclo (teste unitário com chamadas concorrentes e integração com as duas organizações). |
| Falha segura | Erro ao resolver direitos segue e é contado em `resolutionFailures`. |
| Registrador | Um só `CommercialShadowRecorder` (do `CommercialModule`) para a guarda HTTP e os pontos assíncronos; rota registrada como `ASYNC async:<ação>`, papel `SYSTEM`. |
| Clientes | Todos continuam em `LEGACY_FULL_ACCESS`; nenhuma política foi trocada. |
| Rollback | Ver §4 ("Dos pontos assíncronos"). |

**Pendência obrigatória antes da I-4 (estágio `shadow`):** O1 na homologação com `validation.valid = true` (inalterada). **Não iniciados:** I-3 (`forTenant` com `tenantEnforcementView`) e I-4.

## 9. Lote L (09/12/2026): etapa I-3 — estado comercial por organização no web, com estágio `off`

| Item | Situação |
|---|---|
| API (`forTenant`) | `enforcement = tenantEnforcementView(política, estágio)` (`{ active, mode }`). Só com `active` (estágio `enforce` e política `MODULAR_ENFORCED`) `granted` passa a ser a projeção comercial; senão continua o efetivo (tudo liberado). Assim o web e a guarda HTTP decidem igual (teste de coerência com `decideRequiredModules`). Estágio injetável só para teste (`COMMERCIAL_ENFORCEMENT_STAGE_TOKEN`, que nenhum módulo fornece). |
| BFF | `billing.entitlements` repassa `enforcement.mode`; `mode` ausente vira `inactive` e `active` só vale com `enforce` (falha segura). |
| Web: URL direta | `CommercialRouteGate` em `withMainLayout`, dentro do `AppLayout` e do `ProtectedRoute`: o RBAC decide primeiro, depois o mesmo `commercialRouteAccess` do menu. Em `off` ou `shadow` devolve a tela sem nenhum elemento a mais. |
| Web: telas e seções | `AppPageErrorState` recebe o erro e, na recusa comercial, mostra o aviso de upgrade (Finanças e Governança ligadas); `MainLayout` avisa uma vez por módulo e por tela a recusa vinda de qualquer consulta. |
| Upgrade | `CommercialUpgradeNotice`: módulo, motivo e "Ver planos e contratar" (`/billing?modulo=<id>`) para quem tem `settings:manage`; para os demais papéis, "Fale com o administrador". A página de planos destaca o módulo pedido. Sem preço, Stripe ou assinatura alterados. |
| Mudança de plano | Os direitos são invalidados no checkout, no cancelamento, ao atualizar a assinatura e em qualquer recusa comercial (que também não é repetida). A API lê a política a cada resolução, sem cache. |
| Isolamento | Cache do cliente limpo no login, no logout (inclusive entre abas) e na troca de organização; direitos resolvidos por `orgId` na API. |
| Lembrete pulado | Corrigido: o executor de ações registrava `success` (com receita recuperada) quando o lembrete ou o link de pagamento era pulado por falta do módulo; agora registra bloqueio esperado `commercial_module_not_included` (só acontece em `enforce`). |
| Clientes | Estágio `off`, `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`, todos em `LEGACY_FULL_ACCESS`. |
| Rollback | Ver §4 ("Da exposição por organização"), uma opção por camada. |

**Defeito anterior encontrado (fora do escopo, não corrigido):** o `EnforcementJob` pega e solta a trava consultiva `pg_try_advisory_lock(910077)` em consultas separadas do pool. Se a liberação cair em outra conexão, a trava fica presa na primeira e as execuções seguintes registram "Execução ignorada: lock já está em uso", inclusive em produção. Sugestão: fazer as duas operações na mesma transação (`pg_try_advisory_xact_lock`) ou numa conexão dedicada, em PR própria. O teste de integração da I-2 contorna o efeito encerrando a conexão presa antes de cada execução.

**Pendência obrigatória antes da I-4 (estágio `shadow`):** O1 na homologação com `validation.valid = true` (inalterada). **Não iniciada:** I-4.

## 10. Lote M (09/12/2026): preparação da I-4 (modo sombra), estágio `off`

| Item | Situação |
|---|---|
| Trava do motor de governança | **Corrigida em PR independente (#1343, mergeada pelo proprietário em `main` `855a5eb`):** trava de transação (`pg_try_advisory_xact_lock`) numa transação aberta durante toda a execução, aquisição e liberação na mesma sessão; concorrência, erro, queda da conexão, tempo esgotado e convivência com a versão anterior provados em PostgreSQL real. Nos logs disponíveis da homologação o defeito não aparece nem é descartado: o motor não registra nada quando executa, e os logs do deploy anterior não estão mais listados. |
| Relatório O1 | Reverificado depois da I-1, I-2 e I-3 (local, `valid = true`). O relatório passa a trazer `commercialStage` do próprio build, e a validação recusa estágio diferente de `off`. Roteiro curto e filtro dos agregados (sem ids) em `homologacao-impacto-o1-railway-ssh.md` §10. Na homologação continua dependendo da chave SSH do proprietário. |
| Critérios de aceite | Revisados: os números do `SHADOW_ACCEPTANCE` são da etapa 2 (piloto); a etapa 1 tem critérios próprios (guarda ativa, registro vazio, zero falhas, 7 dias), em `NEXO_MODULAR_MODO_SOMBRA.md` §5. |
| Métricas e observabilidade | Lacuna corrigida: o instantâneo era só em memória e o Prometheus não é público na Railway. Agora há o resumo agregado `commercial.shadow.summary` no log (a cada 500 decisões, por instância, sem organização, rota ou papel; no encerramento só onde os ganchos do Nest estão ligados) e a contagem `protectedDecisions`. Em `off` nada é registrado (a guarda e as portas nem chamam o registrador). |
| Rollback do modo sombra | Estágio `off` numa nova versão (deploy automático da homologação); sem dado, migração ou variável. Como a sombra não muda respostas nem telas, o rollback não tem efeito para os clientes. |
| Coerência I-1, I-2 e I-3 | Teste novo sobre todas as combinações (§6). |
| Clientes | Estágio `off`, interruptores do web desligados, todos em `LEGACY_FULL_ACCESS`. |

**A I-4 não foi iniciada.** Lista de verificação em `NEXO_MODULAR_MODO_SOMBRA.md` §7.4: O1 validado na homologação, autorização específica do proprietário, PR #1343 em `main` e na homologação, coerência das etapas e rollback ensaiado.

## 11. Lote N (09/12/2026): validação final antes da I-4, estágio `off`

| Item | Situação |
|---|---|
| `main` e homologação | `d64868f` (merge do #1344): quatro workflows `success`, deploy automático depois do `ci` (api e web `SUCCESS`), sem migração pendente, `health`, `readiness` e `liveness` 200. Produção continua em `e84109a`. |
| Integração PostgreSQL completa sobre a `main` | `d64868f` sem alterações: 48 suítes e 324 testes aprovados (10 suítes e 20 testes pulados por exigirem infraestrutura externa). Com o Lote N: ver o relatório da PR. |
| Trava do motor de governança na homologação | Nenhum erro e nenhuma execução pulada desde `855a5eb`. **Achado:** o agendador do motor não está registrado em nenhum módulo; o motor não roda sozinho (`NEXO_MODULAR_MODO_SOMBRA.md` §8.5). Validação positiva na homologação depende de ligar o agendador, decisão do proprietário. O job passou a registrar uma linha por execução. |
| `resolution_unavailable` | Passa a contar como falha de resolução (antes era descartado em silêncio); reprova o aceite (§8.1 do modo sombra). |
| Reinícios e réplicas | Resumo crítico imediato, `stage`/`build`/`startedAt`/`seq` no resumo, agregador conservador e script `shadow-acceptance-report.mjs` (§8.2 e §8.3 do modo sombra). |
| Rollback | Provado em PostgreSQL real (`shadow` → `off`: respostas idênticas, sem consulta nem registro) e medido: cerca de 10 minutos do merge ao deploy da homologação (§8.4 do modo sombra). |
| O1 | Comando exato para o proprietário em `docs/operations/homologacao-impacto-o1-railway-ssh.md` §11 (pré-verificação com commit e estágio, execução com `--aggregates`, conferência). O O1 continua **não executado** na homologação. |
| Clientes | Estágio `off`, interruptores do web desligados, todos em `LEGACY_FULL_ACCESS`. Nada foi ativado. |

**A I-4 não foi iniciada.** Faltam: (1) o O1 executado pelo proprietário na homologação, com `valid = true` e `commercialStage = off`; (2) a autorização específica do proprietário para o estágio `shadow`.

## 12. Lote O (10/12/2026): prontidão da I-4, estágio `off`

| Item | Situação |
|---|---|
| `main` e homologação | `2615347` (merge do #1346): quatro workflows `success`, api e web `SUCCESS` depois do `ci`, `health`, `readiness` e `liveness` 200. Produção em `e84109a`. |
| Uso da Governança avançada | Medido por ações de usuário executadas (`RUN_GOVERNANCE_CHECK`, `RECALCULATE_RISK`); execuções automáticas não contam. Medição parcial: sem registro, a perda fica "sem medida" (`lossesUnmeasured`), nunca "sem uso". |
| Decisões por módulo | `byModule` no resumo da sombra, sem organização, rota ou papel (`NEXO_MODULAR_MODO_SOMBRA.md` §9.1). |
| Linha de base | Gravada a partir do log `http_request` (§9.2 do modo sombra): rotas de módulo com p95 de 58 ms; tráfego baixo e concentrado. |
| Produção protegida | O estágio pedido só vale em ambientes autorizados por nome e id; `shadow` só na homologação; produção em `off` mesmo com o commit da I-4 (§9.4 do modo sombra). |
| Critérios da I-4 | Objetivos e fixos em código (`I4_ACCEPTANCE`, §9.3 do modo sombra). |
| Retenção de logs | 7 dias na homologação, igual à janela mínima; exportação segura diária (runbook do O1 §14). |
| SSH | Corrigido: a coincidência do commit não autentica o servidor; o O1 é não autenticado até a conferência por HTTPS (runbook do O1 §12.2). |
| Clientes | Estágio `off`, interruptores do web desligados, todos em `LEGACY_FULL_ACCESS`. Nada foi ativado. |

**Rollback da I-4 atualizado:** continua sendo uma nova versão com `COMMERCIAL_ENFORCEMENT_STAGE_CODE = 'off'`. Alternativa equivalente e mais estreita: retirar `homologacao` de `COMMERCIAL_STAGE_ENVIRONMENTS.shadow`.

**A I-4 não foi iniciada.** Faltam, do proprietário: autorização específica para `shadow`; tráfego planejado na homologação durante a janela; exportação diária dos logs (ou plano com retenção maior).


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
| URL direta e recusa no web (Lote H) | `commercialRouteAccess`, `commercialDenialFromError` | **Preparados e não usados.** Mesma regra do menu e do gate. |
| Fluxos assíncronos (Lote I) | `commercialAsyncDecision`, `COMMERCIAL_ASYNC_FLOWS` | **Preparados e não ligados.** Pontos `whatsapp.outbound`, `financeiro.report_schedule` e `governanca.enforcement_run`, com a mesma decisão da guarda. |
| Modo por organização (Lote I) | `tenantEnforcementView` | **Não usado.** Sombra nunca muda a tela; só `enforce` com política modular liga o web. |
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
| **1. Sombra global** | Estágio `shadow`. A guarda calcula e registra as recusas que faria para organizações `MODULAR_ENFORCED`, e nenhuma requisição é recusada. Ainda não há organização modular, então o registro deve ficar vazio. | Zero erros. Registro vazio. Latência da guarda desprezível. Critérios: `NEXO_MODULAR_MODO_SOMBRA.md` §5. | Estágio `off` (nova versão). |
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

**Do registro da guarda (I-1).** Remover do `AppModule` as três linhas `CommercialShadowRecorder`, `CommercialModuleInterceptor` e `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER` (e, se quiser, o `exports` do `CommercialModule`). Não há dado, migração nem variável envolvidos. Com o estágio `off`, as respostas com e sem o registro são idênticas (provado na aplicação completa).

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
| `apps/api/src/common/commercial/commercial-plan-transitions.spec.ts` (Lote H) | Upgrade, downgrade, contratação personalizada, legado e rollback sobre todas as rotas, em v2 e v3. |
| `apps/web/server/commercial-route-access.audit.test.ts` (Lote H) | URL direta, recusa no BFF/web e coerência menu ⇔ URL ⇔ seções sobre todas as rotas do `App.tsx`. |

## 7. Lote J (09/12/2026): etapa I-1 — guarda registrada com estágio `off`

| Item | Situação |
|---|---|
| Registro | `CommercialModuleInterceptor` como `APP_INTERCEPTOR` (`useExisting`), no `AppModule`, **depois** do `TENANT_ACCESS_INTERCEPTOR_PROVIDER`. O `CommercialModule` exporta o `CommercialEntitlementsService`. |
| Estágio | `off`, só pela constante versionada `COMMERCIAL_ENFORCEMENT_STAGE`. Nenhum módulo fornece o token de estágio (teste estático). |
| Custo em `off` | O primeiro passo de `intercept` devolve o handler: sem leitura de rota, sem consulta de direitos, sem registro. Provado por mutação: sem esse passo, o teste falha. |
| RBAC | Guardas rodam antes de qualquer interceptor no Nest; a recusa do RBAC (403 sem código comercial) prevalece mesmo com `enforce` no teste. |
| Clientes | Todos continuam em `LEGACY_FULL_ACCESS`; nenhuma política foi trocada. |
| Rollback | Remover as três linhas do `AppModule` (ver §4); com `off`, respostas idênticas. |

**Pendência obrigatória antes da I-4 (estágio `shadow`):** executar o relatório O1 na homologação pelo `railway ssh`, com `--usage --features --demo --validate`, e obter `validation.valid = true`. **Não iniciados:** I-2 (pontos assíncronos), I-3 (`forTenant` com `tenantEnforcementView`) e I-4.


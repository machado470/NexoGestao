# Nexo Modular — MOD-03b e MOD-06b preparados, modo sombra e critérios de aceite (Lote H, 09/12/2026)

> **Nada aqui está ativo.** A guarda do MOD-03b existe no código, mas **não está registrada** em nenhum módulo. `COMMERCIAL_ENFORCEMENT_STAGE = 'off'`, `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`, todos os clientes em `LEGACY_FULL_ACCESS`. O catálogo v3 não é gravado nem publicado. Integrar a guarda, mudar o estágio ou ligar o interruptor do web exige autorização explícita do proprietário e a validação do relatório O1.

## 1. Arquitetura (API, MOD-03b)

| Peça | Arquivo | Papel |
|---|---|---|
| Decisão por rota | `commercial-access-decision.ts` → `commercialAccessDecision(rota, direitos, estágio)` | Função pura. Devolve `allow`, `would_deny` (sombra) ou `deny` (aplicação), com área, módulos exigidos e ausentes. |
| Precheck de custo zero | `commercialAccessNeedsEntitlements(rota, estágio)` | Só rota autenticada de módulo com estágio ≠ `off` consulta direitos. Com `off`, a guarda não toca no banco. |
| Contrato de recusa | `CommercialModuleNotIncludedException` | 403 com `code = COMMERCIAL_MODULE_NOT_INCLUDED` e `details = { module, missing, upgradePath: '/billing' }`. |
| Filtro global | `ApiExceptionFilter` | Repassa `details` **só** para esse código, sanitizado (ids no formato do catálogo; caminho fixo). Outras recusas não mudam. |
| Guarda | `CommercialModuleInterceptor` + `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER` | **Não registrada.** É interceptor porque roda depois de todas as guardas (`JwtAuthGuard`, `RolesGuard`): só recusa o que o RBAC já permitiu, nunca concede. Falha segura: erro ao ler direitos não bloqueia. |
| Registrador da sombra | `CommercialShadowRecorder` | Log `commercial.shadow.would_deny`, contador OTEL `nexo_commercial_shadow_decisions_total{outcome,module,role}` e instantâneo local limitado a 1.000 chaves. |
| Rota-modelo | `handlerRoutes(controlador, método)` em `permissions-inventory.ts` | A guarda lê o caminho-modelo e a exigência de sessão da mesma fonte do inventário §35, nunca da URL real. |

**Ordem das regras de uma decisão:**
1. `commercialGuardApplies`: sem sessão, Core e não classificada → `allow`.
2. Estágio `off` → `allow`, sem ler direitos.
3. `commercialEnforcementMode`: legado (`legacy_protected`) e política desconhecida → `allow`.
4. Exigidos = área da rota + `COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS` (ex.: lembrete de cobrança exige WhatsApp).
5. Ausentes = exigidos que a **projeção** não concede (composição do plano + overrides + dependências). Módulo ausente da resolução não conta.
6. Sem ausentes → `allow`. Com ausentes → `would_deny` em `shadow` e `deny` em `enforce`.

## 2. Contratos (web, MOD-06b)

| Peça | Arquivo | Papel |
|---|---|---|
| Acesso direto por URL | `client/src/lib/commercial-route-access.ts` → `commercialRouteAccess(rota, direitos)` | `allow` ou `upsell` (módulo e `/billing`). Mesma regra do menu e do gate. **Nenhuma rota do `App.tsx` a usa ainda.** |
| Recusa no BFF | `upstreamErrorDetails` (`server/_core/nexoClient.ts`) | Repassa `upstreamCode` e, só para a recusa comercial, `commercialDenial` sanitizado. |
| Recusa no web | `commercialDenialFromError` / `isCommercialModuleDenial` | Distingue recusa comercial (mostrar contratação) de recusa de papel (sem permissão). |
| Apelidos | `findRouteModule` | **Corrigido no Lote H:** um apelido digitado na URL que o catálogo não lista (`/launches`) herda o módulo da página para onde redireciona (`/finances`). Antes ficava como Core. |

## 3. Auditorias automatizadas

| Teste | Garante |
|---|---|
| `apps/api/src/common/commercial/commercial-module-guard.spec.ts` (26) | Decisão em todos os estágios; legado e política desconhecida nunca recusam; contrato 403 e filtro; registrador e critérios de aceite; guarda: sem banco em `off`, sombra deixa passar, `enforce` não executa o handler, falha segura; **nenhum módulo registra a guarda**; sobre **todas as rotas da API**: zero não classificadas, legado nunca recusado, Business só recusado em módulo indisponível, exigências extras em rotas reais, guarda fora de `@UseGuards`. |
| `apps/api/src/common/commercial/commercial-plan-transitions.spec.ts` (16) | Em v2 e v3 e sobre todas as rotas: legado sem recusas; upgrade nunca perde acesso; downgrade só perde rotas dos módulos que saem; rollback zera recusas; contratação personalizada libera o módulo e as dependências; revogação retira só o módulo (FI-1 preservada); override desconhecido ignorado; v3 não muda nenhuma decisão da API. |
| `apps/web/server/commercial-route-access.audit.test.ts` (13) | Sobre todas as rotas do `App.tsx`: hoje tudo permitido; falha aberta; legado nunca vê contratação; Core nunca vê contratação; menu ⇔ URL ⇔ seções coerentes; apelido = destino; RBAC precede; códigos e caminho iguais na API, no BFF e no web; detalhes forjados descartados. |

## 4. Métricas e auditoria do modo sombra

- **Log estruturado** (nível `warn`, contexto `CommercialShadow`): `{"event":"commercial.shadow.would_deny","orgId","role","route","area","missing","mode"}`. Sem dados pessoais. A rota é o modelo (`GET /finance/charges/stats`), nunca a URL com ids.
- **Falha de resolução** (nível `error`): `commercial.shadow.resolution_failed`, com o nome do erro, sem mensagem.
- **OTEL**: `nexo_commercial_shadow_decisions_total{outcome=allow|would_deny|deny|resolution_failed, module, role}`. Cardinalidade fixa (12 módulos × papéis × 4 resultados).
- **Instantâneo** (`snapshot()`): avaliadas, permitidas, recusas projetadas, recusas reais, falhas, contagem por `resultado|módulo|rota|papel` e organizações afetadas. Base para o relatório de aceite.
- **Auditoria de mudanças**: trocas de política continuam no histórico imutável de snapshots (`POLICY_CHANGED`/`POLICY_ROLLBACK`, Lote G).
- **Resumo agregado (Lote M)**, nível `log`: `{"event":"commercial.shadow.summary","instance",evaluated,allowed,wouldDeny,denied,resolutionFailures,organizationsWouldDeny,protectedDecisions,keys,overflow,wouldDenyRate,accepted,failures}`, a cada 500 decisões, por instância. Sem organização, rota ou papel. No encerramento só é emitido onde os ganchos do Nest estão ligados (o `main.ts` não chama `enableShutdownHooks`). **Correção do Lote N:** este documento dizia que as até 499 decisões perdidas num reinício "não mudam a taxa de recusa projetada"; isso era falso, porque as decisões perdidas podem ser justamente recusas projetadas. O tratamento correto está na §8. **É a fonte do relatório de aceite:** o instantâneo fica em memória, por réplica, e a porta do Prometheus (9464, só com `OTEL_ENABLED=true`, hoje ausente na homologação) não é pública na Railway. Para o relatório, use `scripts/commercial/shadow-acceptance-report.mjs` sobre a exportação dos logs (§8.3); não some resumos à mão.
- **Decisões protegidas (Lote M)**: `protectedDecisions` conta as decisões de organizações legadas ou com política desconhecida. Na etapa 1 do roteiro (só legado), prova que a guarda e as portas estão ativas enquanto o registro de recusas fica vazio.

## 5. Critérios de aceite do modo sombra (`SHADOW_ACCEPTANCE`)

`evaluateShadowAcceptance(snapshot)` aprova o modo sombra só com **todos**:

| Critério | Valor | Por quê |
|---|---|---|
| Amostra mínima | ≥ 1.000 decisões avaliadas | Conclusão estatisticamente útil. |
| Taxa de recusa projetada | ≤ 2% das decisões avaliadas | Acima disso, a composição ou os gates estão errados para o uso real. |
| Falhas de resolução | 0 | Em `enforce`, cada falha seria uma requisição sem decisão. |
| Recusas reais | 0 | Sombra nunca recusa. |
| Chaves excedidas | nenhuma em `overflow` | O instantâneo precisa estar completo para a análise. |

**Revisão do Lote M: os critérios acima são da etapa 2 (piloto).** Na etapa 1 (sombra global, todos legados), não há decisão avaliada: `evaluated = 0` e o aceite numérico reprova por `amostra_insuficiente`, o que é esperado. Para a etapa 1 valem:

| Critério da etapa 1 | Valor |
|---|---|
| Guarda ativa | `protectedDecisions > 0` no resumo (requisições de módulo chegaram à guarda) |
| Registro de recusas | `wouldDeny = 0` e `denied = 0` |
| Falhas de resolução | `resolutionFailures = 0` |
| Respostas | nenhuma resposta muda (o OFF/SHADOW do Lote L já prova as telas idênticas) |
| Latência | sem aumento perceptível nos tempos da API (`/v1/health/readiness` e logs de requisição) |
| Duração mínima | 7 dias com tráfego normal na homologação antes de propor a etapa 2 |

Além dos números, para avançar da etapa 2 para a 3 (`NEXO_MODULAR_ATIVACAO_GRADUAL.md` §3):
1. cada `would_deny` do piloto bate com o relatório de impacto O1 (módulos fora da composição);
2. nenhum `would_deny` em telas do Core (a auditoria web prova a degradação);
3. latência adicional da guarda desprezível (uma leitura de direitos por requisição de módulo).

## 6. O que falta para integrar (decisões do proprietário)

1. Validação do relatório O1.
2. Registrar `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER` no `AppModule` (com estágio `off`, sem efeito) e, numa entrega seguinte, estágio `shadow`.
3. ~~Expor o modo por organização no `forTenant`~~ — **feito no Lote L (I-3)** com `tenantEnforcementView` (§7.3); em `off`, `enforcement.active` continua `false` para todos.
4. ~~Envios de WhatsApp sem rota HTTP~~ — **auditado no Lote I** (§7): todo envio passa por um único ponto (`WhatsAppService.enqueueMessage`), e a decisão desse ponto está preparada.
5. ~~Usar `commercialRouteAccess` nas rotas do `App.tsx` e `commercialDenialFromError` nas telas~~ — **feito no Lote L**, com o interruptor desligado (`NEXO_MODULAR_ATIVACAO_GRADUAL.md` §9).
6. Cache curto dos direitos por organização antes do `enforce`, se a latência medida na sombra pedir.

## 7. Lote I (09/12/2026): fluxos assíncronos, ensaio da integração e coerência

### 7.1 Fluxos sem rota HTTP

`commercial-async-actions.ts` classifica **todo** agendador (`@Cron`) e toda fila (`Worker`) da API. Um fluxo novo faz o teste falhar até ser classificado.

| Fluxo | Área | Tratamento |
|---|---|---|
| `WhatsAppService.enqueueMessage` (todas as origens: tela, automação, OS, agenda, cobrança, governança, demonstração) | WhatsApp | **Ponto `whatsapp.outbound`**: único lugar que cria mensagem de saída (provado por teste) |
| Despacho e recuperação (`WhatsAppProcessor`, `WhatsAppDispatcherJob`, DLQ) | WhatsApp | Só entregam mensagens já admitidas pelo ponto; o claim já exige assinatura válida |
| Agenda de relatório financeiro (`FinancialReportScheduler`) | Financeiro | **Ponto `financeiro.report_schedule`**: uma agenda criada antes de um downgrade continuaria enviando |
| Motor de governança (`EnforcementScheduler`) | Governança avançada | **Ponto `governanca.enforcement_run`**: roda para todas as organizações |
| Executor, vencimento de cobranças, lembretes enfileirados, automação | Gestão de serviços / Core | Processam dados criados por rotas cobertas; o WhatsApp deles passa pelo ponto `whatsapp.outbound` |
| Estado operacional, notificações, webhooks de provedores, monitor do razão | Core / plataforma | Nunca restringidos (webhook bloqueado perderia eventos de pagamento) |

**Decisão registrada:** mensagens já enfileiradas antes de uma restrição são entregues (o ponto é a admissão, não o despacho). Isso evita perder mensagens em trânsito num downgrade ou num rollback.

Os pontos usam `commercialAsyncDecision`, a **mesma** decisão da guarda HTTP (`decideRequiredModules`). Nenhum deles está ligado: os serviços não chamam a decisão neste lote. **Lote K (I-2):** os três pontos foram ligados pela `CommercialAsyncGate`, com estágio `off` (seguem sem consulta); ver `NEXO_MODULAR_ATIVACAO_GRADUAL.md` §8.

### 7.2 Ensaio HTTP da integração (só no teste)

`commercial-shadow-integration.http.spec.ts` registra a guarda como `APP_INTERCEPTOR` num app de teste com o RBAC e o filtro global reais e percorre as etapas do roteiro:
- `off`: tudo passa e nenhum direito é lido;
- `shadow`: a rota executa, a resposta não muda e a recusa projetada é registrada;
- `enforce`: 403 com o contrato comercial e o handler não executa;
- papel sem permissão recebe a recusa de papel, **sem** leitura de direitos (RBAC primeiro);
- sem sessão: 401; Core: nunca consulta direitos;
- legado e plano com o módulo passam; rollback vale na requisição seguinte;
- falha ao ler direitos nunca bloqueia.

### 7.3 Coerência API ⇔ BFF ⇔ web

`tenantEnforcementView(política, estágio)` é o que o `forTenant` deve expor quando integrado:
- com `off`, idêntico ao de hoje (`{ active: false, mode: 'inactive' }`);
- **sombra nunca muda a tela** (`active: false`);
- só `enforce` com política modular liga o web.

A auditoria web cobre todas as rotas do `App.tsx` com essa regra: off e sombra não pedem contratação em nenhuma rota; legado nunca; rollback devolve todas as telas.

### 7.4 Integração gradual proposta (cada passo exige autorização própria)

| Passo | Mudança | Efeito com estágio `off` | Rollback |
|---|---|---|---|
| I-1 | Registrar `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER` no `AppModule` — **feito no Lote J** | Nenhum: a guarda segue direto, sem ler direitos (provado na aplicação completa) | Remover as duas linhas do `AppModule` (o registrador vem do `CommercialModule` desde o Lote K) |
| I-2 | Chamar a decisão nos três pontos assíncronos — **feito no Lote K** (`CommercialAsyncGate`) | Nenhum: em `off` a porta segue sem ler direitos nem registrar (provado na aplicação completa) | Remover a porta dos `providers` do `CommercialModule` ou as três chamadas (`NEXO_MODULAR_ATIVACAO_GRADUAL.md` §4) |
| I-3 | `forTenant` passa a usar `tenantEnforcementView`; portão da URL, recusa nas telas e aviso de upgrade no web — **feito no Lote L** | Nenhum: direitos iguais (só o campo novo `enforcement.mode = inactive`) e telas idênticas (provado por teste) | Uma opção por camada: API, BFF ou web (`NEXO_MODULAR_ATIVACAO_GRADUAL.md` §4) |
| I-4 | Estágio `shadow` (etapa 1 do roteiro de ativação) — **preparada no Lote M, não iniciada** | Registro (resumo agregado e decisões protegidas); nenhuma resposta muda | Estágio `off` numa nova versão (deploy); a guarda, as portas e o web voltam ao caminho sem consulta |

O relatório O1 validado (`--validate`) **na homologação** continua sendo pré-requisito obrigatório do I-4. A I-4 não foi iniciada.

**Lista de verificação da I-4 (Lote M).** A I-4 só começa com todos:
1. O1 na homologação com `validation.valid = true` e `commercialStage = off` (`docs/operations/homologacao-impacto-o1-railway-ssh.md` §10);
2. autorização específica do proprietário para o estágio `shadow`;
3. trava do motor de governança corrigida (PR #1343, em `main` desde `855a5eb`, na homologação desde `855a5eb` e `d64868f`). **Lote N:** o agendador do motor não está registrado (§8.5); a trava não afeta a observação da sombra enquanto ele estiver fora;
4. coerência das etapas I-1, I-2 e I-3 (`commercial-stage-coherence.spec.ts`, Lote M);
5. rollback ensaiado: nova versão com `off` (o mesmo deploy automático da homologação).
6. **Lote N:** a validação final antes da I-4 está na §8 (contagem de `resolution_unavailable`, réplicas e reinícios, rollback e motor de governança).

## 8. Lote N (09/12/2026): validação final antes da I-4

### 8.1 `resolution_unavailable` passa a contar como falha de resolução

`decideRequiredModules` devolve `reason: resolution_unavailable` (com `mode: off`, permitindo) quando a resolução de direitos não traz resultado, sem lançar exceção. O registrador descartava essa decisão em silêncio, como qualquer outra de `mode: off`: o aceite podia aprovar com `resolutionFailures = 0` mesmo sem ter decidido nada para aquela organização. Agora ela conta como **falha de resolução**, igual à exceção: `resolutionFailures + 1`, contador OTEL `outcome=resolution_failed` e o log `commercial.shadow.resolution_failed` com `error: "unavailable"`. A porta assíncrona já contava a exceção e não chama `record` nesse caminho, então não há contagem dupla.

### 8.2 Reinícios e réplicas

| Risco | Antes | Agora |
|---|---|---|
| Recusa projetada ou falha logo antes de um reinício | Até 499 decisões sem resumo; uma recusa podia sumir do aceite | O **primeiro** evento crítico de cada tipo (falha, recusa real, recusa projetada, estouro de chaves) gera resumo **na hora**; o agregador também conta os eventos individuais (um por linha) e usa o maior valor |
| Várias réplicas | Somar à mão o último resumo de cada `instance` | `aggregateShadowSummaries`: último resumo por instância pelo `seq` crescente |
| Linha duplicada na exportação | Contava duas vezes | Dedupe pelo `seq` (o mesmo resumo não soma duas vezes) |
| Janela que atravessa rollback ou deploy | Misturava etapas | Resumo leva `stage` e `build` (`RAILWAY_GIT_COMMIT_SHA`); o agregador filtra; estágio misto reprova |
| Organizações afetadas em réplicas | Soma de conjuntos (contaria a mesma organização várias vezes) | Organizações distintas nos eventos |
| Duração mínima de 7 dias | Conferência manual | `spanDays` do primeiro `startedAt` ao último `at`; `duracao_insuficiente` abaixo de 7 |
| Periodicidade | `(avaliadas + protegidas) % 500`, que uma falha podia pular | Contador desde o último resumo, de qualquer motivo |

Todas as regras são **conservadoras**: faltar decisão avaliada só reduz o denominador, e a taxa projetada sai maior, nunca menor. A etapa 1 tem avaliador próprio (`evaluateShadowStage1`: guarda ativa, registro de recusas vazio, nenhuma falha, sem estouro, 7 dias); a etapa 2 continua com `SHADOW_ACCEPTANCE`.

Provas (`commercial-shadow-aggregate.spec.ts`, com registradores reais): duas réplicas e um reinício; recusa projetada antes de um reinício (só os resumos mostrariam 1 de 30; o aceite mostra 30); falha seguida de reinício; exportação com linhas duplicadas; mesma organização em duas réplicas; filtro de estágio e de build; duração; leitura da exportação (JSON puro, objeto da Railway, linha do Nest com cores). Seis mutações conferidas, todas detectadas: falha `unavailable` ignorada; sem resumo crítico; agregador sem os eventos; soma de todos os resumos; sem filtro de estágio; organizações somadas entre réplicas.

### 8.3 Relatório de aceite a partir dos logs

```bash
node scripts/commercial/shadow-acceptance-report.mjs logs-homologacao.txt --stage shadow --criteria stage1
```

Entrada: a exportação dos logs do serviço `api` da homologação no período (uma linha por registro). Saída: JSON com `instances`, `summaries`, `events`, `totals`, `summariesIncomplete`, `spanDays`, `stage1` e `pilot`. Código 0 quando os critérios escolhidos passam e 3 quando não passam. Não lê banco nem rede. **Pendência:** confirmar a retenção de logs do plano da Railway. Se for menor que 7 dias, exporte os logs em partes durante a observação.

### 8.4 Rollback da I-4 (`shadow` → `off`)

- **Prova em PostgreSQL real** (`commercial-guard-i1.integration.spec.ts`, Lote N): com o `AppModule` em `shadow`, as respostas são idênticas às de `off` (inclusive para a organização modular sem os módulos), e as decisões ficam registradas (2 recusas projetadas, decisões protegidas do legado, nenhuma falha), lidas pelo agregador. Depois, em `off`, as respostas são idênticas de novo, sem nenhuma consulta de direitos e nenhum registro.
- **Procedimento:** reverter o commit que mudou `COMMERCIAL_ENFORCEMENT_STAGE` → PR → merge → deploy automático da homologação depois do `ci`. Medido no merge de `d64868f` (09/12/2026): deploy criado às 23:01:58, `ci` verde às 23:10:42 e api em SUCCESS às 23:12:07, ou seja, **cerca de 10 minutos**. Nada de banco, variável ou volume muda. As mensagens já admitidas continuam (decisão do Lote I). Em sombra não há recusa a desfazer.

### 8.5 Motor de governança: trava corrigida, agendador não registrado

A trava corrigida no #1343 está na `main` e na homologação (`d64868f`). Na homologação não há **nenhuma** linha do `EnforcementJob` (nem "lock já está em uso", nem "limite da trava", nem erro) desde os deploys de `855a5eb` e `d64868f`. A investigação do Lote N mostrou o motivo: o `EnforcementScheduler` (a cada 5 minutos) só está no `JobsModule`, que **nenhum módulo importa**. O motor não roda sozinho na homologação nem na produção; o `EnforcementJob` existe no `AppModule`, mas sem chamador. Consequências:

1. A trava só é exercida pelos testes (7 cenários em PostgreSQL real no #1343). Na homologação, a validação possível é a **ausência de falhas**; uma prova positiva exige ligar o agendador.
2. Ligar o agendador muda o comportamento da produção (estados de pessoas e ações corretivas a cada 5 minutos). **É decisão do proprietário**, fora deste lote. Um teste (`enforcement.job.lock.spec.ts`) e uma verificação na aplicação completa (`commercial-guard-i1.integration.spec.ts`) falham quando alguém o ligar, para esta seção ser revista junto.
3. O ponto assíncrono `governanca.enforcement_run` não terá decisões na sombra enquanto o agendador estiver fora: o aceite da I-4 não depende dele.
4. Para a validação futura, o job passou a emitir uma linha estruturada por execução: `{"event":"governance.enforcement.run","outcome":"executed|skipped_locked|failed","organizations","processed","skippedDebounce","skippedCommercial","durationMs"}`, sem dados de organização.

## 9. Lote O (10/12/2026): prontidão da I-4

Estágio pedido continua `off`. Nada foi ativado.

### 9.1 Decisões por módulo, sem identificar organizações

O instantâneo e o resumo `commercial.shadow.summary` ganham `byModule`: para cada área comercial, `protected`, `allowed`, `wouldDeny` e `denied`. As chaves são só ids de área do catálogo (`SHADOW_MODULE_LIMIT = 32`; excedente em `other`; texto que não é id vira `unknown`). Nunca organização, rota ou papel. O contador OTEL ganha `outcome=protected`. O agregador soma o `byModule` do último resumo de cada instância, ignora contagens inválidas e conta em `summaries.withoutByModule` os resumos de builds anteriores (que reprovam o critério de cobertura).

### 9.2 Linha de base de latência e tráfego (infraestrutura existente)

Fonte: o log `http_request` do `RequestLoggerMiddleware`, que já existia. Na Railway ele chega como log estruturado (campos em `attributes`, `message` vazia). `commercial-traffic-baseline.ts` lê os três formatos, descarta identificadores, normaliza a rota e calcula contagens e percentis (p50, p95, p99) por área, com a saúde à parte. As métricas HTTP da borda da Railway **não servem**: só veem o tráfego público, e o web chama a API pela rede privada.

**Linha de base da homologação** (03/12 15:15 a 10/12 03:12 UTC, estágio `off`, 44 deploys; evidência agregada em `docs/operations/evidencias/i4-linha-de-base-homologacao-2026-12-10.json`):

| Recorte | Requisições | p50 | p95 | p99 |
|---|---|---|---|---|
| Tudo menos saúde | 991 | 14 ms | 42 ms | 91 ms |
| Rotas de módulo com sessão de usuário (passam pela guarda) | 323 | 16 ms | 58 ms | 87 ms |
| Core | 660 | 13 ms | 34 ms | 93 ms |
| Saúde | 87 | 15 ms | 36 ms | 73 ms |

Por dia (sem saúde): 396, 195, 215, 163, 10, 6, 6. Status: 1.043 2xx, 34 4xx, 1 5xx. Rotas de módulo por área: `gestao_servicos` 193, `financeiro` 70, `estoque_produtos` 29, `comercial_crm` 22, `vendas_pdv` 8, `whatsapp` 3, `compras_fornecedores` 2, `gestao_equipe` 1, `inteligencia_empresarial` 1. Seis delas não tinham sessão de usuário (`publicByArea`: 4 de `gestao_servicos`, 2 de `comercial_crm`): rotas `@Public()`, que a guarda comercial ignora, e por isso ficam fora de "passam pela guarda" e da cobertura (revisão do Codex na PR #1347). A autenticação vem do `userId` do log; a exportação segura guarda só o booleano `authenticated`, nunca o usuário.

**Leitura:** o tráfego da homologação é baixo e irregular (de 03 a 06/12 houve uso; desde 07/12, 6 a 10 requisições por dia). Com esse padrão, os critérios de tráfego da §9.3 **não** seriam cumpridos em 7 dias. A I-4 precisa de uso planejado da homologação durante a janela (decisão do proprietário; nenhum gerador de tráfego foi criado e nenhuma organização foi criada).

### 9.3 Critérios objetivos de aceite da I-4 (`I4_ACCEPTANCE`, `commercial-i4-readiness.ts`)

Etapa 1 do roteiro (sombra global, todos em `LEGACY_FULL_ACCESS`). Todos obrigatórios; faltou dado, reprova.

| Critério | Valor | Fonte |
|---|---|---|
| Etapa 1 do Lote M/N | `stage1.accepted` (guarda ativa, `wouldDeny = 0`, `denied = 0`, `resolutionFailures = 0`, sem `overflow`, sem estágio misto) | resumos e eventos |
| Duração | ≥ 7 dias do primeiro resumo ao último | resumos |
| Dias com tráfego | ≥ 5 dias distintos (UTC) com requisições | `http_request` da janela |
| Tráfego mínimo | ≥ 300 decisões protegidas | `protectedDecisions` |
| Módulos obrigatórios | `gestao_servicos`, `financeiro` e `comercial_crm`, cada um com ≥ 20 decisões protegidas | `byModule` |
| Cobertura | ≥ 4 módulos com decisão protegida; toda área de módulo com ≥ 10 requisições bem-sucedidas na janela tem decisão protegida; nenhum resumo sem `byModule` | `byModule` × `http_request` |
| Alcance da guarda | decisões protegidas ÷ requisições bem-sucedidas a rotas de módulo ≥ 0,8 | idem |
| Amostra de latência | ≥ 200 requisições a rotas de módulo na linha de base e na janela | `http_request` |
| Latência p95 (rotas de módulo) | aumento ≤ o maior entre 25 ms e 20% | linha de base em `off` × janela |
| Latência p99 (rotas de módulo) | aumento ≤ o maior entre 50 ms e 30% | idem |
| Erros | taxa de 5xx sobe no máximo 0,5 ponto percentual | idem |

Relatório: `shadow-acceptance-report.mjs <janela> --criteria i4 --baseline baseline.json` (runbook do O1, §14.3). Os números ficam fixos por teste; mudá-los exige revisão.

**Por que esses números:** 300 decisões em 7 dias é cerca de 43 por dia, uso normal de uma equipe pequena, e ainda pouco diante da linha de base (323 em 6,5 dias, concentradas em 4 dias). Os módulos obrigatórios são os fluxos diários (OS, financeiro e orçamentos). O limite de latência tem piso absoluto porque, com poucas amostras, 20% de 58 ms (cerca de 12 ms) estaria dentro do ruído.

### 9.4 Proteção efetiva contra a sombra em produção

Homologação e produção recebem o mesmo código. Antes do Lote O, a I-4 seria um commit mudando a constante do estágio para `shadow`, e o próximo deploy manual da produção levaria a sombra junto. Agora:

- `COMMERCIAL_ENFORCEMENT_STAGE_CODE` é o estágio **pedido** no código.
- `COMMERCIAL_ENFORCEMENT_STAGE`, o que vale, é o pedido filtrado pelo ambiente (`effectiveCommercialStage`): só vale nos ambientes de `COMMERCIAL_STAGE_ENVIRONMENTS`, conferidos pelo **nome e pelo id** que a própria Railway fornece (`RAILWAY_ENVIRONMENT_NAME`, `RAILWAY_ENVIRONMENT_ID`).
- `shadow`: só `homologacao` (`0fc45621-…`). `enforce`: nenhum ambiente.
- Produção, ambiente desconhecido, máquina local e CI: `off`, qualquer que seja o pedido. A guarda, as portas assíncronas e o `forTenant` usam o estágio efetivo, então nenhuma camada lê direitos nem registra.
- No boot: `{"event":"commercial.stage","requested":"shadow","effective":"off","environment":"production","blocked":"environment_not_allowed"}` como erro.
- Testes: função pura; lista sem produção (por nome e id); nenhuma variável de estágio lida em lugar nenhum; e **regressão sobre o módulo compilado**, simulando o commit da I-4: em produção o estágio efetivo é `off` e a guarda não consulta direitos; na homologação vale `shadow`. Mutação (filtro de ambiente removido) detectada nos dois níveis de teste.

Bloqueia em vez de avisar e não derruba a produção: a API sobe normalmente, em `off`, que é o comportamento atual. Ampliar a lista é mudança de código revisada.


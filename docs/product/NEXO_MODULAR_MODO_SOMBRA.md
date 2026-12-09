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
- **Resumo agregado (Lote M)**, nível `log`: `{"event":"commercial.shadow.summary","instance",evaluated,allowed,wouldDeny,denied,resolutionFailures,organizationsWouldDeny,protectedDecisions,keys,overflow,wouldDenyRate,accepted,failures}`, a cada 500 decisões, por instância. Sem organização, rota ou papel. No encerramento só é emitido onde os ganchos do Nest estão ligados (o `main.ts` não chama `enableShutdownHooks`); por isso, num reinício, até 499 decisões da instância ficam fora do relatório, o que não muda a taxa de recusa projetada. **É a fonte do relatório de aceite:** o instantâneo fica em memória, por réplica, e a porta do Prometheus (9464, só com `OTEL_ENABLED=true`, hoje ausente na homologação) não é pública na Railway. Para o relatório, filtre `commercial.shadow.summary` nos logs da Railway e some o último resumo de cada `instance`.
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
3. trava do motor de governança corrigida (PR #1343, em `main` desde `855a5eb`; confirmar o deploy na homologação), para que os ciclos do motor não sejam pulados durante a observação;
4. coerência das etapas I-1, I-2 e I-3 (`commercial-stage-coherence.spec.ts`, Lote M);
5. rollback ensaiado: nova versão com `off` (o mesmo deploy automático da homologação).

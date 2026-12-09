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

## 5. Critérios de aceite do modo sombra (`SHADOW_ACCEPTANCE`)

`evaluateShadowAcceptance(snapshot)` aprova o modo sombra só com **todos**:

| Critério | Valor | Por quê |
|---|---|---|
| Amostra mínima | ≥ 1.000 decisões avaliadas | Conclusão estatisticamente útil. |
| Taxa de recusa projetada | ≤ 2% das decisões avaliadas | Acima disso, a composição ou os gates estão errados para o uso real. |
| Falhas de resolução | 0 | Em `enforce`, cada falha seria uma requisição sem decisão. |
| Recusas reais | 0 | Sombra nunca recusa. |
| Chaves excedidas | nenhuma em `overflow` | O instantâneo precisa estar completo para a análise. |

Além dos números, para avançar da etapa 2 para a 3 (`NEXO_MODULAR_ATIVACAO_GRADUAL.md` §3):
1. cada `would_deny` do piloto bate com o relatório de impacto O1 (módulos fora da composição);
2. nenhum `would_deny` em telas do Core (a auditoria web prova a degradação);
3. latência adicional da guarda desprezível (uma leitura de direitos por requisição de módulo).

## 6. O que falta para integrar (decisões do proprietário)

1. Validação do relatório O1.
2. Registrar `COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER` no `AppModule` (com estágio `off`, sem efeito) e, numa entrega seguinte, estágio `shadow`.
3. Expor o modo por organização no `forTenant` (`enforcement.active` hoje é sempre `false`) para o web.
4. Envios de WhatsApp sem rota HTTP (`OperationalActionsService`, `GovernanceActionService`): a exigência do WhatsApp precisa ser verificada no ponto de envio, não só na guarda HTTP.
5. Usar `commercialRouteAccess` nas rotas do `App.tsx` e `commercialDenialFromError` nas telas, com o interruptor ainda desligado.
6. Cache curto dos direitos por organização antes do `enforce`, se a latência medida na sombra pedir.

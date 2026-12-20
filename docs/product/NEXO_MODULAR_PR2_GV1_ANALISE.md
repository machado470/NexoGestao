# Nexo Modular — análise técnica da PR 2 (GV-1)

> **Situação:** análise. **A reclassificação NÃO foi implementada.** A GV-1 é recomendação pendente de aprovação formal do proprietário (matriz D4/D5 §4.3).
> Sequência: PR 2 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`. Base: `main` `b999f4f`, depois da PR 1 (A7, #1323), que criou `commercialGuardApplies`.
> Medições feitas com um teste temporário sobre o inventário real das rotas. O teste não foi commitado.

## 1. O que a GV-1 muda

Hoje todas as rotas `/governance`, `/risk` e `/corrective-actions` estão em `governanca_avancada`, que só o BUSINESS terá na composição D5. A GV-1 tira desse módulo duas leituras que o restante do produto usa:

| Rota | Papéis (RBAC atual, sem mudança) | Hoje | Com GV-1 | Por quê |
|---|---|---|---|---|
| `GET /governance/operational-state` | ADMIN, MANAGER, STAFF, VIEWER | `governanca_avancada` | **`core`** | É o estado operacional da organização. O painel (`dashboard.operationalState`, BFF `dashboard.ts:448`) e a tela Governança o leem. Sem ele no Core, todo plano abaixo do BUSINESS veria o painel com erro (A2). |
| `GET /risk/explain/person/:personId` | ADMIN, MANAGER | `governanca_avancada` | **`gestao_equipe`** | Explica o risco de uma pessoa da equipe (A5). |

**Continuam em `governanca_avancada`** (conferido no inventário):
- `GET /governance/summary`, `/runs`, `/runs/latest` e `/auto-score`;
- `POST /governance/actions/execute`;
- `GET /risk/people/:personId` e `/risk/customers/:customerId`;
- `GET /corrective-actions/person/:personId`;
- `POST /corrective-actions/:id/resolve` e `/person/:personId/reassess`.

## 2. Implementação proposta (para depois da aprovação)

Só `COMMERCIAL_AREA_RULES`, em `apps/api/src/common/commercial/commercial-entitlements.ts`. A primeira regra que casa vence, então as duas regras entram **antes** de `/governance` e `/risk`:

```ts
  // GV-1 (aprovada em <data>): leituras usadas fora da Governança avançada.
  { prefix: '/governance/operational-state', area: 'core' },
  { prefix: '/risk/explain/person', area: 'gestao_equipe' },
  // Governança avançada
  { prefix: '/governance', area: 'governanca_avancada' },
  { prefix: '/risk', area: 'governanca_avancada' },
  { prefix: '/corrective-actions', area: 'governanca_avancada' },
```

**O que não muda:**
- nenhuma rota, controlador, guarda, papel ou resposta;
- o BFF e o web;
- o `OperationalStateGuard`: ele é uma guarda interna de estado operacional, usada em `finance.controller.ts` e `corrective-actions.controller.ts`, e independe da classificação comercial.

## 3. Efeito medido (inventário real, teste temporário)

- **Rotas que mudam de área:** exatamente as duas da seção 1. Todas as outras ficam com a mesma área.
- **Papéis por área (`buildAreaRoles`):** **nenhuma diferença**.
  - `core` já aceitava todos os papéis autenticados.
  - `governanca_avancada` mantém todos os papéis por causa de outras rotas: STAFF por `POST /governance/actions/execute`; qualquer papel por `GET /risk/people/:personId` e `GET /corrective-actions/person/:personId`, que não têm `@Roles`.
  - `gestao_equipe` já tinha ADMIN e MANAGER.
- **`commercialGuardApplies` (PR 1):** `operational-state` passa de elegível (`module`) a `core`, ou seja, nunca recebe guarda de módulo. A explicação de risco continua elegível, agora pelo módulo de equipe.
- **Fotografia do inventário §35:** **não muda.** Ela registra papéis e guardas, não áreas. A sequência previa "fotografia atualizada"; isso está corrigido no Plano Mestre e na sequência. A prova da reclassificação são testes explícitos (seção 5).
- **Relatório de impacto:** `projectedLosses` não muda (P2 do Codex na #1322). Muda o acesso às funcionalidades críticas, que a PR 6 vai medir (`featureAccess`).
- **Clientes hoje:** nenhum efeito. `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`, e nada no web lê a área das rotas da API.

## 4. Achados que o proprietário deve conhecer antes de aprovar

1. **A5 não tem consumidor no web hoje.** O BFF expõe `risk.explainPerson` (`apps/web/server/routers/risk.ts`), mas **nenhuma tela chama esse procedimento** (busca em `apps/web/client/src`). O risco "Pessoas perderia a explicação" é sobre clientes da API e telas futuras, não sobre uma tela atual. Opções:
   - **(a) manter a regra na PR 2 (recomendado):** custo mínimo, coerente com a matriz, e evita que uma tela futura de Pessoas dependa da Governança;
   - **(b) adiar a regra** até existir uma tela que a use.
2. **`/risk/customers/:customerId` e `/risk/people/:personId` também não têm consumidor no BFF.** Continuam em `governanca_avancada`. Se o risco do cliente for exibido no cadastro de clientes, que é Core pela D1, será preciso outra regra. Essa é uma **decisão nova**, fora da GV-1.
3. **A tela Governança** (`GovernancePage`) também lê `governance.operationalState`. Com a GV-1, a parte de estado operacional da tela continua disponível a todos. Se, no MOD-06b, a tela for escondida para quem não tem o módulo, o estado operacional segue no painel (DB-1).

## 5. Testes da PR 2

| Teste | Onde | Prova |
|---|---|---|
| Classificação das duas subrotas | `commercial-entitlements.spec.ts` | `classifyRoutePath('/governance/operational-state') === 'core'` e `classifyRoutePath('/risk/explain/person/p1') === 'gestao_equipe'`. |
| Vizinhas que **não** mudam | `commercial-entitlements.spec.ts` | `/governance/summary`, `/governance/runs`, `/governance/runs/latest`, `/governance/auto-score`, `/governance/actions/execute`, `/risk/people/p1`, `/risk/customers/c1` e `/corrective-actions/...` continuam em `governanca_avancada`. Casos de prefixo: `/governance/operational-state-x` **não** vira `core`, pois a comparação é por segmento. |
| Lista fechada no inventário | `permissions-inventory.spec.ts` | Só essas duas rotas reais saem de `governanca_avancada`. Uma rota nova em `/governance` continua no módulo. |
| Papéis por área iguais | `permissions-inventory.spec.ts` | `buildAreaRoles` igual ao de antes para todas as áreas (comparação serializada). |
| Guarda (PR 1) | `permissions-inventory.spec.ts` | `commercialGuardApplies(GET /governance/operational-state)` dá `reason: 'core'`; a explicação de risco dá `module` em `gestao_equipe`. |
| Regressão | Suítes da API e do web, os quatro workflows e os três checks exigidos | Fotografia do §35 inalterada. Contrato de rotas do BFF inalterado. |

## 6. Critérios de aceitação

1. A diferença do código fica restrita às duas regras e aos testes.
2. Só as duas rotas mudam de área.
3. Papéis por área e fotografia do §35 ficam idênticos.
4. Todos os testes e checks ficam verdes.
5. Nenhuma flag comercial é ligada.
6. A aprovação formal da GV-1 está registrada no Plano Mestre §12.5 **antes** do merge, e a decisão sobre o achado 4.1 também (manter ou adiar a regra A5).

## 7. Riscos e reversão

| Risco | Mitigação |
|---|---|
| Regra no lugar errado da lista: depois de `/governance`, ela nunca casaria. | Teste unitário da subrota. Ele falha se a ordem estiver errada. |
| Prefixo amplo demais. | Comparação por segmento (`classifyRoutePath`). Teste com `/governance/operational-state-x`. |
| Confundir a classificação com o RBAC. | Teste de papéis por área iguais. Os papéis continuam vindo de `@Roles`. |

**Reversão:** reverter o commit. Nenhum dado, configuração ou cliente é afetado.

## 8. Esforço

Pequeno: duas linhas de regra e cerca de 40 linhas de teste, em uma PR. Branch sugerida: `claude/mod-gv1-route-rules`. **A PR só será preparada depois da aprovação formal da GV-1.**

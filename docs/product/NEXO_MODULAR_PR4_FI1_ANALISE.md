# Nexo Modular — análise técnica da PR 4 (FI-1)

> **Situação:** análise. **A reclassificação NÃO foi implementada.** A FI-1 é recomendação pendente de aprovação formal do proprietário (matriz D4/D5 §4.2).
> Sequência: PR 4 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, a próxima depois da PR 2 (GV-1). Base: `main` `d018cdb`.
> Medições feitas com um teste temporário sobre o inventário real das rotas (sem commit). Consumidores conferidos no BFF (`apps/web/server/routers`) e nas telas (`apps/web/client/src`).

## 1. Objetivo

Resolver o acoplamento A3: na composição D5, o FREE tem **Gestão de serviços**, mas não **Financeiro**. O ciclo "ordem de serviço → cobrança → recebimento" usa rotas de `/finance` e `/payments`, que hoje estão todas em `financeiro`. A FI-1 move **só o ciclo da cobrança** para `gestao_servicos`. O Financeiro completo continua módulo:
- estatísticas, receita e exportação;
- visão geral e fila operacional;
- despesas, lançamentos, faturas, razão e saúde financeira;
- automação de vencidos e checkout da Stripe.

## 2. Regras propostas

As regras entram **antes** de `/finance` e `/payments`. A primeira regra que casa vence, então as exceções vêm antes da regra geral de cobranças.

```ts
  // FI-1 (aprovada em <data>): ciclo da cobrança da OS em Gestão de serviços.
  // Exceções que continuam no Financeiro (relatórios, exportação, automação e lembrete):
  { prefix: '/finance/charges/stats', area: 'financeiro' },
  { prefix: '/finance/charges/revenue-by-month', area: 'financeiro' },
  { prefix: '/finance/charges/export', area: 'financeiro' },
  { prefix: '/finance/charges/automation', area: 'financeiro' },
  // Ciclo da cobrança:
  { prefix: '/finance/charges', area: 'gestao_servicos' },
  { prefix: '/finance/payments', area: 'gestao_servicos' },
  { prefix: '/payments/charges', area: 'gestao_servicos' },
```

O lembrete de cobrança (`/remind`) entra no ciclo pela regra `/finance/charges`. Isso depende da decisão 5.2.

## 3. Efeito medido (inventário real, teste temporário)

### 3.1 Rotas que mudariam de área: 11, todas autenticadas e só ADMIN/MANAGER

| Rota | Guardas (sem mudança) | Observação |
|---|---|---|
| `GET /finance/charges` | Jwt, OperationalState, Roles | Lista; usada pela OS, por Clientes, WhatsApp e Onboarding. |
| `POST /finance/charges` | idem | Criação manual (Onboarding, `CreateChargeModal` em Finanças). |
| `GET /finance/charges/:id` | idem | |
| `PATCH /finance/charges/:id` | idem | `EditChargeModal`. |
| `DELETE /finance/charges/:id` | idem | Sempre responde 405 (exclusão física desativada). Sem efeito prático. |
| `POST /finance/charges/:id/cancel` | idem | |
| `POST /finance/charges/:chargeId/pay` | idem | Registro do recebimento. |
| `POST /finance/charges/:chargeId/remind` | idem | **Envia WhatsApp** (`sendPaymentReminderWhatsApp`). Ver decisão 5.2. |
| `GET /finance/payments/:id` | idem | |
| `GET /payments/charges` | Jwt, Roles | Sem consumidor no BFF. |
| `POST /payments/charges/:chargeId/pay` | Jwt, OperationalState, Roles | Sem consumidor no BFF. |

**Papéis por área (`buildAreaRoles`): nenhuma diferença.** `gestao_servicos` já tinha ADMIN e MANAGER; `financeiro` mantém os dois pelas rotas que ficam.

### 3.2 Continuam em `financeiro`

- `/finance/charges/stats`, `/revenue-by-month`, `/export` e `POST /automation/overdue`;
- `/finance/overview` e `/finance/operational-queue`;
- `/finance/ledger/*` (18 rotas);
- `/expenses/*`, `/commerce/expenses/*`, `/launches/*` e `/invoices/*`;
- `POST /payments/checkout`, que cria a sessão de checkout da Stripe (ADMIN);
- `POST /payments/webhook/stripe`, que é sem sessão e nunca recebe guarda (A7).

`POST /service-orders/:id/generate-charge` já é `gestao_servicos`.

### 3.3 O que não muda

- **Na API:** rotas, papéis, guardas, `OperationalStateGuard` e respostas.
- **No BFF e no web:** a FI-1 só muda a classificação comercial. `COMMERCIAL_ENTITLEMENTS_ENFORCED = false` e `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`.
- **Fotografia do §35:** não muda, porque registra papéis e guardas, não áreas.
- **`projectedLosses`:** não muda (P2 do Codex na #1322). A PR 6 mede o acesso às funcionalidades críticas.

## 4. Achados nas telas (importantes para o MOD-06b, não para esta PR)

1. **O registro do recebimento só existe na tela Finanças.**
   - `charges.pay` e `charges.cancel` só aparecem em `FinancesPage` (`/finances`), que continua no módulo Financeiro.
   - A tela de OS usa `serviceOrders.generateCharge` e `finance.charges.list`, mas **não** registra recebimento.
   - **Consequência:** com a FI-1, o FREE teria **direito de API** ao ciclo completo, mas, quando o MOD-06b esconder Finanças, **nenhuma tela** para registrar o recebimento ou cancelar a cobrança.
   - **Recomendação:** antes de ativar o MOD-06b, levar "registrar recebimento" e "cancelar" para a OS, reaproveitando os mesmos procedimentos do BFF (`finance.charges.pay` e `cancel`), sem rota nova. Fica como **item novo da sequência**, a aprovar, e não faz parte da PR 4.
2. **Clientes (Core, D1) e WhatsApp listam cobranças** (`finance.charges.list`). Hoje dependem de `financeiro`; com a FI-1, passam a depender de `gestao_servicos`. Os quatro planos tradicionais têm Gestão de serviços. Um plano personalizado só com Core perderia a lista de cobranças no cadastro do cliente, o que é **coerente**: sem serviços, não há cobrança de OS.
3. **"Recebido por origem"** (`ReceivedByOriginSection`) usa `/finance/overview` e `/revenue-by-month` e continua no Financeiro, como esperado.

## 5. Decisões do proprietário para aprovar a FI-1

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| 5.1 | Aprovar as regras da seção 2 | Aprovar ou ajustar | Aprovar. |
| 5.2 | Lembrete de cobrança (`POST /finance/charges/:chargeId/remind`), que envia WhatsApp | (a) ciclo da cobrança (`gestao_servicos`); (b) manter em `financeiro`; (c) `whatsapp` | **(a) no ciclo, com a dependência do canal documentada.** O lembrete só envia mensagem se o WhatsApp estiver configurado. (b) e (c) exigem estender o classificador (ver abaixo). |
| 5.3 | `/payments/charges` (listar e pagar, sem consumidor no BFF) | Junto do ciclo ou manter | Junto do ciclo, por coerência com `/finance/charges/:chargeId/pay`. |
| 5.4 | Item novo: recebimento e cancelamento na OS (achado 4.1) | Incluir na sequência antes do MOD-06b, ou não | Incluir, como pré-requisito do MOD-06b. |

**Por que (b) e (c) custam mais:**
- o `remind` fica no meio do caminho (`/finance/charges/:chargeId/remind`), então não dá para separá-lo por prefixo de `/finance/charges`;
- exigiria uma regra por sufixo ou por padrão, ou seja, estender `classifyRoutePath`, que hoje compara só por prefixo de segmentos.

Se o proprietário preferir (b) ou (c), a PR 4 inclui essa extensão com testes próprios. A recomendação (a) evita mudar o classificador.

## 6. Testes da PR 4 (quando aprovada)

| Teste | Prova |
|---|---|
| Diferença sobre **todas** as rotas reais | Mesmo método da GV-1 (`classifyRoutePathWith` sem as regras FI-1): a lista das rotas que mudam é exatamente a aprovada (11, ou o ajuste da decisão 5.2/5.3). |
| Exceções | `stats`, `revenue-by-month`, `export` e `automation/overdue` continuam em `financeiro`, com teste unitário. |
| Ordem | Cada exceção vem antes de `/finance/charges`, e as regras FI-1 vêm antes de `/finance` e `/payments`. |
| Papéis e guardas | Os 11 conjuntos de papéis e guardas continuam iguais. `buildAreaRoles` igual antes e depois. |
| Guarda (A7) | Webhook da Stripe continua `unauthenticated`. O ciclo é `module` em `gestao_servicos`. |
| Ciclo OS → cobrança → recebimento | Todas as rotas do ciclo (`generate-charge`, `GET/POST /finance/charges`, `pay`, `cancel`, `/finance/payments/:id`) ficam em `gestao_servicos` ou `core`; nenhuma em `financeiro`. |
| Regressão | Suítes completas da API e do web, typecheck, build, os quatro workflows e os três checks exigidos. Fotografia do §35 inalterada. |
| Mutação | Exceção depois da regra geral → falha. Regra ampla (`/finance` → serviços) → falha. |

## 7. Critérios de aceitação

1. Só as rotas aprovadas mudam de área.
2. Papéis, guardas, contratos e fotografia do §35 ficam idênticos.
3. Todos os testes e checks ficam verdes.
4. Nenhuma flag comercial é ligada.
5. A aprovação da FI-1 e das decisões 5.2 a 5.4 está registrada no Plano Mestre §12.5 antes do merge.

## 8. Riscos e reversão

| Risco | Mitigação |
|---|---|
| Exceção fora de ordem: relatórios iriam para serviços. | Teste de ordem e teste unitário das exceções. |
| Confundir "direito de API" com "tela disponível". | Achado 4.1 registrado como pré-requisito do MOD-06b. |
| Lembrete dependente do WhatsApp. | Decisão 5.2 explícita. |

**Reversão:** reverter o commit. Sem efeito em dados, configuração ou clientes.

## 9. Esforço

Pequeno: sete regras e cerca de 60 linhas de teste. Branch sugerida: `claude/mod-fi1-service-charge-rules`. **A PR só será preparada depois da aprovação formal da FI-1.**

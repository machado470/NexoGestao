---
status: proposed
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: false
---

# Matriz de acesso por papel (P1–P6) — proposta para aprovação (§38)

> **Estado: PROPOSTA.** Nenhuma permissão foi alterada por esta matriz. As regras recomendadas existem como contratos
> testados em `apps/api/src/auth/access-matrix-proposals.ts` (`ACCESS_PROPOSALS_ACTIVE = false`; nenhum código de
> produção importa o módulo — garantido por teste). Cada item só muda depois de aprovação explícita do proprietário.

## 1. Classes de dado

| Classe | O que é | Quem lê (regra) | Situação |
|---|---|---|---|
| **Financeiro** | Valores, cobranças, recebimentos, razão, taxas, existência/estado de cobrança, notificações financeiras | ADMIN, MANAGER | **Em vigor desde a §34** (`FINANCE_READER_ROLES`) para valores; contagens/estados (P1) e notificações antigas (P6) pendentes |
| **Comercial** | Preços e valores de venda (O.S., orçamento, pedido, itens) | ADMIN, MANAGER, STAFF | Recomendado (P2). Hoje VIEWER também lê |
| **Operacional** | Agenda, execução, prazos, responsáveis, checklist, evidências, linha do tempo sem valores | ADMIN, MANAGER, STAFF, VIEWER; CONTRACTOR só o próprio trabalho atribuído | Em vigor, exceto a linha do tempo, que CONTRACTOR lê por inteiro (P3) |
| **Administrativo** | Pessoas (risco, exceções, ações corretivas), assinatura e plano, usuários | Leitura ADMIN, MANAGER; escrita ADMIN. O estado do plano e os limites ficam para todos, porque a interface depende deles | Recomendado (P4, P5). Hoje as rotas soltas aceitam qualquer usuário autenticado |

## 2. Matriz por papel (regra recomendada)

| Dado | ADMIN | MANAGER | STAFF | VIEWER | CONTRACTOR |
|---|---|---|---|---|---|
| Valores financeiros (cobranças, total gasto, razão) | ✔ | ✔ | — | — | — |
| **P1** Contagens e estados de cobrança | ✔ | ✔ | — *(hoje ✔)* | — *(hoje ✔)* | — |
| Score, estado e prioridade agregados do cliente | ✔ | ✔ | ✔ | ✔ | — |
| **P2** Preços de O.S. e orçamentos | ✔ | ✔ | ✔ | — *(hoje ✔)* | — |
| Dados operacionais (agenda, O.S., checklist) | ✔ | ✔ | ✔ | ✔ (leitura) | só o atribuído |
| **P3** Linha do tempo (empresa, cliente, O.S., pessoa) | ✔ | ✔ | ✔ | ✔ | — *(hoje ✔)* |
| **P4** Risco, exceções e ações corretivas de pessoas | ✔ | ✔ | — *(hoje ✔)* | — *(hoje ✔)* | — *(hoje ✔)* |
| **P5** Detalhe da assinatura (referências do provedor) | ✔ | ✔ | — *(hoje ✔)* | — *(hoje ✔)* | — *(hoje ✔)* |
| Estado do plano e limites (liberação de funções) | ✔ | ✔ | ✔ | ✔ | ✔ |
| **P6** Notificações financeiras já entregues | ✔ | ✔ | — *(hoje ✔ se recebeu antes do rebaixamento)* | — | — |

## 3. Itens P1–P6

| # | Rotas | Recomendação | Alternativas | Impacto na interface |
|---|---|---|---|---|
| P1 | `/customers/operational-summary`, `…/page`, `/risk/customers/:id`, `/service-orders`, `/service-orders/:id` | Remover para STAFF/VIEWER os fatores de risco ligados a cobranças (`OVERDUE_CHARGES`, `HIGH_OVERDUE_AMOUNT`, `PENDING_CHARGES_WITHOUT_PAYMENT`, `RECENT_PAYMENTS_RECEIVED`, `COMPLETED_SERVICE_ORDERS_WITHOUT_CHARGE`), as contagens, a ação "Revisar cobrança" e o estado, a data e o identificador da cobrança da O.S. Mantêm-se o score, o estado e a prioridade agregados e `hasCharge`. Os filtros `without_charge` e `P0` da lista de O.S. também revelam estado de cobrança e devem ser ignorados para esses papéis | Manter (diverge do painel, que já zera contagens); score só operacional para STAFF/VIEWER (muda prioridades) | STAFF/VIEWER deixam de ver "cobranças vencidas" e "Cobrar cliente" |
| P2 | `/service-orders`, `/service-orders/:id`, `/service-quotes`, `/service-quotes/:id`, `/service-orders/:id/quote-origin` | VIEWER sem preços (`*Cents` nulos, `commercialDataRestricted`) | Manter para VIEWER; restringir também STAFF (impede orçar) | VIEWER vê O.S. e orçamentos sem preço. CONTRACTOR já recebe só título, estado, prioridade e data |
| P3 | `/timeline`, `/timeline/customers/:id`, `/timeline/service-orders/:id`, `/persons/:id/timeline` | `@Roles(ADMIN, MANAGER, STAFF, VIEWER)` | CONTRACTOR lê só a linha do tempo das O.S. atribuídas (exige filtro) | Nenhum na interface atual |
| P4 | `/risk/people/:id`, `/people/:id/overview`, `/persons/:id/risk-history`, `/exceptions/person/:id`, `/corrective-actions/person/:id` | `@Roles(ADMIN, MANAGER)`, alinhado a `/risk/explain/person` | Incluir a própria pessoa; só ADMIN (como `/people`) | Nenhum: as telas de pessoas já são ADMIN |
| P5 | `/billing/subscription`, `/subscriptions/organization` | `@Roles(ADMIN, MANAGER)` | Só ADMIN | Nenhum: o app usa `/billing/status`, `/billing/limits` e `/billing/availability`, que continuam abertas |
| P6 | `/notifications`, `/notifications/unread-count`, `/notifications/stream` | A leitura filtra pelo papel **atual**: a categoria "finance" (`FINANCIAL_NOTIFICATION_TYPES`) some para quem não lê o Financeiro. Nada é apagado; se o papel voltar, as notificações voltam | Apagar no rebaixamento (perde histórico) | A central de quem foi rebaixado deixa de mostrar relatórios e alertas financeiros antigos |

## 4. Evidências

| Teste | O que prova |
|---|---|
| `access-matrix-proposals.spec.ts` (10 testes) | Nada ativo e nenhum import em produção. A classe Financeiro é igual à regra em vigor. Toda rota da matriz existe no inventário (402 rotas), e a coluna "hoje" bate com o que a API aceita. A recomendação nunca amplia acesso. Contratos P1, P2 e P6 testados, sem mutar a entrada. `POST /exceptions` só para ADMIN |
| `access-matrix-proposals.postgres.spec.ts` (4, PostgreSQL real, controladores reais) | **P1 hoje:** STAFF e VIEWER recebem 2 cobranças vencidas, o fator `OVERDUE_CHARGES`, a ação "FINANCES" e o estado `OVERDUE` da O.S.; com a regra recomendada, nada disso aparece e o score fica igual. **P2 hoje:** VIEWER recebe o preço. **P6 hoje:** a notificação financeira continua visível depois do rebaixamento; com a regra recomendada, some sem ser apagada e volta com o papel. **P4:** isolamento entre empresas confirmado nas rotas de pessoas |

## 5. Correção aplicada (regra já aprovada, sem decisão pendente)

`POST /exceptions` aceitava **qualquer** usuário autenticado, VIEWER e CONTRACTOR inclusive. Essa rota cria férias, licença ou pausa para qualquer pessoa da empresa, o que **pausa a governança dessa pessoa**. Isso violava duas regras:
- VIEWER é "somente leitura" (separação de papéis de 08/11/2026);
- a rota canônica equivalente, `POST /people/:personId/availability-exceptions`, aceita só ADMIN.

Agora a rota exige ADMIN. A leitura `GET /exceptions/person/:id` não mudou, porque faz parte de P4. O BFF não chama essa rota.

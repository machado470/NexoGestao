---
status: current
owner: nexogestao
last_reviewed: 2026-11-30
scope: "E0 do Plano Mestre v2.1 §10 — baseline executada, matriz ECOM-01–22 e primeiro lote E1/E3"
---

# E0 — Baseline executada, matriz de execução e primeiro lote (30/11/2026)

Base: `main` em `110d4e6` (PR #1245). Branch de trabalho: `claude/nexogestao-plano-mestre-v2-j88nvq`.
Ambiente: contêiner isolado, PostgreSQL 16 local (porta 55439), Redis local, Stripe/e-mail/WhatsApp
**desativados** (variáveis vazias). Somente empresas e pessoas fictícias. Nada foi implantado.

## 1. Baseline (antes de qualquer alteração)

| Verificação | Comando | Resultado |
|---|---|---|
| Typecheck de todo o monorepo | `pnpm -r typecheck` | OK |
| API — unitários/contrato | `jest --testPathIgnorePatterns test/integration/` | 213 suítes, 1893 testes OK (71 PostgreSQL pulados sem variável) |
| API — suítes PostgreSQL isoladas (11) | `*_TEST_DATABASE_URL=… jest postgres.spec` | 11 suítes, 71 testes OK |
| Web — Vitest | `pnpm --filter ./apps/web test` | 152 arquivos, 1467 testes OK |
| Migrations | `prisma migrate deploy` em banco vazio | 99 migrations aplicadas, sem drift |
| Dependências de produção | `pnpm audit --prod` | Nenhuma vulnerabilidade conhecida |

## 2. Auditoria de segurança dirigida (E0)

| Item | Evidência | Classificação |
|---|---|---|
| Isolamento por organização no Commerce | `orgId` vem do token (`@Org()`); todas as consultas filtram `orgId`; FKs compostas `(id, orgId)` | Comprovado localmente |
| Payload com `orgId` forjado | API real respondeu "Payload com organização inválida…"; DTOs com `forbidNonWhitelisted` | Comprovado localmente |
| Acesso sem token / papéis | 401 sem token; MANAGER/STAFF/VIEWER recebem 403 no Commerce (API) e FORBIDDEN no BFF antes de chamar a API | Comprovado (testes) |
| Busca por `id` sem `orgId` (IDOR) | Varredura em `apps/api/src`: ocorrências em referrals, expenses, launches, webhooks, catálogo e orçamentos são precedidas de `findFirst({ id, orgId })`/lock na mesma operação; `sendPaymentReminderWhatsApp` sem `orgId` só é chamado por jobs internos com cobrança já carregada | Sem achado explorável |
| Estoque não negativo e reserva ≤ saldo | `CHECK ("reservedQuantity" >= 0 AND "reservedQuantity" <= "onHand")` existente | Comprovado |
| Suíte real de isolamento | `test:tenant:isolation` (canonical-operational-workflow) com PG/Redis locais | 1/1 OK |

Achado corrigido neste lote (preventivo): com a generalização de reservas, os endpoints de O.S.
(`/commerce/reservations/:id/release|consume`) passariam a alcançar reservas de pedidos de venda.
Agora filtram `serviceOrderId IS NOT NULL` e respondem 404 — coberto por teste PostgreSQL.

## 3. Matriz ECOM-01–22 (estado após este lote)

Estados: **Existente** (código e testes no repositório), **Parcial**, **Novo neste lote**, **Pendente** (não iniciado), **Bloqueado** (depende de decisão/fornecedor).

| ID | Estado | Evidência / próxima ação | Depende de |
|---|---|---|---|
| ECOM-01 Catálogo | Parcial | SIMPLE/PARENT/VARIANT/KIT/RAW_MATERIAL, SKU único por empresa, barcode, preço/custo. Faltam edição, status, peso/dimensões, categorias, paginação/filtros avançados | — |
| ECOM-02 Conteúdo/variações | Pendente | Atributos, imagens, geração de combinações, CSV | ECOM-01 |
| ECOM-03 Kits/insumos | Parcial | Kits com disponibilidade virtual e baixa idempotente; **neste lote kits reservam componentes em pedidos de venda de forma atômica**. Faltam custo pela soma, kit montado e prevenção de ciclos aninhados (hoje só SIMPLE como componente) | — |
| ECOM-04 Estoque | Parcial | Físico/reservado/disponível, histórico, ajustes com motivo. Faltam depósitos, transferências, inventário | ADR de depósitos |
| ECOM-05 Compras/fornecedores | Pendente | Nenhum modelo Supplier/PurchaseOrder. Próximo lote recomendado (recebimento parcial idempotente → `StockMovement IN`) | — |
| ECOM-06 Custos/preços | Parcial | Custo registrado no momento da venda (`unitCostCents` da linha) preserva margem histórica. Falta histórico de custo com vigência e custo médio | ECOM-05 |
| ECOM-07 Pedidos de venda | **Novo neste lote** | Ver §4. Falta expedição parcial | — |
| ECOM-08/09 Anúncios/conectores | Bloqueado | Exige escolha de marketplace piloto, aprovação de API e custos (Plano §10.3 E2) | Decisão do proprietário |
| ECOM-10 Fiscal | Parcial / Bloqueado | FiscalDraft (preparação, `emissionAvailable: false`). Emissão real proibida sem provedor homologado | Contador/provedor |
| ECOM-11 Logística | Pendente | Fila de separação/expedição parcial | ECOM-07 |
| ECOM-12 Pós-venda | Pendente | Pedido expedido hoje recusa cancelamento e orienta devolução | ECOM-07 |
| ECOM-13 Financeiro/conciliação | Parcial — **cobrança do pedido nova neste lote** | `Charge.salesOrderId` via `FinanceService.createCharge` (§5). Faltam parcelas, taxas/repasses de canal e conciliação | ECOM-09 |
| ECOM-14 Monitor ao vivo | Pendente | Origem confiável de vendas agora existe (pedidos expedidos) | ECOM-07 |
| ECOM-15 Curva ABC | **Novo neste lote** | Por produto, mês civil da empresa, receita/quantidade/margem, 80/15/5 configurável. Faltam outras dimensões (categoria, cliente, canal) e exportação | — |
| ECOM-16 Dashboard comercial | Pendente | Reusar ABC/pedidos no `/executive-dashboard` após aprovação visual | ECOM-14 |
| ECOM-17 Analítica/publicidade | Bloqueado | Depende de APIs de canal | ECOM-09 |
| ECOM-18 Rentabilidade/reposição | Pendente | Margem por SKU já calculável a partir das linhas | ECOM-05/06 |
| ECOM-19 WMS/lotes | Pendente | Conforme segmento | ECOM-04 |
| ECOM-20 PDV/CRM | Pendente | Reutilizar pedidos de venda com canal `POS` | ECOM-07/13 |
| ECOM-21 Saúde das integrações | Parcial | Outbox/webhooks/DLQ existentes; falta painel por conector | ECOM-09 |
| ECOM-22 Governança | Transversal | Aplicado neste lote: isolamento, papéis, idempotência, concorrência, migração aditiva | — |

Planos comerciais (E1 "quatro planos"): estrutura **existente** — `PlanName` FREE/STARTER/PRO/BUSINESS e
`default-plan-definitions.ts` (R$ 0/99/199/399). Os preços propostos no Plano §Fase 05 (R$ 129,90/249,90/449,90)
**não foram aplicados**: dependem de aprovação formal do proprietário.

## 4. Lote entregue — ECOM-07 Pedidos de venda + ECOM-15 Curva ABC

**Modelo (migração aditiva `20261130120000_sales_orders`):** `SalesOrder`, `SalesOrderLine`;
`StockReservation.serviceOrderId` passa a opcional com `salesOrderId` e `CHECK` de origem única;
`StockMovement.salesOrderId` opcional. Reservas de O.S. existentes e o gatilho
`release_stock_on_order_close` não mudam. CHECKs de totais (`total = subtotal − desconto + frete`,
desconto ≤ subtotal), linhas (`total = qtd × preço`) e coerência situação/datas.

**Regras:** pedido nasce `OPEN` e reserva o estoque de forma atômica (kit reserva componentes; falta
de qualquer item não reserva nada); totais calculados no servidor; locks em ordem estável de
produto; `entryKey` idempotente com verificação de conteúdo (reenvio igual devolve o mesmo pedido,
conteúdo diferente → 409). Expedição consome cada reserva exatamente uma vez e gera `StockMovement OUT`;
cancelamento libera exatamente uma vez; pedido expedido não é cancelável (devolução = ECOM-12).

**Curva ABC:** pedidos `FULFILLED` no mês civil da empresa, apenas na moeda atual (pedidos em outra
moeda são contados e informados). Receita = valor bruto das linhas, sem frete e sem rateio do
desconto do pedido; margem = (preço − custo registrado na venda) × quantidade. O item que cruza a
fronteira fica na classe anterior; empates por chave; zero/negativo fora do total, sem classe.

**Interface:** `/sales-orders` (ADMIN via `inventory:manage`, igual à API), navegação lateral, mobile e
workspace de Estoque.

### Evidências

| Teste | Resultado |
|---|---|
| `sales-orders.postgres.spec.ts` (9 cenários: papéis, isolamento, idempotência concorrente, valores inválidos, **última unidade com duas vendas concorrentes + reserva de O.S. → 1 alocação**, kit atômico, endpoints de O.S. bloqueados, expedição/cancelamento concorrentes exatamente uma vez, ABC) | 9/9, repetido 5× sem falha |
| `abc-curve.spec.ts` (fronteira, empates, zero/negativo/NaN, limites) | 5/5 |
| Suítes Commerce pré-existentes após a mudança | 48/48 |
| API completa com PostgreSQL | 226 suítes, 1978 testes OK |
| BFF `commerce.test.ts` (papéis, campos forjados, UUID, respostas inválidas, codificação ABC) | 12/12 |
| Web completo | 152 arquivos, 1472 testes OK |
| Fluxo real navegador → BFF → API (390px): criar pedido; tentar 999 unidades | Pedido criado e 2 un. reservadas; excesso recusado com "Estoque disponível insuficiente para DISJUNTOR-32. Nenhuma reserva foi feita." |
| Responsividade 320/390/768/1024/1440/1920 × claro/escuro | Rolagem horizontal 0 px nas 12 combinações; nenhum erro de console ([JSON](evidencias-ecom07/responsividade.json)) |

Capturas (dados fictícios): [desktop claro](evidencias-ecom07/sales-orders-light-1440.jpg),
[desktop escuro](evidencias-ecom07/sales-orders-dark-1440.jpg),
[mobile claro](evidencias-ecom07/sales-orders-light-390.jpg),
[mobile escuro](evidencias-ecom07/sales-orders-dark-390.jpg),
[detalhe](evidencias-ecom07/sales-orders-detail-1440.jpg),
[criação](evidencias-ecom07/sales-orders-create-390.jpg),
[conflito de estoque](evidencias-ecom07/sales-orders-conflict-390.jpg).

Correção feita durante a validação visual: em 390px os nomes de produto na curva ABC eram truncados;
o valor passou para a linha de baixo no mobile. Campos dos itens do pedido ganharam rótulos visíveis.

### Rollback

Reverter os commits do lote. Para o banco: a migração é aditiva; para desfazer, remover os `CHECK`
novos, `DROP TABLE "SalesOrderLine", "SalesOrder"`, remover as colunas `salesOrderId` e restaurar
`NOT NULL` em `StockReservation.serviceOrderId` **somente se não houver reservas de pedidos** (liberar
antes). Não executar em produção sem backup e autorização.

### Limitações conhecidas (não declaradas como entregues)

- Não há expedição parcial, devolução nem canal externo; parcelamento e taxas de canal ainda não existem.
- ABC apenas por produto e sem exportação; sem cache/read model (consulta direta, adequada ao volume atual).
- Aprovação visual do proprietário pendente (Plano §Fase 03).

## 5. Lote ECOM-13 — Cobrança a partir do pedido de venda

Reutiliza a autoridade financeira existente (`FinanceService.createCharge`): idempotência, timeline
`CHARGE_CREATED` e outbox na mesma transação. Nenhum pagamento é processado; Stripe permanece desativado.

**Migração aditiva `20261130130000_sales_order_charge`:** `Charge.salesOrderId` opcional com FK composta
`(salesOrderId, orgId)`, `CHECK` de origem única (O.S. **ou** pedido) e índice único parcial
`Charge_one_active_per_sales_order` (no máximo uma cobrança não cancelada por pedido).

**Regras:** cliente obrigatório; valor e moeda = total e moeda do pedido (não vêm do cliente HTTP);
pedido cancelado não é cobrado; o pedido é bloqueado (`FOR UPDATE`) na admissão para serializar
pedidos concorrentes; a chave de idempotência é prefixada por organização e pedido porque
`Charge.idempotencyKey` é única globalmente; pedido com cobrança ativa só pode ser cancelado depois de
cancelar a cobrança no Financeiro; após cancelar a cobrança, uma nova pode ser gerada.

`createCharge` ganhou os parâmetros opcionais `salesOrderId` e `currency`; chamadas existentes não mudam.

| Evidência | Resultado |
|---|---|
| PostgreSQL: papéis, isolamento, cliente obrigatório, pedido cancelado, mesma chave ×2 + duas chaves diferentes em paralelo → 1 cobrança, valor 2.700 com frete, 1 evento outbox, bloqueio de cancelamento, nova cobrança após cancelar, índice parcial recusa inserção direta | 10/10 na suíte, repetido 3× |
| API completa / integração real (36 suítes) | 1979 testes OK / 247 testes OK |
| Fluxo navegador (390px, tema escuro): gerar cobrança com vencimento | Cobrança pendente exibida, link para Financeiro, 0 px de rolagem horizontal, sem erros de console ([captura](evidencias-ecom07/sales-orders-charged-390.jpg), [modal](evidencias-ecom07/sales-orders-charge-modal-390.jpg)) |
| Banco após o fluxo | `Charge` 6480 BRL PENDING com `salesOrderId`; 1 `TimelineEvent` e 1 `OperationalOutboxEvent` `CHARGE_CREATED` |

Nota de ambiente: a suíte `manual-runs-scope-postgres` falha se `NODE_ENV=development` ou
`EXECUTION_MODE_DEFAULT=manual` estiverem exportados (reproduzido também na `main`); com o ambiente de
teste padrão passa 7/7. Não é regressão; recomenda-se documentar essa dependência no guia de testes.

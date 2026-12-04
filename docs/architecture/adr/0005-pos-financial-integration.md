---
status: accepted
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: true
supersedes:
---

# ADR 0005 — Integração financeira do PDV (aceita: opção C em duas fases)

> **Estado: ACEITA em 01/12/2026** pelo proprietário — opção **C em duas fases**.
> **Fase 1: implementada** (matriz §27): recebimentos do PDV compostos em leitura nos relatórios do Finance e no
> resultado mensal, com origem identificada e sem dupla contagem; reembolsos compensatórios imutáveis e estornos de
> lançamento de caixa, autorizados por ADMIN/MANAGER; dinheiro só de caixa aberto; Pix/cartão/transferência com
> confirmação manual explícita.
> **Fase 2: implementada** (matriz §28, autorizada em 01/12/2026): razão único de recebimentos com entradas imutáveis
> por documento de origem gravadas na mesma transação, backfill verificado, conciliação paralela que libera ou bloqueia a
> troca dos KPIs, liquidação manual de Pix/cartão com taxas. `Charge`, `Payment` e `PaymentRefund` mantêm contratos e
> autoridade; apenas os campos registrados no razão (valor, data, forma, cobrança) passaram a ser imutáveis no banco.
>
> Histórico: proposta no §26 (01/12/2026), com a guarda que impede cobrança de venda do PDV.

## Decisões do proprietário (01/12/2026)

| Pergunta | Decisão |
|---|---|
| Opção | C em duas fases; implementar somente a Fase 1 agora |
| Autorização de reembolso e estorno | Somente ADMIN/MANAGER |
| Reembolso em dinheiro | Exige sessão de caixa **aberta**; o valor sai do esperado daquele caixa |
| Limites | Nunca acima do valor devolvido nem do pago na forma original |
| Pix/cartão | Conciliação manual com confirmação pendente explícita |
| Resultado mensal | Inclui os recebimentos do PDV, sem dupla contagem |

## Implementação da Fase 1

| Item | Como |
|---|---|
| Composição no Finance | `posReceiptTotals`/`posReceiptsByMonth` (somente leitura) em `/finance/overview` (`posReceipts`, `receivedByOrigin`, `totalReceivedAmountCents`), `/finance/charges/revenue-by-month` (`pos*`, `totalNetAmountCents`) e `/expenses/monthly-result` (totais combinados + `revenueByOrigin`). Campos existentes das cobranças mantêm o significado |
| Reembolso | `PosRefund` ligado a uma `SalesReturn` (estoque pela rotina de devolução existente); limites por devolução e por forma no serviço e em trigger com lock da venda; dinheiro `CONFIRMED` na hora e descontado do caixa; demais formas `PENDING_CONFIRMATION` → `CONFIRMED`/`CANCELED` uma única vez |
| Estorno de caixa | `CashMovement` `REVERSAL` referenciando o lançamento original (único), mesmo valor, sessão aberta, sem deixar a gaveta negativa; `nexo_cash_expected` considera estornos e reembolsos em dinheiro |
| Reconhecimento | Recebido do PDV pela data do pagamento; reembolso pela data de confirmação; pendentes informados e não deduzidos |

## Implementação da Fase 2

| Item | Como |
|---|---|
| Razão | `FinancialReceiptEntry`: origem (`CHARGES`/`POS`), tipo de documento (`CHARGE_PAYMENT`, `CHARGE_REFUND`, `CHARGE_REFUND_REVERSAL`, `POS_PAYMENT`, `POS_REFUND`), tipo de movimento (`RECEIPT`, `REFUND`, `REFUND_REVERSAL`), forma, valor positivo, moeda, data do fato, `LIVE`/`BACKFILL` e vínculos (cobrança, venda, caixa). Único por `(empresa, tipo, documento)`; imutável; guarda verifica no banco que o documento existe na mesma empresa com o mesmo valor, data, forma e moeda |
| Integração transacional | Triggers `AFTER INSERT` em `Payment`, `PosPayment` e `PaymentRefund`, `AFTER UPDATE OF reversedAt` em `PaymentRefund` e `AFTER INSERT/UPDATE OF status` em `PosRefund` (só confirmado) gravam a entrada na mesma transação do documento — qualquer caminho de escrita (Finance, Stripe, PDV) fica coberto sem mudar os serviços. Venda ou reembolso que falha não deixa entrada |
| Proteção dos documentos | `Payment` (valor, data, forma, cobrança) e `PaymentRefund` (valor, data, pagamento, moeda; reversão só uma vez) não podem mudar depois de registrados — nenhum código os alterava |
| Backfill | `nexo_ledger_backfill(org?)` só com documentos verificados (vínculos na mesma empresa, valor positivo, moeda válida), idempotente, executado na migração e reexecutável. Documento não verificado não entra e aparece na conciliação |
| Conciliação paralela | Totais pelos documentos (regra atual dos KPIs) × totais do razão, por origem, no histórico e por mês; verificações por documento (sem entrada, entrada sem documento correspondente, venda do PDV com cobrança); totais por moeda |
| Troca dos KPIs | `FinancialLedgerSetting.kpiSource`: `LEGACY` (padrão) → `LEDGER` só por ADMIN com conciliação integral `MATCHED` (instantâneo guardado, auditoria); divergência recusa e audita (`LEDGER_KPI_SWITCH_BLOCKED`); volta para `LEGACY` a qualquer momento. Afeta visão geral, receita por mês e resultado mensal; valores idênticos nos dois modos |
| Liquidação manual | `ReceiptSettlement` para recebimentos não em dinheiro: bruto = recebido, taxa, líquido, data do crédito (não antes do recebimento nem no futuro), referência; uma ativa por recebimento (índice parcial); anulação única com motivo; idempotente e auditada |
| Relatório | Vendas brutas (PDV: total das vendas; cobranças: quitado), recebido, reembolsos, taxas, líquido, líquido após taxas e pendente de liquidação, por origem e moeda |

Não fazem parte da fase 2: integração com adquirentes/bancos (extratos automáticos), taxas de reembolso, migração dos
indicadores do dashboard executivo e do total gasto por cliente (continuam pelos documentos), e liquidação de estornos.

**Auditoria ponta a ponta (§29, 02/12/2026):** sem P0; a conciliação passou a comparar também por forma de pagamento e
moeda (MATCHED exige todas as dimensões); receita mensal no fuso da empresa em documentos, razão e PDV; painel executivo e
total gasto pelo cliente incluem o PDV (ainda pelos documentos, coincidindo com o razão sob conciliação MATCHED).
Rollback sem perda e reativação ensaiados com histórico; scripts em
[`evidencias-auditoria-financeira/`](../../audits/2026/evidencias-auditoria-financeira/) e detalhes no
[relatório](../../audits/2026/2026-12-02-auditoria-financeira-e2e.md).

**Estabilização (§30, 02/12/2026):** uma única autoridade financeira (`receipts-authority`) atende painel executivo,
total gasto pelo cliente, Financeiro e resultado mensal: lê a fonte escolhida em `FinancialLedgerSetting.kpiSource`,
lê a outra em paralelo e informa `reconciled` (divergência gera sinal, nunca troca automática). Só a moeda da empresa é
somada; outras moedas ficam à parte, sem conversão. A semana do painel começa no domingo 00:00 do fuso da empresa.
Monitor do razão (`/finance/ledger/monitor`): gatilhos de gravação e guardas ativos, conciliação e falhas de gravação;
verificação a cada 30 min com `AuditEvent` só na mudança de estado. R3 (conciliação automática com adquirentes) e R4
(taxas de estorno) seguem como dependências externas. Checklist de homologação e produção:
[2026-12-02-checklist-homologacao-producao-financeiro.md](../../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md).

## Contexto

O PDV nativo (ECOM-20, matriz §25–§26) registra cada venda presencial como pedido de venda `channel = 'POS'`, expedido
(estoque baixado) e pago na mesma transação. Os recebimentos ficam em `PosPayment`, ligados à sessão de caixa
(`CashRegisterSession`), com suprimento/sangria em `CashMovement`. O fechamento confere o dinheiro esperado com o contado.

A ADR 0002 define o `Finance` como autoridade do contas a receber do tenant: `Charge` + `Payment` + Timeline + Outbox
numa unidade transacional (`FinanceService.payCharge`). Esse modelo não comporta a venda de balcão:

| Restrição atual | Efeito no PDV |
|---|---|
| `Charge.customerId` obrigatório | Venda anônima (a maioria no balcão) não pode gerar cobrança |
| `payCharge` exige valor igual ao da cobrança e um único pagamento | Venda com dinheiro + Pix + cartão não cabe |
| `PaymentRefund` só registra estornos de provedor (Stripe) | Devolução em dinheiro no balcão não tem onde ser lançada |
| KPIs, carteira e resultado mensal leem `Charge`/`Payment` | Receita do PDV não aparece no Financeiro |
| Cobrança de pedido (ECOM-13) usa o total do pedido | Se aplicada a venda do PDV já paga, duplicaria a receita (agora bloqueado) |

## Requisitos

1. **Venda anônima**: recebimento sem cliente.
2. **Múltiplas formas por venda**: dinheiro (com troco), Pix, cartão, transferência e outras.
3. **Conciliação**: dinheiro pela contagem do caixa (já existe); Pix e cartão contra extratos/repasses do adquirente
   (futuro, sem integração paga agora), com taxas e prazos.
4. **Devoluções e reembolsos**: devolução de mercadoria (estoque) pela rotina existente de devoluções (ECOM-12); o
   reembolso financeiro registrado uma única vez, na forma usada (dinheiro sai do caixa aberto; Pix/cartão por
   lançamento de estorno pendente de confirmação).
5. **Estorno de lançamento de caixa**: nunca apagar nem editar; corrigir por lançamento compensatório com motivo,
   autor e referência ao original, dentro de uma sessão aberta.
6. **Autoridade única e sem duplicidade**: cada recebimento existe em um único registro financeiro; cada unidade de
   estoque sai uma única vez (pela venda) e volta uma única vez (pela devolução); a receita de uma venda é reconhecida
   por um único caminho.
7. **Garantias transversais**: isolamento por empresa, papéis, atomicidade, idempotência por chave, concorrência
   segura, auditoria e migrações aditivas.

## Opções

### A — Caixa como autoridade dos recebimentos de balcão; Finance lê (modelo de leitura)

`PosPayment` continua sendo o registro do recebimento. O Finance passa a **compor** seus relatórios (receita do
período, recebido por forma, resultado mensal) com uma leitura dos recebimentos do PDV, sem escrever nada — o mesmo
padrão que a ADR 0002 já aceita para `Expenses`.

- Prós: nenhuma mudança em `Charge`/`Payment`; zero risco de dupla escrita; entrega rápida.
- Contras: duas tabelas de recebimento a somar em leitura; conciliação de cartão/Pix e reembolsos precisam de
  estruturas próprias no caixa.

### B — Toda venda do PDV gera `Charge` + `Payment`s no Finance

- Exige `Charge.customerId` opcional, vários `Payment` por cobrança (pagamento parcial) e relaxar a igualdade de valor
  em `payCharge`, alterando invariantes usados por O.S., automação, filas, Stripe e KPIs.
- Prós: uma só tabela de recebimentos.
- Contras: mudança ampla e arriscada na autoridade mais sensível; `PosPayment` viraria duplicata ou teria de ser
  migrado; o caixa (contagem, troco, sangria) continuaria fora do modelo.

### C — Razão de recebimentos (ledger) no Finance, alimentado por documentos de origem

Novo registro imutável no Finance (ex.: `ReceiptEntry`: empresa, origem `CHARGE_PAYMENT` | `POS_PAYMENT` |
`POS_REFUND` | `CASH_REVERSAL`, referência ao documento de origem com unicidade, forma, valor com sinal, data,
situação de conciliação). `payCharge` e a venda do PDV gravam a entrada **na mesma transação** do documento de origem,
com chave única por documento (impossível lançar duas vezes). KPIs passam a ler o razão.

- Prós: autoridade única de "dinheiro recebido" para todos os canais; base natural para conciliação, taxas e
  reembolsos; `Charge` continua sendo contas a receber (o que se espera receber), sem mudar suas regras.
- Contras: migração de leitura dos KPIs; backfill das entradas históricas a partir de `Payment` e `PosPayment` (só com
  evidência, sem inventar valores); maior esforço.

## Recomendação

**C em duas fases**, começando pela parte de A:

1. **Fase 1 (sem tocar em escrita do Finance):** relatórios do Finance passam a incluir os recebimentos do PDV por
   leitura, rotulados por origem; reembolso de balcão e estorno de lançamento implementados **no caixa** como
   lançamentos compensatórios imutáveis (`CashMovement` de tipo `REFUND`/`REVERSAL` ou tabela própria), ligados à
   devolução (ECOM-12) por chave única — uma devolução gera no máximo um reembolso.
2. **Fase 2:** razão de recebimentos no Finance com unicidade por documento de origem, backfill por evidência,
   conciliação de Pix/cartão (manual primeiro; integração com adquirente só com aprovação e sem custo não autorizado)
   e KPIs lendo o razão.

## Invariantes propostos (valem para qualquer opção)

| Invariante | Mecanismo |
|---|---|
| Receita de uma venda reconhecida por um único caminho | Venda do PDV nunca tem `Charge` (já implementado: serviço + trigger); pedido interno só pela cobrança |
| Cada recebimento registrado uma vez | Chave única por documento de origem; idempotência por `entryKey` + hash |
| Reembolso ≤ valor devolvido e no máximo um por devolução | Chave única por devolução; CHECK de valor; trava da venda |
| Estoque sai/volta uma única vez | Somente pelas rotinas de venda (envio) e devolução existentes; o financeiro nunca mexe em estoque |
| Lançamentos nunca editados/apagados | Triggers de imutabilidade; correção por compensação |
| Dinheiro em espécie conciliado na sessão | Esperado calculado pelo banco, contagem cega, diferença registrada |
| Isolamento | FKs compostas `(id, orgId)`; `orgId` nunca vem do cliente |

## Decisões que foram pedidas ao proprietário (respondidas acima)

1. Aprovar a opção (recomendada: C em duas fases) ou escolher A/B.
2. Política de reembolso no balcão: quem pode autorizar (gerente?), limites, e se reembolso em dinheiro exige caixa
   aberto do próprio operador.
3. Formas de pagamento a conciliar e se haverá cadastro de taxas/prazos por adquirente (sem integração paga).
4. Se a receita do PDV deve aparecer no resultado mensal já na Fase 1.

## Consequências

- Fase 1 (atual): o Financeiro mostra os recebimentos do PDV por origem e os inclui no resultado mensal; devoluções do
  PDV podem ter reembolso compensatório; lançamentos de caixa errados são estornados por compensação.
- Cobrança de venda do PDV continua recusada (guarda), mesmo com cliente identificado.
- Fase 2 (implementada): razão único de recebimentos, liquidação manual com taxas e troca dos KPIs condicionada à
  conciliação. Conciliação automática com extratos/repasses de adquirentes continua fora (exigiria integração externa).

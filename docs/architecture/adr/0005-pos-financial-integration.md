---
status: proposed
owner: nexogestao
last_reviewed: 2026-12-01
source_of_truth: false
supersedes:
---

# ADR 0005 — Integração financeira do PDV (proposta, aguardando aprovação)

> **Estado: PROPOSTA.** Nenhuma mudança de arquitetura financeira foi feita. Até a aprovação do proprietário, ficam
> bloqueadas: alterações em `Charge`, `Payment`, `PaymentRefund`, KPIs e carteira do Finance, e qualquer escrita do PDV
> no Finance. O único item já implementado (§26 da matriz) é uma **guarda**: o banco e o serviço recusam cobrança
> vinculada a venda do PDV, para que a receita nunca seja contada duas vezes enquanto esta decisão não sai.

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

## Decisões pedidas ao proprietário

1. Aprovar a opção (recomendada: C em duas fases) ou escolher A/B.
2. Política de reembolso no balcão: quem pode autorizar (gerente?), limites, e se reembolso em dinheiro exige caixa
   aberto do próprio operador.
3. Formas de pagamento a conciliar e se haverá cadastro de taxas/prazos por adquirente (sem integração paga).
4. Se a receita do PDV deve aparecer no resultado mensal já na Fase 1.

## Consequências enquanto proposta

- Recebimentos do PDV continuam apenas no caixa; o Financeiro não os mostra.
- Devolução de venda do PDV devolve estoque e registra o crédito sugerido (ECOM-12), mas o reembolso não é lançado no
  caixa nem no Finance.
- Cobrança de venda do PDV é recusada (guarda), mesmo quando a venda tem cliente identificado.

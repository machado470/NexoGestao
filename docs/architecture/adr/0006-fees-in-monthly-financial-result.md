---
status: proposed
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: false
supersedes:
---

# ADR 0006 — Taxas de recebimento no resultado mensal (AUD-22) — PROPOSTA

> **Estado: PROPOSTA (02/12/2026, §32).** Aguarda decisão do proprietário. **Nenhuma regra contábil foi alterada**:
> o resultado mensal continua igual (recebido − reembolsos − despesas, sem deduzir taxas). Este documento só descreve
> as opções, os efeitos com números e o que precisa ser decidido. Nada será implementado sem aprovação explícita.

## Situação atual (verificada no código em `9d07fc2`)

| Onde | O que mostra | Base de data |
|---|---|---|
| Resultado mensal (`GET /expenses/monthly-result`, `ExpensesService.getMonthlyFinancialResult`) | `totalRevenueMonth` (recebido), `refundedAmountMonth`, `netRevenueMonth`, `totalExpensesMonth`, **`netMonthlyResult` = recebido − reembolsos − despesas**, por origem (cobranças/PDV), pela autoridade financeira (documentos ou razão), só na moeda da empresa | Data do recebimento/reembolso, mês no fuso da empresa |
| Razão — resumo do mês (`GET /finance/ledger/summary`) | `feesCents` e `netAfterFeesCents` por origem e moeda | **Data da liquidação** (`settledAt`), **só liquidações ATIVAS** |
| CSV do contador (§31) | Taxa e líquido de cada liquidação, ativas e anuladas | Data do recebimento (entradas) e da liquidação (arquivo de liquidações) |

Consequências da situação atual:

1. O "resultado do mês" é **antes de taxas**: superestima o resultado de quem recebe muito em cartão.
2. A taxa só é conhecida depois da liquidação manual (conferência do extrato). Recebimentos não liquidados não têm taxa.
3. **Achado:** como o resumo do razão soma apenas liquidações ATIVAS pela data da liquidação, **anular** uma liquidação
   num mês posterior **muda o total de taxas de um mês passado** (a liquidação some do mês em que foi registrada). Os
   registros não são alterados (a anulação é um novo estado auditado), mas o número de um mês já fechado muda.

## Exemplo numérico (mês fictício, moeda BRL)

Recebimentos do mês: Pix R$ 4.000,00 + cartão R$ 6.000,00 (taxa 2,5% = R$ 150,00, liquidado no dia 5 do mês
seguinte) · reembolsos R$ 0 · despesas R$ 3.000,00.

| Opção | Resultado de novembro | Resultado de dezembro (efeito da taxa) | Muda um mês fechado? |
|---|---|---|---|
| A — como hoje (sem taxa) | R$ 7.000,00 | — | Não |
| B — taxa pela data da liquidação | R$ 7.000,00 | − R$ 150,00 | Não (anulação vira lançamento inverso no mês da anulação) |
| C — taxa pela data do recebimento | R$ 6.850,00 (só depois de 05/12) | — | **Sim**: novembro muda quando a liquidação é registrada |
| D — taxa estimada por forma, ajustada na liquidação | R$ 6.850,00 (estimado) | ± diferença real × estimada | Não, se o ajuste for lançado no mês da liquidação |

## Opções

**A. Manter (taxas só no razão e nos arquivos do contador).** Sem risco e sem mudança. O resultado continua antes de
taxas; a diferença é explicada na tela (rótulo "antes de taxas").

**B. Linha separada "Taxas de recebimento" pela data da liquidação (regime de caixa).** O resultado ganha
`feesMonth` e `netMonthlyResultAfterFees`; `netMonthlyResult` atual é preservado (contrato aditivo). Liquidação anulada
gera **lançamento inverso no mês da anulação** (em vez de sumir do mês original), para que meses fechados não mudem —
isso exige ler `voidedAt` e corrigir o resumo do razão da mesma forma. Coerente com o que o extrato mostra.

**C. Taxa pela data do recebimento (competência do recebimento).** Mais fiel à margem de cada mês, mas o mês muda
quando a liquidação é registrada (dias ou semanas depois) — exige conceito de **período fechado** e reabertura auditada.

**D. Taxa estimada por forma de pagamento (tabela por empresa), ajustada na liquidação.** Mostra o resultado estimado
no próprio mês; exige configuração de taxas por adquirente/forma/parcelas e lançamentos de ajuste. Mais complexo; faz
mais sentido junto com a conciliação automática de adquirentes (R3/R4).

## Recomendação técnica

**Opção B**, com:

- campos novos (`feesMonth`, `feesByOrigin`, `netMonthlyResultAfterFees`, `feesBasis: "SETTLEMENT_DATE"`), sem mudar os
  campos existentes nem a fonte (autoridade financeira, moeda da empresa, outras moedas à parte);
- anulação de liquidação tratada como lançamento inverso no mês da anulação, no resultado **e** no resumo do razão
  (corrige o achado 3, que hoje só afeta o resumo);
- telas mostram "antes de taxas" e "depois de taxas" lado a lado durante a transição; o painel executivo não muda;
- sem migração de dados (as liquidações já guardam `feeCents`, `settledAt`, `status` e `voidedAt`); reversível por
  reimplantação.

## Decisões pedidas ao proprietário

1. Base da taxa no resultado: **B** (data da liquidação), **C** (data do recebimento) ou manter **A**?
2. O número principal "Resultado do mês" passa a ser **depois de taxas**, ou fica antes de taxas com a linha ao lado?
3. Anulação de liquidação num mês posterior: lançamento inverso no mês da anulação (recomendado) ou reabrir o mês?
4. Taxas de estorno/chargeback (R4) continuam fora até a integração com adquirentes?
5. Precisa de "fechamento de mês" formal (bloqueio de alterações após o fechamento) antes de qualquer opção?

## O que não muda sem aprovação

Resultado mensal, painel executivo, total gasto pelo cliente, Financeiro, razão e CSV continuam exatamente como estão.
Os registros financeiros (`Payment`, `PaymentRefund`, `PosPayment`, `PosRefund`, `FinancialReceiptEntry`,
`ReceiptSettlement`, `AuditEvent`) não são alterados por esta proposta.

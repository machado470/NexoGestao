---
status: accepted
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: false
supersedes:
---

# ADR 0006 — Taxas de recebimento no resultado mensal (AUD-22) — ACEITA (opção B)

> **Estado: ACEITA — opção B, implementada na §34.** Proposta em 02/12/2026 (§32) e revisada na §33. Decisão do
> proprietário (§34):
> 1. Taxas contabilizadas **pela data da liquidação** (regime de caixa).
> 2. **Resultado depois de taxas é o indicador principal**; o resultado antes de taxas é preservado (campo e tela).
> 3. Anulação de liquidação = **lançamento inverso no mês da anulação** (meses anteriores não mudam).
> 4. Estornos/chargebacks e fechamento contábil formal ficam para etapas futuras.
>
> O histórico abaixo (situação de antes, opções e consequências) é mantido como registro da decisão.

## Implementação (§34)

- Cálculo único em `apps/api/src/common/finance/settlement-fees.ts` (`settlementFees`, `settlementFeesInCurrency`): liquidações
  (+) pela data da liquidação, anulações (−) pelo `voidedAt`, por origem e moeda. Usado pelo resumo do razão e pelo resultado
  mensal — os dois sempre mostram o mesmo número.
- `GET /expenses/monthly-result` (ADMIN, usuário ativo): campos aditivos `feesMonth`, `feesBreakdown`
  (`settlementFeesCents`, `voidedFeesCents`), `feesByOrigin` (`charges`, `pos`), `feesOtherCurrencies`,
  `feesBasis: "SETTLEMENT_DATE_WITH_VOID_REVERSAL"` e `netMonthlyResultAfterFees` = `netMonthlyResult` − `feesMonth`.
  `netMonthlyResult` e os demais campos não mudam; só a moeda da empresa entra (outras ficam à parte, sem conversão).
- Tela do razão (ADMIN): "Resultado do mês" com o resultado depois de taxas em destaque e o antes de taxas ao lado.
- Painel executivo e Financeiro: inalterados (B9). Sem migração; rollback por reimplantação.
- Evidências: `monthly-result-fees.postgres.spec.ts`, ensaio sintético
  [lote 34](../../audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote34.json) e checklist seção 12.

## Situação atual (verificada no código em `9d07fc2`)

| Onde | O que mostra | Base de data |
|---|---|---|
| Resultado mensal (`GET /expenses/monthly-result`, `ExpensesService.getMonthlyFinancialResult`) | `totalRevenueMonth` (recebido), `refundedAmountMonth`, `netRevenueMonth`, `totalExpensesMonth`, **`netMonthlyResult` = recebido − reembolsos − despesas**, por origem (cobranças/PDV), pela autoridade financeira (documentos ou razão), só na moeda da empresa | Data do recebimento/reembolso, mês no fuso da empresa |
| Razão — resumo do mês (`GET /finance/ledger/summary`) | `feesCents` e `netAfterFeesCents` por origem e moeda | **Data da liquidação** (`settledAt`), **só liquidações ATIVAS** |
| CSV do contador (§31) | Taxa e líquido de cada liquidação, ativas e anuladas | Data do recebimento (entradas) e da liquidação (arquivo de liquidações) |

Consequências da situação atual:

1. O "resultado do mês" é **antes de taxas**: superestima o resultado de quem recebe muito em cartão.
2. A taxa só é conhecida depois da liquidação manual (conferência do extrato). Recebimentos não liquidados não têm taxa.
3. **Achado (corrigido na §33):** o resumo do razão somava apenas liquidações ATIVAS pela data da liquidação; anular uma
   liquidação num mês posterior mudava o total de taxas de um mês passado. Desde a §33 o resumo do razão e o arquivo de
   liquidações do contador tratam a anulação como **lançamento inverso no mês da anulação** (`feesBasis:
   SETTLEMENT_DATE_WITH_VOID_REVERSAL`). Isso é base de exibição do razão, **não** a regra do resultado mensal.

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

## Consequências práticas da opção B (revisão §33)

A §33 já colocou o **resumo do razão** na base da opção B (correção do achado 3), então o comportamento abaixo foi
medido em ensaio sintético (6.000 recebimentos Pix/cartão fictícios em set–nov, 600 anulações e 250 novas liquidações
em dezembro; [resultado](../../audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote33.json)). Se B for
aprovada, o **resultado mensal** passaria a ler exatamente esses números.

| # | Consequência | Efeito para o usuário | Medido / mitigação |
|---|---|---|---|
| B1 | **Meses fechados não mudam** quando uma liquidação é anulada depois | O resultado de novembro conferido com o contador continua o mesmo | Set–nov idênticos antes e depois das 600 anulações; pela fórmula antiga teriam caído R$ 1.367,34, R$ 1.488,53 e R$ 1.612,44 |
| B2 | **A correção cai no mês em que é feita** | Dezembro recebe −taxa anulada + nova taxa | Δ dezembro = −R$ 3.077,21 = novas taxas − taxas anuladas (exato) |
| B3 | **Taxa do mês pode ser negativa** (anulações sem novas liquidações) | "Resultado depois de taxas" maior que "antes de taxas" naquele mês | Dezembro do ensaio: −R$ 2.643,51. A tela já mostra "taxas das liquidações do mês" e "anuladas no mês" separadas (§33) |
| B4 | **Defasagem**: a taxa entra no mês da liquidação, não da venda | Cartão vendido em 28/11 e liquidado em 03/12 tem a taxa em dezembro | É o regime de caixa; quem quiser margem por venda precisa da opção C ou D |
| B5 | **Depende da liquidação manual** | Mês sem conferência de extrato mostra taxa 0 e superestima o resultado | O resumo mostra "aguardando liquidação"; os alertas de liquidação atrasada (§31/§32) avisam |
| B6 | **"Aguardando liquidação" é o estado atual**, não uma foto do mês | Anular reabre a pendência do recebimento original | Documentado; não entra no resultado |
| B7 | **Arquivo do contador reproduz o mês** | Soma da coluna "Efeito na taxa do período" = taxas do mês no razão | Igual nos 4 meses do ensaio; anulações de outro período aparecem como linhas próprias |
| B8 | **Moedas** | Só a moeda da empresa entra no resultado; outras ficam à parte | Igual ao resultado atual |
| B9 | **Painel executivo e Financeiro** | Não mudam | Mudança limitada ao resultado mensal, campos aditivos |
| B10 | **Desempenho** | Resumo do mês em 7–15 ms e CSV em < 0,7 s com ~2.000 linhas | Sem índice novo necessário nesse volume; reavaliar acima de ~100 mil liquidações por empresa |

O que a implementação de B no resultado mensal exigiria (após aprovação): campos aditivos `feesMonth`, `feesByOrigin`,
`netMonthlyResultAfterFees`, `feesBasis` em `GET /expenses/monthly-result`, lendo o mesmo cálculo do resumo do razão; telas
com "antes de taxas" e "depois de taxas"; testes de mês com taxa negativa e de anulação entre meses; sem migração de dados.

## Decisões pedidas ao proprietário (respondidas na §34: 1 = B; 2 = depois de taxas como principal, antes preservado; 3 = lançamento inverso; 4 = fora por ora; 5 = etapa futura)

1. Base da taxa no resultado: **B** (data da liquidação), **C** (data do recebimento) ou manter **A**?
2. O número principal "Resultado do mês" passa a ser **depois de taxas**, ou fica antes de taxas com a linha ao lado?
3. Anulação de liquidação num mês posterior: lançamento inverso no mês da anulação (já adotado no resumo do razão na §33)
   ou reabrir o mês? Se a resposta for "reabrir", a correção da §33 precisa ser revista junto.
4. Taxas de estorno/chargeback (R4) continuam fora até a integração com adquirentes?
5. Precisa de "fechamento de mês" formal (bloqueio de alterações após o fechamento) antes de qualquer opção?

## O que não mudava sem aprovação (histórico da proposta)

Resultado mensal, painel executivo, total gasto pelo cliente e Financeiro continuam exatamente como estão (o resultado
mensal segue sem deduzir taxas). Na §33 mudou só a base de exibição das taxas no resumo do razão e no arquivo de
liquidações (achado 3), com campos e colunas aditivos.
Os registros financeiros (`Payment`, `PaymentRefund`, `PosPayment`, `PosRefund`, `FinancialReceiptEntry`,
`ReceiptSettlement`, `AuditEvent`) não são alterados por esta proposta.

## Continuação (§35)

Estornos de adquirente (chargeback, R4) e fechamento mensal formal, adiados na decisão da opção B, estão propostos na
[ADR 0007](0007-chargebacks-and-monthly-closing.md), com o mesmo padrão "correção no mês em que é feita".

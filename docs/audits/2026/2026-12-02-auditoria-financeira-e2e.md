---
status: current
owner: nexogestao
last_reviewed: 2026-12-02
scope: "Plano Mestre V2.2 §10.5 / matriz §29 — auditoria financeira ponta a ponta dos PRs #1256–#1259"
---

# Auditoria financeira ponta a ponta e endurecimento (§29, 02/12/2026)

Base: `main` em `2a9f657` (PR #1260). Branch: `claude/nexogestao-plano-mestre-v2-j88nvq`. Ambiente: contêiner isolado,
PostgreSQL 16 local (porta 55439), Redis local; Stripe, e-mail e WhatsApp desativados. Somente empresas, pessoas e valores
fictícios; nenhuma transação financeira real, API paga, merge ou implantação.

Escopo auditado: tudo o que os PRs #1256 (PDV nativo), #1257 (cliente opcional e comprovante), #1258 (ADR 0005 fase 1:
reembolsos, estornos e composição) e #1259 (ADR 0005 fase 2: razão de recebimentos, conciliação, liquidação e troca dos
KPIs) introduziram, mais os indicadores que ainda leem os documentos (painel executivo e total gasto pelo cliente).

## 1. Resumo

| Severidade | Encontrados | Corrigidos neste lote | Abertos |
|---|---|---|---|
| P0 — perda/corrupção financeira, exposição entre empresas | 0 | — | 0 |
| P1 — função financeira indisponível ou valor errado em tela principal | 1 | 1 | 0 |
| P2 — valor divergente em relatório/indicador, controle incompleto | 6 | 6 | 0 |
| P3 — risco residual, limitação documentada | 6 | 0 | 6 (documentados, §5) |

Nenhum defeito de integridade do razão foi encontrado: entradas únicas por documento, gravadas na mesma transação,
imutáveis, backfill idempotente e conciliação MATCHED em todos os bancos e em 24 meses de histórico fictício.

## 2. Defeitos confirmados e correções

| ID | Sev. | Defeito (evidência antes da correção) | Correção | Teste de regressão |
|---|---|---|---|---|
| D6 | P1 | **Centro do cliente indisponível para qualquer cliente com cobrança.** O contrato estrito do BFF (`customers.workspace`) não conhecia `Charge.salesOrderId` (coluna desde ECOM-13, sempre enviada pela API). A API respondia 200, o BFF recusava e a tela mostrava "Não foi possível carregar" — inclusive o total gasto. Encontrado na validação visual (`nexo_dev`) | `salesOrderId` aceito no schema da cobrança do workspace (sem afrouxar o `strict`) | `customers-output-contract.test.ts` com o formato real da API (falha sem a correção) |
| D1 | P2 | **Arredondamento em devoluções parciais.** Venda de 3 × R$ 3,33 com R$ 0,01 de desconto (R$ 9,98 pagos), devolvida uma unidade por vez: cada devolução calculava o crédito isoladamente e o total creditado era R$ 9,96 — o cliente não podia ser reembolsado em R$ 0,02 pagos | Crédito acumulado por linha (`crédito(antes+qtd) − crédito(antes)`) e, quando todas as unidades do pedido voltam, o resíduo `subtotal − desconto − créditos anteriores − créditos atuais` vai para a última linha | `financial-audit.postgres.spec.ts` › devoluções em partes somam exatamente 998 |
| D2 | P2 | **Receita por mês em mês UTC.** `getRevenueByMonth`, a série do razão e a do PDV agrupavam por mês UTC: um pagamento às 23:30 de 30/11 em São Paulo (02:30Z de 01/12) aparecia em dezembro | Agrupamento no fuso da empresa (`AT TIME ZONE` validado; `safeTimeZone`/`monthIn`) nos documentos, no razão e no PDV | spec › fuso: pagamento de 01/12 02:30Z cai em novembro no resultado mensal, na receita por mês, no resumo do razão e no gráfico do painel |
| D3 | P2 | **Total gasto pelo cliente ignorava o PDV.** Compras no caixa com cliente identificado não entravam em `totalSpentCents` | Soma do recebido no PDV pelos pedidos do cliente menos reembolsos confirmados (`posReceiptsForCustomer`) | spec › total gasto = cobranças + R$ 3,33 do PDV |
| D4 | P2 | **Painel executivo sem o PDV e com datas erradas.** Receita semanal, total e líquida ignoravam o PDV; o gráfico de 12 meses usava `createdAt` da cobrança (não a data do pagamento) e o fuso do servidor; reembolsos não eram colocados no mês do estorno | Receitas do PDV incluídas (semana, semana anterior, total; campos `posNet*`); gráfico por `paidAt`, estornos por `refundedAt`/`reversedAt`, no fuso da empresa; cache invalida com o razão | spec › `paidRevenueInCents` inclui o PDV; BFF aceita os novos campos e continua recusando desconhecidos |
| D5 | P2 | **"Recebidos por origem" escolhia o mês corrente em UTC** no BFF (a partir das 21:00 do último dia, em São Paulo, mostrava o mês seguinte vazio) | API devolve `currentMonth` no fuso da empresa; o BFF usa esse valor (UTC só como reserva) | `finance.received-by-origin.test.ts` |
| D7 | P2 | **Conciliação só por totais.** Erros que se compensam entre formas de pagamento ou moedas (ex.: Pix registrado como cartão) passavam como MATCHED e liberavam a troca dos KPIs; além disso o BFF descartava qualquer detalhe novo | `reconcile` compara também por origem × forma de pagamento e por moeda; MATCHED exige todas as dimensões; a tela lista as divergências e o botão de troca exige todas conferindo | spec › `byMethod`/`byCurrencyCompare`; `ledger.test.ts`; `FinancialLedgerPage.test.ts` |

## 3. Fluxos validados (PostgreSQL real, serviços reais)

`apps/api/src/finance/financial-audit.postgres.spec.ts` — 8 testes, 3 execuções consecutivas, com `FinanceService`,
`PaymentRefundsService`, `SalesOrdersService`, `PosService`, `PosRefundsService`, `FinancialLedgerService`,
`DashboardService` e `CustomersService` reais; empresa em `America/Sao_Paulo`.

| Fluxo | Verificado |
|---|---|
| O.S. → cobrança → pagamento | 1 `Payment` e 1 entrada LIVE mesmo com 3 pagamentos concorrentes (2 chaves distintas e 1 repetida); outra empresa recebe "não encontrada" |
| Pedido de venda → cobrança → cartão → estorno parcial do provedor → reversão | Eventos duplicados ignorados; entradas `CHARGE_REFUND` e `CHARGE_REFUND_REVERSAL` |
| Venda anônima no PDV com desconto e pagamento misto | R$ 9,98 = R$ 5,00 dinheiro (entregue R$ 10,00) + R$ 4,98 cartão; replays concorrentes não duplicam |
| Devoluções e reembolsos | Reembolso em dinheiro da sessão aberta, restante no cartão (pendente → confirmado); excesso recusado; total reembolsado = pago |
| Estorno de lançamento de caixa e fechamento | Suprimento de R$ 20,00 estornado; fechamento esperado R$ 45,00, diferença 0 |
| Liquidação | Cartão do PDV com taxa R$ 0,15; Pix de cobrança sem taxa; líquido após taxas por origem |
| Conciliação | MATCHED no histórico e no mês; por forma (PDV cartão 4,98/4,98), por moeda (BRL), resumo bruto × recebido × reembolsos × taxas × líquido; empresa estranha vazia |
| Isolamento | Outra empresa não liquida, não reembolsa, não estorna, não lê o cliente nem as entradas |
| Troca dos KPIs | Visão geral, resultado mensal e série idênticos antes e depois da troca para o razão (inclusive com pagamento feito depois da troca) e na volta |
| Fuso e indicadores | §2 D2–D4 |

Perfis e acesso sem autorização continuam cobertos pelas suítes dos lotes anteriores (STAFF 403 na liquidação e na troca,
somente ADMIN troca a fonte, BFF recusa antes de chamar a API) e pela integração real (§6).

## 4. Migração com histórico e rollback seguro

Banco isolado `mig_hist` (descartado ao final):

1. Migrações aplicadas **até a anterior ao razão** (121).
2. Dados do `nexo_dev` copiados (sem as tabelas do razão) + histórico fictício de 24 meses
   ([historico-ficticio.sql](evidencias-auditoria-financeira/historico-ficticio.sql)): 240 cobranças pagas (10% às 02:30Z do dia 1º),
   40 estornos e 10 reversões.
3. Migração `20261213090000_financial_receipts_ledger` aplicada: **311 entradas BACKFILL** (241 pagamentos, 40 estornos,
   10 reversões, 12 pagamentos e 8 reembolsos do PDV), conciliação **MATCHED** no histórico e **nos 25 meses**
   ([conciliacao-mensal.json](evidencias-auditoria-financeira/conciliacao-mensal.json)).
4. Ciclo de rollback ([ciclo-rollback.json](evidencias-auditoria-financeira/ciclo-rollback.json)):

| Passo | Resultado |
|---|---|
| KPIs trocados para o razão | `LEDGER` |
| [rollback-razao.sql](evidencias-auditoria-financeira/rollback-razao.sql) (KPIs para `LEGACY`, remove triggers de gravação e guardas; mantém tabelas) | `LEGACY`, 311 entradas preservadas |
| Pagamento registrado durante o rollback | Sem entrada; conciliação `DIVERGED` (`CHARGE_PAYMENT_WITHOUT_ENTRY:1`) |
| Tentativa de voltar ao razão | **Bloqueada** (conciliação divergente) |
| [reativar-razao.sql](evidencias-auditoria-financeira/reativar-razao.sql) (recria triggers + backfill) | 1 entrada completada, MATCHED |
| Guardas e gravação ativas | Alterar valor do pagamento recusado; novo pagamento gera entrada LIVE |
| Backfill repetido | 0 inseridas (idempotente) |
| KPIs de volta ao razão | `LEDGER` |

Não apagar `FinancialReceiptEntry`, `ReceiptSettlement` nem `FinancialLedgerSetting` em bancos em uso: o rollback é por
fonte dos KPIs (imediato, tela/API) e, se indispensável, pelos scripts acima.

## 5. Riscos remanescentes (P3) — situação após a §30

| ID | Risco | Mitigação atual / próximo passo |
|---|---|---|
| R1 | Janelas **semanais** do painel executivo usam o fuso do servidor (os meses já usam o da empresa) | **Resolvido na §30**: semana de domingo 00:00 no fuso da empresa (`weekStartsIn`, seguro no horário de verão) |
| R2 | KPIs legados somam moedas diferentes | **Resolvido na §30**: só a moeda da empresa é somada; outras moedas aparecem à parte (`otherCurrencies`), sem conversão |
| R3 | Sem conciliação automática com extratos/repasses de adquirentes | **Dependência externa** (§30): liquidação manual com referência do extrato; exige integração, credenciais e decisão do proprietário |
| R4 | Taxas só em recebimentos (estornos não liquidam taxa) | **Dependência externa** (§30): tratar com a integração de adquirente |
| R5 | Painel executivo e total gasto continuam lendo os documentos (não a chave do razão) | **Resolvido na §30**: todos os KPIs de recebimento leem a autoridade escolhida, com leitura paralela da outra fonte (`reconciled`) e sinal de divergência |
| R6 | Monitor comercial mede pedidos, não recebimentos (AUD-21) | **Preservado na §30**: pedido faturado e não pago não altera recebimentos (teste em PostgreSQL real) |

## 6. Validação

| Verificação | Resultado |
|---|---|
| Auditoria em Postgres real | 8/8, 3 execuções |
| API completa (PostgreSQL 55439) | 261 suítes, 2179 testes, 0 falhas |
| Web (Vitest), `pnpm check` | 168 arquivos, 1562 testes; OK |
| Integração real com APIs locais paradas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções |
| Migrações do zero (122) e drift em 4 bancos; lint, typecheck, build; dependências e `src/auth` | OK; sem drift; 12 + 167 testes |
| Conciliação dos bancos locais com as novas dimensões | `nexo_dev` 1/1, `postgres` 40/40 MATCHED |
| Navegador: painel executivo, Financeiro, razão, PDV e centro do cliente; 320–1920 px; claro/escuro | 60 combinações, 0 px de rolagem, sem erros de console; valores conferidos (painel R$ 514,10 = Financeiro; total gasto R$ 485,30 = SQL) — [responsividade](evidencias-auditoria-financeira/responsividade-lote29.json), [valores](evidencias-auditoria-financeira/valores-exibidos-lote29.json) |

## 7. Critérios de prontidão para produção

Obrigatórios antes de habilitar em produção (nenhum é automático; dependem do proprietário):

1. Revisão e merge deste PR; implantação em homologação com cópia anonimizada da base.
2. Backup verificado (restauração testada) imediatamente antes da migração do razão.
3. Após a migração: `nexo_ledger_backfill()` concluído e conciliação **MATCHED** para todas as empresas, no histórico e
   mês a mês, incluindo forma de pagamento e moeda; qualquer divergência bloqueia a troca dos KPIs da empresa.
4. Troca dos KPIs para o razão empresa a empresa, por ADMIN, com instantâneo da conciliação guardado.
5. Comparação dos indicadores (Financeiro, painel executivo, total gasto) antes e depois em amostra de empresas.
6. Scripts de rollback e reativação ensaiados em homologação; responsável e janela definidos.
7. Monitoramento: alerta para conciliação divergente e para erro de gravação no razão (trigger recusando documento).
   **Implementado na §30** (monitor do razão, alertas auditados); checklist completo em
   [2026-12-02-checklist-homologacao-producao-financeiro.md](2026-12-02-checklist-homologacao-producao-financeiro.md).
8. Aprovação visual das telas afetadas pelo proprietário.

Fora do escopo e ainda dependentes de decisão: conciliação automática com adquirentes, NFC-e, TEF e modo offline.

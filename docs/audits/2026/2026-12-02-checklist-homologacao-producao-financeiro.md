---
status: current
owner: nexogestao
last_reviewed: 2026-12-02
scope: "§30–§35 — checklist de homologação e prontidão para produção do financeiro (ADR 0005, razão de recebimentos)"
---

# Checklist de homologação e prontidão para produção — financeiro (§30, 02/12/2026)

Base: [auditoria financeira ponta a ponta (§29)](2026-12-02-auditoria-financeira-e2e.md), [ADR 0005](../../architecture/adr/0005-pos-financial-integration.md)
e a §30 da [matriz de execução](2026-11-30-e0-matriz-execucao.md#30-estabilização-financeira-e-preparação-para-produção-02122026).
Nada aqui é automático: cada passo tem responsável, evidência e critério de bloqueio. **Nenhum passo apaga ou altera
registros financeiros históricos** (`Payment`, `PaymentRefund`, `PosPayment`, `PosRefund`, `FinancialReceiptEntry`,
`ReceiptSettlement`, `FinancialLedgerSetting`, `AuditEvent`).

Legenda: ☐ a fazer · **Bloqueia** = não avançar se falhar.

## 0. O que muda em produção com este lote

| Mudança | Efeito visível | Reversível por |
|---|---|---|
| Autoridade financeira única (R5): painel executivo, total gasto pelo cliente, Financeiro (visão geral, receita por mês, estatísticas) e resultado mensal leem a fonte escolhida em `FinancialLedgerSetting.kpiSource` (documentos ou razão) | Mesmos números enquanto a conciliação estiver MATCHED; cada leitura compara as duas fontes e informa `reconciled` | Troca da fonte para documentos (tela "Razão e conciliação" ou `POST /finance/ledger/kpi-source`), imediata |
| Semana do painel no fuso da empresa (R1): domingo 00:00 local | "Recebido na semana" e a comparação com a semana anterior podem mudar nas bordas (até 3 h para São Paulo) | Reverter o commit (sem dados envolvidos) |
| Moedas (R2): só a moeda da empresa é somada; outras aparecem à parte, sem conversão | Totais deixam de misturar moedas; aviso no painel e no Financeiro quando houver outra moeda | Reverter o commit |
| `paidRevenueInCents` do painel passa a ser **recebido líquido** (pagamentos − estornos + PDV líquido), antes era o valor de cobranças PAID | Pode diferir do número antigo quando houve estorno ou pagamento parcial | Reverter o commit |
| Monitor do razão: `GET /finance/ledger/monitor` (ADMIN/MANAGER), `POST /finance/ledger/monitor/check` (ADMIN), verificação a cada 30 min | Seção "Monitoramento do razão"; `AuditEvent` `LEDGER_MONITOR_ALERT`/`LEDGER_MONITOR_RESOLVED` só na mudança de estado; logs `ledger_monitor`/`ledger_signal` | `DISABLE_LEDGER_MONITOR_SCHEDULE=true` desliga só o agendamento |

Sem migração nova (122 no total).

## 1. Pré-homologação (responsável técnico)

| # | Passo | Evidência esperada | Bloqueia |
|---|---|---|---|
| 1.1 | ☐ PR revisado e aprovado; CI verde (lint, typecheck, build, API, Web, integração) | Link do CI | **Sim** |
| 1.2 | ☐ Ambiente de homologação com **cópia anonimizada** da base (sem dados pessoais reais) e Stripe/e-mail/WhatsApp em modo teste ou desativados | Registro da restauração | **Sim** |
| 1.3 | ☐ Fuso (`Organization.timezone`) e moeda (`Organization.currency`) conferidos para todas as empresas | `SELECT timezone, currency, count(*) FROM "Organization" GROUP BY 1, 2` | **Sim** se houver fuso inválido |
| 1.4 | ☐ Levantar documentos em moeda diferente da empresa | `SELECT o.id, c.currency, count(*) FROM "Charge" c JOIN "Organization" o ON o.id = c."orgId" WHERE upper(c.currency) <> upper(o.currency) GROUP BY 1, 2` | Não (passam a aparecer à parte) |
| 1.5 | ☐ Variáveis: `DISABLE_LEDGER_MONITOR_SCHEDULE` **ausente** (monitor ligado) | Config do ambiente | Não |

## 2. Implantação em homologação

| # | Passo | Evidência esperada | Bloqueia |
|---|---|---|---|
| 2.1 | ☐ Backup verificado **com restauração testada** imediatamente antes | Hash/tamanho do backup e restauração em banco à parte | **Sim** |
| 2.2 | ☐ `prisma migrate deploy` (nenhuma migração nova neste lote; confirma 122 aplicadas) e `prisma:check:drift` | Saída sem drift | **Sim** |
| 2.3 | ☐ Monitor: `GET /finance/ledger/monitor` de uma empresa → `recording.active = true` (8 de 8 gatilhos) | JSON | **Sim** |
| 2.4 | ☐ Conciliação de **todas** as empresas (histórico e mês a mês, incluindo forma de pagamento e moeda) | Relatório por empresa: MATCHED | **Sim** para a troca da empresa divergente |

## 3. Validação funcional em homologação (dados fictícios criados no próprio ambiente)

| # | Cenário | Resultado esperado | Bloqueia |
|---|---|---|---|
| 3.1 | ☐ Pagamento de cobrança (Pix) e venda no PDV (dinheiro + cartão) | Financeiro, painel e razão mostram o mesmo líquido; uma entrada por documento | **Sim** |
| 3.2 | ☐ Estorno de cobrança e reembolso do PDV (dinheiro e cartão confirmado) | Líquido reduzido nas três telas; nenhum valor negativo indevido | **Sim** |
| 3.3 | ☐ Pagamento sábado 23:30 no fuso da empresa | Conta na semana que termina naquele sábado (R1) | **Sim** |
| 3.4 | ☐ Cobrança paga em outra moeda (ex.: USD) numa empresa BRL | Não somada; listada em "outras moedas" no painel, Financeiro e centro do cliente (R2) | **Sim** |
| 3.5 | ☐ Pedido de venda faturado e **não pago** | Monitor comercial muda; recebimentos não mudam (R6) | **Sim** |
| 3.6 | ☐ Comparar painel, Financeiro e total gasto antes e depois de trocar a fonte para o razão (amostra de empresas) | Valores idênticos; `reconciled = true` | **Sim** |
| 3.7 | ☐ Tela "Razão e conciliação": seção de monitoramento, "Verificar agora" (ADMIN), MANAGER sem o botão, STAFF sem acesso | Conforme | Não |
| 3.8 | ☐ Aprovação visual do proprietário (painel, Financeiro, razão, centro do cliente; celular e desktop; claro/escuro) | Registro da aprovação | **Sim** |

## 4. Ensaio de rollback e de alertas (obrigatório em homologação)

| # | Passo | Resultado esperado |
|---|---|---|
| 4.1 | ☐ Trocar a fonte de uma empresa para o razão | `kpiSource = LEDGER`, instantâneo da conciliação guardado |
| 4.2 | ☐ Executar [rollback-razao.sql](evidencias-auditoria-financeira/rollback-razao.sql) | KPIs em `LEGACY`; entradas preservadas (contagem igual) |
| 4.3 | ☐ `POST /finance/ledger/monitor/check` (ou aguardar até 30 min) | `RECORDING_DISABLED`; `AuditEvent LEDGER_MONITOR_ALERT`; log `ledger_monitor ... state=RECORDING_DISABLED` |
| 4.4 | ☐ Registrar um pagamento durante o rollback | Sem entrada no razão; conciliação DIVERGED; troca para o razão **bloqueada** |
| 4.5 | ☐ Executar [reativar-razao.sql](evidencias-auditoria-financeira/reativar-razao.sql) | Gatilhos recriados; backfill completa as entradas faltantes; MATCHED |
| 4.6 | ☐ Nova verificação do monitor | `OK`; `AuditEvent LEDGER_MONITOR_RESOLVED` |
| 4.7 | ☐ Repetir o backfill | 0 inseridas (idempotente) |
| 4.8 | ☐ Rollback de código (reimplantar a versão anterior) | Sem migração a desfazer; dados intactos |

## 5. Produção

| # | Passo | Bloqueia |
|---|---|---|
| 5.1 | ☐ Todos os itens "Bloqueia" das seções 1–4 concluídos e registrados | **Sim** |
| 5.2 | ☐ Janela definida, responsável de plantão e canal de comunicação | **Sim** |
| 5.3 | ☐ Backup verificado com restauração testada imediatamente antes | **Sim** |
| 5.4 | ☐ Implantação; `GET /finance/ledger/monitor` = `OK` para uma amostra de empresas | **Sim** |
| 5.5 | ☐ Fonte dos KPIs continua `LEGACY` na implantação; troca para o razão **empresa a empresa**, por ADMIN, só com conciliação MATCHED | **Sim** |
| 5.6 | ☐ Primeiras 24 h: acompanhar `LEDGER_MONITOR_ALERT`, `ledger_signal kind=RECORDING_REJECTED`/`IMMUTABLE_VIOLATION`/`PARALLEL_DIVERGENCE` | — |

## 6. Monitoramento e resposta

| Sinal | Onde | Ação |
|---|---|---|
| `RECORDING_DISABLED` | Monitor, `AuditEvent LEDGER_MONITOR_ALERT`, log de erro | Se a fonte for o razão: voltar para documentos; investigar; reativar com o script; conciliar |
| `DIVERGED` | Monitor (lista as diferenças), alerta auditado | Se a fonte for o razão e a diferença não for explicada: voltar para documentos; nunca editar entradas |
| `RECORDING_REJECTED` | Contador do monitor (por instância da API), log de erro | O documento não foi gravado (transação desfeita); verificar a operação recusada |
| `IMMUTABLE_VIOLATION` | Contador, log de erro | Alguém tentou alterar um registro financeiro imutável; investigar a origem |
| `PARALLEL_DIVERGENCE` | Contador, aviso no painel/Financeiro (`reconciled = false`), log de aviso (1/min por empresa) | Abrir "Razão e conciliação" e verificar |

Os contadores de sinais são por instância da API desde o último início (memória); o estado durável está na conciliação
e nos `AuditEvent` do monitor. A fonte dos KPIs **nunca** é trocada automaticamente.

## 7. Dependências externas (fora deste lote)

| ID | Dependência | Situação |
|---|---|---|
| R3 | Conciliação automática com extratos e repasses de adquirentes | Liquidação manual com referência do extrato; exige integração externa, credenciais e decisão do proprietário |
| R4 | Taxas de estorno/chargeback cobradas pelo adquirente | Só taxas de recebimentos são registradas; tratar com a integração de adquirente |

Também dependem do proprietário: NFC-e, TEF, modo offline e tratamento contábil das taxas no resultado mensal.

## 8. Rollback e preservação do histórico — resumo

1. **Imediato (sem implantação):** fonte dos KPIs de volta para documentos (tela ou API) — todas as telas passam a ler os
   documentos; o razão continua sendo gravado e conciliado.
2. **Gravação do razão:** `rollback-razao.sql` remove só os gatilhos de gravação e as guardas dos documentos; tabelas e
   entradas ficam como histórico somente leitura. `reativar-razao.sql` recria os gatilhos e completa as entradas.
3. **Código:** reimplantar a versão anterior; este lote não tem migração.
4. **Nunca:** apagar ou alterar `FinancialReceiptEntry`, `ReceiptSettlement`, `FinancialLedgerSetting` ou `AuditEvent`.

## 9. §31 — relatórios financeiros e consolidação operacional (adendo)

Migração nova: `20261214090000_financial_alert_settings` (tabela `FinancialAlertSetting`, CHECK 1–365; **123** no total).
Ela só cria a tabela de limites de alerta; nenhum registro financeiro é alterado. Rollback de código: reimplantar a versão
anterior; a tabela pode ficar (sem uso) ou ser removida com `DROP TABLE "FinancialAlertSetting"` (só guarda limites).

| # | Passo em homologação (dados fictícios criados no próprio ambiente) | Resultado esperado | Bloqueia |
|---|---|---|---|
| 9.1 | ☐ `prisma migrate deploy` confirma 123 aplicadas; `prisma:check:drift` | Sem drift | **Sim** |
| 9.2 | ☐ "Arquivos para o contador" → baixar razão e liquidações de um mês | Nome `razao-recebimentos-AAAA-MM.csv`/`liquidacoes-…`; abre no Excel/LibreOffice com acentos; soma de "Valor em centavos" = líquido recebido do resumo; reembolsos negativos; datas no fuso da empresa | **Sim** |
| 9.3 | ☐ Referência de liquidação iniciada por `=`/`+`/`@`/`-` | Aparece com `'` na planilha, sem executar fórmula | **Sim** |
| 9.4 | ☐ Exportação de período > 366 dias ou > 50.000 linhas | Recusada (400) com mensagem; nada lido | Não |
| 9.5 | ☐ Alertas: recebimento de cartão/Pix sem liquidação além do limite e reembolso Pix pendente | Aparecem com valor por moeda; ADMIN altera limites (1–365) e a mudança fica em `AuditEvent FINANCIAL_ALERT_SETTINGS_CHANGED`; MANAGER só vê | **Sim** |
| 9.6 | ☐ PDV → "Relatório de caixa por operador": sessão com suprimento estornado, sangria, reembolso em dinheiro e fechamento com diferença | Valores iguais ao relatório da sessão; diferença = contado − esperado; filtro por operador; "Pagamentos do PDV conferem com o razão"; CSV `caixa-…csv` | **Sim** |
| 9.7 | ☐ STAFF/VIEWER sem acesso a exportações, alertas e relatório de caixa (tela e API 403) | Conforme | **Sim** |
| 9.8 | ☐ `AuditEvent` `FINANCIAL_LEDGER_EXPORTED`/`CASH_REPORT_EXPORTED` para cada download | Um por exportação, com escopo e número de linhas | Não |
| 9.9 | ☐ Painel executivo: compromisso às 22:00 locais (São Paulo) aparece nos alertas "hoje" | Usa o dia do fuso da empresa | Não |
| 9.10 | ☐ Contagem de `FinancialReceiptEntry`/`ReceiptSettlement` antes e depois das exportações; conciliação | Iguais; MATCHED | **Sim** |

Ensaio sintético já executado localmente (banco isolado, 30.000 pagamentos e 60 sessões fictícias):
[script](evidencias-auditoria-financeira/homologacao-sintetica-lote31.js) e [resultado](evidencias-auditoria-financeira/homologacao-sintetica-lote31.json).
Para repetir em homologação: banco **à parte e descartável** (nunca a cópia de produção), `pnpm exec nest build` em
`apps/api` e `node docs/audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote31.js <url-do-banco-isolado>`.

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 10. §32 — automação financeira e consolidação dos diagnósticos (adendo)

Migração nova: `20261216090000_financial_report_schedule` (**124** no total): tabelas `FinancialReportSchedule`,
`FinancialReportRecipient`, `FinancialReportRun` e `FinancialReportDelivery`, CHECKs e gatilhos de mesma empresa. Nenhum
registro financeiro é alterado. A agenda nasce **desligada** em todas as empresas; nada é enviado até um ADMIN ativá-la.

Controles operacionais:

- `DISABLE_FINANCIAL_REPORT_SCHEDULE=true` desliga o agendador (nada é enfileirado); eventos já na Outbox continuam sendo
  entregues pelo consumidor interno. Em `NODE_ENV=test` o agendador não roda.
- **E-mail desligado:** só existe a implementação `DisabledFinancialReportMailer`; ligar e-mail exige provedor aprovado,
  nova implementação e revisão de privacidade (fora deste lote).
- Rollback de código: reimplantar a versão anterior. Eventos `FINANCIAL_REPORT_DUE`/`FINANCIAL_LEDGER_MONITOR_CHANGED`
  pendentes na Outbox ficariam sem consumidor interno — antes do rollback, desligar as agendas (ou usar a variável acima) e
  esperar a fila esvaziar; nunca deixar a versão anterior entregá-los a webhooks (marcar como `FAILED` se necessário).
- Rollback de banco (só se exigido): `DROP TABLE "FinancialReportDelivery", "FinancialReportRun", "FinancialReportRecipient",
  "FinancialReportSchedule"; DROP FUNCTION nexo_financial_report_recipient_same_org(), nexo_financial_report_delivery_same_org();`
  — perde só a agenda e o histórico de envios; notificações já entregues e `AuditEvent` permanecem.

| # | Passo em homologação (dados fictícios criados no próprio ambiente) | Resultado esperado | Bloqueia |
|---|---|---|---|
| 10.1 | ☐ `prisma migrate deploy` confirma 124 aplicadas; `prisma:check:drift` | Sem drift | **Sim** |
| 10.2 | ☐ "Razão e conciliação" → "Relatório financeiro automático": ADMIN ativa semanal (segunda, 08:00), escolhe ADMIN e MANAGER "No app" | Salvo; `AuditEvent FINANCIAL_REPORT_SCHEDULE_CHANGED` com antes/depois; nenhum envio de período passado | **Sim** |
| 10.3 | ☐ MANAGER e STAFF/VIEWER | MANAGER vê sem editar; STAFF/VIEWER 403 na tela e na API | **Sim** |
| 10.4 | ☐ "Ver prévia" e conferência com o resumo do razão do mesmo período | Líquido igual; moedas separadas; nenhum nome/e-mail de cliente | **Sim** |
| 10.5 | ☐ Após o horário (até 10 min): sino de notificações dos destinatários | Uma notificação por pessoa e período, link para `/financial-ledger`; "Últimos envios" mostra a execução; reiniciar a API não duplica | **Sim** |
| 10.6 | ☐ Marcar "E-mail" para um destinatário | Entrega registrada como `EMAIL_DISABLED`; nenhum e-mail sai | **Sim** |
| 10.7 | ☐ "Alertas imediatos do razão" + forçar divergência fictícia (checklist §4) | Notificação crítica para quem optou e outra ao normalizar; quem não optou não recebe | Não |
| 10.8 | ☐ `/internal/operational-diagnostics` e sinais | Achados de área FINANCE (`authority: RECEIPTS_LEDGER`) iguais aos alertas do razão; próxima ação aponta `/financial-ledger` ou `/pos` | Não |
| 10.9 | ☐ Saúde da Outbox (ECOM-21) | Eventos internos `PROCESSED`; nenhum `FINANCIAL_REPORT_DUE` entregue a webhook | **Sim** |
| 10.10 | ☐ Contagem de `FinancialReceiptEntry`/`ReceiptSettlement` antes e depois; conciliação | Iguais; MATCHED | **Sim** |

Decisão contábil pendente: [ADR 0006](../../architecture/adr/0006-fees-in-monthly-financial-result.md) (taxas no resultado mensal) — nada muda até a aprovação.

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 11. §33 — taxas anuladas no resumo do razão e permissões dos sinais operacionais (adendo)

Sem migração (**124** no total). Nenhum registro financeiro é alterado; a autoridade financeira e o resultado mensal
(sem dedução de taxas, AUD-22 pendente na [ADR 0006](../../architecture/adr/0006-fees-in-monthly-financial-result.md)) não mudam.

O que muda:

- **Resumo do razão** (`GET /finance/ledger/summary`): taxas do mês = taxas das liquidações com data no mês − taxas das
  liquidações **anuladas no mês** (lançamento inverso). Anular depois não muda mais um mês passado. Campos aditivos:
  `settlementFeesCents`, `voidedFeesCents`, `voidedSettlementsCount`, `feesBasis`; `feesCents` e `settledNetCents` podem ser
  negativos num mês só com anulações. Sem mês (todos os períodos) = liquidações ativas, como antes.
- **Arquivo de liquidações** (CSV do contador): mesmas linhas e colunas de antes, mais duas colunas no fim ("Efeito na taxa
  do período", "Efeito no líquido liquidado do período", com sinal) e uma linha "Anulação de liquidação de outro período"
  para cada anulação feita no período de uma liquidação de outro período. Soma da coluna de efeito = taxas do resumo.
- **`/internal/operational-signals`** e `/next-best-action`: papéis explícitos ADMIN, MANAGER, STAFF, VIEWER (mesmo
  conjunto efetivo de antes; CONTRACTOR continua sem acesso). **Sinais financeiros** (cobranças vencidas com valores,
  razão, liquidações, reembolsos do PDV) **só para ADMIN/MANAGER**, como as telas de Financeiro e Razão. A empresa vem
  sempre da sessão; usuário inativo ou de outra empresa → 403.

Rollback: reimplantar a versão anterior (não há migração). Ao voltar, o resumo volta a somar só liquidações ativas (o
defeito de meses passados volta) e STAFF/VIEWER voltam a ver sinais financeiros.

### Critérios de aceite (homologação)

| Critério | Medida | Bloqueia |
|---|---|---|
| C1 Meses passados estáveis | Taxas e líquido liquidado de um mês anterior idênticos antes e depois de anular, hoje, uma liquidação daquele mês | **Sim** |
| C2 Lançamento inverso exato | Mês atual: Δ taxas = taxas de novas liquidações − taxas anuladas no mês | **Sim** |
| C3 Contador reproduz o razão | Para cada mês, soma da coluna "Efeito na taxa do período" do CSV = "Taxas líquidas do mês" | **Sim** |
| C4 Totais gerais preservados | Resumo sem mês = soma das liquidações ativas (consulta direta) | **Sim** |
| C5 Resultado mensal inalterado | `GET /expenses/monthly-result` igual antes e depois (sem taxas) | **Sim** |
| C6 Sinais por papel | ADMIN/MANAGER veem sinais financeiros; STAFF/VIEWER não veem nenhum (nem valores, nem rota financeira na próxima ação); CONTRACTOR/inativo/outra empresa 403 | **Sim** |
| C7 Registros preservados | Contagem de `FinancialReceiptEntry`/`ReceiptSettlement` igual; conciliação MATCHED; `AuditEvent` de cada anulação | **Sim** |
| C8 Desempenho | Resumo do mês < 200 ms e CSV de liquidações < 5 s no volume da homologação | Não |

### Roteiro (dados fictícios criados no próprio ambiente)

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 11.1 | ☐ Implantar a versão; `prisma migrate status` = 124, sem drift | Sem migração nova | — |
| 11.2 | ☐ Recebimento de cartão fictício com data no mês anterior; liquidar com taxa R$ 2,50 e data no mês anterior; anotar o resumo do mês anterior e baixar o CSV de liquidações dele | Taxas R$ 2,50; coluna de efeito 2.5 | C3 |
| 11.3 | ☐ Hoje, anular essa liquidação (motivo) | Mês anterior: resumo **igual** ao anotado; CSV ainda soma 2.5 (situação "Anulada") | C1, C3 |
| 11.4 | ☐ Resumo do mês atual | "Taxas das liquidações do mês", "Taxas de liquidações anuladas no mês + R$ 2,50", "Taxas líquidas do mês" (pode ser +R$ 2,50 sem outras liquidações) | C2 |
| 11.5 | ☐ Liquidar de novo hoje com taxa R$ 3,00; CSV do mês atual | Taxas líquidas do mês = 3,00 − 2,50 (+ demais); CSV tem a linha "Anulação de liquidação de outro período" (−2.5) e a nova (3) | C2, C3 |
| 11.6 | ☐ Resumo sem mês × `SELECT SUM("feeCents") FROM "ReceiptSettlement" WHERE "orgId"=… AND status='ACTIVE'` | Iguais | C4 |
| 11.7 | ☐ Resultado mensal do mês anterior e do atual, antes (11.2) e depois (11.5) | Iguais; nenhum campo de taxa | C5 |
| 11.8 | ☐ Painel com ADMIN, MANAGER, STAFF e VIEWER (cobrança vencida e recebimento sem liquidação existentes) | ADMIN/MANAGER: sinais "Cobrança vencida"/"liquidações atrasadas"; STAFF/VIEWER: só sinais operacionais, próxima ação sem rota financeira | C6 |
| 11.9 | ☐ API direta: CONTRACTOR, usuário desativado e sessão com `orgId` de outra empresa em `/internal/operational-signals`; `?orgId=` de outra empresa | 403; o parâmetro é ignorado | C6 |
| 11.10 | ☐ Contagens, conciliação e auditoria antes/depois | Iguais; MATCHED; `RECEIPT_SETTLEMENT_VOIDED` e `RECEIPT_SETTLED` registrados | C7 |
| 11.11 | ☐ Ensaio sintético em banco **isolado e descartável**: `node docs/audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote33.js <url>` após `pnpm exec nest build` | `"ok": true` | C1–C4, C7, C8 |

Ensaio sintético já executado localmente: [script](evidencias-auditoria-financeira/homologacao-sintetica-lote33.js) e
[resultado](evidencias-auditoria-financeira/homologacao-sintetica-lote33.json).

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 12. §34 — ADR 0006 opção B no resultado mensal e permissões do painel e da governança (adendo)

Sem migração (**124** no total). Nenhum registro financeiro é alterado; a autoridade financeira, o painel executivo e o
Financeiro não mudam de números. **Substitui o critério C5 e o passo 11.7 da seção 11**: o resultado mensal agora traz
taxas (decisão do proprietário, [ADR 0006](../../architecture/adr/0006-fees-in-monthly-financial-result.md) opção B).

O que muda:

- **Resultado mensal** (`GET /expenses/monthly-result`, só ADMIN ativo): campos aditivos `feesMonth` (liquidadas no mês −
  anuladas no mês), `feesBreakdown`, `feesByOrigin` (cobranças/PDV), `feesOtherCurrencies` (à parte), `feesBasis` e
  `netMonthlyResultAfterFees` = `netMonthlyResult` − `feesMonth`. `netMonthlyResult` e os demais campos **inalterados**.
  Mesmo cálculo do resumo do razão (função única).
- **Tela do razão** (ADMIN): seção "Resultado do mês" com **resultado depois de taxas** em destaque e o antes de taxas ao lado.
- **Painel** (`/dashboard/metrics`, `/alerts`, `/history`): STAFF/VIEWER recebem os valores financeiros como `null`
  (`financialDataRestricted: true`); ADMIN/MANAGER inalterados. Relatórios ADMIN exigem usuário ativo.
- **Governança**: leitura ADMIN/MANAGER/VIEWER (estado operacional também STAFF) com usuário ativo da empresa;
  ações de cobrança só ADMIN/MANAGER.
- **Papéis**: `OPERADOR`/`FINANCEIRO` deixam de existir como papéis exigidos; tokens com esses nomes recebem 403.

Rollback: reimplantar a versão anterior (não há migração). O resultado volta a não ter taxas (os campos somem) e
STAFF/VIEWER voltam a receber valores financeiros do painel pela API.

### Critérios de aceite (homologação)

| Critério | Medida | Bloqueia |
|---|---|---|
| D1 Resultado coerente | Para cada mês: `netMonthlyResultAfterFees` = `netMonthlyResult` − `feesMonth` e `feesMonth` = soma de `feesCents` do resumo do razão na moeda da empresa | **Sim** |
| D2 Antes de taxas preservado | `netMonthlyResult` e demais campos iguais aos da versão anterior para os mesmos dados | **Sim** |
| D3 Meses passados estáveis | Resultado (antes e depois de taxas) de um mês anterior idêntico antes e depois de anular hoje uma liquidação daquele mês | **Sim** |
| D4 Lançamento inverso | No mês atual, Δ `feesMonth` = novas taxas − taxas anuladas; taxa negativa exibida como "+" e explicada | **Sim** |
| D5 Moedas | Taxas em outra moeda só em `feesOtherCurrencies`, fora do resultado | **Sim** |
| D6 Permissões | Resultado mensal: só ADMIN ativo da empresa. Painel: STAFF/VIEWER sem valores (API e tela). Governança: CONTRACTOR/inativo 403; STAFF não dispara ação de cobrança. `OPERADOR`/`FINANCEIRO` 403 | **Sim** |
| D7 Isolamento | Outra empresa não vê taxas nem resultado; empresa sempre da sessão | **Sim** |
| D8 Registros e conciliação | Contagens iguais; MATCHED | **Sim** |
| D9 Desempenho | Resultado mensal < 200 ms no volume da homologação | Não |

### Roteiro (dados fictícios criados no próprio ambiente)

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 12.1 | ☐ Antes de implantar: anotar `GET /expenses/monthly-result` de 3 meses | Referência de D2 | — |
| 12.2 | ☐ Implantar; `prisma migrate status` = 124, sem drift; repetir 12.1 | Campos anteriores **iguais**; campos novos presentes | D2 |
| 12.3 | ☐ Para os 3 meses, comparar `feesMonth` com o resumo do razão do mês e conferir a subtração | Iguais; depois = antes − taxas | D1 |
| 12.4 | ☐ Repetir 11.2–11.5 (liquidar no mês anterior, anular hoje, liquidar de novo) e consultar o resultado dos dois meses | Mês anterior igual; atual com −2,50 + 3,00; tela mostra liquidadas, anuladas e líquidas | D3, D4 |
| 12.5 | ☐ Recebimento fictício em outra moeda liquidado com taxa | Taxa aparece em "outras moedas", resultado não muda | D5 |
| 12.6 | ☐ Painel com ADMIN, MANAGER, STAFF e VIEWER; API direta de `/dashboard/metrics` e `/alerts` com STAFF | ADMIN/MANAGER com valores; STAFF/VIEWER sem R$ na tela e `null` na API | D6 |
| 12.7 | ☐ API direta: resultado mensal com MANAGER/STAFF/VIEWER/inativo; governança com CONTRACTOR/inativo; ação de cobrança da governança com STAFF | 403 | D6 |
| 12.8 | ☐ Resultado mensal com sessão de outra empresa | Só dados da própria empresa | D7 |
| 12.9 | ☐ Contagens e conciliação antes/depois | Iguais; MATCHED | D8 |
| 12.10 | ☐ Ensaio sintético em banco **isolado e descartável**: `node docs/audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote34.js <url>` após `pnpm exec nest build` | `"ok": true` | D1–D5, D7–D9 |

Ensaio sintético já executado localmente: [script](evidencias-auditoria-financeira/homologacao-sintetica-lote34.js) e
[resultado](evidencias-auditoria-financeira/homologacao-sintetica-lote34.json); verificação no navegador:
[resultado](evidencias-auditoria-financeira/verificacao-navegador-lote34.json).

Fora do escopo (decisão do proprietário): estornos/chargebacks de adquirente e fechamento contábil formal.
Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 13. §35 — procedimento consolidado de homologação, histórico das despesas e permissões (adendo)

Uma migração **aditiva** (`20261218090000_expense_recurring_ended_at`, **125** no total): coluna `Expense.endedAt`, sem
preenchimento. Nenhum registro financeiro é alterado. Propostas pendentes: [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md)
(chargeback e fechamento mensal) — **nada disso entra nesta homologação**.

O que muda:

- **Despesa recorrente encerrada** (excluir/arquivar, ou desativar): grava `endedAt` uma vez; a despesa continua em todos
  os meses até o do encerramento (antes sumia de **todos** os meses). Reativar uma recorrente encerrada → 409 (cadastrar uma
  nova). Recorrentes arquivadas **antes** desta versão (inativas, sem `endedAt`) seguem fora de todos os meses (G5, decisão).
- **Despesas em outra moeda** (classificadas na saúde financeira) ficam fora do resultado mensal e do resumo de despesas,
  em `expensesOtherCurrencies`/`otherCurrencies` (R2, §30). Despesas sem moeda = moeda da empresa (como antes). Na
  comparação dos bancos locais esta foi a **única** diferença de números em relação à `main`
  ([evidência](evidencias-auditoria-financeira/comparacao-historica-main-x-lote35.json)).
- **Saúde financeira** usa a mesma regra de recorrência.
- **Relatórios executivos** (`/reports/executive`, `/reports/executive-report`, `/reports/metrics`): mesma leitura da
  governança (ADMIN/MANAGER/VIEWER, usuário ativo); CONTRACTOR → 403. Sem consumidor no web.
- **Ferramenta de homologação** `apps/api/scripts/financial-month-snapshot.js` (somente leitura): fotografa e compara os meses.

Rollback: reimplantar a versão anterior; a coluna `endedAt` pode ficar (ignorada pela versão anterior, que volta a tirar
recorrentes arquivadas de todos os meses e a somar despesas em outra moeda).

### Procedimento consolidado (seções 11, 12 e 13 numa execução)

Pré-requisitos: aprovação explícita de implantação em homologação; banco de homologação com cópia **anonimizada** ou dados
fictícios; `DATABASE_URL` da homologação; nenhum e-mail, API paga ou transação real.

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 13.1 | ☐ **Antes** de implantar (versão atual), para 2–3 empresas de teste: `node apps/api/scripts/financial-month-snapshot.js snapshot <orgId> <AAAA-MM 12 meses atrás> <AAAA-MM atual> antes-<org>.json` (com o build da versão atual) | Arquivo gerado; `reconciliation: MATCHED` | — |
| 13.2 | ☐ Consultas de impacto: `SELECT "orgId", count(*) FROM "Expense" WHERE recurrence='MONTHLY' AND NOT "isActive" GROUP BY 1` (G5) e `SELECT e."orgId", e.currency, count(*), sum(e."amountCents") FROM "Expense" e JOIN "Organization" o ON o.id=e."orgId" WHERE e.currency IS NOT NULL AND e.currency <> o.currency GROUP BY 1,2` (R2) | Lista das empresas cujo resultado pode mudar e por quê | E1 |
| 13.3 | ☐ Implantar; `prisma migrate status` = 125, sem drift | Só a migração aditiva | — |
| 13.4 | ☐ `compare antes-<org>.json --allow <mês atual>` para cada empresa | `ok: true`, **ou** diferenças só nas empresas/meses listados em 13.2 (despesa em outra moeda) | E1 |
| 13.5 | ☐ Roteiros das seções 11 (11.2–11.10) e 12 (12.3–12.9) | Critérios C1–C4, C6–C8 e D1–D9 | C*, D* |
| 13.6 | ☐ Recorrente fictícia iniciada 3 meses atrás; anotar o resultado dos 3 meses; arquivar hoje | Os 3 meses e o atual **iguais**; mês seguinte sem a despesa; reativar → 409 | E2 |
| 13.7 | ☐ Despesa fictícia em USD num mês passado (classificar na saúde financeira) | Resultado em BRL igual; aviso "Despesas em outras moedas" na tela do razão | E3 |
| 13.8 | ☐ API direta com CONTRACTOR em `/reports/executive`, `/reports/metrics`, `/governance/summary`; com STAFF/VIEWER em `/expenses/monthly-result` | 403 | E4 |
| 13.9 | ☐ Nova fotografia (`snapshot`) e `compare` contra a de 13.4 depois dos roteiros, com `--allow <mês atual>` | Meses encerrados iguais (os roteiros só lançam no mês atual, exceto os passos que criam dados com data passada, que devem aparecer explicitamente) | E1 |
| 13.10 | ☐ Ensaios sintéticos em banco **isolado e descartável**: lotes 33, 34 e 35 (`homologacao-sintetica-lote3X.js <url>`) | `"ok": true` nos três | E5 |

### Critérios de aceite (§35)

| Critério | Medida | Bloqueia |
|---|---|---|
| E1 Histórico preservado | Fotografias antes/depois da implantação iguais, exceto diferenças explicadas por 13.2 | **Sim** |
| E2 Encerramento sem apagar o passado | Passo 13.6 | **Sim** |
| E3 Moedas | Despesa em outra moeda nunca somada ao resultado | **Sim** |
| E4 Permissões | Inventário de permissões (`permissions-inventory.spec.ts`) verde no build implantado; 13.8 com 403 | **Sim** |
| E5 Ensaios | Lotes 33–35 `ok: true` | **Sim** |

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 14. §36 — lacunas G1–G6 da ADR 0007: correções seguras (adendo)

Uma migração **aditiva** (`20261219090000_payment_disputes`, **126** no total): tabela `PaymentDispute`, vazia. Nenhum
registro financeiro existente é alterado e **nenhum número de resultado muda** (fotografias `main` × branch idênticas nos
bancos locais). A [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md) continua **proposta**: lançar
a perda de chargeback, fechamento de mês, unificação da saúde financeira, regra do estorno integral, preenchimento das
recorrentes antigas e valores do cliente (G7) **não entram nesta homologação**.

O que muda:

- **Contestações (G1)**: o webhook do Stripe passa a tratar `charge.dispute.*`, gravando a contestação, a auditoria e um
  evento na linha do tempo; o razão mostra "Contestações (chargebacks) abertas". Resultado, razão, conciliação e CSV
  **não** mudam.
- **Lançamentos retroativos (G2)**: editar, arquivar ou excluir despesa grava antes/depois na auditoria; a tela do razão
  ganha "Lançamentos que alteram meses anteriores" (`GET /finance/ledger/retroactive-changes?month=`), somente leitura.
- **Saúde financeira (G3)**: mostra ao lado o resultado oficial do mês e cada diferença com a causa.
- **Liquidação atrasada (G4)**: cada item mostra o valor estornado e "estornado integralmente"; a contagem não muda.
- **Recorrentes antigas (G5)**: o resultado mensal avisa quantas estão fora de todos os meses; script somente leitura
  `apps/api/scripts/legacy-recurring-expenses.js` simula o preenchimento.
- **Linha do tempo (G6)**: STAFF, VIEWER e CONTRACTOR veem os eventos sem valores (`financialDataRestricted`).

Rollback: reimplantar a versão anterior. A tabela `PaymentDispute` pode ficar (ignorada pela versão anterior; as
contestações gravadas são preservadas). Os eventos de auditoria novos ficam no histórico.

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 14.1 | ☐ **Antes** de implantar: `node ../../docs/audits/2026/evidencias-auditoria-financeira/fotografias-antes-depois-lote36.js snapshot antes.json <url>` (a partir de `apps/api`, build atual) | Arquivo gerado; conciliação MATCHED | — |
| 14.2 | ☐ Implantar; `prisma migrate status` = 126, sem drift | Só a migração aditiva | — |
| 14.3 | ☐ `snapshot depois.json <url>` e `compare antes.json depois.json` | `ok: true`, 0 diferenças | F1 |
| 14.4 | ☐ **Só após aprovação**: no Stripe em **modo teste**, assinar `charge.dispute.created/updated/closed/funds_withdrawn/funds_reinstated`; disputar um pagamento de teste (cartão de teste de contestação) | Uma contestação aberta no razão; repetir o evento não duplica; ao encerrar, sai da lista e não reabre; resultado do mês e conciliação iguais | F2 |
| 14.5 | ☐ Editar e excluir despesa fictícia de mês passado; lançar pagamento manual com data passada | Itens no relatório de lançamentos retroativos do mês atual, com o mês afetado; auditoria com antes/depois | F3 |
| 14.6 | ☐ Trocar o fuso da empresa de teste e voltar | Relatório lista a troca ("todos os meses") | F3 |
| 14.7 | ☐ Abrir a saúde financeira de um mês com PDV e estorno | "Resultado oficial do mês" igual ao resultado mensal; diferenças com causa | F4 |
| 14.8 | ☐ Pagamento fictício com estorno integral e sem liquidação | Alerta mostra "estornado integralmente"; contagem igual à da versão anterior | F4 |
| 14.9 | ☐ `DATABASE_URL=<url> node scripts/legacy-recurring-expenses.js` (a partir de `apps/api`) | Relatório por empresa; anexar à decisão 5 da ADR 0007; nada gravado | F5 |
| 14.10 | ☐ Linha do tempo pela API com STAFF/VIEWER e com ADMIN | Sem `amountCents` e com `financialDataRestricted` para STAFF/VIEWER; ADMIN com valores | F6 |
| 14.11 | ☐ Ensaios sintéticos em banco descartável: lotes 33–35 | `ok: true` | F1 |

### Critérios de aceite (§36)

| Critério | Medida | Bloqueia |
|---|---|---|
| F1 Histórico preservado | 14.3 sem diferenças; 14.11 | **Sim** |
| F2 Contestação sem efeito contábil | 14.4: resultado e conciliação iguais; sem duplicação | **Sim** |
| F3 Retroativos visíveis | 14.5 e 14.6 | Não (relatório informativo) |
| F4 Saúde e alertas | 14.7 e 14.8 | Não |
| F5 Recorrentes antigas medidas | 14.9 | Não |
| F6 Permissões | 14.10; inventário (402 rotas) verde | **Sim** |

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 15. §37 — exposição financeira entre papéis, preparação da ADR 0007 e Sentry (adendo)

**Nenhuma migração nova** (126 no total). Nenhum número de resultado muda (fotografias `main` × branch idênticas). As
regras da [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md) **não** entram nesta homologação: só
existem como simulações somente leitura (`ADR0007_RULES_ACTIVE = false`).

O que muda:

- **Cliente (G7)**: para STAFF, VIEWER e CONTRACTOR o workspace do cliente vem sem cobranças, total gasto e valores da linha
  do tempo (`financialDataRestricted`); a tela mostra "Financeiro indisponível". ADMIN/MANAGER inalterados.
- **Resumo operacional e risco do cliente, ordens de serviço**: valores em atraso e valor da cobrança redigidos fora de
  ADMIN/MANAGER; `/risk/customers/:id` deixa de aceitar CONTRACTOR e responde 404 para cliente de outra empresa (antes 500).
- **BFF**: procedimentos de Financeiro, despesas, lançamentos e razão recusam papéis fora de ADMIN/MANAGER antes de chamar a API.
- **Sentry**: eventos sem credenciais, corpo, dados pessoais, valores e e-mail.

Rollback: reimplantar a versão anterior (sem migração e sem dados novos).

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 15.1 | ☐ Antes de implantar: `fotografias-antes-depois-lote36.js snapshot antes.json <url>` (a partir de `apps/api`, build atual) | Arquivo gerado; conciliação MATCHED | — |
| 15.2 | ☐ Implantar; `prisma migrate status` = 126, sem drift | Nenhuma migração nova | — |
| 15.3 | ☐ `snapshot depois.json <url>` e `compare antes.json depois.json` | `ok: true`, 0 diferenças | H1 |
| 15.4 | ☐ Abrir a aba de um cliente com cobranças como STAFF e como VIEWER; repetir pela API (`/customers/:id/workspace`, `/customers/operational-summary`, `/risk/customers/:id`, `/service-orders`) | Sem valores (`*Cents` nulos), `financialDataRestricted: true`; tela "Financeiro indisponível" | H2 |
| 15.5 | ☐ Mesmo cliente como ADMIN e MANAGER | Valores iguais aos da versão anterior | H2 |
| 15.6 | ☐ Usuário CONTRACTOR: `/risk/customers/:id`; qualquer usuário: cliente de outra empresa | 403; 404 | H2 |
| 15.7 | ☐ STAFF chama uma tela do Financeiro pelo app | Acesso negado sem chamada à API financeira | H2 |
| 15.8 | ☐ Provocar um erro fictício com Sentry de homologação ligado | Evento sem `Authorization`, cookies, corpo, e-mail e valores; rota, status e request id presentes | H3 |
| 15.9 | ☐ `node ../../docs/audits/2026/evidencias-auditoria-financeira/impacto-adr0007-lote37.js 2025-12 2026-12 <url>` (a partir de `apps/api`) | Relatório de impacto por decisão; anexar às decisões 1–5 da ADR 0007; nada gravado | H4 |
| 15.10 | ☐ `DATABASE_URL=<url> node scripts/legacy-recurring-expenses.js` | Relatório com `fingerprint`; o modo `apply` **não** é executado sem aprovação | H4 |
| 15.11 | ☐ Ensaios sintéticos 33–35 em banco descartável | `ok: true` | H1 |

### Critérios de aceite (§37)

| Critério | Medida | Bloqueia |
|---|---|---|
| H1 Histórico preservado | 15.3 sem diferenças; 15.11 | **Sim** |
| H2 Permissões | 15.4–15.7; inventário (402 rotas) verde | **Sim** |
| H3 Monitoramento minimizado | 15.8 | **Sim** |
| H4 Impacto da ADR 0007 medido | 15.9 e 15.10 | Não (insumo das decisões) |

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.

## 16. §38 — permissões de escrita, demonstração e privacidade de logs (adendo)

**Nenhuma migração nova** (126 no total). Nenhum número de resultado muda (fotografias `main` × branch idênticas em 611
meses por empresa). A matriz de acesso P1–P6 e as decisões da ADR 0007 **não** entram nesta homologação: existem só como
contratos testados e desligados. O checklist do primeiro cliente pagante está em
[2026-12-02-checklist-lancamento-primeiro-cliente.md](2026-12-02-checklist-lancamento-primeiro-cliente.md).

O que muda:

- **`POST /exceptions`**: só ADMIN pode criar férias, licença ou pausa por essa rota, como na rota canônica de pessoas.
- **Demonstração do onboarding**: recusada (409) em empresa que já tenha cobrança, pagamento, lançamento no razão ou despesa,
  e gerada no máximo uma vez por empresa.
- **Logs**: sem provedor de e-mail, o aviso identifica o usuário pelo id, nunca pelo endereço.

Rollback: reimplantar a versão anterior. Os registros `IdempotencyRecord` com escopo `DEMO_BOOTSTRAP` ficam, sem efeito na
versão anterior.

| # | Passo | Resultado esperado | Critério |
|---|---|---|---|
| 16.1 | ☐ Fotografia antes/depois (como 15.1–15.3) | `ok: true`, 0 diferenças | S1 |
| 16.2 | ☐ `POST /exceptions` com VIEWER, CONTRACTOR, STAFF e MANAGER; depois com ADMIN | 403 para os quatro; ADMIN cria | S2 |
| 16.3 | ☐ Gerar a demonstração numa empresa nova; repetir; tentar numa empresa com uma cobrança | 1ª gera; 2ª: 409 "já foi gerada"; com movimento: 409 "sem movimento financeiro"; nenhum dado novo nas recusas | S2 |
| 16.4 | ☐ Dois cliques simultâneos em "Gerar dados de demo agora" numa empresa nova | Uma demonstração só | S2 |
| 16.5 | ☐ Sem `RESEND_API_KEY`, cadastrar usuário fictício | Log com `userId=…`, sem o endereço | S3 |
| 16.6 | ☐ Ensaios sintéticos 33–35 | `ok: true` | S1 |

### Critérios de aceite (§38)

| Critério | Medida | Bloqueia |
|---|---|---|
| S1 Histórico preservado | 16.1 e 16.6 | **Sim** |
| S2 Escrita e demonstração seguras | 16.2–16.4; inventário (402 rotas) verde | **Sim** |
| S3 Logs sem dado pessoal | 16.5 | **Sim** |

Implantação em homologação e ativação em produção **seguem bloqueadas** até aprovação explícita do proprietário.


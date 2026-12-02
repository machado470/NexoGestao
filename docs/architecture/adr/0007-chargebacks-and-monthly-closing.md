---
status: proposed
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: false
supersedes:
---

# ADR 0007 — Estornos de adquirente (chargeback, R4) e fechamento mensal formal — PROPOSTA

> **Estado: PROPOSTA (§35, 02/12/2026; revista na §36, preparada tecnicamente na §37 e consolidada para aprovação na §38, sem ativação).** Aguarda decisão do proprietário. A §36 implementou só o que
> não depende de decisão (seção "§36 — correções seguras" abaixo); **nenhuma das 6 decisões foi tomada**. **Nenhuma regra contábil foi alterada**: não
> existe bloqueio de mês, nem registro de chargeback. Este documento mede a situação atual, lista as opções e o que precisa
> ser decidido. A ADR 0006 (taxas, opção B) já definiu o padrão "correção no mês em que é feita"; esta proposta estende a
> pergunta a todas as outras operações.

## Situação atual medida (§35)

Ensaio em banco isolado e descartável (dados fictícios, 125 migrações do zero) com a ferramenta de fotografia/comparação
da homologação (`apps/api/scripts/financial-month-snapshot.js`):
[script](../../audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote35.js) e
[resultado](../../audits/2026/evidencias-auditoria-financeira/homologacao-sintetica-lote35.json). Cada operação foi feita
hoje sobre três meses já encerrados; a coluna diz se algum mês encerrado mudou.

| # | Operação feita hoje | Muda mês encerrado? | Observação |
|---|---|---|---|
| V1 | Estorno de cobrança (Stripe) de pagamento de mês encerrado | **Não** | Estorno conta na data do estorno; reversão na data da reversão |
| V2 | Liquidação anulada | **Não** | ADR 0006 B (lançamento inverso) |
| V3 | Despesa recorrente arquivada | **Não** (desde a §35) | Antes da §35 sumia de **todos** os meses |
| V4 | Despesa em USD com data em mês encerrado | Só o campo "outras moedas" | Resultado em BRL não muda (R2, §35) |
| V5 | Pagamento manual com data de mês encerrado | **Sim** | A API aceita qualquer data passada (só bloqueia futuro) |
| V6 | Liquidação com data de crédito em mês encerrado | **Sim** (taxas) | Inerente à opção B: a taxa é da data do crédito |
| V7 | Despesa avulsa criada com data passada | **Sim** | |
| V8 | Despesa avulsa de mês encerrado editada | **Sim** | |
| V9 | Despesa avulsa de mês encerrado excluída | **Sim** | Exclusão física (sem histórico) |
| V10 | Fuso horário da empresa alterado | **Sim** (limites de todos os meses) | |
| V11 | Valor de despesa recorrente editado | **Sim** (todos os meses) | A recorrência não tem histórico de valor |

Conclusão: recebimentos estornados e taxas já são estáveis; **lançamentos retroativos** (V5–V9, V11) e **mudança de fuso**
(V10) reescrevem meses encerrados. Hoje isso só é detectável comparando fotografias (ferramenta da §35).

## Lacunas relacionadas (§35)

| # | Lacuna | Efeito | Decisão necessária? |
|---|---|---|---|
| G1 | **Chargeback/contestação** ignorado: o webhook do Stripe não trata `charge.dispute.*`; não há registro manual | Recebimento contestado continua no resultado; ninguém é avisado | Sim (opções abaixo) |
| G2 | Meses encerrados reescritos por lançamentos retroativos (V5–V11) | Resultado conferido com o contador pode mudar | Sim (fechamento) |
| G3 | **Saúde financeira** (`/commerce/financial-health`) é um terceiro cálculo de resultado: só documentos, sem PDV, estorno revertido some do mês do estorno, despesa sem moeda deixa o resultado nulo | Números diferentes do resultado mensal para o mesmo mês | Sim: unificar na autoridade financeira ou rotular como visão operacional |
| G4 | Recebimento estornado integralmente sem liquidação continua "aguardando liquidação" (medido) | Alertas de liquidação atrasada indevidos | Sim: o estorno encerra a pendência? (depende do adquirente: estorno antes do crédito pode nunca ser creditado) |
| G5 | Despesas recorrentes arquivadas **antes** da §35 não têm data de encerramento e continuam fora de todos os meses | Meses passados dessas empresas seguem sem a despesa | Sim: preencher com `updatedAt` (estimativa) ou manter |
| G6 | Linha do tempo sem filtro por papel; eventos financeiros carregam valores nos metadados | STAFF/VIEWER/CONTRACTOR podem ver valores pela linha do tempo | Sim: redigir valores como no painel (§34)? Afeta o histórico do cliente na tela |

## Opções — chargeback (G1, R4)

| Opção | O que faz | Prós | Contras |
|---|---|---|---|
| A. Manter fora | Nada | Sem risco | Receita contestada fica superestimada; sem aviso |
| B. Alerta sem efeito contábil | Webhook `charge.dispute.created/closed` grava a contestação (idempotente) e gera alerta interno | Avisa sem decidir contabilidade; não muda resultado | Ainda não reflete perda no resultado |
| C. Lançamento de chargeback | Contestação perdida gera entrada `CHARGEBACK` no razão (valor + tarifa) **no mês da perda** (como ADR 0006 B) | Resultado fiel ao extrato; meses encerrados estáveis | Nova categoria no razão, conciliação e CSV; precisa de regra para tarifa e para reversão (contestação ganha depois) |
| D. Integração com adquirentes | Importar contestações dos extratos (R3/R4) | Cobre além do Stripe | Exige integração externa e custos |

Recomendação técnica: **B agora** (sem efeito contábil) e **C** após decisão, no mês da perda — mesmo padrão da ADR 0006.

## Opções — fechamento mensal (G2)

| Opção | O que faz | Meses encerrados | Custo |
|---|---|---|---|
| A. Sem fechamento | Como hoje + fotografia/comparação da §35 na homologação e antes de enviar ao contador | Podem mudar (detectável) | Nenhum |
| B. Fechamento com ajustes no mês corrente | ADMIN fecha o mês (fotografia gravada e auditada). Operações com data em mês fechado são **aceitas, mas lançadas no primeiro mês aberto** como ajuste identificado ("ajuste de outubro") | Nunca mudam | Médio: fotografia por mês, regra de data efetiva em pagamentos, despesas e liquidações, tela de ajustes |
| C. Bloqueio com reabertura | Operações com data em mês fechado são **recusadas**; ADMIN reabre com motivo (auditado) e fecha de novo | Só mudam com reabertura auditada | Médio: guardas em todas as escritas datadas e fluxo de reabertura |

Recomendação técnica: **B**, coerente com a ADR 0006 B (correção no mês em que é feita) e sem impedir o registro de fatos
reais atrasados. Mudança de fuso (V10) deveria ser bloqueada depois do primeiro mês fechado em qualquer opção.

## Decisões pedidas ao proprietário

1. Chargeback: A, B (alerta) ou B+C? Tarifa de contestação entra como taxa?
2. Fechamento: A, B ou C? Quem fecha (só ADMIN?) e com que antecedência (ex.: até o dia 10 do mês seguinte)?
3. G3: a saúde financeira passa a ler a autoridade financeira (mesmo número do resultado mensal) ou vira visão operacional rotulada?
4. G4: estorno integral encerra a pendência de liquidação?
5. G5: preencher a data de encerramento das recorrentes arquivadas antes da §35 com `updatedAt`, ou manter?
6. G6: redigir valores financeiros da linha do tempo para quem não lê o Financeiro?

## §36 — correções seguras (sem decisão contábil) e o que continua pendente

| # | Feito na §36 (não muda nenhum número de resultado) | Continua dependendo do proprietário |
|---|---|---|
| G1 | Webhook `charge.dispute.*` grava a contestação (`PaymentDispute`, migração aditiva): estado lido do Stripe (não do corpo do evento), uma linha por contestação (idempotente, concorrência serializada no pagamento), encerrada nunca reabre, auditoria e linha do tempo; aviso "Contestações abertas" nos alertas do razão (ADMIN/MANAGER), por moeda. **Sem efeito** em resultado, razão, conciliação, taxas ou CSV | Lançar a perda (opção C), tarifa de contestação, reversão quando ganha; assinar os eventos `charge.dispute.*` no painel do Stripe na homologação |
| G2 | Edição, arquivamento e exclusão de despesa registram antes/depois na auditoria (mesma transação, linha bloqueada). Relatório somente leitura "Lançamentos que alteram meses anteriores" (`GET /finance/ledger/retroactive-changes?month=`, tela do razão): recebimentos/estornos com data anterior, liquidações com crédito em mês anterior, despesas lançadas/editadas/excluídas com efeito em mês anterior e troca de fuso | Fechamento (A/B/C), bloqueio de fuso após o 1º fechamento, prazo e quem fecha |
| G3 | A saúde financeira continua com os próprios números e passa a mostrar ao lado o **resultado oficial** (mesma função do resultado mensal) e cada diferença com a causa | Ler só a autoridade (unificar) ou rotular como visão operacional definitiva |
| G4 | Alerta de liquidação atrasada mostra quanto foi estornado e marca "estornado integralmente" (contagem e valores do alerta inalterados) | Se o estorno integral encerra a pendência |
| G5 | Resultado mensal informa quantas recorrentes antigas (sem `endedAt`) estão fora de todos os meses; script somente leitura `scripts/legacy-recurring-expenses.js` simula o efeito de preencher com `updatedAt` por mês e moeda | Preencher (com qual data) ou manter |
| G6 | **Resolvido**: aplica a regra já decidida na §34 (valores financeiros só para ADMIN/MANAGER) às rotas `/timeline*` e `/persons/:id/timeline` — o evento continua visível, sem o valor, com `financialDataRestricted` | — |
| G7 (novo) | Encontrado: `GET /customers/:id/workspace` (STAFF/VIEWER) devolve cobranças com valores, total gasto e metadados brutos da linha do tempo; a aba do cliente os mostra | Esconder valores do cliente para STAFF/VIEWER (muda a tela que a equipe usa hoje) |

### Critérios de aprovação sugeridos (para cada decisão)

| Decisão | Opção recomendada | Critério de aceite em homologação |
|---|---|---|
| 1. Chargeback | C (lançamento no mês da perda, como ADR 0006 B), sobre o registro da §36 | Contestação perdida reduz o resultado do mês da perda; meses anteriores iguais (fotografia §35); conciliação MATCHED; contestação ganha depois gera lançamento inverso |
| 2. Fechamento | B (ajuste no 1º mês aberto) + bloqueio de fuso | Lançamento com data em mês fechado aparece como ajuste identificado no mês aberto; fotografia do mês fechado idêntica; relatório retroativo vazio para meses fechados |
| 3. Saúde financeira | Ler a autoridade (um só número) | `differences` vazio para todos os meses da fotografia |
| 4. Estorno integral | Encerrar a pendência só quando o estorno for anterior ao crédito informado pelo adquirente | Alerta sem itens "estornados integralmente" após a regra; liquidação manual continua possível |
| 5. Recorrentes antigas | Preencher com `updatedAt` **por empresa, com o relatório do script aprovado** | Diferença por mês igual à simulada pelo script; auditoria por despesa |
| 7. Cliente (G7) | Esconder valores para STAFF/VIEWER, como no painel | Workspace sem `amountCents`/total gasto para esses papéis; ADMIN/MANAGER inalterado |

## §37 — preparação técnica (contratos, simulações e testes), sem ativação

G7 foi **corrigido na §37** como violação da regra já aprovada na §34 (valores financeiros só para ADMIN/MANAGER): a
decisão 7 deixa de ser necessária. As decisões 1–5 seguem pendentes; a §37 deixou cada opção recomendada pronta para
ativar, em `apps/api/src/finance/adr0007-proposals.ts` (funções puras e simulações somente leitura,
`ADR0007_RULES_ACTIVE = false`; nenhuma rota, resultado, razão, conciliação ou CSV lê o módulo).

| Decisão | Contrato preparado | Como ativar depois da aprovação |
|---|---|---|
| 1. Chargeback C | `chargebackEntries(disputa, transições, fuso, tarifa)`: perda `-(valor+tarifa)` no mês do `lost` (fuso da empresa); `won` posterior gera reversão `+valor`; uma perda por vez; repetição sem efeito. `simulateChargebacks` reconstrói as transições da auditoria da §36 | Gravar os lançamentos no razão na mesma transação do webhook (idempotentes pela contestação + transição) e somar no resultado mensal; definir se a tarifa entra como taxa (ADR 0006 B) |
| 2. Fechamento B | `closingView({months, closedThrough, frozen, current})`: meses fechados devolvem a fotografia congelada; diferenças vão ao 1º mês aberto como ajuste `{fromMonth, deltas}`; total do período preservado; mês fechado sem fotografia é erro | Tabela de fechamento (migração aditiva) com a fotografia da ferramenta da §35; resultado mensal passa a usar `closingView` |
| 2b. Fuso | `timezoneChangeDecision({closedThrough, from, to})` recusa troca depois do 1º fechamento | Chamar na atualização das configurações da empresa |
| 3. Autoridade única | Impacto medido: empresa-mês com `differences` na saúde financeira | Saúde financeira devolve `officialResult` como número principal |
| 4. Estorno integral | `fullRefundClosesPending` + `simulateFullRefundRule` (por moeda) | Filtro no alerta de liquidação atrasada |
| 5. Recorrentes antigas | `scripts/legacy-recurring-expenses.js apply`: só com o `fingerprint` do relatório aprovado, `LEGACY_RECURRING_APPLY_APPROVED=yes`, transação com `FOR UPDATE`, atualização condicional e auditoria `EXPENSE_ENDED_AT_RECOVERED` por despesa; reexecução não altera nada | Rodar por empresa em homologação com o relatório anexado à decisão |

Testes: `adr0007-proposals.spec.ts` (8) e `adr0007-proposals.postgres.spec.ts` (6, PostgreSQL real: chargeback com
resultado e conciliação inalterados; ajustes do fechamento iguais às origens do relatório retroativo; estorno integral;
recuperação com fingerprint errado recusado, concorrência e isolamento). Impacto nos bancos locais:
[impacto-adr0007-lote37.json](../../audits/2026/evidencias-auditoria-financeira/impacto-adr0007-lote37.json)
(0 contestações e 0 recorrentes antigas; autoridade única: 0/520, 1/13 e 20/78 empresa-mês com diferença).

## §38 — proposta definitiva para aprovação do proprietário

Cinco decisões contábeis encerram esta ADR. Cada uma tem uma recomendação com contrato testado (`finance/adr0007-proposals.ts`,
`ADR0007_RULES_ACTIVE = false`) e um caminho de ativação. Aprovar uma decisão autoriza **só** a implementação descrita
na linha dela, com nova fotografia de homologação. Nenhuma regra é ativada sem esse passo.

| # | Decisão | Recomendação (aprovar "sim" ou escolher a alternativa) | Alternativas | Risco de não decidir |
|---|---|---|---|---|
| 1 | Chargeback | **C**: perda de `valor` no mês em que a contestação é perdida (fuso da empresa); se a contestação for ganha depois, lançamento inverso no mês do ganho. Meses anteriores nunca mudam | A: ignorar (hoje); B: só alerta (já existe desde a §36) | Resultado e razão superestimados quando há perda de contestação no cartão |
| 1b | Tarifa de contestação | Lançar como **taxa** (ADR 0006 B), no mês da perda, sem devolução no ganho | Ignorar a tarifa | Taxas subestimadas |
| 1c | Contestação de pagamento já estornado (novo, §38) | Limitar a perda ao valor líquido capturado (pagamento − estornos ativos) e sinalizar para revisão manual | Lançar o valor integral da contestação | Perda contada em dobro (estorno + contestação) |
| 2 | Fechamento mensal | **B**: meses fechados mostram a fotografia congelada; mudanças posteriores aparecem como ajustes identificados no 1º mês aberto. ADMIN fecha, em ordem e um mês por vez, até o dia 10 do mês seguinte | A: sem fechamento (hoje); C: bloquear lançamentos em mês fechado, com reabertura auditada | Relatórios já entregues ao contador mudam sem aviso |
| 2b | Fuso após fechamento | Bloquear a troca de fuso depois do 1º mês fechado; reabrir só por decisão do proprietário | Permitir com recálculo | Limites dos meses fechados mudam |
| 3 | Autoridade única do resultado | A saúde financeira passa a mostrar só o resultado oficial (`officialResult`); os números próprios viram detalhe operacional rotulado | Manter os dois números lado a lado (hoje) | Dois "resultados" diferentes na mesma tela (20/78 empresa-mês no banco sintético) |
| 4 | Estorno integral antes da liquidação | Encerra a pendência de liquidação; estorno parcial, item liquidado e PDV continuam no alerta | Manter no alerta (hoje) | Alerta de "liquidação atrasada" que nunca se resolve |
| 5 | Recorrentes antigas sem `endedAt` | Preencher com `updatedAt` **por empresa**, só com o relatório aprovado (impressão digital) e `LEGACY_RECURRING_APPLY_APPROVED=yes`, com auditoria por despesa | Manter sem data (ficam fora de todos os meses) | 0 casos nos bancos locais; em produção, depende do relatório |

### Correção do contrato de fechamento (achado da §38)

O contrato da §37 comparava os meses fechados com a fotografia congelada. Num segundo fechamento, qualquer mudança já
absorvida voltava a aparecer no mês aberto seguinte como um par de ajustes falsos (+10 vindo de janeiro e −10 vindo de
fevereiro). O total continuava certo, mas a origem dos ajustes ficava errada.

A correção: cada fechamento passa a registrar `sourcesAtLastClose`, os valores vivos dos meses fechados no momento do
fechamento, e os ajustes são medidos contra esses valores. O novo `closeThrough` gera a fotografia e essa linha de base
juntos e recusa fechamento fora de ordem ou repetido. Quem implementar o fechamento precisa gravar os dois registros na
mesma transação, com unicidade por (empresa, mês).

### Robustez validada (PostgreSQL real, empresas fictícias)

| Situação | Evidência |
|---|---|
| Concorrência | Duas entregas simultâneas do mesmo evento de contestação: uma linha e o mesmo resultado (§36 e §38). Duas recuperações simultâneas das recorrentes: aplicadas [0, 2], 2 auditorias (§37) |
| Reprocessamento | Simulação de chargeback repetida e eventos reentregues: lançamentos idênticos. Histórico de contestação em qualquer ordem: mesmos lançamentos. `closeThrough` determinístico |
| Falha parcial | Erro na gravação da auditoria depois da 1ª atualização da recuperação: rollback total (nenhuma despesa alterada, nenhuma auditoria); a reexecução aprovada aplica exatamente uma vez |
| Reversões | Perdida → ganha → perdida: perda, reversão e nova perda; saldo igual ao estado final. A tarifa não é devolvida no ganho |
| Isolamento | Simulações e recuperação nunca leem nem alteram outra empresa |
| Consistência histórica | Dois fechamentos seguidos sobre números reais: meses fechados não mudam, nenhum ajuste é relatado em dobro, total do período igual ao vivo, conciliação MATCHED. Fotografias `main` × branch: 611 meses por empresa, 0 diferenças |

### Ativação depois da aprovação (por decisão)

1. **Migração aditiva**, quando a decisão exigir:
   - (1) lançamentos de contestação no razão, únicos por contestação e transição;
   - (2) tabela de fechamento com fotografia e `sourcesAtLastClose`, única por empresa e mês.
2. **Implementação** chamando o contrato já testado, sem duplicar a regra.
3. **Fotografia antes/depois** na homologação: só os meses e campos previstos pela decisão podem mudar.
4. **Seção 14 e seguintes do checklist** executadas em homologação; aprovação; produção.

## O que não muda sem aprovação

Resultado mensal, taxas (ADR 0006 B), painel, Financeiro e razão continuam como estão. Nenhum registro é bloqueado,
reaberto ou reclassificado. A ferramenta de fotografia/comparação da §35, o relatório retroativo e o script de recorrentes
antigas da §36 são somente leitura; contestações gravadas na §36 não têm efeito contábil.

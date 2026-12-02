---
status: proposed
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: false
supersedes:
---

# ADR 0007 — Estornos de adquirente (chargeback, R4) e fechamento mensal formal — PROPOSTA

> **Estado: PROPOSTA (§35, 02/12/2026).** Aguarda decisão do proprietário. **Nenhuma regra contábil foi alterada**: não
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

## O que não muda sem aprovação

Resultado mensal, taxas (ADR 0006 B), painel, Financeiro e razão continuam como estão. Nenhum registro é bloqueado,
reaberto ou reclassificado. A ferramenta de fotografia/comparação da §35 é somente leitura.

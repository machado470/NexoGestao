# Matriz de eventos: Timeline e Auditoria (TL-01)

Levantada no código em 27/12/2026, a partir da `main` em `64de2e9`. Mostra quem grava e quem lê `TimelineEvent` e `AuditEvent`, e o que quebraria se um evento vencesse.

Os prazos citados são **hipóteses** (Plano Mestre §17.3 e `PROPOSTA_RETENCAO_DADOS.md`). Nenhum está aprovado e nada apaga eventos hoje.

A classificação usada pelo relatório de retenção está em `apps/api/src/timeline/timeline-retention.ts`. Evento que não estiver lá aparece como "sem classificação" e nunca é elegível.

## Resumo

1. **A Timeline não é só histórico.** Parte dela é memória do sistema: estado atual da pessoa, franquia de automações, proteção contra repetição e último risco conhecido. Aplicar uma janela de 7 dias à tabela inteira quebraria cobrança por uso e regras de pessoas.
2. **Só duas classes podem vencer por idade:** o histórico operacional e o diagnóstico técnico.
3. **Nenhuma tabela aponta para `TimelineEvent` por chave estrangeira.** O banco não impediria uma exclusão errada; a proteção precisa estar na regra.
4. **`AuditEvent` também é fonte de cálculo** no financeiro (contestações, relatório retroativo e alerta do razão). Não vence por idade.

## Classes

| Classe | O que é | Pode vencer? |
|---|---|---|
| Histórico operacional | Aparece em telas; o registro de negócio continua na própria tabela | Sim, com prazo aprovado |
| Diagnóstico técnico | Bloqueios e falhas repetidas do executor | Sim, com prazo aprovado; já deduplicado na origem (TL-03) |
| Evidência crítica | Dinheiro, aceite, segurança, pessoas, governança | Não por idade |
| Estado necessário | O sistema lê o evento para decidir algo hoje | Não, até a informação ter tabela própria |

## Timeline: quem grava

| Área | Eventos | Classe | Finalidade |
|---|---|---|---|
| Clientes | `CUSTOMER_CREATED`, `CUSTOMER_UPDATED` | Operacional | Histórico do cliente |
| Clientes | `CUSTOMER_MERGED` | Evidência | Explica para onde foi o cadastro |
| Agenda | `APPOINTMENT_*` | Operacional | Histórico da visita |
| O.S. | `SERVICE_ORDER_CREATED`, `_ASSIGNED`, `_STARTED`, `_CANCELED`, `EXECUTION_STARTED` | Operacional | Histórico da O.S. |
| O.S. | `SERVICE_ORDER_UPDATED` (evidências, retornos, aceite, checklist) | Evidência | Garantia e aceite do cliente |
| O.S. | `SERVICE_ORDER_COMPLETED`, `EXECUTION_DONE` | Estado | O diagnóstico acusa O.S. concluída sem este evento |
| Orçamentos | `QUOTE_UPDATED` | Operacional | Histórico |
| Financeiro e pagamentos | `CHARGE_*`, `PAYMENT_*`, `COLLECTION_*`, `EXPENSE_*`, `SERVICE_ORDER_CHARGE_CREATED`, `PAY_CHARGE_*`, `CREATE_CHARGE_*` e qualquer evento com `chargeId` | Evidência | Trilha de dinheiro |
| Equipe | `PERSON_*`, `RESPONSIBILITIES_TRANSFERRED`, `CORRECTIVE_ACTION_*` | Evidência | Quem mudou o quê sobre quem |
| Equipe | `OPERATIONAL_STATE_CHANGED`, `OPERATIONAL_STATE_ENFORCED`, `OPERATIONAL_WARNING_RAISED` | Estado | O último evento **é** o estado atual da pessoa |
| Trilhas | `ASSIGNMENT_*`, `TRACK_ITEM_COMPLETED` | Operacional | Progresso |
| Risco | `RISK_UPDATED`, `RISK_SNAPSHOT_CREATED`, `CUSTOMER_OPERATIONAL_RISK_UPDATED` | Estado | Nota anterior, usada para saber se mudou |
| Governança | `GOVERNANCE_*`, `OPERATIONAL_ACCESS_BLOCKED`, `OPERATIONAL_ACTION_*` | Evidência | Decisões e acessos negados |
| WhatsApp | `MESSAGE_*`, `WHATSAPP_*`, `*_SENT`, `whatsapp.*` | Estado | "Já registrei esta mensagem?", sem limite de tempo |
| Automações | `EXECUTION_EVENT` com `metadata.eventType` = `EXECUTION_STARTED` ou `EXECUTION_EXECUTED` | Estado | Franquia mensal e proteção contra executar duas vezes |
| Automações | `EXECUTION_EVENT` com `EXECUTION_BLOCKED` ou `EXECUTION_FAILED` | Técnico | Por que a automação parou |
| Automações | `EXECUTION_EVENT` com `AUTH_BLOCKED_EXECUTION` | Evidência | Permissão negada |
| Automações | `OPERATIONAL_ALERT`, `OPERATIONAL_ATTENTION_MARKED`, `RISK_REVIEW_ESCALATED`, `CHARGE_FOLLOWUP_CREATED` | Estado | Evitam repetir o mesmo aviso |
| Automações | `EXECUTION_CONFIG_CHANGED` | Estado | Histórico exibido da configuração |

O estoque não grava na Timeline; usa `AuditEvent` e os próprios movimentos.

## Timeline: quem lê

| Consumidor | O que lê | Janela que precisa | Se o evento sumir | Risco |
|---|---|---|---|---|
| Franquia de automações (`commercial-policy.service.ts`) | `EXECUTION_STARTED` do período | Mês corrente | Empresa ultrapassa o limite do plano | **Alto** |
| Estado da pessoa (`operational-state.repository.ts`) | Último `OPERATIONAL_STATE_CHANGED` | Sem limite | Pessoa suspensa volta ao estado normal | **Alto** |
| Reserva do executor (`execution.runner.ts`) | `EXECUTION_STARTED` ou `executed` da mesma chave | `throttleWindowMs` | Automação executa de novo | **Alto** |
| Limite de tentativas (`execution.events.ts`) | Falhas e limitações da mesma chave | `throttleWindowMs` | Tentativas sem freio | **Alto** |
| WhatsApp (`whatsapp.service.ts`) | `metadata.dedupeKey` e `messageId` | Sem limite | Evento duplicado ao reprocessar | Médio |
| Acompanhamento de cobrança | `CHARGE_FOLLOWUP_CREATED` | 7 dias | Acompanhamento repetido | Médio |
| Escalada de risco | `RISK_REVIEW_ESCALATED` | 24 horas | Escalada repetida | Médio |
| Risco (`risk.service.ts`, `temporal-risk.service.ts`) | Último `RISK_UPDATED` e falhas recentes | Último valor | Mudança de risco calculada errada | Médio |
| Fila de cobrança (`finance.service.ts`) | Lembretes, `COLLECTION_*` e risco | Último de cada cobrança | Lembrete repetido, prioridade errada | Médio |
| Diagnóstico (`operational-diagnostics.service.ts`) | **Ausência** de `CHARGE_OVERDUE` e `SERVICE_ORDER_COMPLETED` | Vida do registro | Alertas falsos | Médio |
| Resumo da equipe e do cliente, detalhe do cliente | Eventos recentes | Tela | Histórico mais curto | Baixo |
| Atividade, Dashboard, Agenda e O.S. (Web) | Listas por empresa, pessoa, cliente ou O.S. | Tela | Histórico mais curto | Baixo |
| Webhooks | `timeline:<id>:endpoint:<id>` como chave única | Até a entrega | Reenvio perde a referência | Médio |
| Fila de saída (outbox) | `timelineEventId` no conteúdo | Até processar | Referência vazia | Baixo |
| Unificação de clientes | Atualiza `customerId` | Pontual | Nenhum | Baixo |

As notificações têm tabelas próprias (`Notification`, `NotificationRecipient`) e não leem a Timeline.

## Dependências escondidas no JSON

- `metadata.eventType` e `metadata.status`: sem eles, um bloqueio não se distingue de uma execução feita. O relatório antigo procurava `EXECUTION_BLOCKED` em `action`, onde o executor atual não grava, e **não contava esses bloqueios**.
- `metadata.executionKey`: une a reserva e o limite de tentativas. É um resumo de 32 bits, então duas ações diferentes podem, raramente, dividir a mesma chave.
- `metadata.customerId`, `entityId`, `serviceOrderId` e `executionId`: as telas de cliente e de O.S. também acham eventos por aqui. Essas buscas não usam índice e ficam lentas quando a empresa tem muitos eventos.
- `metadata.dedupeKey` e `metadata.messageId`: idempotência do WhatsApp.

## AuditEvent

| Quem grava | Finalidade | Classe |
|---|---|---|
| Autenticação, convites e membros | Acesso e permissões | Evidência |
| Financeiro, tesouraria, razão, despesas | Trilha de dinheiro | Evidência |
| Comércio, compras, PDV, catálogo, estoque | Alterações de preço, saldo e venda | Evidência |
| O.S., agenda, clientes, equipe | Autor e mudança | Evidência |
| WhatsApp, execuções manuais, configurações | Quem aprovou ou mudou | Evidência |

| Quem lê | O que precisa | Se sumir |
|---|---|---|
| Tela e exportação de Auditoria | Tudo do período | Prestação de contas incompleta |
| Contestações (`adr0007-proposals.ts`) | `PAYMENT_DISPUTE_*` desde o início | Proposta calculada errada |
| Relatório retroativo (`financial-reports.ts`) | Alterações de despesas no período | Mudanças retroativas somem |
| Monitor do razão (`financial-ledger-monitor.ts`) | Último alerta ou resolução | Alerta repetido |

## Recomendações

| Tema | Hoje | Recomendação |
|---|---|---|
| Diagnóstico técnico | Deduplicado e persistente (TL-03) | Prazo curto do detalhe, depois de aprovado |
| Estado da pessoa | Evento mais recente | Ler de `Person.operationalState` antes de vencer qualquer evento |
| Franquia de automações | Conta eventos | Contador próprio por período antes de qualquer janela menor que o mês |
| Idempotência do WhatsApp | Busca no JSON | Chave única em coluna própria |
| Buscas por JSON em cliente e O.S. | Sem índice | Preencher as colunas na gravação e medir antes de criar índice |
| `IdempotencyRecord` de demonstração | Permanente | Nunca vencer: apagar permitiria gerar a demonstração outra vez |
| Exportação e recuperação | Só backup integral | Arquivo por empresa e período (§17.4), antes de qualquer expiração |

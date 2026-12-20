# Auditoria (somente leitura): central de comunicação e futura integração da Luma — L1-D1.1

Data: 15/12/2026. Escopo: só leitura do código em `main` (`65343f0`). Neste lote, nenhuma fila, canal ou serviço foi criado ou alterado.

## 1. O que existe

| Peça | Onde | Como funciona | Retentativa / idempotência / recuperação |
|---|---|---|---|
| Filas (BullMQ) | `apps/api/src/queue` | Filas: `automation`, `notifications`, `whatsapp`, `whatsapp-inbound`, `whatsapp-dlq`, `finance`, `webhooks` e `webhooks-dlq`. Workers com concorrência 4, `lockDuration` de 60 s e checagem de travadas a cada 30 s | 5 tentativas com backoff exponencial (1 s, jitter 0,3). Falhas guardadas (até 2.000) e DLQ para WhatsApp e webhooks. Admissão por empresa no WhatsApp (`tenant_queue_admission_limit`), e uma nova enfileiração idempotente não gasta outra vaga |
| Notificações internas | `notifications/` | Enfileiradas com `jobId = sha256(org, eventKey)`. Gravadas com `@@unique([orgId, eventKey])` e `payloadHash`, para um destinatário ou a empresa. Entrega em tempo real por stream (SSE) com pub/sub | Idempotentes por `eventKey`. Categoria "finance" para conteúdo financeiro (`FINANCIAL_NOTIFICATION_TYPES`). Leitura e "marcar todas" por usuário |
| WhatsApp | `whatsapp/` | Provedores `meta-cloud`, `zapi`, `mock` e `disabled`. Despachante a cada 10 s; reconciliação de envios presos a cada minuto. Webhook de entrada com estados (PROCESSED/FAILED) | DLQ, reprocesso só de eventos com falha (ou forçado). Contador `whatsapp_blocked` por empresa. Admissão por empresa |
| Automações | `automation/` | Regras por empresa (listar, criar, atualizar) e disparo (`executeTrigger`) que enfileira ações | Ações executadas pela fila `automation` (com retentativa). Há testes de segurança de execução |
| Lembretes e rotinas financeiras | `finance/overdue.cron.ts`, `financial-report-schedule.ts`, `financial-ledger-monitor.ts` | Vencidas a cada 5 min (trava em processo com reset depois de 10 min). Relatórios agendados a cada 10 min, por fuso e usuários elegíveis. Monitor do razão a cada 30 min | Trava contra execução dupla no processo. A trava é **por processo**, não distribuída: vale conferir se há réplicas (fora deste lote) |
| Outbox | `outbox/` | Worker com id próprio. Sanitiza erros e despacha webhooks e handlers registrados | Repositório com reivindicação por worker. Testes de repositório, serviço e worker |

## 2. O que a Luma precisará, quando for falar por conta própria (L2+, fora deste lote)

1. **Não criar canal nem fila própria.** A Luma deve publicar *eventos* (`eventKey` determinístico) no `NotificationsService` já existente. Para WhatsApp, deve passar pelo mesmo `whatsapp` service, com admissão, provedor e DLQ.
2. **Prioridade:** mensagens operacionais (cobrança, agenda, O.S.) vêm antes das sugestões da Luma. Quando chegar a hora, usar a prioridade de job do BullMQ. Notificações da Luma nunca ocupam a vaga de admissão do WhatsApp da empresa antes das transacionais.
3. **Preferências por usuário:** hoje não há preferência de canal ou de silêncio por usuário, nem por tipo. É pré-requisito antes de qualquer envio proativo: opt-in explícito, horário de silêncio, canal preferido e limite por dia.
4. **Retenção:** as notificações não têm política de expiração visível neste código. Notificações da Luma devem nascer com prazo, por ex. 30 dias, e sem valores financeiros no texto (o mesmo cuidado da categoria "finance").
5. **Prevenção de spam:** o `eventKey` determinístico já faz a dedupe. Falta um teto por usuário por dia para a origem `luma` e uma janela de agregação (juntar sugestões em um resumo).
6. **Independência dos canais:** a falha de um provedor de WhatsApp não pode impedir a notificação interna. O desenho atual (filas separadas) já permite isso.
7. **Auditoria:** cada aviso da Luma precisa da fonte (fato e consulta) que o motivou, com a mesma rastreabilidade das respostas.

## 3. Achados para registro (não corrigidos neste lote)

- A trava do cron de vencidas é por processo: com mais de uma réplica da API, duas execuções podem coincidir. A idempotência das notificações por `eventKey` reduz o efeito, mas convém uma trava distribuída (ex.: Redis) antes de escalar réplicas.
- Não há preferências de notificação por usuário. É pré-requisito para qualquer comunicação proativa da Luma.

# Proposta de retenção de dados por categoria (F2 · Lote 12)

Status: **proposta para decisão**. O relatório é somente leitura. A rotina de descarte existe, nasce desligada e não tem agendamento.

## Reconciliação com o Plano Mestre §17 (27/12/2026)

Os dois documentos tratam de coisas diferentes e nenhum é política aprovada:

| Tema | Esta proposta | Plano Mestre §17 | Como ficam juntos |
|---|---|---|---|
| Histórico operacional | 24 meses e depois agregação | 7, 30, 90 ou 365 dias conforme o plano | A janela do plano é o que a empresa **consulta**; os 24 meses são o limite do que se **guarda**. O descarte só vem depois do arquivo verificado (§17.4) |
| Bloqueios do executor | 90 dias | 7 a 30 dias | Decisão pendente. O relatório usa 90, o mais conservador. A repetição já é evitada na origem |
| Dinheiro, segurança, pessoas, governança | Seguem o financeiro | Fora da janela comercial | Iguais: não vencem por idade nem por plano |
| Eventos que o sistema ainda consulta | Não previa | Pede inventário | Categoria nova, protegida (ver `MATRIZ_TIMELINE_AUDITORIA.md`) |
| Auditoria | 5 anos, anonimizar autor desligado | Preservar | Iguais: o registro fica |

Correções em relação ao texto original, já no relatório:

- os bloqueios são `action = EXECUTION_EVENT` com `metadata.eventType = EXECUTION_BLOCKED`;
- evento financeiro é reconhecido pelo tipo, não só pelo vínculo com a cobrança;
- cada registro entra em uma única categoria;
- notificações são contadas por destinatário, e o prazo das lidas corre da leitura;
- entregas de webhook pendentes, operações em andamento e o registro permanente da demonstração (`DEMO_BOOTSTRAP`) nunca são elegíveis;
- sessões passaram a ser guardadas (`UserSession`), com proposta de 90 dias depois de encerradas.

Os itens 1 (relatório) e 2 (rotina por categoria, desligada) de "Como implementar" estão implementados; ver `docs/operations/retencao-e-arquivo.md`. Continuam pendentes a aprovação dos prazos, a anonimização e a agregação.

Os prazos legais citados são referências usuais e precisam ser confirmados com a assessoria jurídica e contábil antes de qualquer implementação.

## Situação atual (código `37c5185`)

- Nenhuma tabela tem limpeza automática. A única exclusão em lote existente é a do modo de demonstração.
- Medição na pilha descartável (Lote 11, 22 empresas): o crescimento por operação é pequeno. São 1 evento de histórico por edição e 1 notificação por atribuição, e os bloqueios do executor já são limitados desde o Lote 6.
- Riscos de crescimento sem limite, em ordem de impacto esperado:
  1. histórico de eventos (`TimelineEvent`);
  2. auditoria (`AuditEvent`);
  3. mensagens e eventos do WhatsApp (`WhatsAppMessage`, `WhatsAppWebhookEvent` com o conteúdo bruto recebido);
  4. fila de saída e entregas de webhook já processadas (`OperationalOutboxEvent`, `WebhookDelivery`);
  5. notificações lidas (`Notification`, `NotificationRecipient`);
  6. registros de idempotência (`IdempotencyRecord`);
  7. métricas de uso (`UsageMetric`).

## Princípios

1. **Nada some sem decisão.** Cada categoria tem um prazo aprovado. A limpeza precisa de uma decisão registrada e começa com um relatório do que seria apagado (sem apagar).
2. **Dinheiro, documento fiscal e contrato não são apagados por idade.** A tesouraria, o razão e os recebimentos já recusam alteração no banco; a retenção não muda isso.
3. **Preferir anonimizar a apagar** quando o registro sustenta números (relatórios, auditoria): some o dado pessoal, fica o fato.
4. **Por empresa, em lotes pequenos e auditados**, fora do horário de pico, com `AuditEvent` do que foi feito (quantidades, nunca conteúdo).
5. **Pedido do titular (LGPD)** segue um fluxo próprio, a desenhar: localizar, anonimizar e registrar. Esse fluxo não depende das rotinas por idade.

## Categorias

| Categoria | Tabelas | Base para guardar | Proposta | Ação ao vencer |
|---|---|---|---|---|
| Financeiro e fiscal | `Charge`, `Payment`, `PaymentRefund`, `FinancialReceiptEntry`, `Treasury*`, `PosPayment`, `CashMovement`, `FiscalDraft`, `Invoice` | Obrigação fiscal e contábil (referência usual: 5 anos após o exercício; confirmar) | 5 anos completos após o fim do exercício | Manter. Avaliar arquivamento frio depois do prazo, nunca exclusão automática |
| Cadastro de clientes | `Customer` e vínculos | Relação comercial e defesa de direitos (LGPD, art. 16) | Enquanto ativo; inativo há 5 anos sem movimento financeiro em aberto | Anonimizar nome, telefone, e-mail, CPF/CNPJ e endereço; manter o registro para os vínculos |
| Operação | `ServiceOrder`, `Appointment`, `ServiceQuote`, `SalesOrder`, `PurchaseOrder` e linhas | Histórico do cliente e garantia | 5 anos | Manter; anonimizar observações livres junto com o cliente |
| Evidências de O.S. | `ServiceOrderEvidence`, `ServiceOrderAttachment` (arquivos) | Garantia e reclamações | 2 anos após a conclusão (decisão de negócio) | Remover o arquivo e manter o registro de que existiu |
| Histórico de eventos | `TimelineEvent` | Explicar o que aconteceu; sustenta telas de histórico | 24 meses detalhado | Agregar por mês e apagar o detalhe, exceto eventos ligados a dinheiro (seguem o financeiro) |
| Bloqueios do executor | `TimelineEvent` com `EXECUTION_BLOCKED` | Diagnóstico | 90 dias | Apagar (já limitados a 1 por hora e por item) |
| Auditoria | `AuditEvent` | Prestação de contas e segurança | 5 anos | Manter; anonimizar o autor de pessoas desligadas há mais de 5 anos |
| Sessões e acessos | `sessionVersion` no `User`; registros de acesso nos logs | Segurança (referência usual para registros de acesso de aplicações: 6 meses; confirmar) | Logs de acesso: 6 meses; sessões não são guardadas | Rotação dos logs na infraestrutura |
| Notificações | `Notification`, `NotificationRecipient` | Aviso, sem valor de registro | Lidas: 180 dias; não lidas: 365 dias | Apagar (a pendência de origem continua no próprio registro) |
| WhatsApp: mensagens | `WhatsAppMessage`, `WhatsAppConversation` | Atendimento | 24 meses | Anonimizar o texto e manter a contagem e o status |
| WhatsApp: eventos recebidos | `WhatsAppWebhookEvent` (conteúdo bruto) | Reprocessar falhas | Processados: 30 dias; com falha: 90 dias | Apagar o conteúdo bruto e manter o status |
| Fila de saída | `OperationalOutboxEvent` | Entrega garantida | Processados: 30 dias; falha definitiva: 180 dias | Apagar |
| Webhooks | `WebhookDelivery` | Diagnóstico de entrega | 90 dias | Apagar |
| Idempotência | `IdempotencyRecord` | Evitar duplicidade em repetições | 30 dias (repetições legítimas acontecem em minutos) | Apagar |
| Métricas de uso | `UsageMetric`, contadores no Redis | Produto e cobrança por uso | Detalhe: 13 meses; agregado mensal: indefinido | Agregar e apagar o detalhe |
| Luma (assistente) | contexto e uso no Redis | Já expira sozinho (contexto: 15 minutos) | Manter como está | — |

## Como implementar quando aprovado

1. **Relatório de retenção (somente leitura):** por empresa e categoria, quantos registros venceriam. Acesso de administrador da plataforma e exportação em CSV. Esta é a única etapa sem risco e pode vir primeiro.
2. **Rotina por categoria, desligada por padrão:** chave de ativação por categoria, lote limitado (ex.: 1.000 linhas por execução), auditoria de cada lote e alerta se o volume fugir do relatório.
3. **Índices:** criar só se o relatório mostrar varredura lenta. Os índices `(orgId, createdAt)` e `(status, createdAt)` já existem na maioria das tabelas citadas.
4. **Ordem sugerida:** idempotência, fila de saída e webhooks; depois eventos brutos do WhatsApp e notificações; por último, histórico e anonimização de clientes.

## Decisões pedidas

- Confirmar os prazos legais (financeiro, fiscal, registros de acesso) com a assessoria.
- Aprovar os prazos de negócio: evidências, histórico, notificações e mensagens.
- Autorizar a etapa 1 (relatório somente leitura).

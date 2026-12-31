/** Presentation only: never use translated labels as API filters or persisted codes. */
export const PRESENTATION_LABELS: Record<string, string> = {
  SERVICE_ORDER_STATUS_CHANGED: "Status da O.S. alterado", SERVICE_ORDER_ASSIGNED_CHANGED: "Responsável da O.S. alterado",
  SERVICE_ORDER_ATTACHMENT_ADDED: "Anexo incluído na O.S.", SERVICE_ORDER_ATTACHMENT_REMOVED: "Anexo removido da O.S.",
  CUSTOMER_ACTIVE_CHANGED: "Situação do cliente alterada", APPOINTMENT_STATUS_CHANGED: "Status do agendamento alterado", APPOINTMENT_CONFLICT_BLOCKED: "Conflito de agenda bloqueado",
  CHARGE_PAID: "Cobrança paga", PAYMENT_CREATED: "Pagamento registrado", CHARGE_DELETED: "Cobrança removida", EXECUTION_COMPLETED: "Execução concluída", CORRECTIVE_ACTION_RESOLVED: "Ação corretiva resolvida",
  GOVERNANCE: "Governança", RISK: "Risco", FINANCE: "Financeiro", TIMELINE: "Histórico", DIAGNOSTIC: "Diagnóstico", GOVERNANCE_RUN_STALE: "Avaliação de governança desatualizada", RISK_SNAPSHOT_STALE: "Avaliação de risco desatualizada",
  Customer: "Cliente", ServiceOrder: "Ordem de serviço", Appointment: "Agendamento", Person: "Pessoa", Charge: "Cobrança", Payment: "Pagamento", Shipment: "Envio",
  CHARGE: "Cobrança", PAYMENT: "Pagamento", USER: "Usuário", User: "Usuário", PERSON: "Pessoa", person: "Pessoa", ORGANIZATION: "Empresa", Organization: "Empresa", GENERAL: "Geral", EXPENSE: "Despesa",
  charge: "Cobrança", serviceOrder: "Ordem de serviço", serviceOrders: "Ordens de serviço", APPOINTMENT_SERIES: "Série de agendamentos", CORRECTIVE_ACTION: "Ação corretiva", ASSESSMENT: "Avaliação", TRACK: "Trilha", TRACK_ITEM: "Item da trilha",
  WHATSAPP: "WhatsApp", WhatsAppMessage: "Mensagem de WhatsApp", TimelineEvent: "Evento do histórico", PosRefund: "Reembolso do PDV", GovernanceRun: "Avaliação de governança", RiskSnapshot: "Avaliação de risco",
  FinancialLedgerSetting: "Fonte dos indicadores financeiros", FinancialReceiptEntry: "Lançamento do razão", FinancialReportSchedule: "Agenda de relatórios", FinancialReportRun: "Relatório financeiro", FinancialAlertSetting: "Limites de alerta financeiro",
  customer: "Cliente", customers: "Clientes", service_order: "Ordem de serviço", service_orders: "Ordens de serviço", appointment: "Agendamento", appointments: "Agendamentos", finance: "Financeiro", governance: "Governança", risk: "Risco", system: "Sistema", whatsapp: "WhatsApp",
  BRL: "Real (BRL)", USD: "Dólar (USD)", EUR: "Euro (EUR)",
  UNKNOWN: "Não informado", NORMAL: "Operação normal", WARNING: "Em atenção", RESTRICTED: "Operação restrita", SUSPENDED: "Operação suspensa",
  AVAILABLE: "Disponível", NO_DATA: "Sem avaliação", UNAVAILABLE: "Indisponível",
  UNAVAILABLE_NOW: "Indisponível agora", UNAVAILABLE_SOON: "Indisponível em breve",
  UNDER_CAPACITY: "Abaixo da capacidade", AT_CAPACITY: "Na capacidade", OVER_CAPACITY: "Acima da capacidade",
  CUSTOMERS_EXPORTED: "Clientes exportados", CHARGES_EXPORTED: "Cobranças exportadas",
  CUSTOMER_CREATED: "Cliente cadastrado", CUSTOMER_UPDATED: "Cliente atualizado", CUSTOMER_DELETED: "Cliente removido",
  ORGANIZATION_SETTINGS_UPDATED: "Configurações da empresa atualizadas",
  APPOINTMENT_CREATED: "Agendamento criado", APPOINTMENT_UPDATED: "Agendamento atualizado", APPOINTMENT_CANCELED: "Agendamento cancelado",
  SERVICE_ORDER_CREATED: "O.S. criada", SERVICE_ORDER_UPDATED: "O.S. atualizada", SERVICE_ORDER_STARTED: "O.S. iniciada", SERVICE_ORDER_DONE: "O.S. concluída",
  CHARGE_CREATED: "Cobrança criada", CHARGE_UPDATED: "Cobrança atualizada", CHARGE_CANCELED: "Cobrança cancelada", PAYMENT_RECEIVED: "Pagamento recebido", PAYMENT_REFUNDED: "Pagamento estornado", PAYMENT_REFUND_REVERSED: "Estorno revertido", PAYMENT_DISPUTE_OPENED: "Contestação (chargeback) aberta", PAYMENT_DISPUTE_UPDATED: "Contestação (chargeback) atualizada",
  SHIPMENT_TRACKING_UPDATED: "Rastreio do envio corrigido",
  POS_SALE_COMPLETED: "Venda no PDV", POS_RETURN_RECORDED: "Devolução no PDV", POS_REFUND_RECORDED: "Reembolso do PDV registrado", POS_REFUND_CONFIRMED: "Estorno do PDV confirmado", POS_REFUND_CANCELED: "Estorno do PDV cancelado",
  CASH_SESSION_OPENED: "Caixa aberto", CASH_SESSION_CLOSED: "Caixa fechado", CASH_SUPPLY_RECORDED: "Entrada de dinheiro no caixa", CASH_WITHDRAWAL_RECORDED: "Retirada de dinheiro do caixa", CASH_MOVEMENT_REVERSED: "Lançamento do caixa estornado", CASH_REPORT_EXPORTED: "Planilha de caixas exportada",
  CashRegisterSession: "Caixa", SalesOrder: "Pedido de venda",
  COLLECTION_ACTION_RECOMMENDED: "Ação de cobrança recomendada",
  COLLECTION_PRIORITY_CHANGED: "Prioridade de cobrança alterada",
  ORGANIZATION_UPDATED: "Organização atualizada", PERSON_UPDATED: "Pessoa atualizada", PERSON_CREATED: "Pessoa cadastrada",
  GOVERNANCE_RUN: "Avaliação de governança", CUSTOMER: "Cliente", SERVICE_ORDER: "Ordem de serviço", APPOINTMENT: "Agendamento",
  CRITICAL: "Crítico", HIGH: "Alto", MEDIUM: "Médio", LOW: "Baixo", INFO: "Informativo", SUCCESS: "Concluído",
};
export function presentationLabel(value: unknown): string {
  if (value == null || value === "") return "Não informado";
  const code = String(value);
  return Object.prototype.hasOwnProperty.call(PRESENTATION_LABELS, code) ? PRESENTATION_LABELS[code] : (/^[A-Z][A-Z0-9_]+$/.test(code) ? `Não reconhecido (${code})` : code);
}

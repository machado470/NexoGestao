export type OperationalSeverity =
  | "CRITICAL"
  | "WARNING"
  | "ATTENTION"
  | "NORMAL"
  | "SUCCESS"
  | "INACTIVE"
  | "RESTRICTED"
  | "SUSPENDED"
  | "LOW";

export type OperationalActionIntent =
  | "primary"
  | "attention"
  | "destructive"
  | "contextual"
  | "passive";

export type OperationalEventType =
  | "creation"
  | "update"
  | "billing"
  | "payment"
  | "whatsapp"
  | "service_order"
  | "appointment"
  | "governance"
  | "automation";

const severityAliases: Record<string, OperationalSeverity> = {
  restricted: "RESTRICTED",
  restrito: "RESTRICTED",
  suspenso: "SUSPENDED",
  suspended: "SUSPENDED",

  critical: "CRITICAL",
  crítico: "CRITICAL",
  em_risco: "CRITICAL",
  risco: "CRITICAL",
  danger: "CRITICAL",
  urgente: "CRITICAL",
  failed: "CRITICAL",
  falhou: "CRITICAL",
  blocked: "CRITICAL",
  bloqueado: "CRITICAL",

  warning: "WARNING",
  overdue: "WARNING",
  atrasado: "WARNING",
  em_atraso: "WARNING",
  alert: "WARNING",

  attention: "ATTENTION",
  atenção: "ATTENTION",
  high: "ATTENTION",
  alta: "ATTENTION",
  alto: "ATTENTION",
  medium: "ATTENTION",
  médio: "ATTENTION",
  pending: "ATTENTION",
  pendente: "ATTENTION",

  low: "LOW",
  baixa: "LOW",
  baixo: "LOW",

  normal: "NORMAL",
  info: "NORMAL",
  confirmado: "NORMAL",
  confirmed: "NORMAL",

  success: "SUCCESS",
  ok: "SUCCESS",
  done: "SUCCESS",
  concluído: "SUCCESS",
  pago: "SUCCESS",
  paid: "SUCCESS",
  healthy: "SUCCESS",
  seguro: "SUCCESS",

  inactive: "INACTIVE",
  inativo: "INACTIVE",
  stalled: "INACTIVE",
};

const severityLabelMap: Record<OperationalSeverity, string> = {
  CRITICAL: "Condição crítica",
  WARNING: "Atenção necessária",
  ATTENTION: "Aguardando ação",
  NORMAL: "Operação saudável",
  SUCCESS: "Concluído",
  INACTIVE: "Operação inativa",
  RESTRICTED: "Operação comprometida",
  SUSPENDED: "Operação bloqueada",
  LOW: "Baixa prioridade",
};

const severityToneMap: Record<
  OperationalSeverity,
  "danger" | "warning" | "accent" | "info" | "success" | "neutral"
> = {
  CRITICAL: "danger",
  WARNING: "warning",
  ATTENTION: "accent",
  NORMAL: "info",
  SUCCESS: "success",
  INACTIVE: "neutral",
  RESTRICTED: "accent",
  SUSPENDED: "danger",
  LOW: "neutral",
};

export function normalizeOperationalSeverity(input: string | null | undefined): OperationalSeverity {
  const raw = (input ?? "").toString().trim().toLowerCase().replace(/ /g, "_");
  return severityAliases[raw] ?? "ATTENTION";
}

export function operationalSeverityLabel(input: string | OperationalSeverity): string {
  const normalized = normalizeOperationalSeverity(input);
  return severityLabelMap[normalized];
}

/** Só códigos conhecidos têm gravidade. Texto livre não vira "Aguardando ação". */
export function isOperationalSeverity(input: string | null | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(severityAliases, (input ?? "").toString().trim().toLowerCase().replace(/ /g, "_"));
}

/**
 * Texto do selo: um código ("WARNING", "failed") ganha o nome em português; um rótulo já escrito
 * ("Agendado", "Sem avaliação", "3 agendamentos") aparece como é, sem trocar o fato informado.
 */
export function statusBadgeText(label: string | null | undefined): string {
  const text = (label ?? "").toString().trim();
  if (!text) return "Não informado";
  const isCode = /^[A-Z_]+$|^[a-z_]+$/.test(text);
  return isCode && isOperationalSeverity(text) ? operationalSeverityLabel(text) : text;
}

export function operationalSeverityTone(input: string | OperationalSeverity) {
  const normalized = normalizeOperationalSeverity(input);
  return severityToneMap[normalized];
}

export const operationalCopy = {
  nextBestAction: "Próxima melhor ação",
  immediateAttention: "Atenção imediata",
  waitingCustomer: "Aguardando cliente",
  overdue: "Em atraso",
  criticalRisk: "Risco crítico",
  noRecentActivity: "Sem atividade recente",
  overdueBilling: "Cobrança vencida",
  operationalFailure: "Falha operacional",
  missingOwner: "Sem responsável",
  updatingData: "Atualizando dados",
  noEventsFound: "Nenhum evento encontrado",
} as const;

export const operationalTimelineLabels: Record<OperationalEventType, string> = {
  creation: "Criação",
  update: "Atualização",
  billing: "Cobrança",
  payment: "Pagamento",
  whatsapp: "WhatsApp",
  service_order: "O.S.",
  appointment: "Agendamento",
  governance: "Governança",
  automation: "Automação",
};

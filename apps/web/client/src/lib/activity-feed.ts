import { canVisitMobileRoute } from "./mobile-navigation";
import type { Role } from "./rbac";

/**
 * Atividade (barra V9) — só organiza leituras oficiais já existentes: `dashboard.alerts` (pendências) e
 * `dashboard.notificationCenter` (acontecimentos). Não decide prioridade, não cria estado "resolvido".
 *
 * As listas são amostras: `overdueOrders` e `overdueCharges` trazem no máximo 10 registros e
 * `operationalQueue`, 2 por tipo e 6 no total. A contagem vem de `operationalQueueTotals`; sem ela
 * (API anterior), só as duas primeiras mostram número, com "10+" no teto. Nunca é deduzida da fila.
 */
export const ALERT_LIST_LIMIT = 10;

type Customer = { name?: string | null } | null | undefined;
export type ActivitySource = {
  overdueOrders?: { items?: readonly { id: string; title?: string | null; dueDate?: string | Date | null; customer?: Customer }[] } | null;
  overdueCharges?: { items?: readonly { id: string; dueDate?: string | Date | null; customer?: Customer }[] } | null;
  operationalQueue?: readonly {
    id: string;
    type: string;
    title?: string | null;
    context?: string | null;
    customerId?: string;
    conversationId?: string;
    appointmentId?: string;
    startsAt?: string;
  }[];
  operationalQueueTotals?: Partial<Record<ActivityGroup["key"], number>>;
};

export type ActivityItem = { id: string; title: string; detail: string | null; when: string | Date | null; route: string };
export type ActivityGroup = {
  key: "OVERDUE_SERVICE_ORDER" | "OVERDUE_CHARGE" | "FAILED_MESSAGE" | "CUSTOMER_AWAITING_RESPONSE" | "UNCONFIRMED_APPOINTMENT";
  title: string;
  /** Prefixo da data de cada item ("Prazo", "Vencimento"); null quando a fonte não traz data. */
  whenLabel: string | null;
  countLabel: string | null;
  urgent: boolean;
  path: string;
  moduleLabel: string;
  items: ActivityItem[];
};

const countLabel = (length: number) => (length >= ALERT_LIST_LIMIT ? `${ALERT_LIST_LIMIT}+` : String(length));

export function buildActivityGroups(source: ActivitySource | null | undefined, role: Role | null): ActivityGroup[] {
  if (!source) return [];
  const orders = source.overdueOrders?.items ?? [];
  const charges = source.overdueCharges?.items ?? [];
  const queue = source.operationalQueue ?? [];
  const ofType = (type: string) => queue.filter(item => item.type === type);
  const total = (key: ActivityGroup["key"]) => source.operationalQueueTotals?.[key];
  const label = (key: ActivityGroup["key"], listed: number) => (total(key) === undefined ? countLabel(listed) : String(total(key)));
  const queueLabel = (key: ActivityGroup["key"]) => (total(key) === undefined ? null : String(total(key)));
  const groups: ActivityGroup[] = [
    {
      key: "OVERDUE_CHARGE", title: "Cobranças vencidas", whenLabel: "Vencimento", urgent: true,
      countLabel: label("OVERDUE_CHARGE", charges.length), path: "/finances?view=charges&status=overdue", moduleLabel: "Financeiro",
      items: charges.map(item => ({ id: item.id, title: item.customer?.name?.trim() || "Cliente não identificado", detail: null, when: item.dueDate ?? null, route: `/finances?chargeId=${encodeURIComponent(item.id)}` })),
    },
    {
      key: "OVERDUE_SERVICE_ORDER", title: "O.S. atrasadas", whenLabel: "Prazo", urgent: true,
      countLabel: label("OVERDUE_SERVICE_ORDER", orders.length), path: "/service-orders?status=attention", moduleLabel: "Ordens de Serviço",
      items: orders.map(item => ({ id: item.id, title: item.title?.trim() || "Ordem de serviço", detail: item.customer?.name?.trim() || null, when: item.dueDate ?? null, route: `/service-orders?id=${encodeURIComponent(item.id)}` })),
    },
    {
      key: "FAILED_MESSAGE", title: "Mensagens com falha", whenLabel: null, urgent: true,
      countLabel: queueLabel("FAILED_MESSAGE"), path: "/whatsapp", moduleLabel: "WhatsApp",
      items: ofType("FAILED_MESSAGE").map(item => ({ id: item.id, title: item.title?.trim() || "Mensagem WhatsApp", detail: item.context?.trim() || null, when: null, route: "/whatsapp" })),
    },
    {
      key: "CUSTOMER_AWAITING_RESPONSE", title: "Conversas aguardando resposta", whenLabel: null, urgent: false,
      countLabel: queueLabel("CUSTOMER_AWAITING_RESPONSE"), path: "/whatsapp", moduleLabel: "WhatsApp",
      items: ofType("CUSTOMER_AWAITING_RESPONSE").map(item => ({ id: item.id, title: item.title?.trim() || "Conversa", detail: null, when: null, route: item.conversationId ? `/whatsapp?conversationId=${encodeURIComponent(item.conversationId)}` : "/whatsapp" })),
    },
    {
      key: "UNCONFIRMED_APPOINTMENT", title: "Agendamentos sem confirmação", whenLabel: "Horário", urgent: false,
      countLabel: queueLabel("UNCONFIRMED_APPOINTMENT"), path: "/appointments?status=pending-confirmation", moduleLabel: "Agenda",
      items: ofType("UNCONFIRMED_APPOINTMENT").map(item => ({ id: item.id, title: item.title?.trim() || "Agendamento", detail: null, when: item.startsAt ?? null, route: `/appointments?appointmentId=${encodeURIComponent(item.appointmentId ?? item.id)}` })),
    },
  ];
  return groups.filter(group => (group.items.length > 0 || (total(group.key) ?? 0) > 0) && canVisitMobileRoute(role, group.path));
}

/** Agrupa na ordem recebida (a da API), abrindo um grupo a cada mudança de dia. */
export function groupByDay<T>(items: readonly T[], dayOf: (item: T) => string): { day: string; items: T[] }[] {
  const days: { day: string; items: T[] }[] = [];
  for (const item of items) {
    const day = dayOf(item);
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

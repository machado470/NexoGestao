/**
 * Filtros que outras telas pedem pela URL (indicadores do Dashboard, alertas, Pessoas, Governança).
 * Cada função traduz o parâmetro para um filtro que a tela de destino já tem e que a API já aceita.
 * Valor desconhecido devolve null: a tela abre sem filtro, nunca com um filtro inventado.
 */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type ChargeStatusFilter = "PENDING" | "OVERDUE" | "PAID" | "CANCELED";
export function chargeStatusFromRoute(params: URLSearchParams): ChargeStatusFilter | null {
  const status = (params.get("status") ?? "").toLowerCase();
  if (status === "overdue") return "OVERDUE";
  if (status === "pending") return "PENDING";
  if (status === "paid") return "PAID";
  if (status === "canceled") return "CANCELED";
  return params.get("view") === "paid" ? "PAID" : null;
}

export type OrderRouteFilter = "open" | "in_progress" | "overdue" | "done" | "without_charge";
export function orderFilterFromRoute(params: URLSearchParams): OrderRouteFilter | null {
  const status = params.get("status");
  // "attention" é o nome que os alertas usam para O.S. atrasadas (OVERDUE_SERVICE_ORDER).
  if (status === "attention") return "overdue";
  return status === "open" || status === "in_progress" || status === "overdue" || status === "done" || status === "without_charge" ? status : null;
}

export type AppointmentRouteStatus = "SCHEDULED" | "CONFIRMED" | "DONE" | "CANCELED" | "NO_SHOW";
export function appointmentStatusFromRoute(params: URLSearchParams): AppointmentRouteStatus | null {
  const status = params.get("status");
  // "Sem confirmação" = ainda SCHEDULED.
  if (status === "pending-confirmation") return "SCHEDULED";
  return status === "SCHEDULED" || status === "CONFIRMED" || status === "DONE" || status === "CANCELED" || status === "NO_SHOW" ? status : null;
}

export function personIdFromRoute(params: URLSearchParams): string | null {
  const id = params.get("personId");
  return id && UUID.test(id) ? id : null;
}

/** F2 · Lote 9: a Equipe abre as O.S. sem responsável (?responsible=unassigned), filtro que a lista já tem. */
export function unassignedFromRoute(params: URLSearchParams): boolean {
  return params.get("responsible") === "unassigned";
}

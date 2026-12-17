import { canVisitMobileRoute } from "./mobile-navigation";
import { type Role } from "./rbac";
import { formatRecordedMoney } from "./organization-locale";
import { unwrapTrpcPayload } from "./query-helpers";
export type SearchResult = {
  id: string;
  type: "customer" | "appointment" | "serviceOrder" | "charge" | "product" | "service";
  title: string;
  subtitle?: string;
  route: string;
};
const paths = {
  customer: ["/customers", "customerId"],
  appointment: ["/appointments", "appointmentId"],
  serviceOrder: ["/service-orders", "id"],
  charge: ["/finances", "chargeId"],
  product: ["/inventory", "q"],
  service: ["/service-catalog", "q"],
} as const;
/** Produto e serviço abrem a lista já filtrada pelo código deles; os demais abrem o próprio registro. */
const searchedByCode = new Set<string>(["product", "service"]);
const chargeStatus: Record<string, string> = { PENDING: "Pendente", OVERDUE: "Vencida", PAID: "Paga", CANCELED: "Cancelada" };
export const searchGroups: readonly { type: SearchResult["type"]; label: string }[] = [
  { type: "customer", label: "Clientes" },
  { type: "serviceOrder", label: "Ordens de serviço" },
  { type: "appointment", label: "Agendamentos" },
  { type: "charge", label: "Cobranças" },
  { type: "service", label: "Serviços do catálogo" },
  { type: "product", label: "Produtos" },
];
const unavailableLabels: Record<string, string> = { products: "produtos", services: "serviços", charges: "cobranças" };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function collection(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!record(value) || depth > 4) return null;
  for (const key of ["items", "data", "rows", "results"])
    if (key in value) return collection(value[key], depth + 1);
  return null;
}
export function normalizeGlobalSearchResults(
  payload: unknown,
  role: Role | null
): { valid: boolean; results: SearchResult[]; unavailable?: string[] } {
  const raw = unwrapTrpcPayload(payload);
  let rows: unknown[];
  let unavailable: string[] = [];
  if (Array.isArray(raw)) rows = raw;
  else {
    const data = record(raw) && record(raw.data) ? raw.data : raw;
    if (!record(data)) return { valid: false, results: [] };
    const customers = collection(data.customers),
      orders = collection(data.serviceOrders);
    if (!customers || !orders) return { valid: false, results: [] };
    if (Array.isArray(data.unavailable))
      unavailable = data.unavailable.flatMap(area => typeof area === "string" && unavailableLabels[area] ? [unavailableLabels[area]] : []);
    rows = [
      ...customers
        .filter(record)
        .map(item => ({
          ...item,
          type: "customer",
          title: item.name,
          subtitle: item.phone,
        })),
      ...orders
        .filter(record)
        .map(item => ({
          ...item,
          type: "serviceOrder",
          title: item.title,
          subtitle: item.number ?? (record(item.customer) ? item.customer.name : undefined),
        })),
      ...(collection(data.charges) ?? []).filter(record).map(item => ({
        ...item,
        type: "charge",
        title: [item.customerName ?? "Cobrança", typeof item.amountCents === "number" && typeof item.currency === "string" ? formatRecordedMoney(item.amountCents, item.currency) : null].filter(Boolean).join(" · "),
        subtitle: [chargeStatus[String(item.status)], item.serviceOrderTitle].filter(Boolean).join(" · "),
      })),
      ...(collection(data.services) ?? []).filter(record).map(item => ({ ...item, type: "service", title: item.name, subtitle: item.code, code: item.code })),
      ...(collection(data.products) ?? []).filter(record).map(item => ({ ...item, type: "product", title: item.name, subtitle: item.sku, code: item.sku })),
    ];
  }
  const results: SearchResult[] = [];
  for (const row of rows) {
    if (
      !record(row) ||
      typeof row.type !== "string" ||
      !Object.prototype.hasOwnProperty.call(paths, row.type) ||
      typeof row.title !== "string"
    )
      continue;
    if (typeof row.id !== "string" && typeof row.id !== "number") continue;
    const id = String(row.id).trim();
    if (!id) continue;
    const type = row.type as SearchResult["type"],
      [path, key] = paths[type];
    const code = "code" in row && typeof row.code === "string" ? row.code.trim() : "";
    const route = `${path}?${new URLSearchParams({ [key]: searchedByCode.has(type) ? code || row.title : id })}`;
    if (!canVisitMobileRoute(role, route)) continue;
    results.push({
      id,
      type,
      title: row.title,
      subtitle: typeof row.subtitle === "string" ? row.subtitle : undefined,
      route,
    });
  }
  return unavailable.length ? { valid: true, results, unavailable } : { valid: true, results };
}

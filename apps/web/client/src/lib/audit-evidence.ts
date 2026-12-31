import { paymentMethodLabel } from "@/components/pos/pos-rules";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { getRoleLabel } from "@/lib/rbac";

const SENSITIVE = /(token|secret|password|senha|credential|authorization|cookie|api.?key|hash)/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
type Scalar = string | number | boolean | null;
const isScalar = (value: unknown): value is Scalar => value === null || ["string", "number", "boolean"].includes(typeof value);

export type AuditChange = { field: string; before?: Scalar; after?: Scalar };

/** Pares que o backend realmente grava: before/after, previousX/x, xBefore/xAfter e from/to. */
export function auditChanges(metadata: unknown): AuditChange[] {
  if (!isRecord(metadata)) return [];
  const changes: AuditChange[] = [];
  const push = (field: string, before: unknown, after: unknown) => {
    if (SENSITIVE.test(field) || changes.some(item => item.field === field)) return;
    if ((before !== undefined && !isScalar(before)) || (after !== undefined && !isScalar(after))) return;
    if (before === after) return;
    changes.push({ field, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) });
  };
  for (const [left, right] of [["before", "after"], ["from", "to"], ["previous", "current"]] as const) {
    const a = metadata[left], b = metadata[right];
    if (isRecord(a) || isRecord(b)) {
      const before = isRecord(a) ? a : {}, after = isRecord(b) ? b : {};
      for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) push(field, before[field], after[field]);
    } else if (a !== undefined && b !== undefined) push("valor", a, b);
  }
  for (const key of Object.keys(metadata)) {
    const suffix = /^(.+)Before$/.exec(key);
    if (suffix && `${suffix[1]}After` in metadata) push(suffix[1], metadata[key], metadata[`${suffix[1]}After`]);
    const prefix = /^previous([A-Z].*)$/.exec(key);
    if (prefix) {
      const field = prefix[1].charAt(0).toLowerCase() + prefix[1].slice(1);
      const next = [field, `new${prefix[1]}`, `next${prefix[1]}`].find(name => name in metadata);
      if (next) push(field, metadata[key], metadata[next]);
    }
  }
  return changes;
}

const FIELD_LABELS: Record<string, string> = {
  name: "Nome", email: "E-mail", phone: "Telefone", status: "Situação", role: "Papel", active: "Ativo", notes: "Observações",
  timezone: "Fuso horário", currency: "Moeda", priority: "Prioridade", amountCents: "Valor", dueDate: "Vencimento",
  startsAt: "Início", endsAt: "Fim", assignedToPersonId: "Responsável", title: "Título", description: "Descrição", address: "Endereço", valor: "Valor",
  reason: "Motivo", method: "Forma de pagamento", forAnother: "Caixa de outra pessoa", operatorUserId: "Operador do caixa (identificador)",
  openingCashCents: "Dinheiro na abertura", countedCashCents: "Dinheiro contado", expectedCashCents: "Dinheiro esperado", differenceCents: "Diferença", totalCents: "Total", creditCents: "Valor devolvido",
  previousRole: "Papel anterior", previouslyActive: "Ativo antes", units: "Unidades", damagedUnits: "Unidades com avaria", originalKind: "Tipo do lançamento", rows: "Linhas", format: "Formato",
  netCents: "Valor líquido do pedido", receivedCents: "Total recebido", refundedCents: "Total reembolsado", toChargeCents: "Saldo a cobrar", toReturnCents: "Saldo a devolver", paidCents: "Pago na cobrança",
  chargeStatus: "Situação da cobrança", chargeAmountCents: "Valor da cobrança", valueCents: "Valor que saiu do pedido", items: "Itens", chargeAdjusted: "Cobrança ajustada junto", customerName: "Cliente", customerId: "Identificador do cliente", salesOrderId: "Identificador do pedido", refundedAt: "Data do reembolso", reversedAt: "Desfeito em", expiresAt: "Validade", linkId: "Identificador do link",
  sessionId: "Identificador do caixa", refundId: "Identificador do reembolso", salesReturnId: "Identificador da devolução", movementId: "Identificador do lançamento", reversalId: "Identificador do estorno",
};
export const auditFieldLabel = (field: string) =>
  Object.prototype.hasOwnProperty.call(FIELD_LABELS, field) ? FIELD_LABELS[field] : field.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");

const ROLES = Object.fromEntries((["ADMIN", "MANAGER", "STAFF", "VIEWER", "CONTRACTOR"] as const).map(role => [role, getRoleLabel(role)]));
const CHARGE_STATUS = { PENDING: "Pendente", OVERDUE: "Vencida", PAID: "Paga", CANCELED: "Cancelada" };
const CODES: Record<string, Record<string, string>> = {
  status: CHARGE_STATUS, chargeStatus: CHARGE_STATUS,
  role: ROLES, previousRole: ROLES,
  method: paymentMethodLabel,
  originalKind: { SUPPLY: "Entrada de dinheiro", WITHDRAWAL: "Retirada de dinheiro" },
};
/** O valor como a pessoa lê: centavos em dinheiro e códigos conhecidos por nome. Código desconhecido aparece como foi gravado. */
export function auditFieldValue(field: string, value: Scalar | undefined, currency?: string): string {
  if (/Cents$/.test(field) && typeof value === "number") return formatRecordedMoney(value, currency, `${value} centavos`);
  const names = Object.prototype.hasOwnProperty.call(CODES, field) ? CODES[field] : null;
  return names && typeof value === "string" && Object.prototype.hasOwnProperty.call(names, value) ? names[value] : auditValue(value);
}

export function auditValue(value: Scalar | undefined): string {
  if (value === undefined) return "Não registrado";
  if (value === null || value === "") return "Vazio";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  return String(value);
}

/** Só leva a registros cujo tipo e parâmetro de abertura são conhecidos; os demais ficam sem atalho. */
export function auditRecordRoute(type: string | null | undefined, id: string | null | undefined): string | null {
  if (!type || !id) return null;
  const routes: Record<string, [string, string]> = {
    customer: ["/customers", "customerId"], serviceorder: ["/service-orders", "id"],
    appointment: ["/appointments", "appointmentId"], charge: ["/finances", "chargeId"], salesorder: ["/sales-orders", "order"],
  };
  const key = type.toLowerCase().replace(/[^a-z]/g, "");
  const target = Object.prototype.hasOwnProperty.call(routes, key) ? routes[key] : null;
  return target ? `${target[0]}?${new URLSearchParams({ [target[1]]: id })}` : null;
}

/** Agrupa na ordem recebida: a API já devolve do mais recente para o mais antigo. */
export function groupAuditByDay<T>(events: readonly T[], day: (event: T) => string): { day: string; events: T[] }[] {
  const groups: { day: string; events: T[] }[] = [];
  for (const event of events) {
    const label = day(event), last = groups[groups.length - 1];
    if (last?.day === label) last.events.push(event);
    else groups.push({ day: label, events: [event] });
  }
  return groups;
}

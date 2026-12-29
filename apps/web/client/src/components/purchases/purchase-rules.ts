import { formatOrganizationDate } from "@/lib/organization-locale";
import { amount, integer } from "@/pages/CommercePages";
import type { PurchaseOrder, PurchaseOrderListItem } from "@shared/commerce";

export type PurchaseStatus = PurchaseOrderListItem["status"];
export type LineDraft = { productId: string; quantity: string; cost: string };

/** `label` nomeia a contagem; `one`, uma compra. */
export const purchaseStatuses: readonly { key: PurchaseStatus; label: string; one: string; color: string; text: string }[] = [
  { key: "OPEN", label: "A receber", one: "A receber", color: "var(--accent-primary)", text: "var(--nx-brand-text,var(--accent-primary))" },
  { key: "PARTIALLY_RECEIVED", label: "Em parte", one: "Recebida em parte", color: "var(--warning)", text: "var(--warning)" },
  { key: "RECEIVED", label: "Recebidas", one: "Recebida", color: "var(--success)", text: "var(--success)" },
  { key: "CANCELED", label: "Canceladas", one: "Cancelada", color: "var(--text-muted)", text: "var(--text-secondary)" },
];
export const purchaseStatus = (status: PurchaseStatus) => purchaseStatuses.find(item => item.key === status)!;
export const toReceive = (status: PurchaseStatus) => status === "OPEN" || status === "PARTIALLY_RECEIVED";

/** A previsão é um dia civil gravado ao meio-dia UTC: comparar o dia, nunca o horário. */
export function expectedDelivery(order: Pick<PurchaseOrderListItem, "expectedAt" | "status">, today: string) {
  if (!order.expectedAt || !toReceive(order.status)) return null;
  const day = order.expectedAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return { label: day.split("-").reverse().join("/"), late: today !== "" && day < today };
}
/** Texto da entrega de uma compra a receber; vazio quando não há mais o que esperar. */
export function deliveryText(order: Pick<PurchaseOrderListItem, "expectedAt" | "status">, today: string) {
  if (!toReceive(order.status)) return null;
  const expected = expectedDelivery(order, today);
  return expected ? { text: expected.late ? `Atrasada desde ${expected.label}` : `Entrega em ${expected.label}`, late: expected.late } : { text: "Sem previsão de entrega", late: false };
}

/** F2 · Lote 7.1: condição de pagamento do formulário de compra; vazio mantém o comportamento anterior. */
export function purchasePaymentTerms(v: { condition: string; installments: string; firstDue: string; interval: string }) {
  if (!v.condition) return undefined;
  if (v.condition === "PREPAID") return { condition: "PREPAID" as const };
  const whole = (raw: string, min: number, max: number, label: string) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label}: de ${min} a ${max}.`);
    return n;
  };
  const installmentCount = whole(v.installments, 1, 60, "Parcelas");
  const firstDueDays = whole(v.firstDue, 0, 365, "Primeiro vencimento");
  return installmentCount === 1
    ? { condition: "ON_RECEIPT" as const, installmentCount, firstDueDays }
    : { condition: "ON_RECEIPT" as const, installmentCount, firstDueDays, intervalDays: whole(v.interval, 1, 180, "Intervalo entre parcelas") };
}
export function paymentTermsHint(condition: string) {
  if (condition === "PREPAID") return "Compra já paga: nenhum recebimento gera conta a pagar.";
  if (condition === "ON_RECEIPT") return "Cada recebimento gera as parcelas pelo valor recebido. Receber em partes não duplica a conta.";
  return "Sem condição informada, nenhuma conta a pagar é gerada.";
}
/** Condição registrada na compra, em uma frase. */
export function registeredTerms(order: Pick<PurchaseOrder, "paymentCondition" | "installmentCount" | "firstDueDays" | "intervalDays">) {
  if (order.paymentCondition === "PREPAID") return "Já paga. Nenhum recebimento gera conta a pagar.";
  if (order.paymentCondition !== "ON_RECEIPT" || !order.installmentCount) return "Condição não informada. Nenhuma conta a pagar é gerada.";
  const days = (count: number) => `${count} ${count === 1 ? "dia" : "dias"}`;
  const first = order.firstDueDays ? `${days(order.firstDueDays)} depois de cada recebimento` : "no dia de cada recebimento";
  return order.installmentCount === 1
    ? `A pagar em 1 parcela, ${first}.`
    : `A pagar em ${order.installmentCount} parcelas: a primeira ${first} e as demais a cada ${days(order.intervalDays ?? 0)}.`;
}

/** Total da compra enquanto se digita. Item incompleto ou inválido não entra na soma nem vira zero. */
export function purchaseDraftTotal(lines: readonly LineDraft[]) {
  let cents = 0, incomplete = 0;
  for (const line of lines) {
    try {
      if (!line.productId) throw new Error();
      cents += integer(line.quantity, 1) * amount(line.cost, true);
    } catch { incomplete += 1; }
  }
  return { cents, incomplete };
}

type PendingLine = Pick<PurchaseOrder["lines"][number], "id" | "sku" | "quantityOrdered" | "quantityReceived" | "unitCostCents">;
/** Itens informados no recebimento. Campo vazio ou zero não entra; passar do saldo a receber é erro. */
export function receiptLines(pending: readonly PendingLine[], quantities: Record<string, string>) {
  return pending
    .map(line => ({ line, raw: (quantities[line.id] ?? "").trim() }))
    .filter(({ raw }) => raw !== "" && raw !== "0")
    .map(({ line, raw }) => {
      const quantity = integer(raw, 1);
      if (quantity > line.quantityOrdered - line.quantityReceived) throw new Error(`${line.sku}: a quantidade excede o saldo a receber.`);
      return { lineId: line.id, quantity };
    });
}
/** Valor que entra no estoque pelo custo da compra; nulo enquanto o preenchimento está incompleto ou inválido. */
export function receiptValue(pending: readonly PendingLine[], quantities: Record<string, string>) {
  try {
    const cost = new Map(pending.map(line => [line.id, line.unitCostCents]));
    const lines = receiptLines(pending, quantities);
    return lines.length ? lines.reduce((sum, line) => sum + line.quantity * cost.get(line.lineId)!, 0) : null;
  } catch {
    return null;
  }
}

export const digits = (value: string) => value.replace(/\D/g, "");
export const centsToInput = (value: number) => (value / 100).toFixed(2).replace(".", ",");
export const shortDate = (value: string, timezone: string | undefined) => formatOrganizationDate(value, timezone, "data indisponível", { dateStyle: "short" });
export const plural = (count: number, one: string, many: string) => `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;

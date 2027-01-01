import { UNAVAILABLE_TIME, formatOrganizationDate } from "@/lib/organization-locale";
import { organizationToday } from "@/lib/local-date-time";
import { parseMoneyInputToCents } from "@/lib/money-input";
import type { CashSession, PosPaymentMethod, PosSaleDetail } from "@shared/pos";

export const paymentMethods = ["CASH", "PIX", "CARD", "TRANSFER", "OTHER"] as const satisfies readonly PosPaymentMethod[];
export const paymentMethodLabel: Record<PosPaymentMethod, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };
export const NO_CUSTOMER = "Venda sem cliente identificado";

/** Dinheiro digitado; aceita zero ("0", "0,00"). Vazio → null. */
export function moneyInput(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  if (/^0([,.]0{1,2})?$/.test(text)) return 0;
  return parseMoneyInputToCents(text);
}
export const centsInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
/** Quantidade inteira digitada; qualquer outra coisa → null. */
export const unitsInput = (value: string) => (/^\d{1,7}$/.test(value.trim()) ? Number(value.trim()) : null);

/** Desconto em reais ("12,34") ou em percentual do subtotal ("5%"). Vazio é zero; texto inválido → null. */
export function discountInput(value: string, subtotalCents: number): number | null {
  const text = value.trim();
  if (!text) return 0;
  const percent = /^(\d{1,3})(?:[,.](\d{1,2}))?\s*%$/.exec(text);
  const cents = percent ? Math.round((subtotalCents * Number(`${percent[1]}.${percent[2] ?? 0}`)) / 100) : moneyInput(text);
  return cents === null || cents > subtotalCents ? null : cents;
}

/** A quantidade fica como foi digitada: apagar para escrever outra não tira o produto da venda. */
export type SaleLine = { productId: string; sku: string; name: string; priceCents: number; available: number; quantity: string };
export type SaleDraft = {
  lines: SaleLine[];
  customer: { id: string; name: string } | null;
  discount: string;
  method: PosPaymentMethod | null;
  /** Dinheiro entregue pelo cliente. */
  tendered: string;
  /** Pagamento dividido: o valor de cada forma. null: uma forma só. */
  split: Partial<Record<PosPaymentMethod, string>> | null;
};
export const emptySale: SaleDraft = { lines: [], customer: null, discount: "", method: null, tendered: "", split: null };

export const unitsOf = (sale: Pick<SaleDraft, "lines">, productId: string) => unitsInput(sale.lines.find(line => line.productId === productId)?.quantity ?? "") ?? 0;

export function addProduct(sale: SaleDraft, product: Omit<SaleLine, "quantity">): SaleDraft {
  const quantity = String(unitsOf(sale, product.productId) + 1);
  const listed = sale.lines.some(line => line.productId === product.productId);
  return { ...sale, lines: listed ? sale.lines.map(line => (line.productId === product.productId ? { ...line, ...product, quantity } : line)) : [...sale.lines, { ...product, quantity }] };
}

/** A conta da venda e o que ainda impede finalizar. O servidor refaz a conta e tem a última palavra. */
export function settleSale(sale: SaleDraft, supervisor: boolean, money: (cents: number) => string) {
  const lines = sale.lines.map(line => ({ ...line, units: unitsInput(line.quantity) }));
  const subtotalCents = lines.reduce((sum, line) => sum + line.priceCents * (line.units ?? 0), 0);
  const discount = supervisor ? discountInput(sale.discount, subtotalCents) : 0;
  const discountCents = discount ?? 0;
  const totalCents = subtotalCents - discountCents;
  const parts = sale.split
    ? paymentMethods.flatMap(method => (sale.split![method]?.trim() ? [{ method, cents: moneyInput(sale.split![method]!) }] : []))
    : sale.method ? [{ method: sale.method, cents: totalCents as number | null }] : [];
  const missing = totalCents - parts.reduce((sum, part) => sum + (part.cents ?? 0), 0);
  const cash = parts.find(part => part.method === "CASH")?.cents ?? 0;
  const tendered = cash && sale.tendered.trim() ? moneyInput(sale.tendered) : null;
  const short = Boolean(cash && sale.tendered.trim() && (tendered === null || tendered < cash));
  const problem = !lines.length ? "Escolha um produto."
    : lines.some(line => !line.units || line.units > line.available) ? "Revise as quantidades."
    : discount === null ? "Revise o desconto."
    : totalCents <= 0 ? "O total precisa ser maior que zero."
    : parts.some(part => part.cents === null) ? "Revise os valores do pagamento."
    : !parts.length ? (sale.split ? "Informe quanto foi pago em cada forma." : "Escolha como o cliente vai pagar.")
    : missing > 0 ? `Faltam ${money(missing)}.`
    : missing < 0 ? `Passaram ${money(-missing)}.`
    : short ? "O dinheiro recebido não cobre o valor." : null;
  return {
    units: lines.reduce((sum, line) => sum + (line.units ?? 0), 0), subtotalCents, discountCents, totalCents, cash: cash > 0, problem,
    changeCents: tendered !== null && !short ? tendered - cash : 0,
    payments: parts.filter(part => part.cents).map(part => ({ method: part.method, amountCents: part.cents!, ...(part.method === "CASH" && tendered !== null ? { tenderedCents: tendered } : {}) })),
  };
}

export function lineProblem(line: SaleLine) {
  const units = unitsInput(line.quantity);
  if (!units) return "Informe a quantidade.";
  return units > line.available ? `Só há ${line.available.toLocaleString("pt-BR")} ${line.available === 1 ? "disponível" : "disponíveis"}.` : null;
}

const REFUSED = new Set(["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "PAYLOAD_TOO_LARGE", "UNPROCESSABLE_CONTENT", "TOO_MANY_REQUESTS"]);
/** O servidor recusou e nada foi gravado. Qualquer outra falha (rede, prazo, erro interno) deixa dúvida, e a dúvida é conferida. */
export function wasRefused(error: unknown) {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return Boolean(code && REFUSED.has(code));
}
export const isConflict = (error: unknown) => (error as { data?: { code?: string } } | null)?.data?.code === "CONFLICT";
export const refusalText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** "hoje às 10:26", "ontem às 16:02", "29/12 às 13:04", no fuso da empresa. */
export function when(at: string, timezone: string | undefined, now = new Date()) {
  if (!timezone) return UNAVAILABLE_TIME.toLocaleLowerCase("pt-BR");
  const time = formatOrganizationDate(at, timezone, "--:--", { hour: "2-digit", minute: "2-digit" });
  const day = organizationToday(timezone, new Date(at)), today = organizationToday(timezone, now);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return `${day === today ? "hoje" : day === yesterday ? "ontem" : `${day.slice(8)}/${day.slice(5, 7)}${day.slice(0, 4) === today.slice(0, 4) ? "" : `/${day.slice(0, 4)}`}`} às ${time}`;
}

export type Fact = { label: string; value: string; strong?: boolean; tone?: string };
export const minus = (text: string) => `−${text}`;
export function differenceText(cents: number, money: (cents: number) => string) {
  return cents === 0 ? "Sem diferença" : `${cents > 0 ? "Sobra" : "Falta"} de ${money(Math.abs(cents))}`;
}

/** A conta da gaveta. Com o caixa aberto, nada que revele o esperado: a contagem vem primeiro. */
export function drawerFacts(session: Pick<CashSession, "drawer" | "cash">, money: (cents: number) => string): Fact[] {
  const { cash, drawer } = session;
  const supplies = drawer.suppliesCents - drawer.reversedSuppliesCents, withdrawals = drawer.withdrawalsCents - drawer.reversedWithdrawalsCents;
  return [
    { label: "Fundo de troco", value: money(drawer.openingCents) },
    ...(cash ? [{ label: "Vendas em dinheiro", value: money(cash.cashSalesCents) }] : []),
    ...(supplies ? [{ label: "Entradas", value: money(supplies) }] : []),
    ...(withdrawals ? [{ label: "Retiradas", value: minus(money(withdrawals)) }] : []),
    ...(cash?.cashRefundsCents ? [{ label: "Reembolsos em dinheiro", value: minus(money(cash.cashRefundsCents)) }] : []),
    ...(cash ? [{ label: "Esperado na gaveta", value: money(cash.expectedCents), strong: true }] : []),
    ...(cash?.countedCents != null ? [{ label: "Contado", value: money(cash.countedCents) }] : []),
    ...(cash?.differenceCents != null ? [{ label: "Diferença", value: differenceText(cash.differenceCents, money), strong: true, tone: cash.differenceCents ? "var(--danger)" : "var(--success)" }] : []),
  ];
}

export const refundStatusLabel = { PENDING_CONFIRMATION: "A confirmar", CONFIRMED: "Confirmado", CANCELED: "Cancelado" } as const;
export const refundTone = { PENDING_CONFIRMATION: "var(--warning)", CONFIRMED: "var(--success)", CANCELED: "var(--text-secondary)" } as const;
export const canReturn = (sale: Pick<PosSaleDetail, "lines">) => sale.lines.some(line => line.returnedQuantity < line.quantity);

/** As quantidades digitadas na devolução: o que vai para o servidor, ou por que ainda não pode ir. */
export function returnedLines(sale: Pick<PosSaleDetail, "lines">, typed: Record<string, string>) {
  const lines = sale.lines.map(line => {
    const text = typed[line.id]?.trim() ?? "", left = line.quantity - line.returnedQuantity, units = text ? unitsInput(text) : 0;
    return { id: line.id, left, units, problem: units === null || units > left ? `No máximo ${left.toLocaleString("pt-BR")}.` : null };
  });
  const invalid = lines.some(line => line.problem);
  return { lines, invalid, chosen: invalid ? [] : lines.filter(line => line.units).map(line => ({ orderLineId: line.id, quantity: line.units! })) };
}

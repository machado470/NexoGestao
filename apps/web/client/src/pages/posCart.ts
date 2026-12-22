import { parseMoneyInputToCents } from "@/lib/money-input";

export type CartLine = { productId: string; sku: string; name: string; priceCents: number; quantity: number; available: number };
export type PaymentDraft = { method: "CASH" | "PIX" | "CARD" | "TRANSFER" | "OTHER"; amount: string; tendered: string };

/** Money typed by the operator; accepts zero ("0", "0,00"). Empty → null. */
export function moneyInput(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  if (/^0([,.]0{1,2})?$/.test(text)) return 0;
  return parseMoneyInputToCents(text);
}

export const centsInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

export function addToCart(cart: CartLine[], product: Omit<CartLine, "quantity">): CartLine[] {
  const found = cart.find(l => l.productId === product.productId);
  if (found) return cart.map(l => (l.productId === product.productId ? { ...l, quantity: l.quantity + 1 } : l));
  return [...cart, { ...product, quantity: 1 }];
}

/** Desconto em centavos para um percentual do subtotal (atalho do supervisor; a API valida o valor final). */
export function discountForPercent(subtotalCents: number, percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(subtotalCents, Math.round((subtotalCents * Math.min(percent, 100)) / 100));
}

export function cartTotals(cart: CartLine[], discountCents: number) {
  const subtotalCents = cart.reduce((n, l) => n + l.priceCents * l.quantity, 0);
  return { subtotalCents, discountCents, totalCents: Math.max(0, subtotalCents - discountCents) };
}

/**
 * Validates the payments against the total and builds the API payload. Returns the remaining amount (positive =
 * missing, negative = too much), the change for cash and an error message when it cannot be finalized.
 */
export function settlePayments(payments: PaymentDraft[], totalCents: number) {
  const parsed = payments.map(p => ({ method: p.method, amountCents: moneyInput(p.amount), tenderedCents: p.method === "CASH" ? moneyInput(p.tendered) : null }));
  const invalid = parsed.find(p => p.amountCents === null || p.amountCents <= 0);
  const paid = parsed.reduce((n, p) => n + (p.amountCents ?? 0), 0);
  const cash = parsed.filter(p => p.method === "CASH");
  const tenderedShort = cash.find(p => p.tenderedCents !== null && p.amountCents !== null && p.tenderedCents < p.amountCents);
  const changeCents = cash.reduce((n, p) => n + (p.tenderedCents !== null && p.amountCents !== null && p.tenderedCents >= p.amountCents ? p.tenderedCents - p.amountCents : 0), 0);
  const remainingCents = totalCents - paid;
  const error = !payments.length
    ? "Informe ao menos uma forma de pagamento."
    : invalid
      ? "Há forma de pagamento sem valor válido (use 12,34)."
      : cash.length > 1
        ? "Use uma única linha de dinheiro."
        : tenderedShort
          ? "O valor recebido em dinheiro é menor que o valor pago em dinheiro."
          : remainingCents !== 0
            ? remainingCents > 0
              ? "Os pagamentos ainda não cobrem o total."
              : "Os pagamentos ultrapassam o total. Use o troco do dinheiro em vez de pagar a mais."
            : null;
  return {
    remainingCents,
    changeCents,
    error,
    payload: error
      ? null
      : parsed.map(p => ({ method: p.method, amountCents: p.amountCents!, ...(p.method === "CASH" && p.tenderedCents !== null ? { tenderedCents: p.tenderedCents } : {}) })),
  };
}

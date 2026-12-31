import type { ClosingPreview, OrderMoney, SalesOrder } from "@shared/commerce";

export type ClosingAction = "CANCEL" | "RETURN";
type Line = SalesOrder["lines"][number];
export type ClosingRows = Record<string, { units: string; damaged: string }>;
export type ClosingFact = { label: string; value: string; tone?: "warning"; strong?: boolean };

/** Quanto do item ainda pode sair do pedido: o que falta enviar, ou o que foi enviado e não voltou. */
export const closingLimit = (action: ClosingAction, line: Line) =>
  action === "CANCEL" ? line.quantity - line.shippedQuantity - line.canceledQuantity : line.shippedQuantity - line.returnedQuantity;

const whole = (value: string) => (!value.trim() ? 0 : /^\d{1,7}$/.test(value.trim()) ? Number(value) : NaN);

/** O que a pessoa informou, conferido item a item. `problems` aponta cada campo que não vale. */
export function readRows(action: ClosingAction, lines: readonly Line[], rows: ClosingRows) {
  const problems: Record<string, string> = {}, chosen: Array<{ orderLineId: string; units: number; damaged: number }> = [];
  for (const line of lines) {
    const units = whole(rows[line.id]?.units ?? ""), damaged = action === "RETURN" ? whole(rows[line.id]?.damaged ?? "") : 0, limit = closingLimit(action, line);
    if (Number.isNaN(units + damaged)) problems[line.id] = "Use só números inteiros.";
    else if (units + damaged > limit) problems[line.id] = `Até ${limit} no total.`;
    else if (units + damaged) chosen.push({ orderLineId: line.id, units, damaged });
  }
  const sum = (of: (row: (typeof chosen)[number]) => number) => chosen.reduce((total, row) => total + of(row), 0);
  return { problems, chosen, valid: !Object.keys(problems).length, units: sum(row => row.units + row.damaged), damaged: sum(row => row.damaged) };
}
export type ClosingChoice = ReturnType<typeof readRows>;

export const previewLines = (choice: ClosingChoice) => choice.chosen.map(row => ({ orderLineId: row.orderLineId, quantity: row.units + row.damaged }));
export const returnLines = (choice: ClosingChoice) => choice.chosen.flatMap(row => [
  ...(row.units ? [{ orderLineId: row.orderLineId, quantity: row.units, condition: "SELLABLE" as const }] : []),
  ...(row.damaged ? [{ orderLineId: row.orderLineId, quantity: row.damaged, condition: "DAMAGED" as const }] : []),
]);

/** Como a cobrança fica depois do ajuste, pelo valor correto que a API calculou. */
export function adjustedCharge(charge: Pick<NonNullable<OrderMoney["charge"]>, "correctCents" | "paidCents">, money: (cents: number) => string) {
  if (!charge.correctCents) return { result: "cancelada", action: "Cancelar a cobrança" };
  return charge.correctCents === charge.paidCents
    ? { result: `${money(charge.correctCents)}, paga`, action: `Fechar a cobrança em ${money(charge.correctCents)}` }
    : { result: money(charge.correctCents), action: `Ajustar para ${money(charge.correctCents)}` };
}

/** O efeito da operação, linha por linha, antes de confirmar. Os valores são os da prévia da API. */
export function closingEffect(action: ClosingAction, choice: ClosingChoice, preview: ClosingPreview, money: (cents: number) => string): ClosingFact[] {
  const { before, after } = preview, sellable = choice.units - choice.damaged;
  return [
    ...(action === "CANCEL" ? [{ label: "Estoque liberado", value: `${choice.units} un.` }] : [
      ...(sellable ? [{ label: "Volta para venda", value: `${sellable} un.` }] : []),
      ...(choice.damaged ? [{ label: "Vai para avariados", value: `${choice.damaged} un.`, tone: "warning" as const }] : []),
    ]),
    { label: "Valor líquido", value: `${money(before.netCents)} → ${money(after.netCents)}` },
    ...(after.charge?.suspended ? [{ label: "Cobrança, com o ajuste", value: `${money(after.charge.amountCents)} → ${adjustedCharge(after.charge, money).result}` }] : []),
    ...(after.toReturnCents ? [{ label: "Saldo a devolver", value: money(after.toReturnCents), tone: "warning" as const, strong: true }] : []),
  ];
}

/** O botão diz o que vai acontecer, inclusive com a cobrança. */
export function closingLabel(action: ClosingAction, choice: ClosingChoice, preview: ClosingPreview | null) {
  const verb = preview?.status === "CANCELED" ? "Cancelar pedido" : `${action === "CANCEL" ? "Cancelar" : "Devolver"}${choice.units ? ` ${choice.units} un.` : ""}`;
  const charge = preview?.after.charge;
  return charge?.suspended ? `${verb}${charge.correctCents ? " e ajustar cobrança" : " e a cobrança"}` : verb;
}

/** O que já aconteceu com cada item, em palavras. */
export function lineFacts(line: Line, status: SalesOrder["status"], damaged: number) {
  const pending = closingLimit("CANCEL", line);
  return [
    line.shippedQuantity ? `${line.shippedQuantity} enviada(s)` : "",
    line.returnedQuantity ? `${line.returnedQuantity} devolvida(s)${damaged ? ` (${damaged} com avaria)` : ""}` : "",
    line.canceledQuantity ? `${line.canceledQuantity} cancelada(s)` : "",
    status === "OPEN" && pending ? `${pending} por enviar` : "",
  ].filter(Boolean).join(", ");
}

/** Do valor original ao líquido. Só entram as parcelas que existem. */
export function valueParts(order: Pick<SalesOrder, "subtotalCents" | "discountCents" | "shippingCents" | "totalCents" | "money">, money: (cents: number) => string): ClosingFact[] {
  const changed = Boolean(order.money && order.money.netCents !== order.money.originalCents);
  return [
    { label: "Itens", value: money(order.subtotalCents) },
    ...(order.discountCents ? [{ label: "Desconto", value: `−${money(order.discountCents)}` }] : []),
    ...(order.shippingCents ? [{ label: "Frete", value: money(order.shippingCents) }] : []),
    { label: order.money ? "Valor original" : "Total", value: money(order.totalCents), strong: true },
    ...(changed && order.money?.canceledCents ? [{ label: "Cancelado", value: `−${money(order.money.canceledCents)}` }] : []),
    ...(changed && order.money?.returnedCents ? [{ label: "Devolvido", value: `−${money(order.money.returnedCents)}` }] : []),
    ...(changed && order.money ? [{ label: "Valor líquido", value: money(order.money.netCents), strong: true }] : []),
  ];
}

export function moneyFacts(money: OrderMoney, format: (cents: number) => string): ClosingFact[] {
  return [
    { label: "Total recebido", value: format(money.receivedCents) },
    { label: "Total reembolsado", value: format(money.refundedCents) },
    ...(money.refundToCheckCents ? [{ label: "Reembolso a conferir", value: format(money.refundToCheckCents), tone: "warning" as const }] : []),
    { label: "Saldo a cobrar", value: `${format(money.toChargeCents)}${money.charge?.suspended ? ", suspenso" : ""}`, strong: true, ...(money.charge?.suspended ? { tone: "warning" as const } : {}) },
    { label: "Saldo a devolver", value: format(money.toReturnCents), strong: true, ...(money.toReturnCents ? { tone: "warning" as const } : {}) },
  ];
}

import type { SalesOrder } from "@shared/commerce";
import { formatRecordedMoney } from "./organization-locale";

export type JourneyStep = { label: string; detail: string; state: "done" | "current" | "todo" | "alert" };

const total = (order: Pick<SalesOrder, "lines">, of: (line: SalesOrder["lines"][number]) => number) => order.lines.reduce((sum, line) => sum + of(line), 0);

/**
 * Jornada do pedido pelos fatos registrados: reserva, envio e cobrança. Não existe registro de entrega ao
 * cliente, então a jornada termina no envio. Pedido cancelado não tem jornada.
 */
export function salesJourney(order: Pick<SalesOrder, "status" | "channel" | "lines" | "charges" | "money">): JourneyStep[] | null {
  if (order.status === "CANCELED") return null;
  const kept = total(order, line => line.quantity - (line.canceledQuantity ?? 0));
  const shipped = total(order, line => line.shippedQuantity);
  const returned = total(order, line => line.returnedQuantity);
  const complete = order.status === "FULFILLED";
  const charge = order.charges.find(item => item.status !== "CANCELED");
  const steps: JourneyStep[] = [
    { label: "Registrado", detail: complete ? "estoque baixado" : "estoque reservado", state: "done" },
    { label: "Enviado", detail: shipped ? `${shipped} de ${kept} un.` : "aguarda separação", state: complete ? "done" : "current" },
  ];
  if (order.channel === "POS") steps.push({ label: "Recebido", detail: "no caixa do PDV", state: "done" });
  else if (order.money?.charge?.suspended) steps.push({ label: "Cobrança suspensa", detail: "espera ajuste", state: "alert" });
  else if (charge) steps.push({ label: charge.status === "PAID" ? "Pago" : charge.status === "OVERDUE" ? "Vencido" : "A receber", detail: "no Financeiro", state: charge.status === "PAID" ? "done" : charge.status === "OVERDUE" ? "alert" : "current" });
  else steps.push({ label: "Cobrança", detail: "não gerada", state: "todo" });
  if (returned) steps.push({ label: "Devolvido", detail: `${returned} un.`, state: "alert" });
  return steps;
}

export type NextStep = { kind: "adjust-charge" | "refund" | "pick" | "ship-rest" | "charge" | "await-payment" | "overdue" | "identify-customer" | "done"; label: string; detail: string };

/**
 * F2 · Lote 6 — próxima ação do pedido, só com os fatos registrados (envios, cobranças, cliente, canal e, desde o Lote A,
 * os valores calculados pela API). Não decide nada: aponta a etapa que já existe no sistema. O dinheiro do cliente vem
 * antes: cobrança acima do devido e saldo a devolver valem até para pedido cancelado.
 */
export function salesNextStep(order: Pick<SalesOrder, "status" | "channel" | "lines" | "charges" | "customer" | "currency" | "money">): NextStep | null {
  const money = order.money, value = (cents: number) => formatRecordedMoney(cents, order.currency);
  if (money?.charge?.suspended)
    return {
      kind: "adjust-charge", label: "Ajustar a cobrança",
      detail: `${money.netCents ? `O pedido agora vale ${value(money.netCents)}` : "O pedido não tem mais valor a cobrar"}, e a cobrança está em ${value(money.charge.amountCents)}. Lembrete, link e recebimento ficam parados até o ajuste.`,
    };
  if (money?.toReturnCents) return { kind: "refund", label: `Devolver ${value(money.toReturnCents)} ao cliente`, detail: "O cliente pagou mais do que o pedido vale agora. O reembolso é registrado no Financeiro." };
  if (order.status === "CANCELED") return null;
  const pending = total(order, line => Math.max(0, line.quantity - (line.canceledQuantity ?? 0) - line.shippedQuantity));
  const shipped = total(order, line => line.shippedQuantity);
  if (order.status === "OPEN") {
    return shipped
      ? { kind: "ship-rest", label: "Enviar o restante", detail: `${pending} un. ainda reservadas aguardam envio.` }
      : { kind: "pick", label: "Separar e enviar", detail: `${pending} un. reservadas aguardam separação.` };
  }
  if (order.channel === "POS") return { kind: "done", label: "Venda concluída", detail: "Recebida no caixa do PDV." };
  const charge = order.charges.find(item => item.status !== "CANCELED");
  if (!charge) {
    if (money && !money.toChargeCents) return { kind: "done", label: "Pedido concluído", detail: "Não há valor a cobrar." };
    const due = money ? ` de ${value(money.toChargeCents)}` : "";
    return order.customer
      ? { kind: "charge", label: `Gerar a cobrança${due}`, detail: "O pedido foi enviado e ainda não tem cobrança." }
      : { kind: "identify-customer", label: "Informar o cliente", detail: "O pedido foi enviado sem cliente. Sem ele, não há como cobrar." };
  }
  if (charge.status === "PAID") return { kind: "done", label: "Pedido concluído", detail: "Enviado e pago." };
  if (charge.status === "OVERDUE") return { kind: "overdue", label: "Cobrança vencida", detail: "Acompanhe o recebimento no Financeiro." };
  return { kind: "await-payment", label: "Aguardar o pagamento", detail: "A cobrança está no Financeiro." };
}

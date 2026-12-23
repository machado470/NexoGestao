import type { SalesOrder } from "@shared/commerce";

export type JourneyStep = { label: string; detail: string; state: "done" | "current" | "todo" | "alert" };

/**
 * Jornada do pedido pelos fatos registrados: reserva, envio e cobrança. Não existe registro de entrega ao
 * cliente, então a jornada termina no envio. Pedido cancelado não tem jornada.
 */
export function salesJourney(order: Pick<SalesOrder, "status" | "channel" | "lines" | "charges">): JourneyStep[] | null {
  if (order.status === "CANCELED") return null;
  const ordered = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  const shipped = order.lines.reduce((sum, line) => sum + line.shippedQuantity, 0);
  const returned = order.lines.reduce((sum, line) => sum + line.returnedQuantity, 0);
  const complete = order.status === "FULFILLED";
  const charge = order.charges.find(item => item.status !== "CANCELED");
  const steps: JourneyStep[] = [
    { label: "Registrado", detail: complete ? "estoque baixado" : "estoque reservado", state: "done" },
    { label: "Enviado", detail: shipped ? `${shipped} de ${ordered} un.` : "aguarda separação", state: complete ? "done" : "current" },
  ];
  if (order.channel === "POS") steps.push({ label: "Recebido", detail: "no caixa do PDV", state: "done" });
  else if (charge) steps.push({ label: charge.status === "PAID" ? "Pago" : charge.status === "OVERDUE" ? "Vencido" : "A receber", detail: "no Financeiro", state: charge.status === "PAID" ? "done" : charge.status === "OVERDUE" ? "alert" : "current" });
  else steps.push({ label: "Cobrança", detail: "não gerada", state: "todo" });
  if (returned) steps.push({ label: "Devolvido", detail: `${returned} un.`, state: "alert" });
  return steps;
}

export type NextStep = { kind: "pick" | "ship-rest" | "charge" | "await-payment" | "overdue" | "identify-customer" | "done"; label: string; detail: string };

/**
 * F2 · Lote 6 — próxima ação do pedido, só com os fatos registrados (envios, cobranças, cliente e canal).
 * Não decide nada: aponta a etapa que já existe no sistema.
 */
export function salesNextStep(order: Pick<SalesOrder, "status" | "channel" | "lines" | "charges" | "customer">): NextStep | null {
  if (order.status === "CANCELED") return null;
  const pending = order.lines.reduce((sum, line) => sum + Math.max(0, line.quantity - line.shippedQuantity), 0);
  const shipped = order.lines.reduce((sum, line) => sum + line.shippedQuantity, 0);
  if (order.status === "OPEN") {
    return shipped
      ? { kind: "ship-rest", label: "Enviar o restante", detail: `${pending} un. ainda reservadas aguardam envio.` }
      : { kind: "pick", label: "Separar e enviar", detail: `${pending} un. reservadas aguardam separação.` };
  }
  if (order.channel === "POS") return { kind: "done", label: "Venda concluída", detail: "Recebida no caixa do PDV." };
  const charge = order.charges.find(item => item.status !== "CANCELED");
  if (!charge) {
    return order.customer
      ? { kind: "charge", label: "Gerar a cobrança", detail: "O pedido foi enviado e ainda não tem cobrança." }
      : { kind: "identify-customer", label: "Pedido enviado", detail: "Sem cliente identificado, não há cobrança a gerar." };
  }
  if (charge.status === "PAID") return { kind: "done", label: "Pedido concluído", detail: "Enviado e pago." };
  if (charge.status === "OVERDUE") return { kind: "overdue", label: "Cobrança vencida", detail: "Acompanhe o recebimento no Financeiro." };
  return { kind: "await-payment", label: "Aguardar o pagamento", detail: "A cobrança está no Financeiro." };
}

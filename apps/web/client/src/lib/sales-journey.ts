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

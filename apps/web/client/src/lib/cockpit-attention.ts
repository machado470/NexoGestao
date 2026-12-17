export type CockpitAttention = { key: string; title: string; detail: string; route: string | null; action: string };

type Facts = {
  failedMessages: number | null;
  failedDeliveries: number | null;
  subscriptionStatus: string | null;
};
type Outbox = { failed: number; stalled: number; delayed: number };

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;

/**
 * O que as fontes da empresa registraram como falha ou atraso. Contagem ausente não vira zero nem
 * alerta: a própria seção da fonte diz que não está disponível.
 */
export function cockpitAttention(facts: Facts, outbox: Outbox | null): CockpitAttention[] {
  const items: CockpitAttention[] = [];
  if (outbox?.failed) items.push({ key: "outbox-failed", title: plural(outbox.failed, "evento falhou", "eventos falharam"), detail: "As tentativas automáticas terminaram sem sucesso.", route: "#cockpit-outbox", action: "Ver fila" });
  if (outbox?.stalled) items.push({ key: "outbox-stalled", title: plural(outbox.stalled, "evento interrompido", "eventos interrompidos"), detail: "O processamento começou e não terminou no tempo esperado.", route: "#cockpit-outbox", action: "Ver fila" });
  if (outbox?.delayed) items.push({ key: "outbox-delayed", title: plural(outbox.delayed, "evento atrasado", "eventos atrasados"), detail: "Ainda na fila além do tempo esperado.", route: "#cockpit-outbox", action: "Ver fila" });
  if (facts.failedDeliveries) items.push({ key: "webhooks", title: plural(facts.failedDeliveries, "entrega de webhook com falha", "entregas de webhook com falha"), detail: "O endereço de destino não confirmou o recebimento.", route: null, action: "" });
  if (facts.failedMessages) items.push({ key: "whatsapp", title: plural(facts.failedMessages, "mensagem com falha", "mensagens com falha"), detail: "Mensagens de WhatsApp que não foram enviadas.", route: "/whatsapp", action: "Abrir WhatsApp" });
  if (facts.subscriptionStatus === "PAST_DUE" || facts.subscriptionStatus === "SUSPENDED")
    items.push({ key: "billing", title: facts.subscriptionStatus === "PAST_DUE" ? "Pagamento da assinatura pendente" : "Assinatura suspensa", detail: "Registro da assinatura da empresa no Nexo.", route: "/billing", action: "Ver assinatura" });
  return items;
}

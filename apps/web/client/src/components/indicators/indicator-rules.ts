import { plural } from "@/components/purchases/purchase-rules";
import type { SalesIndicator, SalesIndicatorOrder, SalesIndicatorRecord, SalesIndicatorSummary, StockAging } from "@shared/commerce";

type Entry = SalesIndicatorOrder["history"][number];
export const NO_CUSTOMER = "Venda sem cliente identificado";

/** Os quatro números, na ordem da tela, com a regra que cada um segue (Plano Mestre, seção 24.3). */
export const indicators: readonly { key: SalesIndicator; label: string; color: string; one: string; many: string; rule: string }[] = [
  { key: "registered", label: "Registradas", color: "var(--accent-primary)", one: "pedido", many: "pedidos", rule: "Pedidos e vendas do PDV não cancelados, pela data de registro. É o total do pedido, já com desconto e frete." },
  { key: "shipped", label: "Enviadas", color: "var(--nx-info,var(--info))", one: "envio", many: "envios", rule: "Valor das peças que saíram, pela data de cada envio, inclusive parcial. Desconta a parte do desconto que cabe a elas e não soma o frete. Pedidos de antes do registro de envios entram pela data em que foram concluídos." },
  { key: "received", label: "Recebidas", color: "var(--success)", one: "recebimento", many: "recebimentos", rule: "Pagamentos de cobranças de pedidos e recebimentos do PDV, menos os estornos já confirmados, cada um na sua data. Estorno a confirmar não desconta. Uma venda do PDV não gera cobrança, então nada é somado duas vezes." },
  { key: "returned", label: "Devolvidas", color: "var(--danger)", one: "devolução", many: "devoluções", rule: "Devoluções pela data de registro, pelo crédito sugerido. Só diminuem Recebidas quando o estorno é confirmado." },
];
export const indicatorOf = (key: SalesIndicator) => indicators.find(item => item.key === key)!;

export const percent = (value: number) => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const monthPart = (month: string, style: "long" | "short") =>
  new Intl.DateTimeFormat("pt-BR", { month: style, timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
export const monthName = (month: string) => monthPart(month, "long");
const shortMonth = (month: string) => `${monthPart(month, "short").replace(".", "")}.`;

/** Sem base no mês anterior não há percentual. Menos devolução é bom; menos do resto, não. */
export function comparison(metric: SalesIndicator, summary: Pick<SalesIndicatorSummary, "changePct" | "previousCents">, previousMonth: string) {
  if (summary.changePct === null) return { text: summary.previousCents === 0 ? `Nada em ${monthName(previousMonth)}` : `Sem base em ${monthName(previousMonth)}`, tone: undefined };
  const good = metric === "returned" ? summary.changePct <= 0 : summary.changePct >= 0;
  return { text: `${summary.changePct >= 0 ? "+" : "−"}${percent(Math.abs(summary.changePct))} sobre ${shortMonth(previousMonth)}`, tone: good ? "var(--success)" : "var(--danger)" };
}

/** Melhor dia pelo valor; empate fica com o primeiro. */
export function bestDay(days: SalesIndicatorSummary["days"]) {
  return days.reduce<{ day: number; cents: number } | null>((best, item, index) => ((item.cents ?? 0) > (best?.cents ?? 0) ? { day: index + 1, cents: item.cents! } : best), null);
}

export const methodLabel = { PIX: "Pix", CASH: "Dinheiro", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outra forma" } as const;
const units = (count: number) => `${count.toLocaleString("pt-BR")} un.`;
const isRefund = (kind: Entry["kind"]) => kind === "REFUND" || kind === "POS_REFUND";
const returned = (count: number, damaged: number) =>
  `${units(count)}, ${!damaged ? "volta ao estoque" : damaged === count ? "com avaria" : `${damaged.toLocaleString("pt-BR")} com avaria`}`;

export function sourceLabel(kind: Entry["kind"], pos: boolean) {
  if (kind === "SHIPMENT") return pos ? "Saída no PDV" : "Envio";
  return { ORDER: "Pedido", POS_SALE: "Venda no PDV", PAYMENT: "Pagamento", POS_PAYMENT: "Pagamento no PDV", REFUND: "Estorno", POS_REFUND: "Estorno", RETURN: "Devolução" }[kind];
}

/** O que a linha da lista diz sobre o registro, ao lado do valor. */
export function recordNote(metric: SalesIndicator, record: Pick<SalesIndicatorRecord, "kind" | "units" | "orderUnits" | "damagedUnits" | "method">) {
  if (metric === "received") {
    const method = record.method ? methodLabel[record.method] : "";
    return isRefund(record.kind) ? { text: `Estorno confirmado, ${method}`, tone: "var(--danger)" } : { text: method, tone: undefined };
  }
  if (metric === "returned") return { text: returned(record.units, record.damagedUnits), tone: undefined };
  if (metric === "shipped" && record.units < record.orderUnits) return { text: `Envio parcial, ${record.units.toLocaleString("pt-BR")} de ${units(record.orderUnits)}`, tone: "var(--warning)" };
  return { text: units(record.units), tone: undefined };
}

/** "61 pedidos, R$ X" ou "17 recebimentos e 2 estornos, R$ X líquidos". */
export function listText(metric: SalesIndicator, list: { records: number; refunds: number }, value: string) {
  const { one, many } = indicatorOf(metric);
  const counted = plural(list.records, one, many);
  return list.refunds ? `${counted} e ${plural(list.refunds, "estorno", "estornos")}, ${value} líquidos` : `${counted}, ${value}`;
}

/** A conta de um registro, linha por linha. A última é o que entra no número. */
export function calculation(order: Pick<SalesIndicatorOrder, "subtotalCents" | "discountCents" | "shippingCents" | "canceledCents" | "pos">, entry: Pick<Entry, "metric" | "kind" | "cents" | "grossCents" | "method">, money: (cents: number) => string) {
  const discount = entry.grossCents - entry.cents;
  const total = (label: string) => ({ label, value: money(entry.cents), total: true });
  const line = (label: string, value: string) => ({ label, value, total: false });
  if (entry.metric === "registered")
    return [
      line("Itens", money(order.subtotalCents)),
      ...(order.discountCents ? [line("Desconto", money(-order.discountCents))] : []),
      ...(order.shippingCents ? [line("Frete", money(order.shippingCents))] : []),
      ...(order.canceledCents ? [line("Itens cancelados", money(-order.canceledCents))] : []),
      total("Conta em Registradas"),
    ];
  if (entry.metric === "shipped")
    return [
      line("Peças enviadas", money(entry.grossCents)),
      ...(order.discountCents ? [line("Desconto proporcional", money(-discount))] : []),
      ...(order.shippingCents ? [line("Frete do pedido", "não entra")] : []),
      total("Conta em Enviadas"),
    ];
  if (entry.metric === "returned")
    return [line("Peças devolvidas", money(entry.grossCents)), ...(discount ? [line("Desconto proporcional", money(-discount))] : []), total("Conta em Devolvidas")];
  const method = entry.method ? [line("Forma", methodLabel[entry.method])] : [];
  return isRefund(entry.kind)
    ? [line("Devolvido ao cliente", money(-entry.cents)), ...method, total("Desconta de Recebidas")]
    : [line(order.pos ? "Recebido no caixa" : "Pagamento da cobrança", money(entry.cents)), ...method, total("Conta em Recebidas")];
}

/** O registro de origem e a tela que o abre. */
export function originLink(order: Pick<SalesIndicatorOrder, "id" | "pos">, entry: Pick<Entry, "kind" | "id" | "chargeId">) {
  const orderHref = `/sales-orders?order=${order.id}`;
  if (order.pos) return { label: "Abrir venda no PDV", href: `/pos?view=sales&sale=${order.id}`, isOrder: false };
  if (entry.kind === "SHIPMENT") return { label: "Abrir envio", href: `/picking?shipment=${entry.id}`, isOrder: false };
  if ((entry.kind === "PAYMENT" || entry.kind === "REFUND") && entry.chargeId) return { label: "Abrir cobrança", href: `/finances?chargeId=${encodeURIComponent(entry.chargeId)}`, isOrder: false };
  if (entry.kind === "RETURN") return { label: "Abrir devolução no pedido", href: orderHref, isOrder: true };
  return { label: "Abrir pedido", href: orderHref, isOrder: true };
}

/** O que aconteceu com o pedido, em ordem. Um fato só conta em um mês; o que está a confirmar ainda não conta. */
export function orderHistory(order: Pick<SalesIndicatorOrder, "history" | "pendingRefunds" | "units" | "pos">, month: string) {
  let shipped = 0;
  const facts = order.history.map(entry => {
    const before = shipped;
    if (entry.metric === "shipped") shipped += entry.units;
    const label = entry.metric === "registered" ? "Registrado"
      : entry.metric === "shipped" ? (order.pos ? "Entregue no caixa" : entry.units >= order.units ? "Enviado" : before && shipped >= order.units ? "Enviado o restante" : "Enviado em parte")
      : entry.metric === "returned" ? "Devolvido" : isRefund(entry.kind) ? "Estorno confirmado" : "Recebido";
    const note = entry.metric === "registered" ? plural(order.units, "unidade", "unidades")
      : entry.metric === "shipped" ? `${entry.units.toLocaleString("pt-BR")} de ${units(order.units)}`
      : entry.metric === "returned" ? returned(entry.units, entry.damagedUnits) : entry.method ? methodLabel[entry.method] : "";
    return { key: `${entry.metric}:${entry.id}`, label, note, at: entry.at, cents: entry.cents, color: indicatorOf(entry.metric).color, counts: `Conta em ${monthName(entry.month)}${entry.month.slice(0, 4) === month.slice(0, 4) ? "" : ` de ${entry.month.slice(0, 4)}`}`, here: entry.month === month };
  });
  const waiting = order.pendingRefunds.map(refund => ({
    key: `pending:${refund.id}`, label: "Estorno a confirmar", note: methodLabel[refund.method], at: refund.at, cents: -refund.cents, color: "var(--warning)", counts: "Ainda não conta", here: false,
  }));
  // Os fatos já chegam na ordem em que aconteceram; o que está a confirmar entra depois do último fato até a sua data.
  return waiting.reduce((list, item) => {
    const next = list.reduce((after, fact, index) => (fact.at <= item.at ? index + 1 : after), 0);
    return [...list.slice(0, next), item, ...list.slice(next)];
  }, facts);
}

export function orderAlerts(order: Pick<SalesIndicatorOrder, "history" | "pendingRefunds" | "pendingUnits" | "status">) {
  return [
    order.pendingUnits ? `Faltam enviar ${units(order.pendingUnits)}` : "",
    order.status !== "CANCELED" && !order.history.some(entry => entry.metric === "received" && !isRefund(entry.kind)) ? "Ainda não recebido." : "",
    order.pendingRefunds.length ? (order.pendingRefunds.length === 1 ? "Há um estorno a confirmar." : `Há ${order.pendingRefunds.length} estornos a confirmar.`) : "",
  ].filter(Boolean);
}

type AgingRow = StockAging["rows"][number];
export const agingSituations = [
  { key: "STAGNANT", label: "Parados", color: "var(--danger)" },
  { key: "NEVER_SOLD", label: "Sem nenhuma venda", color: "var(--warning)" },
  { key: "NEW", label: "Recém-cadastrados", color: "var(--text-secondary)" },
] as const satisfies readonly { key: AgingRow["class"]; label: string; color: string }[];
/** Nunca uma data estimada: só dias contados de um registro. */
export function agingText(row: Pick<AgingRow, "class" | "daysWithoutSale" | "daysSinceCreated">) {
  if (row.class === "STAGNANT") return `${plural(row.daysWithoutSale ?? 0, "dia", "dias")} sem venda`;
  return row.class === "NEVER_SOLD" ? "Nunca vendido" : `Cadastrado há ${plural(row.daysSinceCreated, "dia", "dias")}`;
}

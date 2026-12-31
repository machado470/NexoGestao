import { Link } from "wouter";
import { AlarmClock, CalendarClock, CircleDollarSign, ReceiptText, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { cn } from "@/lib/utils";
import type { SuspendedCharge } from "@shared/order-settlement";

/** Cobrança no formato da carteira: só os campos usados aqui. */
export type NextActionCharge = { status?: unknown; dueDate?: unknown; balanceCents?: unknown; paidAmountCents?: unknown; currency?: unknown };
export type NextActionPayable = { balanceCents: number; dueDate: string; currency: string };
export type NextActionOrder = { status: string; channel: string; customer: unknown; charge?: unknown; toChargeCents?: number };

export type FinanceNextAction = { key: string; tone: "danger" | "warning" | "neutral"; title: string; detail: string; action?: { label: string; onClick?: () => void; href?: string } };

const day = (value: unknown) => String(value ?? "").slice(0, 10);
const cents = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/**
 * F2 · Lote 7 — próximas ações do Financeiro, montadas só com leituras que já existem:
 * indicadores de cobranças, carteira (quando completa), últimos pedidos enviados e primeira página da tesouraria.
 * Cada item diz o que falta fazer; nenhum número é estimado. Lista parcial nunca vira contagem total.
 */
export function financeNextActions(input: {
  today: string;
  in7days: string;
  currency?: string;
  overdue?: { count?: number; amountCents?: number } | null;
  /** Carteira inteira carregada (uma página); sem ela, vencimentos próximos e parciais não são contados. */
  portfolio?: NextActionCharge[];
  /** Lote A: cobranças acima do que o pedido permite cobrar, à espera de ajuste. */
  suspended?: SuspendedCharge[];
  /** Últimos pedidos enviados (uma página da API). `undefined` = sem permissão ou API sem o campo de cobrança. */
  shippedOrders?: NextActionOrder[];
  /** Primeira página de contas a pagar; `complete` = não há outras páginas. */
  payables?: { items: NextActionPayable[]; complete: boolean };
  onOverdue: () => void;
  onDueSoon: () => void;
  onPartial: () => void;
}): FinanceNextAction[] {
  const list: FinanceNextAction[] = [];
  const money = (value: number, currency?: unknown) => formatRecordedMoney(value, currency ?? input.currency);
  // F2 · Lote 13 (revisão Codex): valores somados por moeda; moedas diferentes nunca viram um total só.
  const totals = <T,>(items: T[], amount: (item: T) => number, currency: (item: T) => unknown) => {
    const groups = new Map<string, number>();
    for (const item of items) {
      const code = String(currency(item) ?? input.currency ?? "").toUpperCase();
      groups.set(code, (groups.get(code) ?? 0) + amount(item));
    }
    return Array.from(groups, ([code, value]) => money(value, code || undefined)).join(" + ");
  };
  // F2 · Lote 13 (revisão Codex): com a carteira completa, as vencidas vêm dela, em todas as moedas (o indicador
  // agregado só soma a moeda da empresa). Sem a carteira, vale o indicador.
  const overduePortfolio = input.portfolio?.filter(charge => cents(charge.balanceCents) > 0 && (charge.status === "OVERDUE" || (charge.status === "PENDING" && day(charge.dueDate) < input.today)));
  if (overduePortfolio) {
    if (overduePortfolio.length) list.push({ key: "overdue", tone: "danger", title: `${overduePortfolio.length} ${overduePortfolio.length === 1 ? "cobrança vencida" : "cobranças vencidas"}`, detail: `${totals(overduePortfolio, charge => cents(charge.balanceCents), charge => charge.currency)} em atraso. Contate o cliente ou registre o pagamento.`, action: { label: "Ver vencidas", onClick: input.onOverdue } });
  } else if (typeof input.overdue?.count === "number" && input.overdue.count > 0) {
    list.push({ key: "overdue", tone: "danger", title: `${input.overdue.count} ${input.overdue.count === 1 ? "cobrança vencida" : "cobranças vencidas"}`, detail: typeof input.overdue.amountCents === "number" ? `${money(input.overdue.amountCents)} em atraso. Contate o cliente ou registre o pagamento.` : "Contate o cliente ou registre o pagamento.", action: { label: "Ver vencidas", onClick: input.onOverdue } });
  }
  if (input.portfolio) {
    const open = input.portfolio.filter(charge => charge.status === "PENDING" || charge.status === "OVERDUE");
    const soon = open.filter(charge => charge.status === "PENDING" && day(charge.dueDate) >= input.today && day(charge.dueDate) <= input.in7days);
    if (soon.length) list.push({ key: "due-soon", tone: "warning", title: `${soon.length} ${soon.length === 1 ? "cobrança vence" : "cobranças vencem"} em até 7 dias`, detail: `${totals(soon, charge => cents(charge.balanceCents), charge => charge.currency)} a receber.`, action: { label: "Ver pendentes", onClick: input.onDueSoon } });
    const partial = open.filter(charge => cents(charge.paidAmountCents) > 0 && cents(charge.balanceCents) > 0);
    if (partial.length) list.push({ key: "partial", tone: "warning", title: `${partial.length} ${partial.length === 1 ? "cobrança paga em parte" : "cobranças pagas em parte"}`, detail: `Falta receber ${totals(partial, charge => cents(charge.balanceCents), charge => charge.currency)}.`, action: { label: "Ver parciais", onClick: input.onPartial } });
  }
  if (input.suspended?.length) {
    const [first] = input.suspended, many = input.suspended.length > 1;
    list.push({ key: "suspended", tone: "warning", title: many ? `${input.suspended.length} cobranças suspensas` : "1 cobrança suspensa", detail: "O pedido mudou e a cobrança está acima do valor atual. Ajuste antes de receber ou lembrar.", action: { label: many ? "Ver a primeira" : "Ver cobrança", href: `/finances?chargeId=${encodeURIComponent(first.chargeId)}` } });
  }
  if (input.shippedOrders) {
    const uncharged = input.shippedOrders.filter(order => order.status === "FULFILLED" && order.channel !== "POS" && order.charge === null && order.toChargeCents !== 0 && Boolean(order.customer));
    if (uncharged.length) list.push({ key: "uncharged", tone: "warning", title: `${uncharged.length} ${uncharged.length === 1 ? "venda enviada sem cobrança" : "vendas enviadas sem cobrança"}`, detail: "Entre os últimos pedidos enviados. Gere a cobrança no pedido.", action: { label: "Abrir pedidos", href: "/sales-orders?status=FULFILLED" } });
  }
  if (input.payables) {
    const late = input.payables.items.filter(payable => payable.balanceCents > 0 && payable.dueDate < input.today);
    const soon = input.payables.items.filter(payable => payable.balanceCents > 0 && payable.dueDate >= input.today && payable.dueDate <= input.in7days);
    const scope = input.payables.complete ? "" : " (primeira página da tesouraria)";
    if (late.length) list.push({ key: "payables-late", tone: "danger", title: `${late.length} ${late.length === 1 ? "conta a pagar vencida" : "contas a pagar vencidas"}${scope}`, detail: `${totals(late, payable => payable.balanceCents, payable => payable.currency)} em aberto. A baixa é feita na Tesouraria.` });
    if (soon.length) list.push({ key: "payables-soon", tone: "neutral", title: `${soon.length} ${soon.length === 1 ? "conta a pagar vence" : "contas a pagar vencem"} em até 7 dias${scope}`, detail: `${totals(soon, payable => payable.balanceCents, payable => payable.currency)} a pagar.` });
  }
  return list;
}

const icons: Record<string, ReactNode> = {
  overdue: <TriangleAlert />, suspended: <TriangleAlert />, "due-soon": <CalendarClock />, partial: <CircleDollarSign />, uncharged: <ReceiptText />, "payables-late": <AlarmClock />, "payables-soon": <CalendarClock />,
};

/**
 * F2 · Lote 13 (revisão Codex): "nada pendente" só com a leitura completa. Carteira grande demais (mais de uma página),
 * consulta carregando ou com falha não autorizam afirmar ausência de parciais ou de vencimentos próximos.
 */
export function FinanceNextActions({ items, coverage = "complete" }: { items: FinanceNextAction[]; coverage?: "complete" | "partial" | "loading" }) {
  const note = coverage === "loading"
    ? "Conferindo cobranças vencidas, parciais e próximas do vencimento…"
    : coverage === "partial"
      ? "Não foi possível conferir toda a carteira agora (muitas cobranças ou leitura indisponível). Use os filtros da carteira para ver parciais e vencimentos próximos."
      : null;
  if (!items.length) {
    const text = note ?? "Nada pendente agora: nenhuma cobrança vencida, parcial ou vencendo nos próximos 7 dias.";
    return <p role="status" data-finance-next={note ? coverage : "none"} className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-secondary)]">{text}</p>;
  }
  return (
    <section aria-label="Próximas ações do financeiro" className="grid min-w-0 gap-2 md:grid-cols-2 xl:grid-cols-3">
      {items.map(item => (
        <div key={item.key} data-finance-next={item.key} className={cn("flex min-w-0 items-start gap-3 rounded-xl border p-3", item.tone === "danger" ? "border-[var(--danger)]/60 bg-[var(--danger)]/5" : item.tone === "warning" ? "border-[var(--accent-primary)]/60 bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]")}>
          <span aria-hidden="true" className={cn("mt-0.5 shrink-0 [&_svg]:size-5", item.tone === "danger" ? "text-[var(--danger)]" : "text-[var(--nx-brand-text,var(--accent-primary))]")}>{icons[item.key]}</span>
          <span className="min-w-0 flex-1">
            <strong className="block text-sm leading-snug">{item.title}</strong>
            <span className="block text-sm text-[var(--text-secondary)]">{item.detail}</span>
          </span>
          {item.action ? (item.action.href
            ? <Button asChild size="sm" variant="outline" className="min-h-11 shrink-0"><Link href={item.action.href}>{item.action.label}</Link></Button>
            : <Button size="sm" variant="outline" className="min-h-11 shrink-0" onClick={item.action.onClick}>{item.action.label}</Button>) : null}
        </div>
      ))}
    </section>
  );
}

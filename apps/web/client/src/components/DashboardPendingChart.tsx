import { CalendarClock, CircleDollarSign, Clock, MessageCircle, MessageSquareWarning, Wrench, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { AppPageErrorState, AppPageLoadingState, AppSectionBlock } from "@/components/internal-page-system";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import type { Role } from "@/lib/rbac";

const alertIcons = { OVERDUE_CHARGE: CircleDollarSign, OVERDUE_SERVICE_ORDER: Wrench, UNCONFIRMED_APPOINTMENT: CalendarClock, CUSTOMER_AWAITING_RESPONSE: MessageCircle, FAILED_MESSAGE: MessageSquareWarning, OTHER: Clock };

const categories = [
  { type: "OVERDUE_CHARGE", label: "Cobranças vencidas", path: "/finances?view=charges&status=overdue", color: "var(--accent-primary)" },
  { type: "OVERDUE_SERVICE_ORDER", label: "O.S. atrasadas", path: "/service-orders?status=attention", color: "var(--info)" },
  { type: "UNCONFIRMED_APPOINTMENT", label: "Agendamentos sem confirmação", path: "/appointments?status=pending-confirmation", color: "var(--warning)" },
  { type: "CUSTOMER_AWAITING_RESPONSE", label: "Conversas aguardando resposta", path: "/whatsapp", color: "var(--success)" },
  { type: "FAILED_MESSAGE", label: "Mensagens com falha", path: "/whatsapp", color: "var(--danger)" },
  { type: "OTHER", label: "Outras pendências", path: "/timeline", color: "var(--text-muted)" },
] as const;

export type PendingTotals = Readonly<Partial<Record<string, number>>>;

export function summarizeDashboardPending(
  items: readonly { type?: unknown }[],
  role: Role | null,
  /** Totais reais da API. A fila traz no máximo 2 itens por tipo e 6 no total: nunca serve de contagem. */
  totals?: PendingTotals | null,
) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const type = categories.find(category => category.type === item.type)?.type ?? "OTHER";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  for (const category of categories) {
    const total = totals?.[category.type];
    if (typeof total !== "number") continue;
    if (total > 0) counts.set(category.type, Math.max(total, counts.get(category.type) ?? 0));
  }

  return categories
    .filter(category => canVisitMobileRoute(role, category.path) && counts.has(category.type))
    .map(category => ({ ...category, count: counts.get(category.type) ?? 0 }));
}

/** One-line description of a pending group, from its real count. */
export function describePendingGroup(type: string, count: number) {
  const plural = count !== 1;
  switch (type) {
    case "OVERDUE_CHARGE": return `${count} ${plural ? "cobranças vencidas" : "cobrança vencida"} para cobrar.`;
    case "OVERDUE_SERVICE_ORDER": return `${count} ${plural ? "ordens atrasadas" : "ordem atrasada"}. Verifique os atendimentos.`;
    case "UNCONFIRMED_APPOINTMENT": return `${count} ${plural ? "agendamentos" : "agendamento"} nas próximas 48 h.`;
    case "CUSTOMER_AWAITING_RESPONSE": return `${count} ${plural ? "conversas aguardam" : "conversa aguarda"} resposta.`;
    case "FAILED_MESSAGE": return `${count} ${plural ? "mensagens não entregues" : "mensagem não entregue"}.`;
    default: return `${count} ${plural ? "itens" : "item"} na fila.`;
  }
}

export function DashboardPendingChart({
  items,
  totals,
  role,
  loading,
  error,
  onRetry,
}: {
  items?: readonly { type?: unknown }[];
  totals?: PendingTotals | null;
  role: Role | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const data = summarizeDashboardPending(items ?? [], role, totals);
  const total = data.reduce((sum, item) => sum + item.count, 0);


  return (
    <AppSectionBlock title="Alertas da operação" compact>
      {loading ? (
        <AppPageLoadingState title="Carregando pendências" />
      ) : error || !items ? (
        <AppPageErrorState
          title="Pendências indisponíveis"
          description="Não foi possível consultar as pendências atuais."
          onAction={onRetry}
        />
      ) : total === 0 ? (
        <p className="py-4 text-sm text-[var(--text-secondary)]">Nenhuma pendência disponível para este perfil.</p>
      ) : (
        <div className="grid min-w-0 items-center gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          <div className="relative hidden h-40 min-w-0 sm:block" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data} dataKey="count" nameKey="label" innerRadius="62%" outerRadius="88%" stroke="var(--surface-base)" isAnimationActive={false}>
                  {data.map(item => <Cell key={item.type} fill={item.color} />)}
                </Pie>
                <Tooltip contentStyle={{ background: "var(--surface-elevated)", borderColor: "var(--border-subtle)" }} itemStyle={{ color: "var(--text-primary)" }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
              <strong className="text-lg tabular-nums sm:text-2xl">{total}</strong>
              <span className="text-[10px] text-[var(--text-secondary)]">{total === 1 ? "item" : "itens"}</span>
            </div>
          </div>
          <ul aria-label="Contagens de pendências por tipo" className="divide-y divide-[var(--border-subtle)]">
            {data.map(item => (
              <li key={item.type}>
                <Link href={item.path} className="flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-[var(--surface-elevated)] hover:text-[var(--nx-brand-text,var(--accent-primary))] focus-visible:outline-2">
                  <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg" style={{ color: "var(--nx-brand-text,var(--accent-primary))", backgroundColor: "var(--accent-soft)" }}>{(() => { const Icon = alertIcons[item.type]; return <Icon className="size-4" />; })()}</span>
                  <span className="min-w-0 flex-1">{item.label}</span>
                  <strong className="tabular-nums">{item.count}</strong><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AppSectionBlock>
  );
}

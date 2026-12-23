import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Activity, Bell, CalendarClock, Check, CircleCheck, ChevronRight, CircleDollarSign, History, MessageCircle, MessageSquareWarning, RefreshCw, ShieldAlert, Users, Wrench } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { AppPageShell } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { ModuleBanner, SegmentedTabs, StateBlock, useSegmentedTabsIds } from "@/components/nexo-ui";
import { buildActivityGroups, groupByDay, type ActivityGroup, type ActivitySource } from "@/lib/activity-feed";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { isSafeNotificationRouteHint } from "../../../../../packages/common/src/notification-route";

const PAGE_SIZE = 20;
const PREVIEW = 2;
type Category = "all" | "appointments" | "finance" | "risk";

const groupIcons: Record<ActivityGroup["key"], typeof Wrench> = {
  OVERDUE_CHARGE: CircleDollarSign,
  OVERDUE_SERVICE_ORDER: Wrench,
  FAILED_MESSAGE: MessageSquareWarning,
  CUSTOMER_AWAITING_RESPONSE: MessageCircle,
  UNCONFIRMED_APPOINTMENT: CalendarClock,
};

function notificationIcon(type: string) {
  if (/PAYMENT|CHARGE|FINANCIAL/.test(type)) return CircleDollarSign;
  if (/RESPONSIBILITIES/.test(type)) return Users;
  if (/APPOINTMENT/.test(type)) return CalendarClock;
  if (/SERVICE_ORDER/.test(type)) return Wrench;
  if (/RISK/.test(type)) return ShieldAlert;
  return Bell;
}

function PendingGroup({ group, timezone }: { group: ActivityGroup; timezone: string | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = groupIcons[group.key];
  const color = group.urgent ? "var(--danger)" : "var(--warning)";
  const shown = expanded ? group.items : group.items.slice(0, PREVIEW);
  const listId = `activity-${group.key}`;
  return (
    <li className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)` }}><Icon className="size-[18px] stroke-[1.7]" /></span>
        <h3 className="min-w-0 flex-1 text-sm font-semibold leading-tight">{group.title}</h3>
        {group.countLabel ? <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }}>{group.countLabel}<span className="sr-only"> registros</span></span> : null}
      </div>
      <ul id={listId} aria-label={group.title} className="mt-2 divide-y divide-[var(--border-subtle)]">
        {shown.map(item => (
          <li key={item.id}>
            <Link href={item.route} className="flex min-h-12 min-w-0 items-center gap-2 rounded-lg px-1 py-2 hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium leading-snug">{item.title}</span>
                {item.detail || (item.when && group.whenLabel) ? (
                  <span className="mt-0.5 block break-words text-xs text-[var(--text-secondary)]">
                    {[item.detail, item.when && group.whenLabel ? `${group.whenLabel}: ${formatOrganizationDate(item.when, timezone, "data indisponível", group.key === "UNCONFIRMED_APPOINTMENT" ? { dateStyle: "short", timeStyle: "short" } : { dateStyle: "short" })}` : null].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        {group.items.length > PREVIEW ? (
          <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)} className="min-h-11 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
            {expanded ? "Mostrar menos" : `Mostrar mais ${group.items.length - PREVIEW}`}
          </button>
        ) : null}
        <Link href={group.path} className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Ver todos em {group.moduleLabel}</Link>
      </div>
    </li>
  );
}

/**
 * Atividade — terceiro destino da barra V9. Duas perguntas separadas: "o que exige ação" (estado atual
 * da operação) e "o que aconteceu" (notificações persistentes). Ler uma notificação não resolve a pendência.
 */
export default function ActivityPage() {
  const { role, isAuthenticated } = useAuth();
  const { timezone } = useOrganizationLocale();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const ids = useSegmentedTabsIds("activity");
  const [category, setCategory] = useState<Category>("all");
  const [page, setPage] = useState(1);
  const [failedRead, setFailedRead] = useState<string | null>(null);

  const alertsQuery = trpc.dashboard.alerts.useQuery(undefined, { enabled: isAuthenticated, ...transientReadOptions });
  const feedQuery = trpc.dashboard.notificationCenter.list.useQuery({ page, limit: PAGE_SIZE, category }, { enabled: isAuthenticated, ...transientReadOptions });
  const markAllAsRead = trpc.dashboard.notificationCenter.markAllAsRead.useMutation({
    onSuccess: () => { void utils.dashboard.notificationCenter.invalidate(); },
  });
  const markAsRead = trpc.dashboard.notificationCenter.markAsRead.useMutation({
    onSuccess: () => { void utils.dashboard.notificationCenter.invalidate(); },
    onError: (_error, input) => setFailedRead(input.id),
  });

  const groups = buildActivityGroups(alertsQuery.data as ActivitySource | undefined, role);
  const feed = feedQuery.data;
  const canReadFinance = canVisitMobileRoute(role, "/finances");
  const tabs: { key: Category; label: string }[] = [
    { key: "all", label: "Tudo" },
    { key: "appointments", label: "Atendimentos" },
    ...(canReadFinance ? [{ key: "finance" as const, label: "Financeiro" }] : []),
    { key: "risk", label: "Risco" },
  ];
  const days = groupByDay(feed?.items ?? [], item => formatOrganizationDate(item.occurredAt, timezone, "Data indisponível", { dateStyle: "long" }));
  // Estado vazio único: só quando as duas leituras deram certo, sem filtro e sem nada a mostrar.
  const allQuiet = !alertsQuery.isLoading && !alertsQuery.isError && groups.length === 0
    && !feedQuery.isLoading && !feedQuery.isError && category === "all" && page === 1 && (feed?.items.length ?? 0) === 0;
  const read = (id: string) => { setFailedRead(null); markAsRead.mutate({ id }); };
  const refresh = () => { void Promise.allSettled([alertsQuery.refetch(), feedQuery.refetch()]); };

  return (
    <AppPageShell className="operational-mobile-page mobile-module-page min-w-0 gap-5" data-activity="premium">
      {/* F2 · Lote 3: o mesmo cabeçalho dos outros módulos (ModuleBanner). */}
      <ModuleBanner title="Atividade" description="O que exige ação e o que aconteceu." icon={<Activity className="size-5 stroke-[1.7]" />} action={<Button variant="outline" size="icon-lg" aria-label="Atualizar atividade" disabled={alertsQuery.isFetching || feedQuery.isFetching} onClick={refresh}><RefreshCw aria-hidden="true" className={cn("size-4", (alertsQuery.isFetching || feedQuery.isFetching) && "animate-spin motion-reduce:animate-none")} /></Button>} />

      {allQuiet ? (
        // Tudo vazio e sem erro: um único estado útil no lugar de duas colunas em branco.
        <section aria-label="Atividade em dia" className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-5 text-center sm:p-8" data-activity-empty="all">
          <CircleCheck aria-hidden="true" className="mx-auto size-8 text-[var(--success,var(--accent-primary))]" />
          <h2 className="mt-2 text-base font-semibold">Tudo em dia por aqui</h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-[var(--text-secondary)]">Nada exige ação agora e ainda não há acontecimentos registrados. Cobranças vencidas, O.S. atrasadas, conversas e confirmações de agenda aparecem aqui assim que acontecerem.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => navigate("/executive-dashboard")}>Voltar ao Dashboard</Button>
            {canVisitMobileRoute(role, "/timeline") ? <Button variant="ghost" className="min-h-11" onClick={() => navigate("/timeline")}>Ver histórico completo</Button> : null}
          </div>
        </section>
      ) : (

      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section aria-labelledby="activity-pending" className="min-w-0">
          <h2 id="activity-pending" className="px-1 text-base font-semibold">Exigem ação</h2>
          {alertsQuery.isLoading ? <StateBlock kind="loading" title="Consultando pendências" />
            : alertsQuery.isError ? <StateBlock kind="error" title="Pendências indisponíveis" description="Não foi possível consultar a situação atual. Isso não significa que não haja pendências." action={{ label: "Tentar novamente", onClick: () => void alertsQuery.refetch() }} />
            : groups.length === 0 ? <StateBlock kind="empty" title="Nada pendente para o seu perfil." description="Cobranças vencidas, O.S. atrasadas, conversas e confirmações aparecem aqui." />
            : <ul className="mt-2 grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-1">{groups.map(group => <PendingGroup key={group.key} group={group} timezone={timezone} />)}</ul>}
        </section>

        <section aria-labelledby="activity-feed" className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 px-1">
            <h2 id="activity-feed" className="text-base font-semibold">Acontecimentos</h2>
            {feed && feed.unreadCount > 0 ? (
              <span className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
                {feed.unreadCount} {feed.unreadCount === 1 ? "não lido" : "não lidos"}
                {/* F2 · Lote 11: limpar a lista de uma vez; a pendência de origem continua em "Exigem ação". */}
                <button type="button" data-activity-read-all disabled={markAllAsRead.isPending} onClick={() => markAllAsRead.mutate()} aria-describedby="activity-read-hint" className="inline-flex min-h-11 items-center gap-1 font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><Check aria-hidden="true" className="size-4" />{markAllAsRead.isPending ? "Marcando…" : "Marcar todas como lidas"}</button>
              </span>
            ) : null}
            {feed && feed.unreadCount > 0 ? <p id="activity-read-hint" className="w-full pt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">Marcar como lido não resolve a pendência de origem.</p> : null}
          </div>
          <SegmentedTabs className="mt-2" tabs={tabs} value={category} onChange={next => { setCategory(next); setPage(1); }} label="Categoria dos acontecimentos" ids={ids} />
          <div role="tabpanel" id={ids.panelId(category)} aria-labelledby={ids.tabId(category)} className="mt-3 min-w-0">
            {feedQuery.isLoading ? <StateBlock kind="loading" title="Consultando acontecimentos" />
              : feedQuery.isError ? <StateBlock kind="error" title="Acontecimentos indisponíveis" description="Não foi possível consultar suas notificações." action={{ label: "Tentar novamente", onClick: () => void feedQuery.refetch() }} />
              : days.length === 0 ? <StateBlock kind="empty" title={category === "all" ? "Nenhum acontecimento registrado." : "Nenhum acontecimento nesta categoria."} />
              : days.map((group, index) => (
                <div key={`${index}-${group.day}`} className="min-w-0">
                  <h3 className="px-1 pb-1 pt-3 text-xs font-semibold text-[var(--text-muted)] first:pt-0">{group.day}</h3>
                  <ol className="relative min-w-0 before:absolute before:bottom-5 before:left-[18px] before:top-5 before:w-px before:bg-[var(--border-subtle)]">
                    {group.items.map(item => {
                      const Icon = notificationIcon(item.type);
                      const route = isSafeNotificationRouteHint(item.routeHint) && canVisitMobileRoute(role, item.routeHint) ? item.routeHint : null;
                      const pending = markAsRead.isPending && markAsRead.variables?.id === item.id;
                      return (
                        <li key={item.id} className="relative flex min-w-0 gap-3 py-2.5">
                          <span aria-hidden="true" className={cn("relative z-[1] grid size-9 shrink-0 place-items-center rounded-full border bg-[var(--surface-primary)]", item.read ? "border-[var(--border-subtle)] text-[var(--text-muted)]" : "border-[var(--accent-primary)] text-[var(--nx-brand-text,var(--accent-primary))]")}><Icon className="size-4 stroke-[1.7]" /></span>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <p className={cn("min-w-0 break-words text-sm leading-snug", item.read ? "font-medium text-[var(--text-secondary)]" : "font-semibold")}>{item.read ? null : <span className="sr-only">Não lido: </span>}{item.title}</p>
                              <time dateTime={new Date(item.occurredAt).toISOString()} className="shrink-0 text-xs tabular-nums text-[var(--text-muted)]">{formatOrganizationDate(item.occurredAt, timezone, "—", { timeStyle: "short" })}</time>
                            </div>
                            <p className="mt-0.5 break-words text-[13px] leading-snug text-[var(--text-secondary)]">{item.message}</p>
                            {route || !item.read ? (
                              <div className="flex flex-wrap items-center gap-x-4">
                                {route ? <button type="button" onClick={() => { if (!item.read) read(item.id); navigate(route); }} className="min-h-11 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Abrir registro</button> : null}
                                {item.read ? null : <button type="button" disabled={pending} aria-label={`Marcar como lido: ${item.title}`} aria-describedby="activity-read-hint" onClick={() => read(item.id)} className="inline-flex min-h-11 items-center gap-1 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><Check aria-hidden="true" className="size-4" />{pending ? "Marcando…" : "Marcar como lido"}</button>}
                              </div>
                            ) : null}
                            {failedRead === item.id && !item.read ? <p role="alert" className="text-xs text-[var(--danger)]">Não foi possível marcar como lido. Tente novamente.</p> : null}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ))}
            {feed && (feed.pages > 1 || page > 1) ? (
              <nav aria-label="Páginas de acontecimentos" className="mt-2 flex items-center justify-between gap-2">
                <Button variant="outline" className="min-h-11" disabled={page <= 1 || feedQuery.isFetching} onClick={() => setPage(value => value - 1)}>Mais recentes</Button>
                <span className="text-xs tabular-nums text-[var(--text-muted)]">{feed.page} de {feed.pages}</span>
                <Button variant="outline" className="min-h-11" disabled={page >= feed.pages || feedQuery.isFetching} onClick={() => setPage(value => value + 1)}>Anteriores</Button>
              </nav>
            ) : null}
          </div>
          {canVisitMobileRoute(role, "/timeline") ? <Link href="/timeline" className="inline-flex min-h-11 items-center gap-2 px-1 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><History aria-hidden="true" className="size-4" />Histórico completo da operação</Link> : null}
        </section>
      </div>
      )}
    </AppPageShell>
  );
}

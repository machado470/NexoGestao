import { Link } from "wouter";
import { ArrowRight, ArrowUp, Bot, CalendarDays, ChartNoAxesCombined, MessageSquare, Package, Wallet, Wrench } from "lucide-react";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import type { Role } from "@/lib/rbac";

const consultationTopics = [
  { title: "Acompanhar vendas", detail: "Indicadores comerciais e evolução das vendas.", route: "/commercial-insights", Icon: ChartNoAxesCombined },
  { title: "Consultar recebimentos", detail: "Cobranças e registros financeiros.", route: "/finances", Icon: Wallet },
  { title: "Consultar estoque", detail: "Produtos, saldos e movimentações.", route: "/inventory", Icon: Package },
  { title: "Acompanhar serviços", detail: "Ordens de serviço e andamento dos atendimentos.", route: "/service-orders", Icon: Wrench },
  { title: "Consultar agenda", detail: "Atendimentos e horários registrados.", route: "/appointments", Icon: CalendarDays },
] as const;

/**
 * Entry point for planned assistants, not an AI client or workflow executor.
 * The Luma composer is drawn as in the approved design but is not a text field:
 * the chat is not available yet, so it is labelled "Chat em preparação" and the
 * real consultation shortcuts sit right below it.
 */
export function AssistantEntryPanel({ role }: { role: Role }) {
  const entitlements = useCommercialEntitlements();
  const canOpen = (route: string) =>
    canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow";
  const topics = consultationTopics.filter(topic => canOpen(topic.route));
  const canOpenWhatsApp = canOpen("/whatsapp");

  return (
    <div className="grid min-w-0 gap-3">
      <section aria-labelledby="luma-entry-title" className="nexo-dash-luma min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><Bot className="size-7 stroke-[1.6]" /></span>
          <h3 id="luma-entry-title" className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">Luma</h3>
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--nx-brand-text,var(--accent-primary))]">Assistente Nexo</span>
        </div>
        <h4 className="mt-3 text-xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">O que vamos resolver hoje?</h4>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Explore os dados da sua operação.</p>
        <div className="mt-3 flex min-w-0 items-center gap-2" aria-describedby="luma-chat-status">
          <div aria-hidden="true" className="flex min-h-12 min-w-0 flex-1 items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 text-[15px] text-[var(--text-muted)]">Pergunte à Luma…</div>
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-[var(--accent-primary)] text-[var(--nx-on-brand,#fff)] opacity-50"><ArrowUp className="size-5" /></span>
        </div>
        <p id="luma-chat-status" className="mt-2 flex items-center gap-1.5 text-xs text-[var(--text-muted)]"><span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--warning)]" />Chat em preparação. Use as consultas abaixo.</p>
        {topics.length ? (
          <ul aria-label="Consultas disponíveis" className="mt-3 flex min-w-0 flex-wrap gap-2">
            {topics.map(({ title, route, Icon }) => (
              <li key={route} className="min-w-0">
                <Link href={route} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
                  <span className="min-w-0 truncate">{title}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-[var(--text-muted)]">Nenhum atalho de consulta disponível para o seu acesso.</p>}
      </section>
      <section aria-labelledby="agent-entry-title" className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-elevated)] text-[var(--text-secondary)]"><MessageSquare className="size-5 stroke-[1.6]" /></span>
          <div className="min-w-0 flex-1">
            <h3 id="agent-entry-title" className="text-base font-semibold text-[var(--text-primary)]">Nexo Agente</h3>
            <p className="text-xs text-[var(--text-secondary)]">Comandos em preparação · Ações assistidas no WhatsApp, conforme permissões e aprovações.</p>
          </div>
        </div>
        {canOpenWhatsApp ? (
          <div className="mt-3 [&>a]:block [&>a]:rounded-xl [&>a:focus-visible]:outline-2 [&>a:focus-visible]:outline-[var(--ring)]">
            <Link href="/whatsapp"><span className="flex min-h-11 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm font-medium text-[var(--text-primary)]"><span className="min-w-0 flex-1">Abrir workspace do WhatsApp</span><ArrowRight aria-hidden="true" className="size-4 shrink-0" /></span></Link>
          </div>
        ) : <p className="mt-3 text-sm text-[var(--text-muted)]">Workspace indisponível para o seu acesso.</p>}
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">Este painel não envia mensagens, não executa ações e não consulta um provedor de IA.</p>
      </section>
    </div>
  );
}

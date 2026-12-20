import type { ReactNode } from "react";
import { Link } from "wouter";
import { CalendarDays, ChartNoAxesCombined, MessageSquare, Package, Wallet, Wrench } from "lucide-react";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import type { Role } from "@/lib/rbac";
import { LumaLogo } from "@/components/luma/LumaLogo";

const consultationTopics = [
  { title: "Acompanhar vendas", detail: "Indicadores comerciais e evolução das vendas.", route: "/commercial-insights", Icon: ChartNoAxesCombined },
  { title: "Consultar recebimentos", detail: "Cobranças e registros financeiros.", route: "/finances", Icon: Wallet },
  { title: "Consultar estoque", detail: "Produtos, saldos e movimentações.", route: "/inventory", Icon: Package },
  { title: "Acompanhar serviços", detail: "Ordens de serviço e andamento dos atendimentos.", route: "/service-orders", Icon: Wrench },
  { title: "Consultar agenda", detail: "Atendimentos e horários registrados.", route: "/appointments", Icon: CalendarDays },
] as const;

/**
 * Luma — card of the approved Dashboard V5. This component stays presentational: it never calls
 * the BFF, a provider or browser storage.
 * - Without `chat` (default, and whenever LUMA_CHAT_ENABLED is off): the card says the chat is in
 *   preparation and shows no input or send control, only the real consultation shortcuts.
 * - With `chat` (L1-B, §15): the caller passes the read-only conversation, which takes the place of
 *   the "in preparation" notice. The Luma only reads data; it never executes actions.
 * On wide screens it can also host the dashboard's quick actions (passed in by the caller).
 * Nexo Agente stays reachable as a discreet link.
 */
export function AssistantEntryPanel({ role, actions, chat }: { role: Role; actions?: ReactNode; chat?: ReactNode }) {
  const entitlements = useCommercialEntitlements();
  const canOpen = (route: string) =>
    canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow";
  const topics = consultationTopics.filter(topic => canOpen(topic.route));
  const canOpenWhatsApp = canOpen("/whatsapp");

  return (
    <section aria-labelledby="luma-entry-title" className="nexo-dash-luma relative isolate min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
      <svg aria-hidden="true" viewBox="0 0 200 100" preserveAspectRatio="none" className="pointer-events-none absolute right-0 top-0 -z-10 h-36 w-1/2" fill="none">
        <path d="M0 95 C70 90 120 60 200 8" stroke="var(--accent-primary)" strokeOpacity="0.45" strokeWidth="1.4" />
        <path d="M40 100 C110 92 160 62 200 40" stroke="var(--accent-primary)" strokeOpacity="0.25" strokeWidth="1.2" />
      </svg>
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--accent-primary)_20%,transparent)] text-[var(--nx-brand-text,var(--accent-primary))] ring-1 ring-[color-mix(in_srgb,var(--accent-primary)_35%,transparent)]"><LumaLogo className="size-8" /></span>
        <div className="min-w-0">
          <h3 id="luma-entry-title" className="text-xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">Luma<span className="text-[var(--nx-brand-text,var(--accent-primary))]">.</span></h3>
          <p className="text-sm text-[var(--text-secondary)]">Assistente Nexo</p>
        </div>
      </div>
      <h4 className="mt-3 text-lg font-semibold leading-tight tracking-tight text-[var(--text-primary)] sm:text-xl">O que vamos resolver hoje?</h4>
      {chat ?? (
        <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)]">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--warning)]" />Chat em preparação: a Luma ainda não responde perguntas.
        </p>
      )}
      {actions ? <div className="mt-4 hidden lg:block">{actions}</div> : null}
      {topics.length ? (
        <ul aria-label="Consultas disponíveis" className={`-mx-4 mt-3 flex min-w-0 snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-5 sm:px-5 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 ${actions ? "lg:hidden" : ""}`}>
          {topics.map(({ title, route, Icon }) => (
            <li key={route} className="shrink-0 snap-start">
              <Link href={route} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
                <span className="min-w-0 truncate">{title}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
        <MessageSquare aria-hidden="true" className="size-3.5 shrink-0" />
        <span id="agent-entry-title" className="font-medium text-[var(--text-secondary)]">Nexo Agente</span>
        <span>· Comandos em preparação</span>
        {canOpenWhatsApp ? (
          <span className="[&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:font-medium [&>a]:text-[var(--nx-brand-text,var(--accent-primary))] [&>a]:underline-offset-4 hover:[&>a]:underline">
            <Link href="/whatsapp">Abrir WhatsApp</Link>
          </span>
        ) : null}
        <span className="sr-only">
          {chat
            ? "A Luma só consulta dados da sua empresa, conforme o seu perfil; não envia mensagens e não executa ações."
            : "Este painel não envia mensagens, não executa ações e não consulta um provedor de IA."}
        </span>
      </div>
    </section>
  );
}

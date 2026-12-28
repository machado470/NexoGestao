import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, CalendarDays, ChartNoAxesCombined, MessageSquare, Package, Wallet, Wrench } from "lucide-react";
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
 * Luma — card of the approved Dashboard. This component stays presentational: it never calls
 * the BFF, a provider or browser storage.
 * - Without `chat` (default, and whenever LUMA_CHAT_ENABLED is off): the card says the chat is in
 *   preparation and shows no input or send control, only the real consultation shortcuts.
 * - With `chat` (L1-B, §15): the caller passes the read-only conversation, which takes the place of
 *   the "in preparation" notice. The Luma only reads data; it never executes actions.
 * Hosts the dashboard's existing quick actions on all screen sizes (passed in by the caller).
 * Nexo Agente stays reachable as a discreet link.
 */
export function AssistantEntryPanel({ role, actions, chat }: { role: Role; actions?: ReactNode; chat?: ReactNode }) {
  const entitlements = useCommercialEntitlements();
  const canOpen = (route: string) =>
    canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow";
  const topics = consultationTopics.filter(topic => canOpen(topic.route));
  const canOpenWhatsApp = canOpen("/whatsapp");
  const canOpenLuma = canOpen("/luma");

  return (
    <section aria-labelledby="luma-entry-title" className="nexo-dash-luma relative isolate min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--accent-primary)_20%,transparent)] text-[var(--nx-brand-text,var(--accent-primary))] ring-1 ring-[color-mix(in_srgb,var(--accent-primary)_35%,transparent)]"><LumaLogo className="size-8" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="luma-entry-title" className="text-xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">Luma<span className="text-[var(--nx-brand-text,var(--accent-primary))]">.</span></h2>
          <p className="text-sm text-[var(--text-secondary)]">Assistente Nexo</p>
        </div>
        {chat ? <span className="text-xs text-[var(--text-muted)]">Consultora</span> : null}
      </div>
      <p className="mt-4 text-base font-semibold leading-tight tracking-tight text-[var(--text-primary)]">O que você quer entender sobre seu negócio?</p>
      {chat ?? (
        <p role="status" className="mt-2 flex items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          <span aria-hidden="true" className="mt-1 size-1.5 shrink-0 rounded-full bg-[var(--warning)]" />Chat em preparação: a Luma ainda não responde perguntas.
        </p>
      )}
      {actions ? <div className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-3"><p className="text-xs font-medium text-[var(--text-secondary)]">Ações rápidas</p>{actions}</div> : null}
      {!actions && topics.length ? (
        <ul aria-label="Consultas disponíveis" className="mt-3 flex min-w-0 flex-wrap gap-2">
          {topics.map(({ title, route, Icon }) => (
            <li key={route} className="min-w-0">
              <Link href={route} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
                <span className="min-w-0 break-words">{title}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
        <MessageSquare aria-hidden="true" className="size-3.5 shrink-0" />
        <span id="agent-entry-title" className="font-medium text-[var(--text-secondary)]">Nexo Agente</span>
        <span>· Comandos em preparação</span>
        {canOpenLuma ? <Link href="/luma" className="ml-auto inline-flex min-h-11 items-center gap-1 font-medium text-[var(--nx-brand-text,var(--accent-primary))] hover:underline">Abrir Luma <ArrowRight aria-hidden="true" className="size-3.5" /></Link> : null}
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

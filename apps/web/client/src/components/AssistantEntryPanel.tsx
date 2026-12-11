import { Link } from "wouter";
import { ArrowRight, Bot, CalendarDays, ChartNoAxesCombined, MessageSquare, Package, Sparkles, Wallet, Wrench } from "lucide-react";
import { AppSectionBlock } from "@/components/internal-page-system";
import { AppStatusBadge } from "@/components/app-system";
import { Button } from "@/components/ui/button";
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

/** Entry point for planned assistants, not an AI client or workflow executor. */
export function AssistantEntryPanel({ role }: { role: Role }) {
  const entitlements = useCommercialEntitlements();
  const canOpen = (route: string) =>
    canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow";
  const topics = consultationTopics.filter(topic => canOpen(topic.route));
  const canOpenWhatsApp = canOpen("/whatsapp");

  return (
    <AppSectionBlock title="Assistentes Nexo" compact>
      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="luma-entry-title" className="min-w-0 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 md:p-5" style={{ backgroundImage: "radial-gradient(ellipse at 100% 100%, color-mix(in srgb, var(--accent-primary) 25%, transparent), transparent 75%)" }}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--nx-brand-text)]"><Sparkles aria-hidden="true" className="size-5" /></span>
              <div className="min-w-0">
                <h3 id="luma-entry-title" className="text-lg font-semibold text-[var(--nx-brand-text)]">Luma</h3>
                <p className="text-xs text-[var(--text-secondary)]">Consultas e inteligência empresarial</p>
              </div>
            </div>
            <AppStatusBadge label="Chat em preparação" tone="neutral" />
          </div>
          <h4 className="text-base font-semibold">O que vamos resolver hoje?</h4><p className="text-xs text-[var(--text-secondary)]">Explore os dados da sua operação. Chat ainda indisponível.</p>
          {topics.length ? (
            <details className="min-w-0"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-[var(--nx-brand-text)]">Consultas disponíveis</summary><ul className="grid min-w-0 gap-2 sm:grid-cols-2">
              {topics.map(({ title, detail, route, Icon }) => (
                <li key={route} className="min-w-0">
                  <Button asChild variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal p-2 text-left">
                    <Link href={route}>
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text)]" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium">{title}</span>
                        <span className="mt-1 hidden text-xs font-normal text-[var(--text-secondary)] sm:block">{detail}</span>
                      </span>
                      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul></details>
          ) : <p className="text-sm text-[var(--text-muted)]">Nenhum atalho de consulta disponível para o seu acesso.</p>}
        </section>
        <section aria-labelledby="agent-entry-title" className="min-w-0 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 md:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--nx-brand-text)]"><Bot aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0">
              <h3 id="agent-entry-title" className="text-lg font-semibold">Nexo Agente</h3>
              <p className="text-xs text-[var(--text-secondary)]">Assistência operacional</p>
            </div>
          </div>
          <AppStatusBadge label="Comandos em preparação" tone="neutral" />
          <p className="text-sm text-[var(--text-secondary)]">Ações assistidas no WhatsApp, conforme permissões e aprovações. Comandos livres por IA ainda indisponíveis.</p>
          {canOpenWhatsApp ? (
            <Button asChild variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left">
              <Link href="/whatsapp"><MessageSquare aria-hidden="true" className="size-4 shrink-0" /><span className="min-w-0 flex-1">Abrir workspace do WhatsApp</span><ArrowRight aria-hidden="true" className="size-4 shrink-0" /></Link>
            </Button>
          ) : <p className="text-sm text-[var(--text-muted)]">Workspace indisponível para o seu acesso.</p>}
          <p className="text-xs text-[var(--text-muted)]">Este painel não envia mensagens, não executa ações e não consulta um provedor de IA.</p>
        </section>
      </div>
    </AppSectionBlock>
  );
}

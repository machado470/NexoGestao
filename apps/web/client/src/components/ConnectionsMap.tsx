import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Boxes, CalendarDays, CreditCard, Globe, Mail, MessageSquare, Network, Package, ShieldCheck, ShoppingCart, Users, Wallet, Wrench } from "lucide-react";
import { AppSectionBlock } from "@/components/internal-page-system";
import { AppInfoCard } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { describeNavigationRoute, type TenantEntitlements } from "@/lib/commercial-navigation";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { cn } from "@/lib/utils";

// A conceptual map of existing product surfaces, not a topology or health probe.
const internalNodes = [
  { id: "customers", name: "Clientes", route: "/customers", Icon: Users, description: "Cadastros e contexto operacional dos clientes." },
  { id: "appointments", name: "Agenda", route: "/appointments", Icon: CalendarDays, description: "Agendamentos e responsáveis." },
  { id: "services", name: "Ordens de serviço", route: "/service-orders", Icon: Wrench, description: "Execução de atendimentos e evidências." },
  { id: "inventory", name: "Estoque", route: "/inventory", Icon: Package, description: "Catálogo, produtos e movimentações." },
  { id: "sales", name: "Vendas", route: "/sales-orders", Icon: ShoppingCart, description: "Pedidos de venda e acompanhamento comercial." },
  { id: "finance", name: "Financeiro", route: "/finances", Icon: Wallet, description: "Cobranças e recebimentos." },
  { id: "people", name: "Equipe", route: "/people", Icon: Users, description: "Pessoas, disponibilidade e capacidade." },
  { id: "governance", name: "Governança", route: "/governance", Icon: ShieldCheck, description: "Situação operacional e decisões recomendadas." },
] as const;

const externalNodes = [
  { id: "whatsapp", name: "WhatsApp", route: "/whatsapp", Icon: MessageSquare, description: "Canal de comunicação. Consulte a disponibilidade na tela do WhatsApp." },
  { id: "stripe", name: "Stripe", route: "/billing", Icon: CreditCard, description: "Integração de assinatura documentada. A página de assinatura não confirma a saúde do provedor." },
  { id: "google", name: "Google OAuth", route: null, Icon: Globe, description: "Autenticação externa documentada. Não há configuração por organização nesta tela." },
  { id: "email", name: "E-mail transacional", route: null, Icon: Mail, description: "Serviço Resend documentado. Não há diagnóstico do provedor nesta tela." },
] as const;

export function connectionEntitlementLabel(route: string, entitlements: TenantEntitlements | null): string {
  const info = describeNavigationRoute(route, entitlements);
  switch (info.state) {
    case "included": return "Direito concedido no catálogo";
    case "not_included": return "Não incluído no direito consultado";
    case "core": return "Área Core";
    default: return "Direito não confirmado";
  }
}

export function ConnectionsMap() {
  const { role, isAuthenticated } = useAuth();
  const entitlements = useCommercialEntitlements();
  const [selectedId, setSelectedId] = useState<string>("core");
  const [view, setView] = useState<"map" | "integrations">("map");
  if (!isAuthenticated || role !== "ADMIN") return null;
  const visibleInternal = internalNodes.filter(node => canVisitMobileRoute(role, node.route));
  const selectedInternal = visibleInternal.find(node => node.id === selectedId);
  const selectedExternal = externalNodes.find(node => node.id === selectedId);
  const selected = selectedInternal ?? selectedExternal;
  const selectedStatus = selectedInternal
    ? connectionEntitlementLabel(selectedInternal.route, entitlements)
    : selectedExternal ? "A situação de cada provedor é acompanhada na própria integração" : "Centro conceitual do sistema";
  const renderNode = (node: (typeof internalNodes)[number] | (typeof externalNodes)[number], status: string) => (
    <button key={node.id} type="button" aria-pressed={selectedId === node.id}
      onClick={() => setSelectedId(node.id)}
      className={cn("flex w-full min-w-0 items-start gap-2 rounded-lg border p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2", selectedId === node.id ? "border-[var(--nx-brand)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-[var(--nx-line-strong)]")}>
      <node.Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--nx-brand-text)]" />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold">{node.name}</span>
        <span className="mt-1 block break-words text-xs text-[var(--text-secondary)]">{status}</span>
      </span>
    </button>
  );
  return (
    <section id="nexo-connections" tabIndex={-1} aria-label="Conexões e integrações" className="min-w-0 scroll-mt-24">
      <AppSectionBlock title="Conexões e integrações" subtitle="Mapa conceitual das áreas do Nexo e integrações documentadas. As linhas não representam sincronização, tráfego ou saúde em tempo real.">
        <div className="space-y-4">
          <nav aria-label="Visualizações de conexões" className="flex flex-wrap gap-2">
            <Button type="button" variant={view === "map" ? "default" : "outline"} aria-pressed={view === "map"} onClick={() => { setView("map"); setSelectedId("core"); }}>Mapa de conexões</Button>
            <Button type="button" variant={view === "integrations" ? "default" : "outline"} aria-pressed={view === "integrations"} onClick={() => { setView("integrations"); setSelectedId("whatsapp"); }}>Integrações</Button>
          </nav>
          {view === "map" && (
            <div className="grid min-w-0 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3 md:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)] xl:items-center">
              <div className="min-w-0 space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Boxes aria-hidden="true" className="size-4" /> Áreas internas</h3>
                <div className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-1">{visibleInternal.map(node => renderNode(node, connectionEntitlementLabel(node.route, entitlements)))}</div>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="hidden h-px flex-1 border-t border-dashed border-[var(--nx-brand)] xl:block" />
                <button type="button" aria-pressed={selectedId === "core"} onClick={() => setSelectedId("core")} className={cn("flex min-w-0 flex-1 flex-col items-center rounded-xl border p-4 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2", selectedId === "core" ? "border-[var(--nx-brand)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]")}>
                  <Network aria-hidden="true" className="mb-2 size-7 text-[var(--nx-brand-text)]" />
                  <span className="break-words font-semibold">NexoGestão</span>
                  <span className="mt-1 text-xs text-[var(--text-secondary)]">Núcleo da operação</span>
                </button>
                <span aria-hidden="true" className="hidden h-px flex-1 border-t border-dashed border-[var(--nx-brand)] xl:block" />
              </div>
              <div className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">Integrações externas</h3>
                <div className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-1">{externalNodes.map(node => renderNode(node, "Situação acompanhada na integração"))}</div>
              </div>
            </div>
          )}
          {view === "integrations" && <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4">{externalNodes.map(node => renderNode(node, "Situação acompanhada na integração"))}</div>}
          <AppInfoCard className="min-w-0 space-y-3 p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">Detalhes da seleção</p>
            <h3 className="break-words text-lg font-semibold">{selected?.name ?? "NexoGestão"}</h3>
            <p className="text-sm text-[var(--text-secondary)]">{selected?.description ?? "Selecione uma área ou integração para consultar seu contexto e abrir a tela existente, quando disponível."}</p>
            <p className="text-sm font-medium">{selectedStatus}</p>
            {selectedInternal && entitlements && <p className="text-xs text-[var(--text-muted)]">Catálogo: {entitlements.catalogVersion}. Direitos são informações comerciais, não indicadores de saúde ou bloqueio efetivo.</p>}
            {selected?.route && (selectedExternal ? true : canVisitMobileRoute(role, selected.route)) && (
              <Button asChild variant="outline"><Link href={selected.route}>Abrir tela existente <ArrowRight aria-hidden="true" className="ml-2 size-4" /></Link></Button>
            )}
            {!selected?.route && selectedExternal && <p className="text-xs text-[var(--text-muted)]">Sem ação de configuração disponível aqui.</p>}
          </AppInfoCard>
          <p className="text-xs text-[var(--text-muted)]">Este mapa é somente para consulta. Não conecta, desconecta, testa credenciais ou altera integrações.</p>
        </div>
      </AppSectionBlock>
    </section>
  );
}

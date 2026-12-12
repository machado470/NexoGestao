import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CircleCheck, CreditCard, Package, Search, ShoppingCart, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { can, type Permission, type Role } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import CreateCustomerModal from "@/components/CreateCustomerModal";
import CreateServiceOrderModal from "@/components/CreateServiceOrderModal";
import { CreateAppointmentModal } from "@/components/CreateAppointmentModal";
import { CreateChargeModal } from "@/components/CreateChargeModal";
import { DetailModal, StateBlock } from "@/components/nexo-ui";

export type QuickActionKey = "sale" | "customer" | "order" | "stock" | "appointment" | "charge";
export type QuickActionModules = { services: boolean; team: boolean; stock: boolean };

type ActionDefinition = {
  key: QuickActionKey;
  label: string;
  Icon: typeof UserPlus;
  route: string;
  /** Commercial module the window depends on (besides the route gate). */
  module?: keyof QuickActionModules;
  /** RBAC permission for creating actions; consultation actions use the route gate. */
  permission?: Permission;
};

const definitions: ActionDefinition[] = [
  { key: "sale", label: "Nova venda", Icon: ShoppingCart, route: "/pos" },
  { key: "customer", label: "Novo cliente", Icon: UserPlus, route: "/customers?action=create", permission: "customers:create" },
  { key: "order", label: "Nova O.S.", Icon: CircleCheck, route: "/service-orders?action=create", permission: "orders:create", module: "services" },
  { key: "stock", label: "Consultar estoque", Icon: Package, route: "/inventory", module: "stock" },
  { key: "appointment", label: "Agendar", Icon: CalendarDays, route: "/appointments?action=create", permission: "appointments:create", module: "services" },
  { key: "charge", label: "Cobrar", Icon: CreditCard, route: "/finances?action=create", permission: "finance:update", module: "services" },
];

/** Quick actions the user can really run: RBAC permission, route visibility and commercial rights. */
export function useQuickActions(role: Role | null, modules: QuickActionModules) {
  const entitlements = useCommercialEntitlements();
  return useMemo(() => definitions.filter(action => {
    const path = action.route.split("?")[0];
    if (!role) return false;
    if (action.module && !modules[action.module]) return false;
    if (action.permission && !can(role, action.permission)) return false;
    if (!action.permission && !canVisitMobileRoute(role, path)) return false;
    return commercialRouteAccess(action.route, entitlements).kind === "allow";
  }), [role, entitlements, modules]);
}

/**
 * The windows opened by the quick actions, on top of the Dashboard. Creating actions reuse
 * the modules' own modals (same forms, validations, contracts and confirmations); on success
 * the dashboard reads are refreshed, a confirmation is shown and the user stays here.
 * "Nova venda" (cart, cash register and payment) is a complex flow and opens the PDV.
 */
export function QuickActionWindows({
  action,
  onClose,
  navigate,
  role,
  modules,
}: {
  action: QuickActionKey | null;
  onClose: () => void;
  navigate: (path: string) => void;
  role: Role | null;
  modules: QuickActionModules;
}) {
  const utils = trpc.useUtils();
  const needsPeople = action === "order" || action === "appointment";
  const customersQuery = trpc.customers.list.useQuery(undefined, { enabled: needsPeople, retry: false });
  const peopleQuery = trpc.people.assignees.useQuery(undefined, { enabled: action === "order" && modules.team, retry: false });
  const customers = useMemo(
    () => normalizeArrayPayload<{ id?: string | number; name?: string }>(customersQuery.data).map(customer => ({ id: String(customer.id ?? ""), name: String(customer.name ?? "Cliente") })),
    [customersQuery.data]
  );
  const people = useMemo(
    () => normalizeArrayPayload<{ id?: string | number; name?: string }>(peopleQuery.data).map(person => ({ id: String(person.id ?? ""), name: String(person.name ?? "Pessoa") })),
    [peopleQuery.data]
  );

  // The modules' modals already confirm their own success; only add a confirmation where they don't.
  const refreshDashboard = async (message?: string) => {
    if (message) toast.success(message);
    await Promise.allSettled([utils.dashboard.invalidate(), utils.commerce.insights.invalidate()]);
  };
  // Every window refreshes the dashboard reads when it closes: some modules' modals only signal
  // success through continuation buttons, so closing is the one point that always follows a save.
  const close = () => {
    onClose();
    void refreshDashboard();
  };

  return (
    <>
      <CreateCustomerModal
        open={action === "customer"}
        onOpenChange={open => { if (!open) close(); }}
        onCreated={async created => {
          // "Ver cliente" continuation: keep the module's behaviour and open the customer.
          close();
          if (created?.id) navigate(`/customers?customerId=${encodeURIComponent(String(created.id))}`);
        }}
      />
      <CreateServiceOrderModal
        isOpen={action === "order"}
        onClose={close}
        customers={customers}
        people={people}
        onCreated={() => { void refreshDashboard(); }}
      />
      <CreateAppointmentModal
        isOpen={action === "appointment"}
        onClose={close}
        customers={customers}
        onSuccess={() => {
          onClose();
          void refreshDashboard("Agendamento criado. Indicadores atualizados.");
        }}
      />
      <CreateChargeModal
        isOpen={action === "charge"}
        onClose={close}
        onSuccess={() => {
          onClose();
          void refreshDashboard();
        }}
      />
      <StockLookupWindow open={action === "stock"} onClose={onClose} navigate={navigate} />
      <DetailModal
        open={action === "sale"}
        onOpenChange={open => { if (!open) onClose(); }}
        title="Nova venda"
        description="A venda no balcão é registrada no PDV, com carrinho, caixa e forma de pagamento."
        icon={<ShoppingCart />}
        moduleAction={canVisitMobileRoute(role, "/pos") ? { label: "Abrir o PDV", onClick: () => { onClose(); navigate("/pos"); } } : null}
      >
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          Uma venda envolve itens, estoque reservado, caixa aberto e pagamento. Para manter essas validações, ela é feita no
          <strong className="text-[var(--text-primary)]"> PDV</strong>, que abre com o carrinho vazio. Ao concluir, os indicadores de vendas do Dashboard são atualizados.
        </p>
      </DetailModal>
    </>
  );
}

/** Read-only stock consultation over the commerce product list (same contract as Estoque). */
function StockLookupWindow({ open, onClose, navigate }: { open: boolean; onClose: () => void; navigate: (path: string) => void }) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => { if (!open) { setQuery(""); setDebounced(""); } }, [open]);
  const products = trpc.commerce.products.useQuery({ page: 1, q: debounced }, { enabled: open, retry: false });
  const items = products.data?.items ?? [];
  return (
    <DetailModal
      open={open}
      onOpenChange={value => { if (!value) onClose(); }}
      title="Consultar estoque"
      description="Busca de produtos com saldo disponível, reservado e mínimo."
      icon={<Package />}
      moduleAction={{ label: "Abrir Estoque", onClick: () => { onClose(); navigate("/inventory"); } }}
      size="lg"
    >
      <label className="relative block">
        <span className="sr-only">Buscar produto por nome, SKU ou código de barras</span>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Nome, SKU ou código de barras"
          enterKeyHint="search"
          autoComplete="off"
          className="min-h-12 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] pl-9 pr-3 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        />
      </label>
      <div className="mt-3 min-h-40">
        {products.isLoading ? (
          <StateBlock kind="loading" title="Buscando produtos" />
        ) : products.isError ? (
          <StateBlock kind="error" title="Estoque indisponível" description="Não foi possível consultar os produtos." action={{ label: "Tentar novamente", onClick: () => void products.refetch() }} />
        ) : items.length === 0 ? (
          <StateBlock kind="empty" title={debounced ? "Nenhum produto encontrado." : "Nenhum produto cadastrado."} description={debounced ? "Revise o termo ou busque pelo SKU." : undefined} />
        ) : (
          <ul aria-label="Produtos" className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3">
            {items.slice(0, 20).map(product => {
              const available = product.onHand - (product.reservedQuantity ?? 0);
              const below = product.minQuantity > 0 && available < product.minQuantity;
              return (
                <li key={product.id ?? product.sku} className="flex min-w-0 items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{product.name}{product.variant ? ` · ${product.variant}` : ""}</span>
                    <span className="block text-xs text-[var(--text-muted)]">SKU {product.sku}{product.reservedQuantity ? ` · ${product.reservedQuantity} reservado(s)` : ""} · mín. {product.minQuantity}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <strong className="text-sm tabular-nums">{available.toLocaleString("pt-BR")} disp.</strong>
                    {below ? <span className="rounded-full bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning)]">Abaixo do mínimo</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {products.data && products.data.total > 20 ? <p className="mt-2 text-xs text-[var(--text-muted)]">Mostrando 20 de {products.data.total}. Refine a busca ou abra o Estoque.</p> : null}
      </div>
    </DetailModal>
  );
}

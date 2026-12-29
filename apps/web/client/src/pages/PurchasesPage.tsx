import { useEffect, useState } from "react";
import { Building2, Plus, Truck } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { BesideDetail, besideGrid, useBesideDetail } from "@/components/commerce/BesideDetail";
import { StockRestockPlan } from "@/components/inventory/StockRestockPlan";
import { SegmentedTabs } from "@/components/nexo-ui";
import { PurchaseDetail } from "@/components/purchases/PurchaseDetail";
import { PurchaseForm, usePurchaseForm } from "@/components/purchases/PurchaseForm";
import { PurchaseOrders } from "@/components/purchases/PurchaseOrders";
import { SupplierDetail, SupplierList } from "@/components/purchases/Suppliers";
import { Button } from "@/components/ui/button";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useRouteView } from "@/hooks/useRouteView";
import { transientReadOptions } from "@/lib/read-query-retry";
import { refreshPurchases } from "@/lib/stock-refresh";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Workspace } from "./CommercePages";

type PurchasesView = "orders" | "restock" | "suppliers";
const views: readonly { key: PurchasesView; label: string }[] = [
  { key: "orders", label: "Pedidos" },
  { key: "restock", label: "Reposição" },
  { key: "suppliers", label: "Fornecedores" },
];
const viewIds = { tabId: (key: string) => `purchases-${key}-tab`, panelId: (key: string) => `purchases-${key}-panel` };
type Target = { kind: "order" | "supplier"; id: string; receive?: number };

export function PurchasesPage() {
  const { currency, timezone } = useOrganizationLocale();
  const utils = trpc.useUtils();
  const refresh = () => void refreshPurchases(utils);
  const [, navigate] = useLocation();
  // Atalhos de outras telas: ?order= e ?supplier= abrem pelo identificador; ?buy= e ?buySupplier= montam a compra sugerida.
  const params = new URLSearchParams(useSearch());
  const routeOrder = params.get("order");
  const routeSupplier = params.get("supplier");
  const routeTarget: Target | null = routeOrder ? { kind: "order", id: routeOrder } : routeSupplier ? { kind: "supplier", id: routeSupplier } : null;
  const [view, setView] = useRouteView<PurchasesView>(views.map(item => item.key), routeTarget?.kind === "supplier" ? "suppliers" : "orders");
  const record = useBesideDetail<Target>(routeTarget, viewIds.tabId(view));
  const { detail, open, dismiss } = record;
  useEffect(() => {
    if (routeOrder) { setView("orders"); open({ kind: "order", id: routeOrder }); }
    else if (routeSupplier) { setView("suppliers"); open({ kind: "supplier", id: routeSupplier }); }
  }, [routeOrder, routeSupplier, open, setView]);
  const [notice, setNotice] = useState("");
  const [supplierFilter, setSupplierFilter] = useState<{ id: string; name: string } | null>(null);

  const purchase = usePurchaseForm(id => {
    setNotice("Compra registrada. O estoque só muda quando o recebimento for registrado.");
    setView("orders");
    open({ kind: "order", id });
    refresh();
  });
  useCreateFromRoute("inventory:manage", requested => { if (requested) purchase.start(); });
  const startPurchase = () => { setNotice(""); purchase.start(); };
  const buyFrom = (supplier: { id: string; name: string }) => { setNotice(""); purchase.start({ supplier }); };

  const buy = params.get("buy");
  const buySupplier = params.get("buySupplier");
  const windowDays = [14, 30, 60, 90].find(days => String(days) === params.get("window")) ?? 30;
  const suggesting = Boolean(buy || buySupplier);
  const draft = trpc.commerce.restockDraft.useQuery({ ...(buy ? { productId: buy } : { supplierId: buySupplier ?? undefined }), windowDays }, { ...transientReadOptions, enabled: suggesting });
  useEffect(() => {
    if (!suggesting || draft.isFetching || (!draft.data && !draft.isError)) return;
    navigate("/purchases", { replace: true });
    if (draft.isError) return setNotice("Não foi possível montar a compra sugerida agora. Tente de novo.");
    const { items, total } = draft.data!;
    if (!items.length) return setNotice(buy ? "Este produto não tem sugestão de compra agora." : "Este fornecedor não tem sugestão de compra agora.");
    setNotice(total > items.length ? `A compra leva os ${items.length} itens mais urgentes. Depois de registrar, monte outra com os ${total - items.length} restantes.` : "");
    purchase.startFrom(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggesting, draft.data, draft.isError, draft.isFetching]);

  const orderOpen = detail?.kind === "order";
  return (
    <Workspace
      title="Compras"
      station={<Truck className="size-5" />}
      description={null}
      action={
        <>
          <SegmentedTabs tabs={views} value={view} onChange={setView} label="Partes de Compras" ids={viewIds} className="w-full sm:w-auto" />
          {/* No celular o botão fica na linha do título, para a lista começar mais acima. */}
          <Button type="button" className="min-h-11 max-sm:absolute max-sm:right-4 max-sm:top-4" onClick={startPurchase}><Plus aria-hidden="true" className="h-4 w-4 max-[359px]:hidden" /><span>Nova<span className="max-sm:sr-only"> compra</span></span></Button>
        </>
      }
    >
      {suggesting || notice ? <p role="status" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-sm font-medium">{suggesting ? "Montando a compra sugerida…" : notice}</p> : null}
      <div className={cn("grid min-w-0 items-start gap-4", detail?.beside && besideGrid)}>
        <div className="min-w-0">
          <div role="tabpanel" id={viewIds.panelId("orders")} aria-labelledby={viewIds.tabId("orders")} hidden={view !== "orders"} className="min-w-0">
            <PurchaseOrders
              key={supplierFilter?.id ?? "all"}
              active={view === "orders"}
              timezone={timezone}
              selectedId={orderOpen ? detail.id : undefined}
              supplier={supplierFilter}
              onClearSupplier={() => setSupplierFilter(null)}
              onOpen={(id, origin, receive) => open({ kind: "order", id, receive: receive ? Date.now() : 0 }, origin)}
              onCreate={startPurchase}
            />
          </div>
          <div role="tabpanel" id={viewIds.panelId("restock")} aria-labelledby={viewIds.tabId("restock")} hidden={view !== "restock"} className="min-w-0">
            <StockRestockPlan active={view === "restock"} currency={currency} onOpenProduct={id => navigate(`/inventory?product=${id}`)} />
          </div>
          <div role="tabpanel" id={viewIds.panelId("suppliers")} aria-labelledby={viewIds.tabId("suppliers")} hidden={view !== "suppliers"} className="min-w-0">
            <SupplierList active={view === "suppliers"} selectedId={detail?.kind === "supplier" ? detail.id : undefined} onOpen={(id, origin) => open({ kind: "supplier", id }, origin)} onBuy={buyFrom} onChanged={refresh} />
          </div>
        </div>
        <BesideDetail
          record={record}
          title={detail?.kind === "supplier" ? "Fornecedor" : "Detalhes da compra"}
          description={detail?.kind === "supplier" ? "Cadastro, compras e produtos vinculados" : "Itens, recebimentos, pagamento e ações"}
          icon={detail?.kind === "supplier" ? <Building2 /> : <Truck />}
        >
          {detail?.kind === "supplier" ? (
            <SupplierDetail
              key={detail.id}
              id={detail.id}
              timezone={timezone}
              currency={currency}
              onBuy={buyFrom}
              onOpenOrder={id => open({ kind: "order", id })}
              onAllOrders={supplier => { setSupplierFilter({ id: supplier.id, name: supplier.name }); setView("orders"); if (!detail.beside) dismiss(); }}
              onChanged={refresh}
            />
          ) : detail ? (
            <PurchaseDetail key={detail.id} id={detail.id} timezone={timezone} receive={detail.receive ?? 0} onChanged={refresh} onOpenSupplier={id => open({ kind: "supplier", id })} />
          ) : null}
        </BesideDetail>
      </div>
      <PurchaseForm state={purchase} onRegisterSupplier={() => setView("suppliers")} />
    </Workspace>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, PackageOpen, Truck } from "lucide-react";
import { Link, useSearch } from "wouter";
import { BesideDetail, besideGrid, useBesideDetail } from "@/components/commerce/BesideDetail";
import { SegmentedTabs } from "@/components/nexo-ui";
import { plural } from "@/components/purchases/purchase-rules";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { PickingBench, type Shipped } from "@/components/shipping/PickingBench";
import { ShipmentDetail, ShipmentList } from "@/components/shipping/Shipments";
import { ShippingQueue } from "@/components/shipping/ShippingQueue";
import { listPickings } from "@/components/shipping/picking-storage";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { useRouteView } from "@/hooks/useRouteView";
import { refreshShipping } from "@/lib/stock-refresh";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Workspace } from "./CommercePages";

type ShippingView = "queue" | "shipments";
const views: readonly { key: ShippingView; label: string }[] = [{ key: "queue", label: "Fila" }, { key: "shipments", label: "Envios" }];
const viewIds = { tabId: (key: string) => `shipping-${key}-tab`, panelId: (key: string) => `shipping-${key}-panel` };
type Target = { kind: "order" | "shipment"; id: string };

/** Comercial · Lote 5 — fila, bancada de conferência e histórico de envios. */
export function PickingPage() {
  const { timezone } = useOrganizationLocale();
  const { user } = useAuth();
  const organizationId = user?.organizationId, userId = user?.id;
  const identity = useRef({ organizationId, id: userId });
  if (identity.current.organizationId !== organizationId || identity.current.id !== userId) identity.current = { organizationId, id: userId };
  const who = identity.current;
  const utils = trpc.useUtils();
  // Atalhos de outras telas: ?order= abre a bancada, ?shipment= abre um envio e ?q= filtra a fila (SKU vindo do Estoque).
  const params = new URLSearchParams(useSearch());
  const routeOrder = params.get("order");
  const routeShipment = params.get("shipment");
  const routeTerm = params.get("q")?.trim().slice(0, 120) ?? "";
  const routeTarget: Target | null = routeOrder ? { kind: "order", id: routeOrder } : routeShipment ? { kind: "shipment", id: routeShipment } : null;
  const [view, setView] = useRouteView<ShippingView>(views.map(item => item.key), routeTarget?.kind === "shipment" ? "shipments" : "queue");
  const record = useBesideDetail<Target>(routeTarget, viewIds.tabId(view));
  const { detail, open, dismiss, focusOrigin } = record;
  useEffect(() => {
    if (routeOrder) { setView("queue"); open({ kind: "order", id: routeOrder }); }
    else if (routeShipment) { setView("shipments"); open({ kind: "shipment", id: routeShipment }); }
  }, [routeOrder, routeShipment, open, setView]);

  const [saved, setSaved] = useState(() => listPickings(who));
  const readSaved = useCallback(() => {
    const next = listPickings(who);
    setSaved(previous => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
  }, [who]);
  useEffect(readSaved, [readSaved]);

  const [notice, setNotice] = useState<(Shipped & { next: string | undefined }) | null>(null);
  // Só o que a conferência guardada não cobre (transportadora, rastreio e observação) pede confirmação para sair.
  const [draft, setDraft] = useState({ dirty: false, busy: false });
  const reportDraft = useCallback((dirty: boolean, busy: boolean) => setDraft(previous => (previous.dirty === dirty && previous.busy === busy ? previous : { dirty, busy })), []);
  const after = useRef<(() => void) | null>(null);
  const leave = () => { const next = after.current; after.current = null; setDraft({ dirty: false, busy: false }); if (next) next(); else dismiss(); };
  const guard = useFormDiscardGuard({ open: detail?.kind === "order", dirty: draft.dirty, blocked: draft.busy, guardNavigation: true, onDiscard: leave });
  const request = (next: (() => void) | null) => { after.current = next; guard.requestClose(); };
  const openTarget = (target: Target, origin?: HTMLElement) => {
    const show = () => { setNotice(null); setView(target.kind === "order" ? "queue" : "shipments"); open(target, origin); };
    if (detail?.kind === "order" && detail.id === target.id) return;
    if (detail?.kind === "order") request(show); else show();
  };
  const changeView = (next: ShippingView) => {
    const show = () => { dismiss(); setView(next); };
    if (detail?.kind === "order") request(show); else show();
  };

  const queue = useRef<readonly string[]>([]);
  const onShipped = (result: Shipped) => {
    setDraft({ dirty: false, busy: false });
    setNotice({ ...result, next: queue.current.find(id => id !== result.orderId) });
    dismiss();
    focusOrigin();
    readSaved();
    void refreshShipping(utils);
  };
  const orderOpen = detail?.kind === "order";
  return (
    <Workspace
      title="Separação e envio"
      station={<PackageOpen className="size-5" />}
      description={null}
      action={<SegmentedTabs tabs={views} value={view} onChange={changeView} label="Partes de Separação e envio" ids={viewIds} className="w-full sm:w-auto" />}
    >
      {guard.confirmation}
      {notice ? (
        <div role="status" data-picking-notice className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--success)] bg-[var(--surface-primary)] px-3 py-2 text-sm">
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-[var(--success)]" />
          <span className="min-w-0 flex-1 basis-56 font-medium">{`${notice.complete ? "Envio" : "Envio parcial"} de ${plural(notice.units, "unidade", "unidades")} ${notice.recovered ? "confirmado: já estava registrado" : "registrado"}.${notice.complete ? ` Pedido ${orderCode(notice.orderId)} concluído.` : ""}`}</span>
          {notice.toCharge ? <Button asChild variant="outline" className="min-h-11"><Link href={`/sales-orders?order=${notice.orderId}`}>Gerar cobrança</Link></Button> : null}
          <Button type="button" variant="outline" className="min-h-11" onClick={() => openTarget({ kind: "shipment", id: notice.shipmentId })}>Ver envio</Button>
          {notice.next ? <Button type="button" className="min-h-11" onClick={() => openTarget({ kind: "order", id: notice.next! })}>Separar o próximo</Button> : null}
        </div>
      ) : null}
      <div className={cn("grid min-w-0 items-start gap-4", detail?.beside && besideGrid)}>
        <div className="min-w-0">
          <div role="tabpanel" id={viewIds.panelId("queue")} aria-labelledby={viewIds.tabId("queue")} hidden={view !== "queue"} className="min-w-0">
            <ShippingQueue key={routeTerm} active={view === "queue"} timezone={timezone} initialSearch={routeTerm} saved={saved} selectedId={orderOpen ? detail.id : undefined} onList={ids => { queue.current = ids; }} onOpen={(id, origin) => openTarget({ kind: "order", id }, origin)} />
          </div>
          <div role="tabpanel" id={viewIds.panelId("shipments")} aria-labelledby={viewIds.tabId("shipments")} hidden={view !== "shipments"} className="min-w-0">
            <ShipmentList active={view === "shipments"} timezone={timezone} selectedId={detail?.kind === "shipment" ? detail.id : undefined} onOpen={(id, origin) => openTarget({ kind: "shipment", id }, origin)} />
          </div>
        </div>
        <BesideDetail
          record={{ detail, focusOrigin, dismiss: orderOpen ? () => request(null) : dismiss }}
          title={detail?.kind === "shipment" ? "Detalhes do envio" : "Separação"}
          description={detail?.kind === "shipment" ? "Itens, transportadora, rastreio e pedido" : "Conferência das peças e registro do envio"}
          icon={detail?.kind === "shipment" ? <Truck /> : <PackageOpen />}
        >
          {detail?.kind === "shipment" ? (
            <ShipmentDetail key={detail.id} id={detail.id} timezone={timezone} onChanged={() => void refreshShipping(utils)} />
          ) : detail ? (
            <PickingBench key={`${detail.id}:${organizationId}:${userId}`} id={detail.id} beside={detail.beside} identity={who} timezone={timezone} onSaved={readSaved} onDirty={reportDraft} onShipped={onShipped} />
          ) : null}
        </BesideDetail>
      </div>
    </Workspace>
  );
}

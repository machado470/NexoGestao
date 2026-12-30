import type { ReactNode } from "react";
import { ChartNoAxesColumn, PackageSearch } from "lucide-react";
import { useSearch } from "wouter";
import { BesideDetail, useBesideDetail } from "@/components/commerce/BesideDetail";
import { IdleProductDetail, IdleStock, type IdleProduct } from "@/components/indicators/IdleStock";
import { SalesMonth, type OriginTarget } from "@/components/indicators/SalesMonth";
import { ValueOrigin } from "@/components/indicators/ValueOrigin";
import { SegmentedTabs } from "@/components/nexo-ui";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useRouteView } from "@/hooks/useRouteView";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { cn } from "@/lib/utils";
import { Workspace } from "./CommercePages";

type View = "sales" | "idle";
const views: readonly { key: View; label: string }[] = [{ key: "sales", label: "Vendas do mês" }, { key: "idle", label: "Estoque parado" }];
const ids = { tabId: (key: string) => `indicators-${key}-tab`, panelId: (key: string) => `indicators-${key}-panel` };
type Target = { id: string } & ({ kind: "origin"; origin: OriginTarget } | { kind: "product"; product: IdleProduct });

/** Comercial · Lote 6 — cada número abre os registros que o formam. Endereço: `?view=idle` e `?month=AAAA-MM`. */
export function CommercialInsightsPage() {
  const { timezone } = useOrganizationLocale();
  // O estoque parado é do módulo Estoque: sem ele, a aba some e os indicadores continuam.
  const stock = useModuleAvailable("estoque_produtos");
  const requested = new URLSearchParams(useSearch()).get("month") ?? "";
  const [asked, setView] = useRouteView<View>(["sales", "idle"], "sales");
  const view = stock ? asked : "sales";
  const record = useBesideDetail<Target>(null, ids.tabId(view));
  const { detail, open, dismiss, focusOrigin } = record;
  // Cada aba guarda os próprios filtros; o detalhe aberto pertence a uma só.
  const grid = (kind: Target["kind"], main: ReactNode, rail: ReactNode) => {
    const mine = detail?.kind === kind ? detail : null;
    return (
      <div className={cn("grid min-w-0 items-start gap-4", (rail || mine?.beside) && "xl:grid-cols-[minmax(0,1fr)_23rem]")}>
        <div className="min-w-0">{main}</div>
        {mine?.beside ? null : rail}
        <BesideDetail
          record={{ detail: mine, dismiss, focusOrigin }}
          title={kind === "product" ? "Produto parado" : "De onde vem este valor"}
          description={kind === "product" ? "Saldo, custo e última venda" : "A conta do registro e a história do pedido"}
          icon={kind === "product" ? <PackageSearch /> : <ChartNoAxesColumn />}
        >
          {mine?.kind === "product" ? <IdleProductDetail product={mine.product} timezone={timezone} /> : mine ? <ValueOrigin key={mine.id} target={mine.origin} timezone={timezone} /> : null}
        </BesideDetail>
      </div>
    );
  };
  return (
    <Workspace
      title="Indicadores comerciais"
      station={<ChartNoAxesColumn className="size-5" />}
      description={null}
      action={stock ? <SegmentedTabs tabs={views} value={view} onChange={next => { dismiss(); setView(next); }} label="Partes de Indicadores comerciais" ids={ids} className="w-full sm:w-auto" /> : undefined}
    >
      <div role={stock ? "tabpanel" : undefined} id={ids.panelId("sales")} aria-labelledby={stock ? ids.tabId("sales") : undefined} hidden={view !== "sales"} className="min-w-0">
        <SalesMonth
          active={view === "sales"} timezone={timezone} initialMonth={/^\d{4}-(0[1-9]|1[0-2])$/.test(requested) ? requested : undefined}
          selected={detail?.kind === "origin" ? detail.id : undefined} onReset={dismiss}
          onOpen={(origin, from) => open({ kind: "origin", id: origin.id, origin }, from)}
          split={(main, rail) => grid("origin", main, rail)}
        />
      </div>
      {stock ? (
        <div role="tabpanel" id={ids.panelId("idle")} aria-labelledby={ids.tabId("idle")} hidden={view !== "idle"} className="min-w-0">
          {grid("product", <IdleStock active={view === "idle"} selectedId={detail?.kind === "product" ? detail.id : undefined} onReset={dismiss} onOpen={(product, from) => open({ kind: "product", id: product.productId, product }, from)} />, null)}
        </div>
      ) : null}
    </Workspace>
  );
}

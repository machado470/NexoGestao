import { useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { AppPageErrorState, AppPageLoadingState } from "@/components/internal-page-system";
import { radarTotals, radarViews, type RadarItem, type RadarKey } from "@/lib/stock-radar";
import { cn } from "@/lib/utils";

const status: Record<RadarItem["status"], { label: string; color: string }> = {
  RUPTURE: { label: "Ruptura", color: "var(--danger)" },
  BELOW_LEAD_TIME: { label: "Cobertura menor que o prazo", color: "var(--warning)" },
  BELOW_MINIMUM: { label: "Abaixo do mínimo", color: "var(--warning)" },
  OK: { label: "Cobertura suficiente", color: "var(--success)" },
  NO_DEMAND: { label: "Sem consumo em 30 dias", color: "var(--text-muted)" },
};
const PAGE = 20;

/** Radar de reposição do catálogo inteiro (produtos simples e variações), pela sugestão oficial. */
export function StockRadar({ query, view, onViewChange, onOpenProduct, onEntry }: {
  query: { data?: { items: RadarItem[]; formula: string; demandDefinition: string }; isLoading: boolean; isError: boolean; isFetching: boolean; refetch: () => unknown };
  view: RadarKey;
  onViewChange: (view: RadarKey) => void;
  onOpenProduct: (item: RadarItem) => void;
  /** Abre direto a entrada do produto (registrar o que chegou), sem passar pela lista. */
  onEntry?: (item: RadarItem) => void;
}) {
  const [, navigate] = useLocation();
  const [limit, setLimit] = useState(PAGE);
  if (query.isLoading || (query.isFetching && query.isError)) return <AppPageLoadingState title="Consultando a reposição" />;
  if (query.isError || !query.data) return <AppPageErrorState title="Radar de reposição indisponível" description="O catálogo e as movimentações continuam funcionando." onAction={() => void query.refetch()} />;
  const totals = radarTotals(query.data.items)!;
  const current = radarViews.find(item => item.key === view)!;
  const items = query.data.items.filter(current.match);
  return (
    <section aria-label="Radar de estoque" className="min-w-0 space-y-4">
      <div role="group" aria-label="Período do radar" className="grid min-w-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {radarViews.map(item => (
          <button key={item.key} type="button" aria-pressed={view === item.key} onClick={() => { onViewChange(item.key); setLimit(PAGE); }}
            className={cn("flex min-h-12 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)]", view === item.key ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-primary)]")}>
            <span className="min-w-0 break-words">{item.label}</span><strong className="text-lg tabular-nums">{totals[item.key]}</strong>
          </button>
        ))}
      </div>
      {items.length === 0 ? <p role="status" className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-5 text-sm text-[var(--text-secondary)]">{current.empty}</p> : (
        <ul className="min-w-0 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
          {items.slice(0, limit).map(item => {
            const top = Math.max(item.target, item.available, 1);
            return (
              <li key={item.productId} className="grid min-w-0 gap-3 p-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="break-words font-semibold leading-tight">{item.name}</p>
                  <p className="mt-0.5 break-words text-xs text-[var(--text-secondary)]">{item.sku}</p>
                  <p className="mt-1 text-sm font-medium" style={{ color: status[item.status].color }}>{status[item.status].label}</p>
                </div>
                <div className="min-w-0 space-y-1.5 text-sm">
                  <p className="flex flex-wrap justify-between gap-x-3"><span><strong className="text-base tabular-nums">{item.available}</strong> <span className="text-[var(--text-secondary)]">{item.available === 1 ? "disponível" : "disponíveis"}</span></span>{item.target > 0 ? <span className="text-[var(--text-secondary)]">alvo {item.target}</span> : null}</p>
                  {item.target > 0 ? <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]"><div className="h-full rounded-full" style={{ width: `${Math.max(0, item.available) / top * 100}%`, backgroundColor: status[item.status].color }} /></div> : null}
                  <p className="break-words text-xs text-[var(--text-secondary)]">
                    {[item.coverageDays ? `dura cerca de ${item.coverageDays.toLocaleString("pt-BR")} dia(s)` : null, item.reservedQuantity ? `${item.reservedQuantity} reservada(s)` : null, item.damagedQuantity ? `${item.damagedQuantity} avariada(s)` : null, item.openPurchaseUnits ? `${item.openPurchaseUnits} em compra aberta` : null].filter(Boolean).join(" · ") || `mínimo ${item.minQuantity}`}
                  </p>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-3 md:flex-col md:items-end">
                  {item.suggestedQuantity > 0 ? (
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="text-sm text-[var(--text-secondary)]">Comprar <strong className="text-lg tabular-nums text-[var(--text-primary)]">{item.suggestedQuantity}</strong></span>
                      {/* F2 · Lote 6: leva a sugestão direto para uma compra em Compras (nada é criado sem confirmar). */}
                      <Button type="button" variant="outline" className="min-h-11" aria-label={`Montar compra de ${item.name}`} onClick={() => navigate(`/purchases?buy=${item.productId}`)}>Montar compra</Button>
                    </span>
                  ) : <span />}
                  <span className="flex flex-wrap justify-end gap-2">
                    {onEntry && item.status !== "OK" && item.status !== "NO_DEMAND" ? <Button type="button" className="nexo-brand-action min-h-11" aria-label={`Registrar entrada de ${item.name}`} onClick={() => onEntry(item)}>Registrar entrada</Button> : null}
                    <Button type="button" variant="outline" className="min-h-11" aria-label={`Ver ${item.name}`} onClick={() => onOpenProduct(item)}>Ver produto</Button>
                  </span>
                </div>
                {item.suggestedQuantity > 0 ? (
                  <details className="text-sm md:col-span-full">
                    <summary className="min-h-11 cursor-pointer py-2.5 text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Como foi calculado{item.supplierName ? ` · ${item.supplierName}` : ""}</summary>
                    <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        {items.length > limit ? <Button type="button" variant="outline" className="min-h-11" onClick={() => setLimit(value => value + PAGE)}>Mostrar mais ({items.length - limit})</Button> : null}
        <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate("/purchases?view=restock")}>Abrir Compras</Button>
      </div>
      <p className="text-xs text-[var(--text-muted)]">Consumo dos últimos 30 dias, com 7 de revisão. É sugestão: nenhuma compra é criada. Kits e matérias-primas não entram neste cálculo.</p>
    </section>
  );
}

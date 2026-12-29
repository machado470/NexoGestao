import { useState } from "react";
import { Search } from "lucide-react";
import { Link, useLocation } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useLastKnown } from "@/hooks/useLastKnown";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { Restock, StockRestock, StockRestockView } from "@shared/commerce";
import { ReadState, money } from "@/pages/CommercePages";

const ALL = "all";
const views: readonly { key: "" | StockRestockView; total: keyof StockRestock["totals"]; label: string; empty: string }[] = [
  { key: "", total: "restock", label: "A repor", empty: "Nenhum produto precisa de reposição pelas regras atuais." },
  { key: "rupture", total: "rupture", label: "Em ruptura", empty: "Nenhum produto com consumo está sem saldo." },
  { key: "leadTime", total: "leadTime", label: "Acaba antes da entrega", empty: "Nenhum produto acaba antes do prazo do fornecedor." },
  { key: "minimum", total: "minimum", label: "Abaixo do mínimo", empty: "Nenhum produto está só abaixo do mínimo." },
];
export const restockStatus: Record<Restock["items"][number]["status"], { label: string; color: string }> = {
  RUPTURE: { label: "Ruptura: tem consumo e está sem saldo livre", color: "var(--danger)" },
  BELOW_LEAD_TIME: { label: "Acaba antes de o fornecedor entregar", color: "var(--warning)" },
  BELOW_MINIMUM: { label: "Abaixo do estoque mínimo", color: "var(--warning)" },
  OK: { label: "Abaixo do alvo de compra", color: "var(--text-secondary)" },
  NO_DEMAND: { label: "Sem consumo na janela", color: "var(--text-secondary)" },
};
const units = (value: number) => `${value.toLocaleString("pt-BR")} un.`;

/** Reposição do catálogo inteiro, agrupada por fornecedor na API: o grupo mostra todos os itens dele, mesmo fora da página. */
export function StockRestockPlan({ active, currency, onOpenProduct, onEntry }: {
  active: boolean;
  currency: string | undefined;
  onOpenProduct: (id: string, origin: HTMLElement) => void;
  /** Entrada manual: só no Estoque. Em Compras a mercadoria entra pelo recebimento. */
  onEntry?: (id: string) => void;
}) {
  const [, navigate] = useLocation();
  const [windowDays, setWindowDays] = useState("30");
  const [view, setView] = useState<"" | StockRestockView>("");
  const [supplier, setSupplier] = useState(ALL);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const plan = trpc.commerce.stockRestock.useQuery(
    { windowDays: Number(windowDays), reviewDays: 7, view: view || undefined, q: term, supplier: supplier === ALL ? undefined : supplier, page },
    { ...transientReadOptions, enabled: active, placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, plan);
  const totals = useLastKnown(plan.data?.totals);
  const choose = (change: () => void) => { change(); setPage(1); };
  const narrowed = Boolean(search.trim() || view || supplier !== ALL);
  const clear = () => choose(() => { setSearch(""); setView(""); setSupplier(ALL); });
  const suppliers = plan.data?.suppliers ?? [];
  const supplierName = (name: string | null) => name ?? "Sem fornecedor com prazo cadastrado";
  const groups: { key: string; items: StockRestock["items"] }[] = [];
  for (const item of plan.data?.items ?? []) {
    const key = item.supplierId ?? "none";
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return (
    <section aria-label="Reposição" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <div role="group" aria-label="Situação da reposição" className="flex min-w-0 gap-1 overflow-x-auto p-2 [scrollbar-width:none] sm:grid sm:grid-cols-4">
        {views.map(item => (
          <button key={item.key || ALL} type="button" data-restock-view={item.key || ALL} aria-pressed={view === item.key} onClick={() => choose(() => setView(view === item.key ? "" : item.key))}
            className={cn("flex min-h-14 shrink-0 flex-col justify-center rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-w-0 sm:shrink sm:px-4", view === item.key ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]")}>
            <span className="text-[13px] font-medium text-[var(--text-secondary)] max-sm:whitespace-nowrap">{item.label}</span>
            <strong className={cn("tabular-nums leading-tight tracking-tight", plan.isError ? "text-sm" : "text-2xl", view === item.key && "text-[var(--nx-brand-text,var(--accent-primary))]")}>{plan.isError ? "Indisponível" : totals ? totals[item.total].toLocaleString("pt-BR") : "—"}</strong>
          </button>
        ))}
      </div>
      <div role="search" aria-label="Buscar e filtrar a reposição" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar na reposição" placeholder="Produto ou SKU" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-40 sm:max-w-64">
          <AppSelect ariaLabel="Filtrar por fornecedor" value={supplier} onValueChange={value => choose(() => setSupplier(value))}
            options={[{ value: ALL, label: "Todos os fornecedores" }, ...suppliers.map(item => ({ value: item.key, label: `${supplierName(item.name)} (${item.items})` })), ...(supplier !== ALL && !suppliers.some(item => item.key === supplier) ? [{ value: supplier, label: "Fornecedor escolhido (0)" }] : [])]} />
        </div>
        <div className="min-w-0 flex-1 basis-40 sm:max-w-52">
          <AppSelect ariaLabel="Janela de consumo" value={windowDays} onValueChange={value => choose(() => setWindowDays(value))} options={["14", "30", "60", "90"].map(value => ({ value, label: `Consumo de ${value} dias` }))} />
        </div>
        {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>Limpar filtros</Button> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {plan.isPlaceholderData ? "Atualizando a lista…" : plan.data?.total ? `${plan.data.total.toLocaleString("pt-BR")} ${plan.data.total === 1 ? "produto" : "produtos"}, por fornecedor e urgência` : null}
      </p>
      <ReadState query={plan}>
        {plan.data?.total === 0 ? (
          <div className="p-4">
            <AppEmptyState title={search.trim() || supplier !== ALL ? "Nenhum produto encontrado" : "Nada a repor aqui"} description={search.trim() || supplier !== ALL ? "Nenhum produto da reposição corresponde à busca e aos filtros." : views.find(item => item.key === view)!.empty}
              action={narrowed ? <Button type="button" variant="outline" className="min-h-11" onClick={clear}>Limpar filtros</Button> : undefined} />
          </div>
        ) : (
          <div aria-busy={plan.isPlaceholderData} className={cn("transition-opacity", plan.isPlaceholderData && "opacity-60")}>
            {groups.map(group => {
              const total = suppliers.find(item => item.key === group.key);
              return (
                <section key={group.key} data-restock-group={group.key} aria-label={supplierName(total?.name ?? null)}>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-y border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2.5">
                    <div className="min-w-0 flex-1 basis-48">
                      <h2 className="break-words text-[15px] font-semibold">{group.key === "none" || !total?.name ? supplierName(null) : <Link href={`/purchases?supplier=${group.key}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{total.name}<span className="sr-only">, ver fornecedor</span></Link>}</h2>
                      {total ? (
                        <p className="text-[13px] text-[var(--text-secondary)]">
                          {total.items} {total.items === 1 ? "produto" : "produtos"}{total.units ? `, ${units(total.units)}` : ""}{total.costCents && currency ? `, ${money(total.costCents, currency)} pelo custo cadastrado` : ""}{total.withoutCost ? `, ${total.withoutCost} sem custo` : ""}
                        </p>
                      ) : null}
                    </div>
                    {/* A compra leva todas as sugestões do fornecedor: só aparece quando a lista não está recortada. */}
                    {total && total.toBuy > 1 && group.key !== "none" && !term && !view ? (
                      <Button type="button" className="nexo-brand-action min-h-11" aria-label={`Montar compra de ${total.toBuy} itens de ${total.name}`} onClick={() => navigate(`/purchases?buySupplier=${group.key}&window=${windowDays}`)}>Comprar {total.toBuy} itens</Button>
                    ) : null}
                  </div>
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {group.items.map(item => (
                      <li key={item.productId} data-restock-item={item.sku} className="grid min-w-0 gap-x-4 gap-y-2 px-4 py-3 @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_auto] @3xl:items-center">
                        <div className="min-w-0">
                          <button type="button" onClick={event => onOpenProduct(item.productId, event.currentTarget)} className="min-h-11 max-w-full break-words text-left text-[15px] font-semibold leading-snug focus-visible:outline-2 focus-visible:outline-[var(--ring)] @3xl:min-h-0">{item.name}<span className="sr-only">, ver detalhes</span></button>
                          <p className="break-words text-[13px] text-[var(--text-secondary)]">{item.sku}</p>
                          <p className="text-[13px] font-medium" style={{ color: restockStatus[item.status].color }}>{restockStatus[item.status].label}</p>
                        </div>
                        <details className="min-w-0 text-[13px] text-[var(--text-secondary)]">
                          <summary className="min-h-11 cursor-pointer break-words py-2.5 focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                            {[`${item.available} ${item.available === 1 ? "livre" : "livres"}`, `alvo ${item.target}`, item.openPurchaseUnits ? `${item.openPurchaseUnits} a receber` : null, item.coverageDays === null ? null : `dura ${item.coverageDays.toLocaleString("pt-BR")} dia(s)`].filter(Boolean).join(", ")}
                            <span className="sr-only">. Como foi calculado</span>
                          </summary>
                          <ul className="list-disc space-y-1 pb-1 pl-5">{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                        </details>
                        <div className="flex min-w-0 flex-wrap items-center gap-2 @3xl:justify-end">
                          {item.suggestedQuantity > 0 ? <span className="mr-auto text-sm text-[var(--text-secondary)] @3xl:mr-1">Comprar <strong className="text-lg tabular-nums text-[var(--text-primary)]">{item.suggestedQuantity.toLocaleString("pt-BR")}</strong></span> : null}
                          {onEntry ? <Button type="button" variant="outline" className="min-h-11" aria-label={`Registrar entrada de ${item.name}`} onClick={() => onEntry(item.productId)}>Entrada</Button> : null}
                          {item.suggestedQuantity > 0 ? <Button type="button" variant="outline" className="min-h-11" aria-label={`Montar compra de ${item.name}`} onClick={() => navigate(`/purchases?buy=${item.productId}&window=${windowDays}`)}>Montar compra</Button> : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
        {(plan.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas da reposição" page={page} pages={plan.data?.pages ?? 1} busy={plan.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
      <p className="border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
        É sugestão: nenhuma compra é criada sem confirmar. Considera produtos simples e variações ativos, com 7 dias de revisão. Kits, matérias-primas e inativos ficam fora.
      </p>
    </section>
  );
}

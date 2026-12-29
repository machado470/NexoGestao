import { useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { StockMovement, StockMovementOrigin } from "@shared/commerce";
import { ReadState, materialUnitLabels, stockQuantity } from "@/pages/CommercePages";

const ALL = "all";
const originLabels: Record<StockMovementOrigin, string> = {
  SALE: "Pedido de venda", RETURN: "Devolução", PURCHASE: "Compra", SERVICE_ORDER: "Ordem de serviço", ADJUSTMENT: "Contagem e avaria", KIT: "Saída de kit", MANUAL: "Lançamento manual",
};
const adjustmentLabels: Record<string, string> = { COUNT: "Contagem", MARK_DAMAGED: "Marcado como avariado", RESTORE: "Recuperado da avaria", WRITE_OFF: "Baixa de avariado" };
const link = "font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

export const movementQuantity = (movement: Pick<StockMovement, "direction" | "quantity" | "product">) => {
  const unit = movement.product.rawMaterialUnit;
  return `${movement.direction === "IN" ? "+" : "−"}${stockQuantity(movement.quantity, unit)}${unit ? ` ${materialUnitLabels[unit]}` : ""}`;
};

/** De onde veio o movimento, com o caminho para o registro que o criou. */
export function MovementOrigin({ origin }: { origin: StockMovement["origin"] }): ReactNode {
  if (origin.type === "SALE" && origin.id) return <Link href={`/sales-orders?order=${origin.id}`} className={link}>Pedido {orderCode(origin.id)}</Link>;
  if (origin.type === "RETURN" && origin.id) return <Link href={`/sales-orders?order=${origin.id}`} className={link}>Devolução do pedido {orderCode(origin.id)}</Link>;
  if (origin.type === "SERVICE_ORDER" && origin.id) return <Link href={`/service-orders?id=${origin.id}`} className={link}>Abrir O.S.</Link>;
  if (origin.type === "PURCHASE" && origin.id) return <Link href={`/purchases?order=${origin.id}`} className={link}>Compra {orderCode(origin.id)}</Link>;
  if (origin.type === "ADJUSTMENT") return adjustmentLabels[origin.adjustment ?? ""] ?? "Ajuste";
  return originLabels[origin.type];
}

/** Histórico completo. Filtros e páginas são da API: nada fica escondido atrás dos registros mais recentes. */
export function StockMovements({ active, timezone, product, onClearProduct, onOpenProduct }: {
  active: boolean;
  timezone: string | undefined;
  /** Produto escolhido no detalhe ("Ver todos"). */
  product: { id: string; name: string } | null;
  onClearProduct: () => void;
  onOpenProduct: (id: string, origin: HTMLElement) => void;
}) {
  const [search, setSearch] = useState("");
  const [direction, setDirection] = useState<typeof ALL | "IN" | "OUT">(ALL);
  const [origin, setOrigin] = useState<typeof ALL | StockMovementOrigin>(ALL);
  const [days, setDays] = useState(ALL);
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const movements = trpc.commerce.stockMovements.useQuery(
    {
      page, q: term, productId: product?.id,
      direction: direction === ALL ? undefined : direction, origin: origin === ALL ? undefined : origin, days: days === ALL ? undefined : Number(days),
    },
    { ...transientReadOptions, enabled: active, placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, movements);
  const narrowed = Boolean(search.trim() || product || direction !== ALL || origin !== ALL || days !== ALL);
  const choose = (change: () => void) => { change(); setPage(1); };
  const clear = () => choose(() => { setSearch(""); setDirection(ALL); setOrigin(ALL); setDays(ALL); onClearProduct(); });
  const day = (value: string) => formatOrganizationDate(value, timezone, "Data indisponível", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const groups: { day: string; items: StockMovement[] }[] = [];
  for (const movement of movements.data?.items ?? []) {
    const label = day(movement.createdAt);
    const last = groups[groups.length - 1];
    if (last?.day === label) last.items.push(movement);
    else groups.push({ day: label, items: [movement] });
  }
  return (
    <section aria-label="Movimentos de estoque" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <div role="search" aria-label="Buscar e filtrar movimentos" className="flex min-w-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar movimentos" placeholder="Produto, SKU ou motivo" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-32 sm:max-w-48"><AppSelect ariaLabel="Filtrar por entrada ou saída" value={direction} onValueChange={value => choose(() => setDirection(value as typeof direction))} options={[{ value: ALL, label: "Entradas e saídas" }, { value: "IN", label: "Entradas" }, { value: "OUT", label: "Saídas" }]} /></div>
        <div className="min-w-0 flex-1 basis-32 sm:max-w-52"><AppSelect ariaLabel="Filtrar por origem" value={origin} onValueChange={value => choose(() => setOrigin(value as typeof origin))} options={[{ value: ALL, label: "Qualquer origem" }, ...Object.entries(originLabels).map(([value, label]) => ({ value, label }))]} /></div>
        <div className="min-w-0 flex-1 basis-32 sm:max-w-44"><AppSelect ariaLabel="Filtrar por período" value={days} onValueChange={value => choose(() => setDays(value))} options={[{ value: ALL, label: "Todo o período" }, { value: "7", label: "Últimos 7 dias" }, { value: "30", label: "Últimos 30 dias" }, { value: "90", label: "Últimos 90 dias" }]} /></div>
        {product ? <Button type="button" variant="outline" className="min-h-11 max-w-full" aria-label={`Remover o filtro do produto ${product.name}`} onClick={() => choose(onClearProduct)}><span className="min-w-0 truncate">{product.name}</span><X aria-hidden="true" className="size-4" /></Button> : null}
        {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>Limpar filtros</Button> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {movements.isPlaceholderData ? "Atualizando a lista…" : movements.data?.total ? `${movements.data.total.toLocaleString("pt-BR")} ${movements.data.total === 1 ? "movimento" : "movimentos"}${narrowed ? " com estes filtros" : " no histórico completo"}, do mais novo ao mais antigo` : null}
      </p>
      <ReadState query={movements}>
        {movements.data?.total === 0 ? (
          <div className="p-4">
            <AppEmptyState
              title={narrowed ? "Nenhum movimento encontrado" : "Nenhuma entrada ou saída registrada"}
              description={narrowed ? "Nenhum movimento corresponde à busca e aos filtros escolhidos." : "Registre a entrada de um produto para formar o saldo. O histórico aparece aqui."}
              action={narrowed ? <Button type="button" variant="outline" className="min-h-11" onClick={clear}>Limpar filtros</Button> : undefined}
            />
          </div>
        ) : (
          <div aria-busy={movements.isPlaceholderData} className={cn("transition-opacity", movements.isPlaceholderData && "opacity-60")}>
            {groups.map(group => (
              <section key={group.day} aria-label={group.day}>
                <h2 className="border-y border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2 text-[13px] font-semibold first-letter:uppercase">{group.day}</h2>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {group.items.map(movement => (
                    <li key={movement.id} data-movement={movement.id} className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2.5 @2xl:grid-cols-[5.5rem_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,9rem)]">
                      <strong className={cn("self-start break-words text-base tabular-nums @2xl:self-center", movement.direction === "IN" && "text-[var(--success)]")}>{movementQuantity(movement)}</strong>
                      <div className="min-w-0">
                        <button type="button" onClick={event => onOpenProduct(movement.productId, event.currentTarget)} className="min-h-11 max-w-full break-words text-left text-[15px] font-semibold leading-snug focus-visible:outline-2 focus-visible:outline-[var(--ring)] @2xl:min-h-0">
                          {movement.product.name}<span className="sr-only">, ver detalhes de {movement.product.sku}</span>
                        </button>
                        <p className="break-words text-[13px] text-[var(--text-secondary)]">{movement.reason}{movement.bucket === "DAMAGED" ? ", saldo avariado" : ""}</p>
                      </div>
                      <p className="col-start-2 min-w-0 break-words text-sm text-[var(--text-secondary)] @2xl:col-start-auto"><MovementOrigin origin={movement.origin} /></p>
                      <p className="col-start-2 min-w-0 break-words text-[13px] text-[var(--text-secondary)] @2xl:col-start-auto @2xl:text-right">{movement.author ?? "Autor não identificado"}, {formatOrganizationDate(movement.createdAt, timezone, "hora indisponível", { timeStyle: "short" })}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {(movements.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de movimentos" page={page} pages={movements.data?.pages ?? 1} busy={movements.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
    </section>
  );
}

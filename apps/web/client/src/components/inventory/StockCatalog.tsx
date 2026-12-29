import type { ReactNode } from "react";
import { ArrowDownToLine, ChevronRight, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StockSituation, StockSituations } from "@shared/commerce";
import { cn } from "@/lib/utils";
import { availabilityTone, productAvailability } from "./ProductShowcaseCard";
import { StockBalanceBar, productImage, type CatalogProduct } from "./StockBalanceBar";

const situations: readonly { key: StockSituation; label: string; color: string }[] = [
  { key: "restock", label: "A repor", color: "var(--accent-primary)" },
  { key: "out", label: "Sem saldo", color: "var(--danger)" },
  { key: "reserved", label: "Com reserva", color: "var(--text-muted)" },
  { key: "damaged", label: "Com avaria", color: "var(--warning)" },
];

/** As contagens são o próprio filtro e valem para o recorte inteiro. Um produto pode estar em mais de uma situação. */
export function StockSituationFilter({ totals, failed, value, onChange }: { totals: StockSituations | undefined; failed: boolean; value: "" | StockSituation; onChange: (value: "" | StockSituation) => void }) {
  const shown = (count: number | undefined) => (failed ? "Indisponível" : count === undefined ? "—" : count.toLocaleString("pt-BR"));
  return (
    <div role="group" aria-label="Situação do estoque" className="flex min-w-0 gap-1 overflow-x-auto p-2 [scrollbar-width:none] sm:grid sm:grid-cols-5">
      {[{ key: "" as const, label: "Todos", color: "var(--text-primary)" }, ...situations].map(option => {
        const active = value === option.key;
        return (
          <button
            key={option.key || "all"}
            type="button"
            data-stock-situation={option.key || "all"}
            aria-pressed={active}
            onClick={() => onChange(active ? "" : option.key)}
            className={cn(
              "flex min-h-14 shrink-0 flex-col justify-center rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-w-0 sm:shrink sm:px-4",
              active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
            )}
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[var(--text-secondary)]">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />
              {option.label}
            </span>
            <strong className={cn("tabular-nums leading-tight tracking-tight", failed ? "text-sm" : "text-2xl sm:text-[28px]", active && "text-[var(--nx-brand-text,var(--accent-primary))]")}>{shown(totals?.[option.key || "all"])}</strong>
          </button>
        );
      })}
    </div>
  );
}

/** Uma linha do catálogo. A linha inteira abre o detalhe; a ação rápida fica à parte. */
export function StockProductRow({ product, selected, facts, description, stock, minimum, price, cost, packaging, showStock, onOpen, onEntry, onVariants }: {
  product: CatalogProduct;
  selected: boolean;
  /** Código de barras, categoria, marca e endereço, conforme as colunas escolhidas. */
  facts: string[];
  description: string | null;
  /** Mostra físico, reservado e avariado em texto. */
  stock: boolean;
  minimum: boolean;
  price: ReactNode;
  cost: ReactNode;
  packaging: ReactNode;
  showStock: (value: number) => string;
  onOpen: (origin: HTMLElement) => void;
  onEntry: () => void;
  onVariants: () => void;
}) {
  const availability = productAvailability(product, showStock);
  const image = productImage(product);
  const holdsStock = product.kind !== "KIT" && product.kind !== "PARENT";
  return (
    <li
      data-product-row={product.sku}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors @3xl:grid-cols-[minmax(0,1.6fr)_minmax(9rem,1fr)_7.5rem_7.5rem] @3xl:gap-x-5",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-elevated)]">
          {image ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain" onError={event => { event.currentTarget.style.display = "none"; }} />
            : <Package aria-hidden="true" strokeWidth={1.5} className="size-5 text-[var(--text-muted)]" />}
        </span>
        <div className="min-w-0">
          <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
            <button
              type="button"
              data-product-open={product.sku}
              aria-haspopup="dialog"
              aria-current={selected || undefined}
              onClick={event => onOpen(event.currentTarget)}
              style={{ minHeight: 0 }} className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
            >
              {product.name}<span className="sr-only">, ver detalhes de {product.sku}</span>
            </button>
          </h2>
          <p className="break-words text-[13px] text-[var(--text-secondary)]">{[product.sku, ...facts].join(", ")}</p>
          {description ? <p className="line-clamp-1 break-words text-[13px] text-[var(--text-muted)]">{description}</p> : null}
        </div>
      </div>
      <div className="self-start text-right @3xl:order-2 @3xl:self-center">
        {price ? <strong className="block text-[15px] font-semibold tabular-nums">{price}</strong> : null}
        {cost ? <span className="block text-[13px] text-[var(--text-secondary)]">{cost}</span> : null}
      </div>
      <div className="min-w-0 @3xl:order-1">
        <p className="flex min-w-0 flex-wrap justify-between gap-x-2 text-[13px]">
          <strong className={cn("font-semibold", availabilityTone[availability.tone])}>{availability.label}</strong>
          {minimum && holdsStock && product.minQuantity ? <span className="tabular-nums text-[var(--text-secondary)]">mín. {showStock(product.minQuantity)}</span> : null}
        </p>
        <StockBalanceBar product={product} className="mt-1" />
        {stock && holdsStock && (product.reservedQuantity || product.damagedQuantity) ? (
          <p className="mt-1 text-xs tabular-nums text-[var(--text-secondary)]">
            {[`${showStock(product.onHand)} no físico`, product.reservedQuantity ? `${showStock(product.reservedQuantity)} reservado` : null, product.damagedQuantity ? `${showStock(product.damagedQuantity)} avariado` : null].filter(Boolean).join(", ")}
          </p>
        ) : null}
        {packaging ? <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">{packaging}</p> : null}
      </div>
      <div className="relative z-[1] flex items-center justify-end gap-1 @3xl:order-3">
        {holdsStock ? (
          <Button type="button" size="sm" variant="outline" data-quick-entry className="min-h-11 @3xl:min-h-10" aria-label={`Registrar entrada de ${product.name}`} onClick={onEntry}><ArrowDownToLine aria-hidden="true" className="size-4" />Entrada</Button>
        ) : product.kind === "PARENT" ? (
          <Button type="button" size="sm" variant="outline" className="min-h-11 @3xl:min-h-10" aria-label={`Ver variações de ${product.name}`} onClick={onVariants}>Variações</Button>
        ) : null}
        <ChevronRight aria-hidden="true" className="pointer-events-none hidden size-4 text-[var(--text-muted)] @3xl:block" />
      </div>
    </li>
  );
}

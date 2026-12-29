import { useState } from "react";
import { Package } from "lucide-react";
import type { Product } from "@shared/commerce";
import { cn } from "@/lib/utils";
import { StockBalanceBar, productImage, type CatalogProduct } from "./StockBalanceBar";

const kindLabel: Partial<Record<Product["kind"], string>> = { KIT: "Kit", PARENT: "Com variações", RAW_MATERIAL: "Matéria-prima" };

/** Disponibilidade em uma frase, só com os saldos oficiais. `tone` acompanha o texto, nunca o substitui. */
export function productAvailability(product: Product, show: (value: number) => string) {
  if (product.active === false) return { label: "Inativo", tone: "muted" as const };
  if (product.kind === "PARENT") return { label: "Saldo por variação", tone: "muted" as const };
  if (product.kind === "KIT") {
    if (typeof product.availableKits !== "number") return { label: "Disponibilidade não informada", tone: "muted" as const };
    return product.availableKits > 0 ? { label: `${product.availableKits} ${product.availableKits === 1 ? "kit disponível" : "kits disponíveis"}`, tone: "ok" as const } : { label: "Sem kits disponíveis", tone: "out" as const };
  }
  const free = product.onHand - product.reservedQuantity;
  if (free <= 0) return { label: "Sem saldo livre", tone: "out" as const };
  return { label: `${show(free)} ${free === 1 && !product.rawMaterialUnit ? "disponível" : "disponíveis"}`, tone: free < product.minQuantity ? ("low" as const) : ("ok" as const) };
}
export const availabilityTone = { ok: "text-[var(--success)]", low: "text-[var(--warning)]", out: "text-[var(--danger)]", muted: "text-[var(--text-secondary)]" };

export function ProductShowcaseCard({ product, price, showStock, category, onOpen }: {
  product: CatalogProduct;
  /** null quando o item não é vendido (produto pai, matéria-prima). */
  price: string | null;
  showStock: (value: number) => string;
  category?: string;
  onOpen: (trigger: HTMLElement) => void;
}) {
  const [failed, setFailed] = useState(false);
  const image = productImage(product);
  const availability = productAvailability(product, showStock);
  return (
    <button type="button" data-product-open={product.sku} aria-haspopup="dialog" onClick={event => onOpen(event.currentTarget)} className="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-left transition-colors hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
      <span className="grid aspect-[4/3] w-full shrink-0 place-items-center overflow-hidden bg-[var(--surface-primary)]">
        {image && !failed ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-contain" />
          : <Package aria-hidden="true" strokeWidth={1.25} className="size-10 text-[var(--text-muted)]" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <span className="line-clamp-2 break-words text-sm font-semibold leading-snug">{product.name}</span>
        <span className="truncate text-xs text-[var(--text-secondary)]">{[kindLabel[product.kind] ?? product.variant, category, product.sku].filter(Boolean).join(", ")}</span>
        <span className="mt-auto flex min-w-0 flex-col pt-1">
          {price ? <span className="text-base font-bold tabular-nums">{price}</span> : null}
          <span className={cn("text-xs font-medium", availabilityTone[availability.tone])}>{availability.label}</span>
          <StockBalanceBar product={product} className="mt-1.5 h-1.5" />
        </span>
      </span>
    </button>
  );
}

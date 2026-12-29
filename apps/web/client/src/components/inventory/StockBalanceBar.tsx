import { catalogPhotoReference, type Product } from "@shared/commerce";
import { stockBalance } from "@/lib/stock-balance";
import { cn } from "@/lib/utils";

export type CatalogProduct = Product & { imagePreviewUrl?: string | null };

/** Livre, reservado e avariado em proporção; o traço é o estoque mínimo. Os números estão sempre em texto ao lado. */
export function StockBalanceBar({ product, className }: { product: Product; className?: string }) {
  const balance = stockBalance(product);
  if (!balance) return null;
  return (
    <span aria-hidden="true" data-stock-balance className={cn("relative flex h-2 min-w-0 overflow-hidden rounded-full bg-[var(--border-subtle)]", className)}>
      <span style={{ width: `${balance.free}%`, backgroundColor: balance.low ? "var(--warning)" : "var(--success)" }} />
      <span style={{ width: `${balance.reserved}%`, backgroundColor: "var(--text-muted)" }} />
      <span style={{ width: `${balance.damaged}%`, backgroundColor: "var(--danger)" }} />
      {balance.minimum === null ? null : <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[var(--text-primary)]" style={{ left: `${balance.minimum}%` }} />}
    </span>
  );
}

export const productImage = (product: CatalogProduct) =>
  product.imagePreviewUrl ?? (product.imageUrl && !catalogPhotoReference(product.imageUrl) ? product.imageUrl : null);

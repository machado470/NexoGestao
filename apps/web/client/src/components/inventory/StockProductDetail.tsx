import type { ReactNode } from "react";
import { ScanBarcode } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, materialUnitLabels, money, muted, stockQuantity } from "@/pages/CommercePages";
import { formatDimensions, formatWeight } from "@/pages/productPhysical";
import type { Product } from "@shared/commerce";
import { availabilityTone, productAvailability } from "./ProductShowcaseCard";
import { StockBalanceBar, productImage, type CatalogProduct } from "./StockBalanceBar";
import { MovementOrigin, movementQuantity } from "./StockMovements";

export const kindLabel = (product: Pick<Product, "kind" | "variant">) =>
  product.kind === "KIT" ? "Kit" : product.kind === "PARENT" ? "Produto com variações" : product.kind === "RAW_MATERIAL" ? "Matéria-prima" : product.variant || "Produto simples";
export const quantityWithUnit = (product: Pick<Product, "rawMaterialUnit">) => (value: number) =>
  `${stockQuantity(value, product.rawMaterialUnit)}${product.rawMaterialUnit ? ` ${materialUnitLabels[product.rawMaterialUnit]}` : ""}`;

/** Detalhe lido pelo identificador: continua aberto mesmo quando o produto muda de página, de nome ou sai do filtro. */
export function StockProductDetail({ id, timezone, categoryName, brandName, canSell, operations, onAllMovements }: {
  id: string;
  timezone: string | undefined;
  categoryName: (id: string) => string | undefined;
  brandName: (id: string) => string | undefined;
  canSell: boolean;
  operations: (product: CatalogProduct) => ReactNode;
  onAllMovements: (product: Product) => void;
}) {
  const detail = trpc.commerce.stockProduct.useQuery({ id }, transientReadOptions);
  const movements = trpc.commerce.stockMovements.useQuery({ page: 1, pageSize: 5, productId: id, q: "" }, transientReadOptions);
  if (detail.error?.data?.code === "NOT_FOUND")
    return <AppEmptyState title="Produto não encontrado" description="Este produto não existe mais ou não pertence a esta empresa." />;
  const product = detail.data?.product;
  if (!product) return <ReadState query={detail}>{null}</ReadState>;
  const show = quantityWithUnit(product);
  const availability = productAvailability(product, show);
  const image = productImage(product);
  const holdsStock = product.kind !== "KIT" && product.kind !== "PARENT";
  const restock = detail.data?.restock;
  const low = holdsStock && product.active !== false && product.onHand - product.reservedQuantity < product.minQuantity;
  const facts: [string, ReactNode][] = [
    ...(product.kind === "PARENT" || product.kind === "RAW_MATERIAL" ? [] : [["Preço de venda", money(product.saleCents, product.currency)] as [string, ReactNode]]),
    ...(product.kind === "KIT"
      ? product.kitCost ? [["Custo do kit", `${product.kitCost.totalCents === null ? "Não informado" : money(product.kitCost.totalCents, product.currency)}${product.kitCost.complete ? "" : ` (incompleto: sem custo de ${product.kitCost.unknownComponents.join(", ")})`}`] as [string, ReactNode]] : []
      : product.kind === "PARENT" ? [] : [[product.rawMaterialUnit ? `Custo por ${materialUnitLabels[product.rawMaterialUnit]}` : "Custo unitário", money(product.costCents, product.currency)] as [string, ReactNode]]),
    ...(holdsStock ? [["Endereço no estoque", product.binLocation ?? "Não informado"] as [string, ReactNode]] : []),
    ...(product.barcode ? [["Código de barras", product.barcode] as [string, ReactNode]] : []),
    ["Categoria", (product.categoryId && categoryName(product.categoryId)) || "Sem categoria"],
    ["Marca", (product.brandId && brandName(product.brandId)) || "Sem marca"],
    ...(product.kind === "PARENT" || product.kind === "RAW_MATERIAL" ? [] : [["Embalagem", product.weightGrams === null && product.lengthMm === null ? "Peso e medidas não informados" : `${formatWeight(product.weightGrams)}, ${formatDimensions(product)}`] as [string, ReactNode]]),
  ];
  return (
    <div className="min-w-0 space-y-5 [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="flex min-w-0 items-start gap-3">
        {image ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-20 shrink-0 rounded-xl bg-[var(--surface-elevated)] object-contain" onError={event => { event.currentTarget.style.display = "none"; }} /> : null}
        <div className="min-w-0">
          <h2 className="break-words text-xl font-bold leading-tight">{product.name}</h2>
          <p className={`${muted} break-words`}>{product.sku}, {kindLabel(product)}, {product.active === false ? "inativo" : "ativo"}</p>
          {product.shortDescription ? <p className="mt-1 break-words text-sm">{product.shortDescription}</p> : null}
        </div>
      </div>
      <div className="min-w-0">
        <strong className={cn("block break-words text-2xl leading-tight", availabilityTone[availability.tone])}>{availability.label}</strong>
        {holdsStock ? (
          <>
            <StockBalanceBar product={product} className="my-2.5 h-3" />
            <dl className="grid grid-cols-2 gap-2 text-[13px] min-[420px]:grid-cols-4">
              {([["Físico", product.onHand], ["Reservado", product.reservedQuantity], ["Avariado", product.damagedQuantity], ["Mínimo", product.minQuantity]] as const).map(([label, value]) => (
                <div key={label} className="min-w-0"><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="break-words text-base font-semibold tabular-nums">{show(value)}</dd></div>
              ))}
            </dl>
          </>
        ) : null}
        {product.reservedQuantity > 0 ? <p data-reserved-link className="mt-2 text-sm">Reservado para pedidos de venda ou O.S. <Link href={`/picking?q=${encodeURIComponent(product.sku)}`} className="font-semibold text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">Ver pedidos a enviar</Link></p> : null}
      </div>
      {restock && restock.suggestedQuantity > 0 ? (
        <div role="note" data-restock-suggestion className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] p-3 text-sm">
          <span className="min-w-0 flex-1 basis-44"><strong className="block">Próxima ação: comprar {restock.suggestedQuantity.toLocaleString("pt-BR")} un.</strong><span className="text-[var(--text-secondary)]">Alvo de {restock.target} un.{restock.openPurchaseUnits ? `, ${restock.openPurchaseUnits} já a receber` : ""}{restock.supplierName ? <>, {restock.supplierId ? <Link href={`/purchases?supplier=${restock.supplierId}`} className="font-medium underline underline-offset-4">{restock.supplierName}</Link> : restock.supplierName}</> : null}</span></span>
          <Button asChild className="nexo-brand-action min-h-11"><Link href={`/purchases?buy=${product.id}`}>Montar compra</Link></Button>
        </div>
      ) : low ? (
        <p role="note" data-low-stock className="rounded-xl border border-[var(--warning)] p-3 text-sm">Abaixo do estoque mínimo. {restock?.openPurchaseUnits ? `${restock.openPurchaseUnits} un. já estão em compra aberta.` : "Registre a entrada quando a reposição chegar."}</p>
      ) : null}
      <section aria-label="Operações do produto" className="min-w-0 space-y-2">
        <h3>Operações</h3>
        {operations(product)}
        {canSell && product.active !== false && (product.kind === "SIMPLE" || product.kind === "VARIANT" || product.kind === "KIT") ? (
          <Button asChild variant="outline" className="min-h-11"><Link href={`/pos?q=${encodeURIComponent(product.sku)}`}><ScanBarcode aria-hidden="true" className="mr-2 h-4 w-4" />Vender no PDV</Link></Button>
        ) : null}
      </section>
      {product.kind === "KIT" && product.components?.length ? (
        <section aria-label="Composição do kit" className="min-w-0 space-y-2">
          <h3>Composição do kit</h3>
          <ul className="grid gap-1 text-sm">{product.components.map(component => <li key={component.sku} className="break-words">{component.quantity} × {component.sku}, {component.name}</li>)}</ul>
        </section>
      ) : null}
      <section aria-label="Cadastro" className="min-w-0">
        <h3>Cadastro</h3>
        <dl className="divide-y divide-[var(--border-subtle)] text-sm">
          {facts.map(([label, value]) => <div key={label} className="flex min-w-0 justify-between gap-3 py-2"><dt className="shrink-0 text-[var(--text-secondary)]">{label}</dt><dd className="min-w-0 break-words text-right font-medium">{value}</dd></div>)}
        </dl>
      </section>
      {product.kind === "PARENT" ? null : (
        <section aria-label="Últimos movimentos" className="min-w-0">
          <div className="flex items-center justify-between gap-2"><h3>Últimos movimentos</h3>{movements.data?.total ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => onAllMovements(product)}>Ver todos ({movements.data.total.toLocaleString("pt-BR")})</Button> : null}</div>
          {movements.isError ? <p className={muted}>Não foi possível consultar os movimentos agora.</p>
            : product.kind === "KIT" ? <p className={muted}>A saída do kit é registrada nos componentes.</p>
            : movements.data?.total === 0 ? <p className={muted}>Nenhuma entrada ou saída registrada.</p>
            : (
              <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                {movements.data?.items.map(movement => (
                  <li key={movement.id} className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 py-2 text-sm">
                    <strong className={cn("break-words tabular-nums", movement.direction === "IN" && "text-[var(--success)]")}>{movementQuantity(movement)}</strong>
                    <span className="min-w-0 break-words"><MovementOrigin origin={movement.origin} /><span className="block text-[13px] text-[var(--text-secondary)]">{movement.reason}, {formatOrganizationDate(movement.createdAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}</span></span>
                  </li>
                ))}
              </ul>
            )}
        </section>
      )}
    </div>
  );
}

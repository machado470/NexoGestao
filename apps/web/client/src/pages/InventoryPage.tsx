import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, BriefcaseBusiness, ChevronDown, Columns3, Package, Plus, ScanBarcode, Search, SlidersHorizontal, X } from "lucide-react";
import { Link, useSearch } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { OrderPicker } from "@/components/inventory/OrderPicker";
import { ProductShowcaseCard } from "@/components/inventory/ProductShowcaseCard";
import type { CatalogProduct } from "@/components/inventory/StockBalanceBar";
import { StockProductRow, StockSituationFilter } from "@/components/inventory/StockCatalog";
import { StockMovements } from "@/components/inventory/StockMovements";
import { StockProductDetail, kindLabel, quantityWithUnit } from "@/components/inventory/StockProductDetail";
import { StockRestockPlan } from "@/components/inventory/StockRestockPlan";
import { DetailModal, SegmentedTabs } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useLastKnown } from "@/hooks/useLastKnown";
import { useRouteView } from "@/hooks/useRouteView";
import { can } from "@/lib/rbac";
import { transientReadOptions } from "@/lib/read-query-retry";
import { stockPreview } from "@/lib/stock-balance";
import { refreshStock } from "@/lib/stock-refresh";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { Product, StockActive, StockSituation } from "@shared/commerce";
import { Editor, Field, ReadState, Workspace, fitsBeside, integer, materialQuantity, materialUnitLabels, money, muted, text, useCommerceForm } from "./CommercePages";
import { KitCompositionButton } from "./KitCompositionEditor";
import { CostHistoryButton, EditProductButton, GenerateVariantsButton, KitCostButton, ProductCatalogTools } from "./ProductCatalogTools";
import { ProductBrandsManager, ProductCategoriesManager } from "./ProductCategoriesManager";
import { ProductCreateEditor, useProductCreateForm } from "./ProductCreateEditor";
import { StockAdjustActions } from "./StockAdjustActions";
import { formatDimensions, formatWeight } from "./productPhysical";

const catalogColumns = [
  ["barcode", "Código de barras"],
  ["category", "Categoria"],
  ["brand", "Marca"],
  ["description", "Descrição curta"],
  ["stock", "Saldo físico, reservado e avariado"],
  ["cost", "Custo"],
  ["price", "Preço de venda"],
  ["minimum", "Estoque mínimo"],
  ["bin", "Endereço no estoque"],
  ["packaging", "Embalagem"],
] as const;
type CatalogColumn = (typeof catalogColumns)[number][0];
/** Padrão de quem nunca escolheu colunas. A escolha já salva no aparelho continua valendo. */
const defaultHiddenColumns: CatalogColumn[] = ["barcode", "brand", "description", "cost", "bin", "packaging"];
const catalogLayoutStorageKey = "nexo.inventory.layout.v1";
const catalogColumnsStorageKey = "nexo.inventory.hidden-columns.v1";

export function readHiddenCatalogColumns(): CatalogColumn[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(catalogColumnsStorageKey) ?? "null");
    return Array.isArray(saved) ? catalogColumns.map(([id]) => id).filter(id => saved.includes(id)) : defaultHiddenColumns;
  } catch {
    return defaultHiddenColumns;
  }
}
function remember(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* a escolha vale só nesta visita */ }
}

const views = [
  { key: "products", label: "Produtos" },
  { key: "radar", label: "Reposição" },
  { key: "movements", label: "Movimentos" },
] as const;
type InventoryView = (typeof views)[number]["key"];
const viewIds = { tabId: (key: string) => `inventory-${key}-tab`, panelId: (key: string) => `inventory-${key}-panel` };
const layouts = [["list", "Lista"], ["gallery", "Galeria"]] as const;
const activeOptions: { value: StockActive; label: string }[] = [
  { value: "active", label: "Ativos" },
  { value: "inactive", label: "Inativos" },
  { value: "all", label: "Ativos e inativos" },
];

/** Categorias, marcas, CSV e serviços. O painel fica montado: as janelas abertas a partir dele não se perdem. */
function OrganizeMenu({ onChanged, services }: { onChanged: () => void; services: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!root.current?.contains(target) && !target.closest?.("[role=dialog], [role=alertdialog]")) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={root}
      className="relative min-w-0 flex-1 sm:flex-none"
      onKeyDown={event => {
        if (event.key !== "Escape" || !open || !event.currentTarget.contains(event.target as Node)) return;
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <Button ref={trigger} type="button" variant="outline" className="min-h-11 w-full" aria-expanded={open} aria-controls="inventory-organize" onClick={() => setOpen(value => !value)}>
        Organizar<ChevronDown aria-hidden="true" className={cn("size-4 motion-safe:transition-transform", open && "rotate-180")} />
      </Button>
      <div
        id="inventory-organize"
        role="group"
        aria-label="Organizar o catálogo"
        hidden={!open}
        className={cn("absolute left-0 top-full z-20 mt-1.5 w-60 max-w-[calc(100vw-3rem)] gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-1.5 shadow-lg sm:left-auto sm:right-0 [&_a]:min-h-11 [&_a]:w-full [&_a]:justify-start [&_button]:min-h-11 [&_button]:w-full [&_button]:justify-start [&_button]:border-0", open && "grid")}
      >
        <ProductCategoriesManager onChanged={onChanged} />
        <ProductBrandsManager onChanged={onChanged} />
        <ProductCatalogTools onImported={onChanged} />
        {services ? <Button asChild variant="ghost"><Link href="/service-catalog"><BriefcaseBusiness aria-hidden="true" className="mr-2 size-4" />Catálogo de serviços</Link></Button> : null}
      </div>
    </div>
  );
}

export function InventoryPage() {
  const { role } = useAuth();
  const { currency, timezone } = useOrganizationLocale();
  const canSell = Boolean(role && can(role, "pos:operate"));
  const utils = trpc.useUtils();
  const [view, setView] = useRouteView<InventoryView>(views.map(item => item.key), "products");
  const [notice, setNotice] = useState("");

  // Atalhos de outras telas: ?q= filtra o catálogo (com inativos, para o item sempre aparecer) e ?product= abre o detalhe.
  const params = new URLSearchParams(useSearch());
  const routeTerm = params.get("q")?.trim().slice(0, 120) ?? "";
  const routeProduct = params.get("product");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(routeTerm);
  const [category, setCategory] = useState("all");
  const [active, setActive] = useState<StockActive>(routeTerm ? "all" : "active");
  const [situation, setSituation] = useState<"" | StockSituation>("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const term = useDebouncedValue(search).trim();
  const choose = (change: () => void) => { change(); setPage(1); };
  useEffect(() => { if (routeTerm) choose(() => { setSearch(routeTerm); setActive("all"); setView("products"); }); }, [routeTerm, setView]);
  const narrowed = Boolean(search.trim() || category !== "all" || situation || active !== "active");
  const clearFilters = () => choose(() => { setSearch(""); setCategory("all"); setSituation(""); setActive("active"); });

  const [hiddenColumns, setHiddenColumns] = useState(readHiddenCatalogColumns);
  const showsColumn = (column: CatalogColumn) => !hiddenColumns.includes(column);
  const chooseColumns = (next: CatalogColumn[]) => { setHiddenColumns(next); remember(catalogColumnsStorageKey, JSON.stringify(next)); };
  const [layout, setLayout] = useState<"gallery" | "list">(() => {
    try { return window.localStorage.getItem(catalogLayoutStorageKey) === "gallery" ? "gallery" : "list"; } catch { return "list"; }
  });
  const chooseLayout = (next: "gallery" | "list") => { setLayout(next); remember(catalogLayoutStorageKey, next); };

  // O detalhe não depende da lista. A posição é decidida ao abrir: girar a janela não desmonta um formulário em uso.
  const [detail, setDetail] = useState<{ id: string; beside: boolean } | null>(() => (routeProduct ? { id: routeProduct, beside: fitsBeside() } : null));
  useEffect(() => { if (routeProduct) setDetail({ id: routeProduct, beside: fitsBeside() }); }, [routeProduct]);
  const detailOrigin = useRef<HTMLElement | null>(null);
  const focusOrigin = () => {
    const origin = detailOrigin.current;
    if (origin?.isConnected && origin !== document.body) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById(viewIds.tabId(view))?.focus({ preventScroll: true });
  };
  const openProduct = (id: string, origin: HTMLElement) => {
    detailOrigin.current = origin;
    setDetail({ id, beside: fitsBeside() });
  };
  const closeBeside = () => { setDetail(null); focusOrigin(); };
  const beside = useRef<HTMLElement | null>(null);
  const besideId = detail?.beside ? detail.id : null;
  useEffect(() => { if (besideId) beside.current?.focus({ preventScroll: true }); }, [besideId]);

  const filter = { q: term, categoryId: category === "all" ? undefined : category, active };
  const products = trpc.commerce.stockProducts.useQuery(
    { ...filter, page, situation: situation || undefined },
    { ...transientReadOptions, enabled: view === "products", placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, products);
  const situations = trpc.commerce.stockSituations.useQuery(filter, { ...transientReadOptions, enabled: view === "products" });
  const totals = useLastKnown(situations.data);
  const items: CatalogProduct[] = products.data?.items ?? [];
  const categories = trpc.commerce.productCategories.useQuery(undefined, transientReadOptions);
  const categoryNames = new Map((categories.data ?? []).map(item => [item.id, item.path ?? item.name]));
  // As marcas aparecem na lista (quando a coluna está ligada) e no detalhe.
  const brands = trpc.commerce.productBrands.useQuery(undefined, { ...transientReadOptions, enabled: Boolean(detail) || (layout === "list" && showsColumn("brand")) });
  const brandNames = new Map((brands.data ?? []).map(item => [item.id, item.name]));

  const saved = () => {
    setNotice("Registro confirmado.");
    void refreshStock(utils);
  };
  const catalogChanged = () => {
    void utils.commerce.productCategories.invalidate();
    void utils.commerce.productBrands.invalidate();
    void refreshStock(utils);
  };
  const create = useProductCreateForm(saved);
  useCreateFromRoute("inventory:manage", open => { if (open) create.start(); });

  const move = trpc.commerce.move.useMutation();
  const withdrawKit = trpc.commerce.withdrawKit.useMutation();
  const [moveSearch, setMoveSearch] = useState("");
  const moveForm = useCommerceForm(
    { product: "", direction: "IN", quantity: "1", reason: "", order: "" },
    v => {
      if (!v.product) throw new Error("Selecione o produto.");
      if (!moveProduct) throw new Error("Aguarde a leitura do saldo do produto.");
      const material = moveProduct.rawMaterialUnit;
      return {
        productId: v.product,
        direction: v.direction as "IN" | "OUT",
        quantity: material ? materialQuantity(v.quantity, 1) : integer(v.quantity, 1),
        quantityScale: material ? ("THOUSANDTHS" as const) : undefined,
        reason: text(v.reason, 3, "Motivo"),
        serviceOrderId: v.order.trim() || undefined,
      };
    },
    (payload, entryKey) => move.mutateAsync({ ...payload, entryKey }),
    saved
  );
  // O saldo do formulário é lido pelo produto escolhido, e a busca alcança o catálogo inteiro.
  const moveTerm = useDebouncedValue(moveSearch).trim();
  const moveTarget = trpc.commerce.stockProduct.useQuery({ id: moveForm.values.product }, { ...transientReadOptions, enabled: moveForm.open && Boolean(moveForm.values.product) });
  const moveResults = trpc.commerce.products.useQuery({ page: 1, q: moveTerm }, { ...transientReadOptions, enabled: moveForm.open && Boolean(moveTerm) });
  const movable = (moveTerm ? moveResults.data?.items ?? [] : []).filter(item => item.kind !== "PARENT" && item.kind !== "KIT");
  const seen = useSeenRecords<Product>([...items, ...movable]);
  const moveProduct: Product | undefined = moveTarget.data?.product ?? seen.get(moveForm.values.product);
  const moveOption = (item: Product) => ({ value: item.id, label: `${item.sku}, ${item.name}` });
  const beginMove = (id: string, direction: "IN" | "OUT") => {
    setMoveSearch("");
    moveForm.start({ product: id, direction, quantity: "1", reason: "", order: "" });
  };
  const moveUnit = moveProduct?.rawMaterialUnit;
  const movePreview = (() => {
    if (!moveProduct) return null;
    let quantity: number | null = null;
    try { quantity = moveUnit ? materialQuantity(moveForm.values.quantity, 1) : integer(moveForm.values.quantity, 1); } catch { /* quantidade ainda incompleta */ }
    return { ...stockPreview({ onHand: moveProduct.onHand, reserved: moveProduct.reservedQuantity, direction: moveForm.values.direction as "IN" | "OUT", quantity }), onHand: moveProduct.onHand, show: quantityWithUnit(moveProduct) };
  })();
  const kitForm = useCommerceForm(
    { kitId: "", quantity: "1", reason: "" },
    v => ({ kitId: v.kitId, quantity: integer(v.quantity, 1), reason: text(v.reason, 3, "Motivo") }),
    (payload, entryKey) => withdrawKit.mutateAsync({ ...payload, entryKey }),
    saved
  );

  const showVariants = (sku: string) => {
    choose(() => { setSearch(sku); setCategory("all"); setSituation(""); setActive("all"); });
    setView("products");
    setDetail(null);
  };
  const operations = (product: CatalogProduct) => (
    <div className="flex min-w-0 flex-wrap gap-2 [&>button]:min-h-11">
      {product.kind === "PARENT" ? (
        <>
          <GenerateVariantsButton product={product} onSaved={saved} />
          <EditProductButton product={product} onSaved={saved} />
          <Button type="button" variant="outline" onClick={() => create.start({ kind: "VARIANT", parentSku: product.sku, name: product.name })}>Adicionar variação</Button>
          <Button type="button" variant="outline" onClick={() => showVariants(product.sku)}>Buscar variações</Button>
        </>
      ) : product.kind === "KIT" ? (
        <>
          <Button type="button" variant="outline" disabled={!product.availableKits} onClick={() => kitForm.start({ kitId: product.id, quantity: "1", reason: "" })}>Registrar saída do kit</Button>
          <EditProductButton product={product} onSaved={saved} />
          <KitCostButton product={product} />
          <KitCompositionButton product={product} onSaved={saved} />
        </>
      ) : (
        <>
          <Button type="button" variant="outline" onClick={() => beginMove(product.id, "IN")}><ArrowDownToLine aria-hidden="true" className="mr-2 h-4 w-4" />Entrada</Button>
          <Button type="button" variant="outline" onClick={() => beginMove(product.id, "OUT")}><ArrowUpFromLine aria-hidden="true" className="mr-2 h-4 w-4" />Saída</Button>
          <StockAdjustActions product={product} onSaved={saved} />
          <EditProductButton product={product} onSaved={saved} />
          <CostHistoryButton product={product} />
        </>
      )}
    </div>
  );
  const [movementProduct, setMovementProduct] = useState<{ id: string; name: string } | null>(null);
  const detailContent = detail ? (
    <StockProductDetail
      key={detail.id}
      id={detail.id}
      timezone={timezone}
      categoryName={id => categoryNames.get(id)}
      brandName={id => brandNames.get(id)}
      canSell={canSell}
      operations={operations}
      onAllMovements={product => { setMovementProduct({ id: product.id, name: product.name }); setView("movements"); if (!detail.beside) setDetail(null); }}
    />
  ) : null;
  const priceOf = (product: Product) => (product.kind === "PARENT" || product.kind === "RAW_MATERIAL" ? null : money(product.saleCents, product.currency));
  const costOf = (product: Product) =>
    product.kind === "PARENT" ? null
      : product.kind === "KIT" ? (product.kitCost && product.kitCost.totalCents !== null ? `custo ${money(product.kitCost.totalCents, product.currency)}${product.kitCost.complete ? "" : " (incompleto)"}` : null)
      : `custo ${money(product.costCents, product.currency)}${product.rawMaterialUnit ? ` por ${materialUnitLabels[product.rawMaterialUnit]}` : ""}`;
  const chosenFilters = Number(category !== "all") + Number(active !== "active");

  return (
    <Workspace
      inventoryPremium
      title="Estoque"
      description={null}
      action={
        <>
          <SegmentedTabs tabs={views} value={view} onChange={setView} label="Partes do Estoque" ids={viewIds} className="w-full sm:w-auto" />
          <OrganizeMenu onChanged={catalogChanged} services={Boolean(role && can(role, "catalog:read"))} />
          <Button type="button" className="min-h-11 flex-1 sm:flex-none" onClick={() => create.start()}><Plus aria-hidden="true" className="h-4 w-4 sm:max-lg:hidden" />Novo produto</Button>
        </>
      }
    >
      {notice ? <p role="status" className="rounded-xl border border-[var(--success)] px-3 py-2 text-sm font-medium text-[var(--success)]">{notice}</p> : null}
      <div className={cn("grid min-w-0 items-start gap-4", detail?.beside && "xl:grid-cols-[minmax(0,1fr)_26rem]")}>
        <div className="min-w-0">
          <div role="tabpanel" id={viewIds.panelId("products")} aria-labelledby={viewIds.tabId("products")} hidden={view !== "products"} className="min-w-0">
            <section aria-label="Produtos em estoque" className="@container min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
              <StockSituationFilter totals={totals} failed={situations.isError} value={situation} onChange={value => choose(() => setSituation(value))} />
              <div role="search" aria-label="Buscar e filtrar produtos" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
                <div className="relative min-w-0 flex-1 basis-40 @min-[36rem]:@max-[42rem]:basis-full">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <Input type="search" aria-label="Buscar por nome, SKU ou código de barras" placeholder="Nome, SKU ou código" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
                </div>
                <Button type="button" variant="outline" className="min-h-11 sm:hidden" aria-expanded={filtersOpen} aria-controls="inventory-filters" onClick={() => setFiltersOpen(value => !value)}><SlidersHorizontal aria-hidden="true" className="size-4" />Filtros{chosenFilters ? ` (${chosenFilters})` : ""}</Button>
                <div id="inventory-filters" className={cn("min-w-0 basis-full flex-wrap items-center gap-2 sm:contents", filtersOpen ? "flex" : "hidden")}>
                  <div className="min-w-0 flex-1 basis-32">
                    <AppSelect ariaLabel="Filtrar produtos por categoria" value={category} onValueChange={value => choose(() => setCategory(value))}
                      options={[{ value: "all", label: "Todas as categorias" }, ...(categories.data ?? []).map(item => ({ value: item.id, label: `${"  ".repeat(Math.max(0, (item.depth ?? 1) - 1))}${item.path ?? item.name}${item.active ? "" : " (inativa)"}` }))]} />
                  </div>
                  <div className="min-w-0 flex-1 basis-24 sm:max-w-44"><AppSelect ariaLabel="Filtrar por cadastro" value={active} onValueChange={value => choose(() => setActive(value as StockActive))} options={activeOptions} /></div>
                  <div role="group" aria-label="Forma de exibição" className="flex rounded-xl border border-[var(--border-subtle)] p-0.5">
                    {layouts.map(([key, label]) => (
                      <button key={key} type="button" aria-pressed={layout === key} onClick={() => chooseLayout(key)} className={cn("min-h-10 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]", layout === key ? "bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-secondary)]")}>{label}</button>
                    ))}
                  </div>
                  {layout === "list" ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button type="button" variant="outline" className="min-h-11"><Columns3 aria-hidden="true" className="h-4 w-4" />Colunas</Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="max-h-[min(24rem,70vh)] overflow-y-auto">
                        {catalogColumns.map(([id, label]) => (
                          <DropdownMenuCheckboxItem key={id} checked={showsColumn(id)} onSelect={event => event.preventDefault()} onCheckedChange={checked => chooseColumns(checked ? hiddenColumns.filter(column => column !== id) : [...hiddenColumns, id])}>{label}</DropdownMenuCheckboxItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => chooseColumns(defaultHiddenColumns)}>Restaurar padrão</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
                {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clearFilters}>Limpar filtros</Button> : null}
              </div>
              <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
                {products.isPlaceholderData ? "Atualizando a lista…" : products.data?.total ? `${products.data.total.toLocaleString("pt-BR")} ${products.data.total === 1 ? "produto" : "produtos"}${narrowed ? " com estes filtros" : ""}. O traço na régua é o estoque mínimo.` : null}
              </p>
              <ReadState query={products}>
                {products.data?.total === 0 ? (
                  <div className="p-4">
                    {narrowed ? (
                      <AppEmptyState
                        title="Nenhum produto encontrado"
                        description="Nenhum produto corresponde à busca e aos filtros escolhidos."
                        action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="inventory-filter" onClick={clearFilters}>Limpar filtros</Button>}
                      />
                    ) : (
                      <div data-inventory-empty="first-use">
                        <AppEmptyState
                          title="Cadastre o primeiro produto"
                          description="Cada produto ou variação tem um SKU próprio. Depois do cadastro, registre a entrada para formar o saldo; o produto passa a aparecer no PDV. Para trazer vários de uma vez, use Organizar, Importar CSV."
                          action={<Button type="button" className="min-h-11" data-empty-cta="inventory" onClick={() => create.start()}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Novo produto</Button>}
                        />
                      </div>
                    )}
                  </div>
                ) : layout === "gallery" ? (
                  <div aria-busy={products.isPlaceholderData} className={cn("grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] p-3 transition-opacity @min-[40rem]:grid-cols-3 @min-[60rem]:grid-cols-4", products.isPlaceholderData && "opacity-60")}>
                    {items.map(product => {
                      const free = product.kind === "KIT" ? product.availableKits ?? 0 : product.onHand - product.reservedQuantity;
                      const sells = canSell && product.active !== false && (product.kind === "SIMPLE" || product.kind === "VARIANT" || product.kind === "KIT") && free > 0;
                      return (
                        <div key={product.id} className="flex min-w-0 flex-col gap-2">
                          <ProductShowcaseCard product={product} price={priceOf(product)} showStock={quantityWithUnit(product)} category={product.categoryId ? categoryNames.get(product.categoryId) : undefined} onOpen={origin => openProduct(product.id, origin)} />
                          {/* Ações rápidas: a entrada abre direto o formulário; vender leva ao PDV já filtrado. */}
                          {product.kind !== "PARENT" && (product.kind !== "KIT" || sells) ? (
                            <div className="grid min-w-0 grid-cols-2 gap-1.5">
                              {product.kind !== "KIT" ? <Button type="button" variant="outline" size="sm" className="min-h-11 whitespace-nowrap px-2 max-[479px]:[&_svg]:hidden" data-quick-entry aria-label={`Registrar entrada de ${product.name}`} onClick={() => beginMove(product.id, "IN")}><ArrowDownToLine aria-hidden="true" className="h-4 w-4" />Entrada</Button> : null}
                              {sells ? <Button asChild variant="outline" size="sm" className={cn("min-h-11 whitespace-nowrap px-2 max-[479px]:[&_svg]:hidden", product.kind === "KIT" && "col-span-2")}><Link href={`/pos?q=${encodeURIComponent(product.sku)}`} aria-label={`Vender ${product.name} no PDV`}><ScanBarcode aria-hidden="true" className="h-4 w-4" />Vender</Link></Button> : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <ul aria-busy={products.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] transition-opacity", products.isPlaceholderData && "opacity-60")}>
                    {items.map(product => (
                      <StockProductRow
                        key={product.id}
                        product={product}
                        selected={detail?.id === product.id}
                        facts={[
                          product.kind === "SIMPLE" ? null : kindLabel(product),
                          showsColumn("category") && product.categoryId ? categoryNames.get(product.categoryId) : null,
                          showsColumn("brand") && product.brandId ? brandNames.get(product.brandId) : null,
                          showsColumn("barcode") ? product.barcode : null,
                          showsColumn("bin") && product.binLocation ? `endereço ${product.binLocation}` : null,
                        ].filter((fact): fact is string => Boolean(fact))}
                        description={showsColumn("description") ? product.shortDescription : null}
                        stock={showsColumn("stock")}
                        minimum={showsColumn("minimum")}
                        price={showsColumn("price") ? priceOf(product) : null}
                        cost={showsColumn("cost") ? costOf(product) : null}
                        packaging={showsColumn("packaging") && product.kind !== "PARENT" && product.kind !== "RAW_MATERIAL" && (product.weightGrams !== null || product.lengthMm !== null) ? `Embalagem: ${formatWeight(product.weightGrams)}, ${formatDimensions(product)}` : null}
                        showStock={quantityWithUnit(product)}
                        onOpen={origin => openProduct(product.id, origin)}
                        onEntry={() => beginMove(product.id, "IN")}
                        onVariants={() => showVariants(product.sku)}
                      />
                    ))}
                  </ul>
                )}
                {(products.data?.pages ?? 1) > 1 ? (
                  <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de produtos" page={page} pages={products.data?.pages ?? 1} busy={products.isPlaceholderData} onPage={setPage} /></div>
                ) : null}
              </ReadState>
            </section>
          </div>
          <div role="tabpanel" id={viewIds.panelId("radar")} aria-labelledby={viewIds.tabId("radar")} hidden={view !== "radar"} className="min-w-0">
            <StockRestockPlan active={view === "radar"} currency={currency} onOpenProduct={openProduct} onEntry={id => beginMove(id, "IN")} />
          </div>
          <div role="tabpanel" id={viewIds.panelId("movements")} aria-labelledby={viewIds.tabId("movements")} hidden={view !== "movements"} className="min-w-0">
            <StockMovements key={movementProduct?.id ?? "all"} active={view === "movements"} timezone={timezone} product={movementProduct} onClearProduct={() => setMovementProduct(null)} onOpenProduct={openProduct} />
          </div>
        </div>
        {detail?.beside ? (
          <aside
            ref={beside}
            tabIndex={-1}
            aria-label="Detalhes do produto"
            data-product-beside
            // Só a própria coluna fecha com Esc: as janelas abertas a partir dela têm o seu.
            onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) closeBeside(); }}
            className="order-first min-w-0 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] outline-none xl:sticky xl:top-4 xl:order-none xl:max-h-[calc(100dvh-2rem)]"
          >
            <div className="sticky top-0 z-[2] flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-primary)] py-1.5 pl-4 pr-1.5">
              <span className="text-sm font-semibold">Detalhes do produto</span>
              <Button type="button" variant="ghost" size="icon-lg" aria-label="Fechar detalhes" onClick={closeBeside}><X className="size-5" /></Button>
            </div>
            <div className="p-4">{detailContent}</div>
          </aside>
        ) : null}
      </div>
      <DetailModal open={Boolean(detail && !detail.beside)} onOpenChange={next => { if (!next) setDetail(null); }} onCloseAutoFocus={event => { event.preventDefault(); focusOrigin(); }} title="Detalhes do produto" description="Saldo, reposição, operações e movimentos" icon={<Package />} size="lg">
        {detail && !detail.beside ? detailContent : null}
      </DetailModal>
      <ProductCreateEditor form={create.form} />
      <Editor form={kitForm} title="Saída do kit" submitLabel="Confirmar saída">
        <Field label="Quantidade de kits" inputMode="numeric" required value={kitForm.values.quantity} onChange={event => kitForm.edit("quantity", event.target.value)} />
        <Field label="Motivo da saída" required minLength={3} maxLength={500} value={kitForm.values.reason} onChange={event => kitForm.edit("reason", event.target.value)} />
        <p className={muted}>A saída baixa os componentes conforme a composição.</p>
      </Editor>
      <Editor form={moveForm} title="Movimentar estoque" submitLabel="Confirmar movimentação">
        <label className="grid gap-2 text-sm">
          Produto
          <AppSelect ariaLabel="Produto da movimentação" placeholder="Selecione o produto" value={moveForm.values.product} onValueChange={value => moveForm.edit("product", value)} options={withChosen(movable.map(moveOption), [moveProduct && moveOption(moveProduct)])} />
        </label>
        <Field label="Trocar de produto: buscar por nome, SKU ou código" type="search" maxLength={120} value={moveSearch} onChange={event => setMoveSearch(event.target.value)} />
        {moveTerm ? <p role="status" className="text-xs text-[var(--text-muted)] empty:hidden">{moveResults.isError ? "Não foi possível buscar agora. Tente de novo." : moveResults.isFetching ? "Buscando produtos…" : !movable.length ? "Nenhum produto encontrado." : `${movable.length} na lista acima${(moveResults.data?.pages ?? 1) > 1 ? ". Há mais produtos: refine a busca." : ""}`}</p> : null}
        <label className="grid gap-2 text-sm">
          Tipo
          <AppSelect ariaLabel="Tipo de movimentação" value={moveForm.values.direction} onValueChange={value => moveForm.edit("direction", value)} options={[{ value: "IN", label: "Entrada" }, { value: "OUT", label: "Saída" }]} />
        </label>
        <Field label={moveUnit ? `Quantidade (${materialUnitLabels[moveUnit]})` : "Quantidade (unidades inteiras)"} required inputMode={moveUnit ? "decimal" : "numeric"} value={moveForm.values.quantity} onChange={event => moveForm.edit("quantity", event.target.value)} />
        <Field label="Motivo" required minLength={3} maxLength={500} value={moveForm.values.reason} onChange={event => moveForm.edit("reason", event.target.value)} />
        {movePreview ? (
          <p role="status" data-move-preview className={cn("rounded-xl border border-[var(--border-subtle)] p-3 text-sm", movePreview.exceeds && "border-[var(--danger)] text-[var(--danger)]")}>
            Saldo físico agora: <strong>{movePreview.show(movePreview.onHand)}</strong> ({movePreview.show(movePreview.available)} sem reserva).{" "}
            {movePreview.exceeds ? "A saída passa do saldo sem reserva e deve ser recusada." : movePreview.after !== null ? <>Depois: <strong>{movePreview.show(movePreview.after)}</strong>.</> : null}
          </p>
        ) : null}
        {moveForm.open ? <OrderPicker value={moveForm.values.order} onChange={id => moveForm.edit("order", id)} /> : null}
        <p className={muted}>Saídas só podem usar o saldo disponível após as reservas. A movimentação não gera cobrança nem despesa automaticamente.</p>
      </Editor>
    </Workspace>
  );
}

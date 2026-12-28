import { catalogPhotoReference } from "@shared/commerce";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  Plus,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Columns3,
  LayoutGrid,
  Rows3,
  Package, Boxes, ShoppingCart, Truck, XCircle, Clock, TriangleAlert, ScanBarcode,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { areaDestinations } from "@/lib/navigation-areas";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { DetailModal, MetricCard, ModuleBanner } from "@/components/nexo-ui";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { ProductShowcaseCard } from "@/components/inventory/ProductShowcaseCard";
import { OrderPicker } from "@/components/inventory/OrderPicker";
import { StockRadar } from "@/components/inventory/StockRadar";
import { CatalogSwitch } from "@/components/inventory/CatalogSwitch";
import { radarTotals, stockPreview, type RadarKey } from "@/lib/stock-radar";
import { FinanceAreaNavigation } from "@/components/FinanceAreaNavigation";
import { FinanceComparison } from "./FinanceComparison";
import { trpc } from "@/lib/trpc";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { transientReadOptions } from "@/lib/read-query-retry";
import {
  formatRecordedMoney,
  formatOrganizationDate,
} from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { parseMoneyInputToCents } from "@/lib/money-input";
import { organizationToday, parseLocalDateTimeInput } from "@/lib/local-date-time";
import { healthSignals, type HealthSignal } from "@/lib/health-diagnosis";
import { monthLabel, shiftMonth } from "@/lib/month-nav";
import { MonthNavigator } from "@/components/MonthNavigator";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useLastKnown } from "@/hooks/useLastKnown";
import { useRouteView } from "@/hooks/useRouteView";
import { blocksImplicitSubmit } from "@/lib/implicit-submit";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { Pager } from "@/components/commerce/Pager";
import { ProductSearchStatus, useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FormModal } from "@/components/app-modal-system";
import {
  AppPageShell,
  AppSelect,
  AppEmptyState,
} from "@/components/app-system";
import {
  AppPageHeader,
  AppFiltersBar,
  AppPageLoadingState,
  AppPageErrorState,
} from "@/components/internal-page-system";
import { SalesJourney } from "@/components/sales/SalesJourney";
import { salesJourney, salesNextStep } from "@/lib/sales-journey";
import { SalesMonitorSection } from "./SalesMonitorSection";
import { StockAdjustActions } from "./StockAdjustActions";
import { CostHistoryButton, EditProductButton, GenerateVariantsButton, KitCostButton, ProductCatalogTools } from "./ProductCatalogTools";
import { ProductBrandsManager, ProductCategoriesManager } from "./ProductCategoriesManager";
import { SalesOrderEditButton } from "./SalesOrderEditor";
import { KitCompositionButton } from "./KitCompositionEditor";
import { AbcCategoryTree } from "./AbcCategoryTree";
import { AdvancedProductFields, ContentSection, ProductImageField, productImagePayload, TechnicalSheetSection, contentPayload, sheetPayload } from "./ProductContentFields";
import { formatDimensions, formatWeight, parseDimensions, parseKgToGrams } from "./productPhysical";
import {
  rawMaterialUnit,
  type Product,
  type AbcReport,
  type SalesOrderListItem,
} from "@shared/commerce";

export const money = (value: number | null, currency: string) =>
  formatRecordedMoney(value ?? undefined, currency, "Indisponível");
export const panel =
  "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
export function requiredCurrency(value: string | undefined) {
  if (!value) throw new Error("Aguarde a confirmação da moeda da empresa.");
  return value;
}
export const muted = "text-sm text-[var(--text-muted)]";
export function text(value: string, min: number, label: string) {
  const result = value.trim();
  if (result.length < min)
    throw new Error(`${label}: informe pelo menos ${min} caracteres.`);
  return result;
}
export function integer(value: string, min = 0) {
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > 1000000000)
    throw new Error(`Informe uma quantidade inteira a partir de ${min}.`);
  return n;
}
export const materialUnitLabels = { KG: "kg", L: "L", M: "m" } as const;
export function materialQuantity(value: string, min = 0) {
  const match = /^(\d+)(?:[,.](\d{1,3}))?$/.exec(value.trim());
  const quantity = match
    ? Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"))
    : NaN;
  if (!Number.isSafeInteger(quantity) || quantity < min || quantity > 1000000000)
    throw new Error("Informe uma quantidade válida, com até três casas decimais.");
  return quantity;
}

export function stockQuantity(count: number, unit?: Product["rawMaterialUnit"]) {
  if (!unit) return String(count);
  return new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 3 }).format(count / 1000);
}

export function amount(value: string, allowZero = false) {
  if (allowZero && /^0([,.]0{1,2})?$/.test(value.trim())) return 0;
  const n = parseMoneyInputToCents(value);
  if (n === null)
    throw new Error("Informe um valor monetário válido, como 150,00.");
  return n;
}

/** Mostra o módulo atual na faixa rolável, sem mover a página. */
const keepInView = (element: HTMLAnchorElement | null) => {
  const strip = element?.parentElement;
  if (element && strip) strip.scrollLeft = element.offsetLeft - strip.offsetLeft - (strip.clientWidth - element.clientWidth) / 2;
};

export function Workspace({
  title,
  description,
  action,
  children,
  inventoryPremium = false,
  salesPremium = false,
  financePremium = false,
  hideCommerceNav = false,
  station,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  inventoryPremium?: boolean;
  salesPremium?: boolean;
  financePremium?: boolean;
  hideCommerceNav?: boolean;
  /** Ícone da estação de trabalho (Compras, Expedição, Fiscal): cabeçalho compacto e módulos em uma linha no celular. */
  station?: ReactNode;
}) {
  const [location] = useLocation();
  const { role } = useAuth();
  const commerceTabs = areaDestinations("commerce", role, useCommercialEntitlements());
  const stationed = Boolean(station) && isPremiumSkinEnabled();
  const hero = inventoryPremium || salesPremium || financePremium || stationed;

  return (
    <AppPageShell data-catalog={inventoryPremium ? "premium" : undefined} data-sales={salesPremium ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page commerce-workspace min-w-0 gap-4", hero && "nexo-dash")}>
      {hero ? <ModuleBanner title={title} description={description} icon={stationed ? station : financePremium ? <ArrowUpFromLine /> : salesPremium ? <ShoppingCart /> : <Package />} action={action} /> : <AppPageHeader title={title} description={description} actions={action} />}
      {hideCommerceNav && location === "/financial-health" && <FinanceAreaNavigation current="/financial-health" />}
      {!hideCommerceNav && <nav
        aria-label="Comercial"
        // F2 · Lote 6: nas páginas com banner (Estoque, Pedidos e estações) os módulos ficam em uma linha rolável no celular.
        data-commerce-nav={hero ? "strip" : undefined}
        className={cn("flex gap-2", hero ? "overflow-x-auto p-0.5 [scrollbar-width:none] sm:flex-wrap" : "flex-wrap")}
      >
        {commerceTabs.map(({ route: href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={location === href ? "page" : undefined}
            ref={hero && location === href ? keepInView : undefined}
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-[var(--border-subtle)] px-3 text-sm hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] aria-[current=page]:border-[var(--accent-primary)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:text-[var(--nx-brand-text,var(--accent-primary))]"
          >
            {label}
          </Link>
        ))}
      </nav>}
      {children}
    </AppPageShell>
  );
}
export function ReadState({
  query,
  children,
}: {
  query: {
    isLoading: boolean;
    isFetching: boolean;
    isError: boolean;
    refetch: () => unknown;
  };
  children: ReactNode;
}) {
  if (query.isLoading || (query.isFetching && query.isError))
    return <AppPageLoadingState title="Consultando os registros" />;
  if (query.isError)
    return (
      <AppPageErrorState
        title="Não foi possível consultar esta seção"
        description="Seus registros não foram substituídos por dados de demonstração. Tente novamente."
        onAction={() => void query.refetch()}
      />
    );
  return <>{children}</>;
}
export function Field({
  label,
  ...props
}: React.ComponentProps<typeof Input> & { label: string }) {
  return (
    <label className="grid min-w-0 gap-2 text-sm font-medium">
      <span>{label}</span>
      <Input {...props} />
    </label>
  );
}
export function useCommerceForm<V extends Record<string, string>, P>(
  initial: V,
  prepare: (values: V) => P,
  persist: (payload: P, key: string) => Promise<unknown>,
  onSaved: () => void
) {
  const [values, setValues] = useState(initial),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const baseline = useRef(initial),
    lock = useRef(false),
    keys = useRef(new Map<string, string>());
  const discard = () => {
    setOpen(false);
    setValues(initial);
    setError("");
  };
  const guard = useFormDiscardGuard({
    open,
    dirty: JSON.stringify(values) !== JSON.stringify(baseline.current),
    blocked: busy || lock.current,
    guardNavigation: true,
    onDiscard: discard,
  });
  const start = (context = initial) => {
    baseline.current = context;
    setValues(context);
    setError("");
    setOpen(true);
  };
  const edit = (key: keyof V, value: string) => {
    if (!lock.current) setValues(previous => ({ ...previous, [key]: value }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    let payload: P;
    try {
      payload = prepare(values);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revise os dados.");
      return;
    }
    const fingerprint = JSON.stringify(payload);
    const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
    keys.current.set(fingerprint, key);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await persist(payload, key);
      keys.current.delete(fingerprint);
      discard();
      onSaved();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Não foi possível confirmar. Confira os registros antes de tentar novamente."
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { values, open, busy, error, start, edit, submit, guard };
}
export function Editor({
  form,
  title,
  submitLabel,
  children,
}: {
  form: {
    open: boolean;
    busy: boolean;
    error: string;
    submit: (event: FormEvent) => Promise<void>;
    guard: ReturnType<typeof useFormDiscardGuard>;
  };
  title: string;
  submitLabel: string;
  children: ReactNode;
}) {
  const id = title.replace(/\s/g, "-");
  return (
    <>
      {form.guard.confirmation}
      <FormModal
        open={form.open}
        onOpenChange={next => {
          if (!next) form.guard.requestClose();
        }}
        title={title}
        closeBlocked={form.busy}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={form.busy}
              onClick={form.guard.requestClose}
            >
              Cancelar
            </Button>
            <Button type="submit" form={id} disabled={form.busy}>
              {form.busy ? "Salvando…" : submitLabel}
            </Button>
          </>
        }
      >
        <form
          id={id}
          onSubmit={form.submit}
          onKeyDown={event => {
            if (blocksImplicitSubmit(event.key, event.target as HTMLInputElement)) event.preventDefault();
          }}
          className="min-w-0 space-y-4"
        >
          {form.error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {form.error}
            </p>
          ) : null}
          <fieldset disabled={form.busy} className="grid min-w-0 gap-4">
            {children}
          </fieldset>
        </form>
      </FormModal>
    </>
  );
}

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
const catalogLayoutStorageKey = "nexo.inventory.layout.v1";
const catalogColumnsStorageKey = "nexo.inventory.hidden-columns.v1";

function readHiddenCatalogColumns(): CatalogColumn[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(catalogColumnsStorageKey) ?? "[]");
    return Array.isArray(saved)
      ? catalogColumns.map(([id]) => id).filter(id => saved.includes(id))
      : [];
  } catch {
    return [];
  }
}

export function InventoryPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { role } = useAuth();
  const canSell = Boolean(role && can(role, "pos:operate"));
  // Ação pedida pela reposição: abre o produto ou a entrada assim que ele aparecer na lista filtrada.
  const [pendingAction, setPendingAction] = useState<{ id: string; sku: string; action: "detail" | "entry" } | null>(null);
  const [inventoryView, setInventoryView] = useRouteView(["products", "radar", "movements"] as const, "products");
  const [radarView, setRadarView] = useState<RadarKey>("restock");
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailOrigin = useRef<HTMLElement | null>(null);
  const restoreFocus = (event: Event, origin: HTMLElement | null) => {
    event.preventDefault();
    if (origin?.isConnected && origin !== document.body) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("inventory-products-tab")?.focus({ preventScroll: true });
  };
  const [hiddenColumns, setHiddenColumns] = useState(readHiddenCatalogColumns);
  const showsColumn = (column: CatalogColumn) => !hiddenColumns.includes(column);

  useEffect(() => {
    try {
      window.localStorage.setItem(catalogColumnsStorageKey, JSON.stringify(hiddenColumns));
    } catch {
      // The current selection still works when storage is unavailable.
    }
  }, [hiddenColumns]);
  const [catalogLayout, setCatalogLayout] = useState<"gallery" | "list">(() => {
    try { return window.localStorage.getItem(catalogLayoutStorageKey) === "list" ? "list" : "gallery"; } catch { return "gallery"; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(catalogLayoutStorageKey, catalogLayout); } catch { /* a escolha vale só nesta visita */ }
  }, [catalogLayout]);
  const gallery = premiumSkin && catalogLayout === "gallery";
  const { currency, timezone } = useOrganizationLocale();
  // A busca universal abre o estoque já filtrado (?q=).
  const routeTerm = new URLSearchParams(useSearch()).get("q")?.trim().slice(0, 120) ?? "";
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(routeTerm),
    [query, setQuery] = useState(routeTerm),
    [categoryFilter, setCategoryFilter] = useState("all"),
    [notice, setNotice] = useState("");
  useEffect(() => {
    if (routeTerm) { setSearch(routeTerm); setPage(1); }
  }, [routeTerm]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const products = trpc.commerce.products.useQuery(
    { page, q: query, ...(categoryFilter === "all" ? {} : { categoryId: categoryFilter }) },
    transientReadOptions
  );
  // ECOM-01: category names for the product cards.
  const categories = trpc.commerce.productCategories.useQuery(undefined, transientReadOptions);
  const categoryNames = new Map((categories.data ?? []).map(c => [c.id, c.path ?? c.name]));
  const movements = trpc.commerce.movements.useQuery(
    undefined,
    { ...transientReadOptions, enabled: !premiumSkin || inventoryView === "movements" }
  );
  const utils = trpc.useUtils();
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const create = trpc.commerce.createProduct.useMutation(),
    move = trpc.commerce.move.useMutation(),
    createKit = trpc.commerce.createKit.useMutation(),
    withdrawKit = trpc.commerce.withdrawKit.useMutation();
  const saved = () => {
    setNotice("Registro confirmado.");
    // Invalidar relê só o que está na tela; a aba fechada relê quando for aberta.
    void utils.commerce.products.invalidate();
    void utils.commerce.movements.invalidate();
    void utils.commerce.restock.invalidate();
  };
  const productDefaults = {
    kind: "SIMPLE",
    parentSku: "",
    rawMaterialUnit: "KG",
    sku: "",
    name: "",
    barcode: "",
    variant: "",
    min: "0",
    cost: "0,00",
    sale: "0,00",
    // ECOM-01/11: "none" is the AppSelect sentinel (Radix rejects an empty value).
    category: "none",
    brand: "none",
    weight: "",
    length: "",
    width: "",
    height: "",
    // ECOM-02: optional content and technical sheet.
    imageUrl: "",
    shortDescription: "",
    description: "",
    additionalInfo: "",
    seoTitle: "",
    seoDescription: "",
    sheet: "[]",
    components: JSON.stringify([{ sku: "", quantity: "1" }]),
  };
  const productForm = useCommerceForm(
    productDefaults,
    v => {
      const image = productImagePayload(v.imageUrl);
      if (v.kind === "KIT") {
        const rows: { sku: string; quantity: string }[] = JSON.parse(v.components);
        return {
          expectedCurrency: requiredCurrency(currency),
          sku: v.sku.trim().toUpperCase(),
          name: text(v.name, 2, "Nome do kit"),
          kind: undefined,
          ...image,
          saleCents: amount(v.sale, true),
          components: rows.map(row => ({
            sku: text(row.sku, 1, "SKU do componente").toUpperCase(),
            quantity: integer(row.quantity, 1),
          })),
        };
      }
      const kind = v.kind === "PARENT" || v.kind === "VARIANT" || v.kind === "RAW_MATERIAL" ? v.kind : "SIMPLE";
      return {
        kind: kind as Exclude<Product["kind"], "KIT">,
        expectedCurrency: requiredCurrency(currency),
        sku: v.sku.trim().toUpperCase(),
        name: text(v.name, 2, "Nome do produto"),
        ...image,
        parentSku: kind === "VARIANT" ? v.parentSku.trim().toUpperCase() : undefined,
        barcode: kind === "PARENT" ? undefined : v.barcode.trim() || undefined,
        variant: kind === "VARIANT" ? text(v.variant, 1, "Variação") : undefined,
        rawMaterialUnit: kind === "RAW_MATERIAL" ? rawMaterialUnit.parse(v.rawMaterialUnit) : undefined,
        minQuantity: kind === "PARENT" ? 0 : kind === "RAW_MATERIAL" ? materialQuantity(v.min) : integer(v.min),
        costCents: kind === "PARENT" ? 0 : amount(v.cost, true),
        saleCents: kind === "PARENT" || kind === "RAW_MATERIAL" ? 0 : amount(v.sale, true),
        categoryId: v.category === "none" ? undefined : v.category,
        brandId: v.brand === "none" ? undefined : v.brand,
        ...(() => {
          const content = contentPayload({ shortDescription: v.shortDescription, description: v.description, additionalInfo: v.additionalInfo, seoTitle: v.seoTitle, seoDescription: v.seoDescription });
          const sheet = sheetPayload(v.sheet);
          return {
            ...Object.fromEntries(Object.entries(content).filter(([, value]) => value)),
            ...(sheet ? { technicalSheet: sheet } : {}),
          };
        })(),
        // Parent products are never shipped and raw materials never sold: no packaging data.
        ...(kind === "PARENT" || kind === "RAW_MATERIAL"
          ? {}
          : (() => {
              const dims = parseDimensions(v.length, v.width, v.height);
              return {
                weightGrams: parseKgToGrams(v.weight) ?? undefined,
                lengthMm: dims.lengthMm ?? undefined,
                widthMm: dims.widthMm ?? undefined,
                heightMm: dims.heightMm ?? undefined,
              };
            })()),
      };
    },
    payload => payload.kind === undefined ? createKit.mutateAsync(payload) : create.mutateAsync(payload),
    saved
  );
  useCreateFromRoute("inventory:manage", open => { if (open) productForm.start(); });
  // As marcas aparecem na lista detalhada e no cadastro; a galeria não as mostra.
  const brands = trpc.commerce.productBrands.useQuery(undefined, { ...transientReadOptions, enabled: productForm.open || (!gallery && showsColumn("brand")) });
  const brandNames = new Map((brands.data ?? []).map(b => [b.id, b.name]));
  const moveForm = useCommerceForm(
    { product: "", direction: "IN", quantity: "1", reason: "", order: "" },
    v => {
      if (!v.product) throw new Error("Selecione o produto.");
      const target = movementOptions.find(p => p.id === v.product);
      const material = target?.rawMaterialUnit;
      const count = material ? materialQuantity(v.quantity, 1) : integer(v.quantity, 1);
      return {
        productId: v.product,
        direction: v.direction as "IN" | "OUT",
        quantity: count,
        quantityScale: material ? "THOUSANDTHS" as const : undefined,
        reason: text(v.reason, 3, "Motivo"),
        serviceOrderId: v.order.trim() || undefined,
      };
    },
    (payload, entryKey) => move.mutateAsync({ ...payload, entryKey }),
    saved
  );
  const kitWithdrawalForm = useCommerceForm(
    { kitId: "", quantity: "1", reason: "" },
    v => ({ kitId: v.kitId, quantity: integer(v.quantity, 1), reason: text(v.reason, 3, "Motivo") }),
    (payload, entryKey) => withdrawKit.mutateAsync({ ...payload, entryKey }),
    saved
  );
  const kitComponents: { sku: string; quantity: string }[] = JSON.parse(productForm.values.components);
  const beginMove = (product: Product, direction: string) => {
    setSelectedProduct(product);
    moveForm.start({
      product: product.id,
      direction,
      quantity: "1",
      reason: "",
      order: "",
    });
  };
  useEffect(() => {
    if (!pendingAction || products.isFetching) return;
    const target = products.data?.items.find(item => item.id === pendingAction.id);
    // Espera a lista filtrada pelo SKU antes de desistir.
    if (!target && query !== pendingAction.sku) return;
    setPendingAction(null);
    if (!target) return;
    if (pendingAction.action === "entry" && target.kind !== "PARENT" && target.kind !== "KIT") beginMove(target, "IN");
    else { detailOrigin.current = null; setDetailId(target.id); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction, products.data, products.isFetching, query]);
  const sellable = (p: Product) => p.active !== false && (p.kind === "SIMPLE" || p.kind === "VARIANT" || p.kind === "KIT");
  const sellLink = (p: Product, className?: string) => canSell && sellable(p) ? (
    <Button asChild variant="outline" className={className}><Link href={`/pos?q=${encodeURIComponent(p.sku)}`}><ScanBarcode aria-hidden="true" className="mr-2 h-4 w-4" />Vender no PDV</Link></Button>
  ) : null;
  const movementOptions = [
    // O saldo mais recente da lista vale mais que o do momento em que a janela abriu.
    ...(selectedProduct ? [products.data?.items.find(p => p.id === selectedProduct.id) ?? selectedProduct] : []),
    ...(products.data?.items ?? []).filter(p => p.kind !== "PARENT" && p.kind !== "KIT" && p.id !== selectedProduct?.id),
  ];
  const movementProduct = movementOptions.find(p => p.id === moveForm.values.product);
  const movementUnit = movementProduct?.rawMaterialUnit;
  const movementPreview = (() => {
    if (!movementProduct) return null;
    let quantity: number | null = null;
    try { quantity = movementUnit ? materialQuantity(moveForm.values.quantity, 1) : integer(moveForm.values.quantity, 1); } catch { /* quantidade ainda incompleta */ }
    return stockPreview({ onHand: movementProduct.onHand, reserved: movementProduct.reservedQuantity, direction: moveForm.values.direction as "IN" | "OUT", quantity });
  })();
  const showStock = (value: number) => `${stockQuantity(value, movementUnit)}${movementUnit ? ` ${materialUnitLabels[movementUnit]}` : ""}`;
  const productOperations = (p: Product) =>
    p.kind === "PARENT" ? (
                      <div className="flex flex-wrap gap-2">
                        <GenerateVariantsButton product={p} onSaved={saved} />
                        <EditProductButton product={p} onSaved={saved} />
                        <Button
                          variant="outline"
                          onClick={() => productForm.start({
                            ...productDefaults,
                            kind: "VARIANT",
                            parentSku: p.sku,
                            name: p.name,
                          })}
                        >
                          Adicionar variação
                        </Button>
                        <Button variant="outline" onClick={() => { setSearch(p.sku); setPage(1); }}>
                          Buscar variações
                        </Button>
                      </div>
    ) : p.kind === "KIT" ? (
                      <div className="grid gap-2">
                        <Button variant="outline" className="justify-self-start"
                          disabled={!p.availableKits}
                          onClick={() => kitWithdrawalForm.start({ kitId: p.id, quantity: "1", reason: "" })}
                        >
                          Registrar saída do kit
                        </Button>
                        <div className="flex flex-wrap gap-2 justify-self-start">
                          <EditProductButton product={p} onSaved={saved} />
                          <KitCostButton product={p} />
                          <KitCompositionButton product={p} onSaved={saved} />
                        </div>
                      </div>
    ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" onClick={() => beginMove(p, "IN")}>
                            <ArrowDownToLine className="mr-2 h-4 w-4" />
                            Entrada
                          </Button>
                          <Button variant="outline" onClick={() => beginMove(p, "OUT")}>
                            <ArrowUpFromLine className="mr-2 h-4 w-4" />
                            Saída
                          </Button>
                          <StockAdjustActions product={p} onSaved={saved} />
                          <EditProductButton product={p} onSaved={saved} />
                          <CostHistoryButton product={p} />
                        </div>
    );
  const materialForm = productForm.values.kind === "RAW_MATERIAL";
  const formUnit = materialUnitLabels[rawMaterialUnit.parse(productForm.values.rawMaterialUnit)];
  const catalogReady = products.isSuccess && !products.isFetching && !products.isError;
  const catalogItems = products.data?.items ?? [];
  const radar = trpc.commerce.restock.useQuery({ windowDays: 30, reviewDays: 7 }, { ...transientReadOptions, enabled: premiumSkin });
  const radarReady = radar.isSuccess && !radar.isError;
  const totals = radarTotals(radar.data?.items);
  // O primeiro número segue os filtros da lista; os outros vêm do resumo oficial e cobrem o catálogo inteiro.
  const catalogMetrics = [
    { key: "products", label: "Produtos encontrados", value: products.data?.total, note: "Total do resultado filtrado", tone: "orange", icon: <Package /> },
    { key: "restock", label: "A repor", value: totals?.restock, note: "Catálogo inteiro", tone: "blue", icon: <Truck /> },
    { key: "rupture", label: "Em ruptura", value: totals?.rupture, note: "Catálogo inteiro", tone: "red", icon: <XCircle /> },
    { key: "damaged", label: "Com avaria", value: totals?.damaged, note: "Catálogo inteiro", tone: "purple", icon: <Boxes /> },
  ] as const;
  const metricValue = (metric: typeof catalogMetrics[number]) => {
    const own = metric.key === "products";
    if (own ? products.isError : radar.isError) return "Indisponível";
    return (own ? catalogReady : radarReady) && typeof metric.value === "number" ? String(metric.value) : "—";
  };
  const openMetric = (key: typeof catalogMetrics[number]["key"]) => {
    if (key === "products") setInventoryView("products");
    else { setRadarView(key); setInventoryView("radar"); }
    document.getElementById("inventory-products-tab")?.scrollIntoView({ block: "center" });
  };
  // Continua montado durante releituras em segundo plano: as operações da janela guardam o que está sendo digitado.
  const detailProduct = catalogItems.find(item => item.id === detailId);
  return (
    <Workspace
      inventoryPremium={premiumSkin}
      title={premiumSkin ? "Estoque e catálogo" : "Estoque"}
      description={premiumSkin
        ? <span data-mobile-hidden className="hidden sm:inline">Peças e produtos por SKU, variação e código de barras. Entradas e saídas ficam registradas por profissional.</span>
        : "Peças e produtos por SKU, variação e código de barras. Entradas e saídas ficam registradas por profissional."}
      action={
        <div className={premiumSkin ? "grid w-full grid-cols-2 items-start gap-2 sm:flex sm:w-auto sm:flex-wrap [&>details[open]]:col-span-2" : "flex flex-wrap gap-2"}>
          {premiumSkin ? (
            <ResponsiveDetails title="Organizar catálogo" controls>
              <div className="flex flex-wrap gap-2">
                <ProductCategoriesManager onChanged={() => void categories.refetch()} />
                <ProductBrandsManager onChanged={() => void brands.refetch()} />
                <ProductCatalogTools onImported={saved} />
              </div>
            </ResponsiveDetails>
          ) : (
            <>
              <ProductCategoriesManager onChanged={() => void categories.refetch()} />
              <ProductBrandsManager onChanged={() => void brands.refetch()} />
              <ProductCatalogTools onImported={saved} />
            </>
          )}
          <Button className={premiumSkin ? "nexo-brand-action min-h-11 w-full rounded-xl sm:w-auto" : undefined} onClick={() => productForm.start()}>
            <Plus className="mr-2 h-4 w-4" />
            Novo produto
          </Button>
        </div>
      }
    >
      {premiumSkin ? <CatalogSwitch current="products" /> : null}
      {notice ? (
        <p role="status" className={muted}>
          {notice}
        </p>
      ) : null}
      {premiumSkin ? (
        <>
          <section aria-label="Indicadores do catálogo" className="hidden min-w-0 grid-cols-4 gap-3 lg:grid">
            {catalogMetrics.map(metric => <MetricCard key={metric.label} label={metric.label} value={metricValue(metric)} note={metric.note} icon={metric.icon} tone={metric.tone} onOpen={() => openMetric(metric.key)} />)}
          </section>
          {/* F2 · Lote 5: no celular e no tablet os indicadores viram uma faixa curta, para os produtos aparecerem antes. */}
          <section aria-label="Indicadores do catálogo (resumo)" data-inventory-metrics="compact" className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4 lg:hidden">
            {catalogMetrics.map(metric => (
              <button key={metric.key} type="button" onClick={() => openMetric(metric.key)} aria-label={`${metric.label}: ${metricValue(metric)}. ${metric.note}`}
                className="flex min-h-12 min-w-0 items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                <span className="min-w-0 truncate">{metric.key === "products" ? "Produtos" : metric.label}</span>
                <strong className="text-lg tabular-nums">{metricValue(metric)}</strong>
              </button>
            ))}
          </section>
        </>
      ) : null}
      {premiumSkin && <div role="group" aria-label="Visualização do estoque" className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] p-1">{([{ key: "radar", label: "Reposição" }, { key: "products", label: "Produtos" }, { key: "movements", label: "Movimentos" }] as const).map(view => <button key={view.key} id={`inventory-${view.key}-tab`} type="button" aria-pressed={inventoryView === view.key} onClick={() => setInventoryView(view.key)} className={cn("min-h-11 rounded-lg px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]", inventoryView === view.key ? "nexo-brand-action" : "text-[var(--text-secondary)]")}>{view.label}</button>)}</div>}
      {premiumSkin ? <div hidden={inventoryView !== "radar"}><StockRadar query={radar} view={radarView} onViewChange={setRadarView} onOpenProduct={item => { setCategoryFilter("all"); setSearch(item.sku); setPage(1); setInventoryView("products"); setPendingAction({ id: item.productId, sku: item.sku, action: "detail" }); }} onEntry={item => { setCategoryFilter("all"); setSearch(item.sku); setPage(1); setPendingAction({ id: item.productId, sku: item.sku, action: "entry" }); }} /></div> : null}
      <div hidden={premiumSkin && inventoryView !== "products"}>
      <AppFiltersBar className={cn("[&>label]:w-full", premiumSkin && "grid items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}>
        <Field
          type="search"
          label="Buscar por nome, SKU ou código de barras"
          value={search}
          maxLength={120}
          onChange={e => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Categoria (inclui subcategorias)</span>
          <AppSelect
            ariaLabel="Filtrar produtos por categoria"
            value={categoryFilter}
            onValueChange={v => { setCategoryFilter(v); setPage(1); }}
            options={[
              { value: "all", label: "Todas as categorias" },
              ...(categories.data ?? []).map(c => ({ value: c.id, label: `${"  ".repeat(Math.max(0, (c.depth ?? 1) - 1))}${c.path ?? c.name}${c.active ? "" : " (inativa)"}` })),
            ]}
          />
        </label>
      </AppFiltersBar>
      </div>
      <div className={cn("grid min-w-0 items-start gap-4", premiumSkin ? "grid-cols-1" : "xl:grid-cols-[minmax(0,1fr)_minmax(17rem,23rem)]")}>
        <section aria-label="Produtos em estoque" hidden={premiumSkin && inventoryView !== "products"} className="@container min-w-0">
          <div className={cn("mb-3 flex flex-wrap items-center gap-2", premiumSkin ? "justify-between" : "justify-end")}>
            {premiumSkin ? <h2 className="text-lg font-semibold">Catálogo de produtos</h2> : null}
            <div className="flex flex-wrap items-center gap-2">
              {premiumSkin && (search || categoryFilter !== "all") ? (
                <Button variant="ghost" onClick={() => { setSearch(""); setCategoryFilter("all"); setPage(1); }}>Limpar filtros</Button>
              ) : null}
            {premiumSkin ? (
              <div role="group" aria-label="Forma de exibição" className="flex rounded-xl border border-[var(--border-subtle)] p-1">
                {([["gallery", "Galeria", LayoutGrid], ["list", "Fichas", Rows3]] as const).map(([key, label, Icon]) => (
                  <button key={key} type="button" aria-pressed={catalogLayout === key} onClick={() => setCatalogLayout(key)} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)]", catalogLayout === key ? "bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-secondary)]")}><Icon aria-hidden="true" className="size-4" />{label}</button>
                ))}
              </div>
            ) : null}
            {gallery ? null : <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Columns3 aria-hidden="true" className="h-4 w-4" />
                  Colunas do catálogo
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[min(24rem,70vh)] overflow-y-auto">
                {catalogColumns.map(([id, label]) => (
                  <DropdownMenuCheckboxItem
                    key={id}
                    checked={showsColumn(id)}
                    onSelect={event => event.preventDefault()}
                    onCheckedChange={checked => setHiddenColumns(current =>
                      checked ? current.filter(column => column !== id) : [...current, id]
                    )}
                  >
                    {label}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setHiddenColumns([])}>
                  Restaurar padrão
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
            </div>
          </div>
          <ReadState query={products}>
            {products.data?.items.length === 0 ? (
              search || categoryFilter !== "all" ? (
                <AppEmptyState
                  title="Nenhum produto encontrado"
                  description="Nenhum produto corresponde à busca ou à categoria escolhida."
                  action={<Button variant="outline" className="min-h-11" data-empty-cta="inventory-filter" onClick={() => { setSearch(""); setCategoryFilter("all"); setPage(1); }}>Limpar filtros</Button>}
                />
              ) : (
                <div data-inventory-empty="first-use">
                  <AppEmptyState
                    title="Cadastre o primeiro produto"
                    description="Cada produto ou variação tem um SKU próprio. Depois do cadastro, registre a entrada para formar o saldo; o produto passa a aparecer no PDV. Para trazer vários de uma vez, use Organizar catálogo › Importar CSV."
                    action={<Button className={cn("min-h-11", premiumSkin && "nexo-brand-action")} data-empty-cta="inventory" onClick={() => productForm.start()}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Novo produto</Button>}
                  />
                </div>
              )
            ) : (
              <div className={gallery ? "grid grid-cols-2 gap-3 @min-[40rem]:grid-cols-3 @min-[60rem]:grid-cols-4" : "grid gap-3 @min-[34rem]:grid-cols-2 @min-[52rem]:grid-cols-3"}>
                {products.data?.items.map(p => gallery ? (
                  <div key={p.id} className="flex min-w-0 flex-col gap-2">
                    <ProductShowcaseCard
                      product={p}
                      price={p.kind === "PARENT" || p.kind === "RAW_MATERIAL" ? null : money(p.saleCents, p.currency)}
                      showStock={value => `${stockQuantity(value, p.rawMaterialUnit)}${p.rawMaterialUnit ? ` ${materialUnitLabels[p.rawMaterialUnit]}` : ""}`}
                      category={p.categoryId ? categoryNames.get(p.categoryId) : undefined}
                      onOpen={trigger => { detailOrigin.current = trigger; setDetailId(p.id); }}
                    />
                    {/* Ações rápidas: a entrada abre direto o formulário; vender leva ao PDV já filtrado. */}
                    {p.kind !== "PARENT" && (p.kind !== "KIT" || (canSell && sellable(p) && (p.availableKits ?? 0) > 0)) ? (
                      <div className="grid min-w-0 grid-cols-2 gap-1.5">
                        {p.kind !== "KIT" ? <Button variant="outline" size="sm" className="min-h-11 whitespace-nowrap px-2 max-[479px]:[&_svg]:hidden" data-quick-entry aria-label={`Registrar entrada de ${p.name}`} onClick={() => beginMove(p, "IN")}><ArrowDownToLine aria-hidden="true" className="h-4 w-4" />Entrada</Button> : null}
                        {canSell && sellable(p) && (p.kind === "KIT" ? (p.availableKits ?? 0) > 0 : p.onHand - p.reservedQuantity > 0) ? (
                          <Button asChild variant="outline" size="sm" className={cn("min-h-11 whitespace-nowrap px-2 max-[479px]:[&_svg]:hidden", p.kind === "KIT" && "col-span-2")}><Link href={`/pos?q=${encodeURIComponent(p.sku)}`} aria-label={`Vender ${p.name} no PDV`}><ScanBarcode aria-hidden="true" className="h-4 w-4" />Vender</Link></Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <article key={p.id} className={cn(panel, "space-y-3", premiumSkin && "flex flex-col")}>
                    {(p.imagePreviewUrl || (p.imageUrl && !catalogPhotoReference(p.imageUrl))) ? (
                      <img src={p.imagePreviewUrl ?? p.imageUrl ?? undefined} alt="" loading="lazy" referrerPolicy="no-referrer"
                        className="h-24 w-24 rounded-lg object-contain"
                        onError={event => { event.currentTarget.style.display = "none"; }}
                        onLoad={event => { event.currentTarget.style.display = ""; }} />
                    ) : null}
                    <div>
                      <p className="break-words text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        {p.sku}
                      </p>
                      <h2 className="break-words text-lg font-semibold">
                        {p.name}
                      </h2>
                      <p className={muted}>
                        {p.kind === "KIT" ? "Kit" : p.kind === "RAW_MATERIAL" ? "Matéria-prima" : p.kind === "PARENT" ? "Produto pai" : p.variant || "Produto simples"}
                        {p.active === false ? (
                          <span className="ml-2 rounded-md border border-[var(--border-subtle)] px-1.5 text-xs">Inativo</span>
                        ) : null}
                        {showsColumn("barcode") && p.barcode ? ` · ${p.barcode}` : ""}
                        {showsColumn("category") && p.categoryId && categoryNames.get(p.categoryId) ? ` · ${categoryNames.get(p.categoryId)}` : ""}
                        {showsColumn("brand") && p.brandId && brandNames.get(p.brandId) ? ` · ${brandNames.get(p.brandId)}` : ""}
                      </p>
                      {showsColumn("description") && p.shortDescription ? <p className={`${muted} break-words`}>{p.shortDescription}</p> : null}
                    </div>
                    {premiumSkin && <Button variant="outline" className="min-h-11 w-full" onClick={event => { detailOrigin.current = event.currentTarget; setDetailId(p.id); }}>Detalhes e operações</Button>}
                    {p.kind === "PARENT" ? (
                      productOperations(p)
                    ) : p.kind === "KIT" ? (
                      <div className="grid gap-2">
                        <p><strong>{p.availableKits ?? 0}</strong> kits disponíveis</p>
                        {showsColumn("price") && <p className={muted}>Preço de venda: {money(p.saleCents, p.currency)}</p>}
                        {showsColumn("cost") && p.kitCost ? (
                          <p className={muted}>
                            Custo do kit: {p.kitCost.totalCents === null ? "—" : money(p.kitCost.totalCents, p.currency)}
                            {p.kitCost.complete ? "" : ` (incompleto: sem custo de ${p.kitCost.unknownComponents.join(", ")})`}
                          </p>
                        ) : null}
                        <ul aria-label="Composição do kit" className="grid gap-1 text-sm">
                          {(p.components ?? []).map(component => (
                            <li key={component.sku} className="break-words">
                              {component.quantity} × {component.sku} · {component.name}
                            </li>
                          ))}
                        </ul>
                        {premiumSkin ? null : productOperations(p)}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className={muted}>Disponível para uso</p>
                            <p>
                              <strong className="text-3xl tabular-nums">
                                {stockQuantity(p.onHand - p.reservedQuantity, p.rawMaterialUnit)}
                              </strong>{" "}
                              <span className={muted}>
                                {p.rawMaterialUnit ? materialUnitLabels[p.rawMaterialUnit] : "unidades"}
                              </span>
                            </p>
                          </div>
                          {p.onHand - p.reservedQuantity <= p.minQuantity && (
                            <span className="rounded-lg border border-[var(--warning)]/30 px-2 py-1 text-xs text-[var(--text-secondary)]">
                              Repor estoque
                            </span>
                          )}
                        </div>
                        {showsColumn("stock") && <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
                          <div>
                            <dt className={muted}>Saldo físico</dt>
                            <dd>{stockQuantity(p.onHand, p.rawMaterialUnit)}</dd>
                          </div>
                          <div>
                            <dt className={muted}>Reservado</dt>
                            <dd>{stockQuantity(p.reservedQuantity, p.rawMaterialUnit)}</dd>
                          </div>
                          <div>
                            <dt className={muted}>Avariado (fora da venda)</dt>
                            <dd>{stockQuantity(p.damagedQuantity, p.rawMaterialUnit)}</dd>
                          </div>
                        </dl>}
                        {(showsColumn("cost") || (showsColumn("price") && !p.rawMaterialUnit)) && (
                          <dl className="grid grid-cols-2 gap-2 text-sm">
                          {showsColumn("cost") && <div>
                            <dt className={muted}>{p.rawMaterialUnit ? `Custo por ${materialUnitLabels[p.rawMaterialUnit]}` : "Custo unitário"}</dt>
                            <dd>{money(p.costCents, p.currency)}</dd>
                          </div>}
                          {showsColumn("price") && !p.rawMaterialUnit && <div>
                            <dt className={muted}>Preço de venda</dt>
                            <dd>{money(p.saleCents, p.currency)}</dd>
                          </div>}
                        </dl>)}
                        {showsColumn("minimum") && <p className={muted}>Estoque mínimo: {stockQuantity(p.minQuantity, p.rawMaterialUnit)}{p.rawMaterialUnit ? ` ${materialUnitLabels[p.rawMaterialUnit]}` : ""}</p>}
                        {showsColumn("bin") && <p className={muted}>Endereço: {p.binLocation ?? "não informado"}</p>}
                        {showsColumn("packaging") && p.kind !== "RAW_MATERIAL" ? (
                          <p className={muted}>
                            Embalagem: {p.weightGrams === null && p.lengthMm === null
                              ? "peso e medidas não informados"
                              : `${formatWeight(p.weightGrams)} · ${formatDimensions(p)}`}
                          </p>
                        ) : null}
                        {premiumSkin ? (
                          <div className="mt-auto grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-3">
                            <Button variant="outline" className="min-h-11" onClick={() => beginMove(p, "IN")}><ArrowDownToLine aria-hidden="true" className="mr-2 h-4 w-4" />Entrada</Button>
                            <Button variant="outline" className="min-h-11" onClick={() => beginMove(p, "OUT")}><ArrowUpFromLine aria-hidden="true" className="mr-2 h-4 w-4" />Saída</Button>
                          </div>
                        ) : productOperations(p)}
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}
            {products.data && (page > 1 || products.data.pages > 1) ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                <span>
                  {products.data.total} produtos · Página {page} de{" "}
                  {products.data.pages}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    disabled={page <= 1 || products.isFetching}
                    onClick={() => setPage(p => p - 1)}
                  >
                    Anterior
                  </Button>
                  <Button
                    variant="outline"
                    disabled={page >= products.data!.pages || products.isFetching}
                    onClick={() => setPage(p => p + 1)}
                  >
                    Próxima
                  </Button>
                </div>
              </div>
            ) : null}
          </ReadState>
        </section>
        <section hidden={premiumSkin && inventoryView !== "movements"} className={`${panel} space-y-3`}>
          <h2 className="text-lg font-semibold">Últimas movimentações</h2>
          <ReadState query={movements}>
            {movements.data?.length === 0 ? (
              <p className={muted}>Nenhuma entrada ou saída registrada.</p>
            ) : (
              <ol className={premiumSkin ? "grid min-w-0 gap-3 lg:grid-cols-2" : "divide-y divide-[var(--border-subtle)]"}>
                {movements.data?.map(m => (
                  <li key={m.id} className={cn("space-y-1 py-3", premiumSkin && "min-w-0 rounded-lg border border-[var(--border-subtle)] px-3")}>
                    <strong className={cn("break-words", premiumSkin && (m.direction === "IN" ? "text-[var(--success)]" : undefined))}>
                      {m.direction === "IN" ? "+" : "−"}
                      {stockQuantity(m.quantity, m.product?.rawMaterialUnit)}{m.product?.rawMaterialUnit ? ` ${materialUnitLabels[m.product.rawMaterialUnit]}` : ""} · {m.product?.name ?? "Produto"}
                    </strong>
                    {m.bucket === "DAMAGED" ? (
                      <span className="inline-block rounded-md border border-[var(--border-subtle)] px-1.5 text-xs">
                        Saldo avariado
                      </span>
                    ) : null}
                    <p className={`${muted} break-words`}>{m.reason}</p>
                    <p className={muted}>
                      {formatOrganizationDate(
                        m.createdAt,
                        timezone,
                        "Data indisponível",
                        { dateStyle: "short", timeStyle: "short" }
                      )}
                    </p>
                    {m.serviceOrderId ? <Link href={`/service-orders?id=${m.serviceOrderId}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Abrir O.S.</Link> : null}
                  </li>
                ))}
              </ol>
            )}
          </ReadState>
          <p className={muted}>
            Até 50 movimentações recentes.
          </p>
        </section>
      </div>
      {premiumSkin && <>
        <DetailModal open={Boolean(detailId)} onOpenChange={next => { if (!next) setDetailId(null); }} onCloseAutoFocus={event => restoreFocus(event, detailOrigin.current)} title={detailProduct?.name ?? "Detalhes do produto"} description="Informações do produto e estoque" icon={<Package />} size="lg">
          {detailProduct ? <div className="space-y-3"><p className={muted}>SKU: {detailProduct.sku} · {detailProduct.active === false ? "Inativo" : "Ativo"}</p>{(detailProduct.imagePreviewUrl || (detailProduct.imageUrl && !catalogPhotoReference(detailProduct.imageUrl))) && <img src={detailProduct.imagePreviewUrl ?? detailProduct.imageUrl ?? undefined} alt="" loading="lazy" referrerPolicy="no-referrer" className="max-h-48 w-full rounded-xl object-contain" />}<p className={muted}>{detailProduct.kind === "KIT" ? "Kit" : detailProduct.kind === "PARENT" ? "Produto pai" : detailProduct.kind === "RAW_MATERIAL" ? "Matéria-prima" : detailProduct.variant || "Produto simples"}</p>{detailProduct.shortDescription && <p className="break-words">{detailProduct.shortDescription}</p>}{detailProduct.kind === "KIT" ? <p>Disponíveis: {detailProduct.availableKits ?? "Indisponível"}</p> : detailProduct.kind !== "PARENT" && <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className={muted}>Disponível para uso</dt><dd>{stockQuantity(detailProduct.onHand - detailProduct.reservedQuantity, detailProduct.rawMaterialUnit)}</dd></div><div><dt className={muted}>Saldo físico</dt><dd>{stockQuantity(detailProduct.onHand, detailProduct.rawMaterialUnit)}</dd></div><div><dt className={muted}>Reservado</dt><dd>{stockQuantity(detailProduct.reservedQuantity, detailProduct.rawMaterialUnit)}</dd></div><div><dt className={muted}>Avariado</dt><dd>{stockQuantity(detailProduct.damagedQuantity, detailProduct.rawMaterialUnit)}</dd></div></dl>}{detailProduct.rawMaterialUnit && <p className={muted}>Unidade: {materialUnitLabels[detailProduct.rawMaterialUnit]}</p>}{detailProduct.kind !== "PARENT" && detailProduct.kind !== "RAW_MATERIAL" && <p>Preço de venda: {money(detailProduct.saleCents, detailProduct.currency)}</p>}{detailProduct.kind === "KIT" && (detailProduct.components ?? []).length ? <ul aria-label="Composição do kit" className="grid gap-1 text-sm">{detailProduct.components!.map(component => <li key={component.sku} className="break-words">{component.quantity} × {component.sku} · {component.name}</li>)}</ul> : null}{detailProduct.kind !== "KIT" && detailProduct.kind !== "PARENT" && <p className={muted}>Estoque mínimo: {stockQuantity(detailProduct.minQuantity, detailProduct.rawMaterialUnit)} · Endereço: {detailProduct.binLocation ?? "não informado"}</p>}{detailProduct.reservedQuantity > 0 ? <p data-reserved-link className="text-sm">{stockQuantity(detailProduct.reservedQuantity, detailProduct.rawMaterialUnit)} reservada(s) para pedidos de venda ou O.S. · <Link href={`/picking?q=${encodeURIComponent(detailProduct.sku)}`} className="font-semibold text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">Ver pedidos a enviar</Link></p> : null}{detailProduct.kind !== "KIT" && detailProduct.kind !== "PARENT" && detailProduct.active !== false && detailProduct.onHand - detailProduct.reservedQuantity < detailProduct.minQuantity ? <p role="status" data-low-stock className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-sm">{detailProduct.onHand - detailProduct.reservedQuantity <= 0 ? "Sem saldo livre." : "Abaixo do estoque mínimo."} Registre a entrada quando a reposição chegar.</p> : null}<section aria-label="Operações do produto" className="border-t border-[var(--border-subtle)] pt-4"><h3 className="mb-3 font-semibold">Operações</h3>{productOperations(detailProduct)}{sellLink(detailProduct, "mt-2 min-h-11") ? <div className="mt-2">{sellLink(detailProduct, "min-h-11")}</div> : null}</section></div> : products.isFetching ? <AppPageLoadingState description="Consultando produto..." /> : <AppEmptyState title="Produto indisponível agora" description="Feche a janela e consulte novamente." />}
        </DetailModal>
      </>}

      <Editor
        form={productForm}
        title="Novo produto"
        submitLabel="Cadastrar produto"
      >
        <AppSelect
          ariaLabel="Tipo de produto"
          value={productForm.values.kind}
          onValueChange={value => productForm.edit("kind", value)}
          options={[
            { value: "SIMPLE", label: "Produto simples" },
            { value: "PARENT", label: "Produto pai com variações" },
            { value: "VARIANT", label: "Variação de um produto pai" },
            { value: "KIT", label: "Kit de produtos simples" },
            { value: "RAW_MATERIAL", label: "Matéria-prima" },
          ]}
        />
        {productForm.values.kind === "VARIANT" && (
          <Field
            label="SKU do produto pai"
            required
            pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
            maxLength={64}
            value={productForm.values.parentSku}
            onChange={e => productForm.edit("parentSku", e.target.value)}
          />
        )}
        <Field
          label={productForm.values.kind === "PARENT" ? "SKU de referência" : "SKU"}
          required
          pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
          maxLength={64}
          value={productForm.values.sku}
          onChange={e => productForm.edit("sku", e.target.value)}
        />
        <Field
          label="Nome do produto"
          required
          minLength={2}
          maxLength={180}
          value={productForm.values.name}
          onChange={e => productForm.edit("name", e.target.value)}
        />
        {productForm.values.kind === "KIT" ? (
          <>
            <Field label={`Preço de venda (${currency ?? "moeda da empresa"})`}
              required inputMode="decimal" value={productForm.values.sale}
              onChange={e => productForm.edit("sale", e.target.value)}
            />
            <fieldset className="grid gap-3">
              <legend className="text-sm font-medium">Composição do kit</legend>
              {kitComponents.map((row, index) => (
                <div key={index} className="grid gap-2 sm:grid-cols-2">
                  <Field label={`SKU do componente ${index + 1}`} required maxLength={64}
                    value={row.sku} onChange={e => productForm.edit("components", JSON.stringify(
                      kitComponents.map((component, position) => position === index
                        ? { ...component, sku: e.target.value } : component)
                    ))}
                  />
                  <Field label={`Quantidade do componente ${index + 1}`} required inputMode="numeric"
                    value={row.quantity} onChange={e => productForm.edit("components", JSON.stringify(
                      kitComponents.map((component, position) => position === index
                        ? { ...component, quantity: e.target.value } : component)
                    ))}
                  />
                  {kitComponents.length > 1 && (
                    <Button type="button" variant="outline" className="justify-self-start"
                      onClick={() => productForm.edit("components", JSON.stringify(
                        kitComponents.filter((_, position) => position !== index)
                      ))}
                    >
                      Remover componente {index + 1}
                    </Button>
                  )}
                </div>
              ))}
              <Button type="button" variant="outline" className="justify-self-start" disabled={kitComponents.length >= 30}
                onClick={() => productForm.edit("components", JSON.stringify([...kitComponents, { sku: "", quantity: "1" }]))}
              >
                Adicionar componente
              </Button>
            </fieldset>
          </>
        ) : productForm.values.kind === "PARENT" ? (
          <p className={muted}>Cada variação terá seu próprio SKU e saldo.</p>
        ) : (
          <>
            {productForm.values.kind === "VARIANT" && (
              <Field
                label="Variação, como modelo, cor ou voltagem"
                required
                maxLength={100}
                value={productForm.values.variant}
                onChange={e => productForm.edit("variant", e.target.value)}
              />
            )}
            {materialForm && (
              <AppSelect
                ariaLabel="Unidade de medida"
                value={productForm.values.rawMaterialUnit}
                onValueChange={value => productForm.edit("rawMaterialUnit", value)}
                options={[
                  { value: "KG", label: "Quilograma (kg)" },
                  { value: "L", label: "Litro (L)" },
                  { value: "M", label: "Metro (m)" },
                ]}
              />
            )}
            <Field
              label={materialForm ? `Estoque mínimo (${formUnit})` : "Estoque mínimo (unidades inteiras)"}
              required
              inputMode={materialForm ? "decimal" : "numeric"}
              value={productForm.values.min}
              onChange={e => productForm.edit("min", e.target.value)}
            />
            <Field
              label={`${materialForm ? `Custo por ${formUnit}` : "Custo unitário"} (${currency ?? "moeda da empresa"})`}
              required
              inputMode="decimal"
              value={productForm.values.cost}
              onChange={e => productForm.edit("cost", e.target.value)}
            />
            {!materialForm && (
            <Field
              label={`Preço de venda (${currency ?? "moeda da empresa"})`}
              required
              inputMode="decimal"
              value={productForm.values.sale}
              onChange={e => productForm.edit("sale", e.target.value)}
            />
            )}
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              Categoria (opcional)
              <AppSelect
                ariaLabel="Categoria do novo produto"
                value={productForm.values.category}
                onValueChange={v => productForm.edit("category", v)}
                options={[{ value: "none", label: "Sem categoria" }, ...(categories.data ?? []).filter(c => c.active).map(c => ({ value: c.id, label: c.path ?? c.name }))]}
              />
            </label>
            <label className="grid min-w-0 gap-2 text-sm font-medium">
              Marca (opcional)
              <AppSelect
                ariaLabel="Marca do novo produto"
                value={productForm.values.brand}
                onValueChange={v => productForm.edit("brand", v)}
                options={[{ value: "none", label: "Sem marca" }, ...(brands.data ?? []).filter(b => b.active).map(b => ({ value: b.id, label: b.name }))]}
              />
            </label>
            <p className={muted}>
              O produto inicia sem saldo. Use Entrada para registrar a quantidade
              recebida.
            </p>
          </>
        )}
        <AdvancedProductFields>
          <ProductImageField value={productForm.values.imageUrl} onChange={value => productForm.edit("imageUrl", value)} />
          {productForm.values.kind !== "PARENT" && productForm.values.kind !== "KIT" ? (
            <>
              <Field
                label="Código de barras (opcional)"
                maxLength={64}
                value={productForm.values.barcode}
                onChange={e => productForm.edit("barcode", e.target.value)}
              />
              {!materialForm ? (
                <fieldset className="grid min-w-0 gap-3">
                  <legend className="text-sm font-medium">Embalagem para envio (opcional)</legend>
                  <Field label="Peso (kg)" inputMode="decimal" placeholder="Ex.: 1,250" value={productForm.values.weight} onChange={e => productForm.edit("weight", e.target.value)} />
                  <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                    <Field label="Comprimento (cm)" inputMode="decimal" value={productForm.values.length} onChange={e => productForm.edit("length", e.target.value)} />
                    <Field label="Largura (cm)" inputMode="decimal" value={productForm.values.width} onChange={e => productForm.edit("width", e.target.value)} />
                    <Field label="Altura (cm)" inputMode="decimal" value={productForm.values.height} onChange={e => productForm.edit("height", e.target.value)} />
                  </div>
                </fieldset>
              ) : null}
              <ContentSection
                values={{ shortDescription: productForm.values.shortDescription, description: productForm.values.description, additionalInfo: productForm.values.additionalInfo, seoTitle: productForm.values.seoTitle, seoDescription: productForm.values.seoDescription }}
                onChange={(key, value) => productForm.edit(key, value)}
              />
              <TechnicalSheetSection json={productForm.values.sheet} onChange={json => productForm.edit("sheet", json)} />
            </>
          ) : null}
        </AdvancedProductFields>
      </Editor>
      <Editor form={kitWithdrawalForm} title="Saída do kit" submitLabel="Confirmar saída">
        <Field label="Quantidade de kits" inputMode="numeric" required
          value={kitWithdrawalForm.values.quantity} onChange={e => kitWithdrawalForm.edit("quantity", e.target.value)}
        />
        <Field label="Motivo da saída" required minLength={3} maxLength={500}
          value={kitWithdrawalForm.values.reason} onChange={e => kitWithdrawalForm.edit("reason", e.target.value)}
        />
        <p className={muted}>A saída baixa os componentes conforme a composição.</p>
      </Editor>
      <Editor
        form={moveForm}
        title="Movimentar estoque"
        submitLabel="Confirmar movimentação"
      >
        <label className="grid gap-2 text-sm">
          Produto
          <AppSelect
            ariaLabel="Produto da movimentação"
            value={moveForm.values.product}
            onValueChange={v => moveForm.edit("product", v)}
            options={movementOptions.map(p => ({
              value: p.id,
              label: `${p.sku} · ${p.name}`,
            }))}
          />
        </label>
        <label className="grid gap-2 text-sm">
          Tipo
          <AppSelect
            ariaLabel="Tipo de movimentação"
            value={moveForm.values.direction}
            onValueChange={v => moveForm.edit("direction", v)}
            options={[
              { value: "IN", label: "Entrada" },
              { value: "OUT", label: "Saída" },
            ]}
          />
        </label>
        <Field
          label={movementUnit ? `Quantidade (${materialUnitLabels[movementUnit]})` : "Quantidade (unidades inteiras)"}
          required
          inputMode={movementUnit ? "decimal" : "numeric"}
          value={moveForm.values.quantity}
          onChange={e => moveForm.edit("quantity", e.target.value)}
        />
        <Field
          label="Motivo"
          required
          minLength={3}
          maxLength={500}
          value={moveForm.values.reason}
          onChange={e => moveForm.edit("reason", e.target.value)}
        />
        {movementPreview ? (
          <p role="status" className={cn("rounded-xl border border-[var(--border-subtle)] p-3 text-sm", movementPreview.exceeds && "border-[var(--danger)] text-[var(--danger)]")}>
            Saldo físico agora: <strong>{showStock(movementProduct!.onHand)}</strong> ({showStock(movementPreview.available)} sem reserva).{" "}
            {movementPreview.exceeds ? "A saída passa do saldo sem reserva e deve ser recusada." : movementPreview.after !== null ? <>Depois: <strong>{showStock(movementPreview.after)}</strong>.</> : null}
          </p>
        ) : null}
        {moveForm.open ? <OrderPicker value={moveForm.values.order} onChange={id => moveForm.edit("order", id)} /> : null}
        <p className={muted}>
          Saídas só podem usar o saldo disponível após as reservas. A movimentação não gera
          cobrança nem despesa automaticamente.
        </p>
      </Editor>
    </Workspace>
  );
}

const signalStyle = {
  danger: { icon: TriangleAlert, color: "var(--danger)" },
  warning: { icon: Clock, color: "var(--warning)" },
  success: { icon: CheckCircle2, color: "var(--success)" },
} as const;

function HealthSignals({ signals }: { signals: HealthSignal[] }) {
  if (!signals.length) return null;
  return (
    <ul aria-label="O que os números mostram" className="space-y-2">
      {signals.map(signal => {
        const { icon: Icon, color } = signalStyle[signal.tone];
        return (
          <li key={signal.key} className="flex min-w-0 items-start gap-3 rounded-xl border p-3" style={{ borderColor: `color-mix(in srgb, ${color} 45%, var(--border-subtle))` }}>
            <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" style={{ color }} />
            <span className="min-w-0"><strong className="block text-sm">{signal.title}</strong><span className={`${muted} break-words`}>{signal.detail}</span></span>
          </li>
        );
      })}
    </ul>
  );
}

function PreviousMonth({ month, running, loading, failed, row, empty, currency }: {
  month: string; running: boolean; loading: boolean; failed: boolean; empty: boolean; currency: string;
  row?: { receivedCents: number | null; expensesCents: number | null; recordedResultCents: number | null };
}) {
  if (!month || loading) return null;
  if (failed) return <p className={muted}>Não foi possível consultar o mês anterior para comparar.</p>;
  if (!row) return empty ? <p className={muted}>Sem registros em {monthLabel(month)} para comparar.</p> : null;
  return (
    <p className={`${muted} break-words`}>
      Em {monthLabel(month)}: {money(row.receivedCents, currency)} recebidos, {money(row.expensesCents, currency)} em despesas e resultado de {money(row.recordedResultCents, currency)}.
      {running ? " O mês atual ainda está em andamento." : ""}
    </p>
  );
}

export function FinancialHealthPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { currency, timezone } = useOrganizationLocale();
  const [month, setMonth] = useState(""),
    [notice, setNotice] = useState("");
  const report = trpc.commerce.health.useQuery(
    { month: month || undefined },
    transientReadOptions
  );
  const shownMonth = month || report.data?.month || "";
  const currentMonth = organizationToday(timezone).slice(0, 7);
  const previousMonth = shownMonth ? shiftMonth(shownMonth, -1) : "";
  // Comparação com o mês anterior: mesma consulta oficial, sem projetar o mês que ainda não terminou.
  const previous = trpc.commerce.health.useQuery(
    { month: previousMonth },
    { ...transientReadOptions, enabled: premiumSkin && Boolean(previousMonth) }
  );
  const expense = trpc.commerce.recordExpense.useMutation();
  const classify = trpc.commerce.classifyExpenseCurrency.useMutation();
  const currencyForm = useCommerceForm(
    { id: "", currency: "" },
    v => {
      if (!/^[A-Z]{3}$/.test(v.currency.trim().toUpperCase()))
        throw new Error("Informe o código da moeda original, como BRL.");
      return { id: v.id, currency: v.currency.trim().toUpperCase() };
    },
    payload => classify.mutateAsync(payload),
    () => {
      setNotice("Moeda da despesa definida.");
      void report.refetch();
    }
  );
  const form = useCommerceForm(
    { title: "", amount: "", date: "" },
    v => {
      const date = parseLocalDateTimeInput(
        `${v.date}T12:00`,
        undefined,
        timezone
      );
      if (!date) throw new Error("Informe uma data válida no fuso da empresa.");
      return {
        expectedCurrency: requiredCurrency(currency),
        title: text(v.title, 2, "Descrição da despesa"),
        amountCents: amount(v.amount),
        occurredAt: date.toISOString(),
      };
    },
    (payload, entryKey) => expense.mutateAsync({ ...payload, entryKey }),
    () => {
      setNotice("Despesa registrada.");
      void report.refetch();
    }
  );
  useCreateFromRoute("financial-health:read", requested => { if (requested) form.start({ title: "", amount: "", date: organizationToday(timezone) }); });
  return (
    <Workspace
      title="Saúde financeira"
      financePremium={premiumSkin}
      hideCommerceNav
      description="Recebimentos, despesas registradas e valores em aberto, separados por moeda."
      action={
        <Button className="min-h-11" onClick={() => form.start({ title: "", amount: "", date: organizationToday(timezone) })}>
          <Plus className="mr-2 h-4 w-4" />
          Registrar despesa
        </Button>
      }
    >
      <section
        className={`${panel} grid items-end gap-3 sm:grid-cols-[minmax(0,14rem)_1fr]`}
      >
        {premiumSkin ? <MonthNavigator label="Mês de análise" month={shownMonth} currentMonth={currentMonth} onChange={setMonth} /> : <Field
          label="Mês de análise"
          type="month"
          min="2000-01"
          max="9999-12"
          value={month || report.data?.month || ""}
          onChange={e => setMonth(e.target.value)}
        />}
        <div className="min-w-0 space-y-2">
          <p className={`${muted} sm:pb-1`}>
            O período usa o fuso da empresa. Valores em aberto mostram a carteira
            atual, independentemente do mês selecionado.
          </p>
          {premiumSkin ? <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={report.isFetching} onClick={() => void report.refetch()}>{report.isFetching ? "Atualizando…" : "Atualizar análise"}</Button>
            {month ? <Button type="button" variant="ghost" onClick={() => setMonth("")}>Voltar ao mês atual</Button> : null}
          </div> : null}
        </div>
      </section>
      {notice ? (
        <p role="status" className={muted}>
          {notice}
        </p>
      ) : null}
      <ReadState query={report}>
        {report.data?.unclassifiedExpenseCount ? (
          <p role="alert" className={panel}>
            {report.data.unclassifiedExpenseCount} despesas antigas não possuem
            moeda registrada. O resultado permanece indisponível para evitar
            misturar valores.
          </p>
        ) : null}
        <div className="grid gap-4">
          {report.data?.currencies.map(r => (
            <section key={r.currency} className={`${panel} space-y-4`}>
              <h2 className={cn("text-lg font-semibold", premiumSkin && "md:text-xl")}>Resumo · {r.currency}</h2>
              {premiumSkin ? <HealthSignals signals={healthSignals(r)} /> : null}
              {[
                {
                  title: "Movimentação do mês",
                  metrics: [
                    { label: "Recebido", value: r.receivedCents },
                    { label: "Reembolsado", value: r.refundedCents },
                    { label: "Despesas registradas", value: r.expensesCents },
                    { label: "Resultado dos registros", value: r.recordedResultCents },
                  ],
                },
                {
                  title: "Carteira atual",
                  metrics: [
                    { label: "A receber", value: r.openCents },
                    { label: "Em atraso", value: r.overdueCents },
                  ],
                },
              ].map(group => (
                <div key={group.title} className="space-y-2">
                  <h3 className="text-sm font-semibold">{group.title}</h3>
                  {premiumSkin ? <p className={muted}>{group.title === "Carteira atual" ? "Saldo em aberto na consulta, independente do mês." : `Registros de ${report.data?.month ? monthLabel(report.data.month) : "mês consultado"}.`}</p> : null}
                  {premiumSkin && group.title === "Movimentação do mês" && <FinanceComparison currency={r.currency} items={[{label: "Recebido", cents: r.receivedCents, tone: "success"}, {label: "Reembolsado", cents: r.refundedCents, tone: "danger"}, {label: "Despesas registradas", cents: r.expensesCents, tone: "accent"}]} />}
                  <dl className={cn("grid gap-2 min-[420px]:grid-cols-2", premiumSkin ? "md:gap-3" : "xl:grid-cols-4")}>
                    {(premiumSkin && group.title === "Movimentação do mês" ? group.metrics.filter(metric => metric.label === "Resultado dos registros") : group.metrics).map(({ label, value }) => (
                      <div
                        key={label}
                        className={cn("min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3", premiumSkin && "md:bg-[var(--surface-elevated)] md:p-4")}
                      >
                        <dt className={muted}>{label}</dt>
                        <dd className={cn("mt-1 break-words text-lg font-semibold tabular-nums", premiumSkin && "md:text-2xl [overflow-wrap:anywhere]")}>
                          {money(value, r.currency)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {premiumSkin && group.title === "Movimentação do mês" ? (
                    <PreviousMonth month={previousMonth} running={shownMonth === currentMonth} loading={previous.isLoading} failed={previous.isError} row={previous.data?.currencies.find(item => item.currency === r.currency)} empty={Boolean(previous.data)} currency={r.currency} />
                  ) : null}
                </div>
              ))}
            </section>
          ))}
        </div>
        {report.data?.officialResult ? (
          <section aria-labelledby="health-official" className={`${panel} space-y-2`}>
            <h2 id="health-official" className="text-lg font-semibold">
              Resultado oficial do mês · {report.data.officialResult.currency}
            </h2>
            <p className={muted}>
              Mesmo número do Financeiro (resultado depois de taxas):{" "}
              <strong className={cn("tabular-nums", premiumSkin && "break-words md:block md:py-2 md:text-2xl md:text-[var(--text-primary)]")}>
                {money(report.data.officialResult.netMonthlyResultAfterFees, report.data.officialResult.currency)}
              </strong>
              . Esta tela é uma visão operacional dos registros.
            </p>
            {report.data.differences?.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {report.data.differences.map(d => (
                  <li key={d.field} className="min-w-0 break-words">
                    {d.cause} (aqui: {d.healthCents === null ? "indisponível" : money(d.healthCents, report.data!.officialResult!.currency)}; oficial:{" "}
                    {money(d.officialCents, report.data!.officialResult!.currency)})
                  </li>
                ))}
              </ul>
            ) : (
              <p className={muted}>Os números desta tela conferem com o resultado financeiro.</p>
            )}
          </section>
        ) : null}
        <Link
          href="/finances"
          className="inline-flex min-h-11 items-center text-sm underline"
        >
          Conferir cobranças e pagamentos
        </Link>
        <section className={`${panel} mt-4 space-y-3`}>
          <h2 className="font-semibold">Despesas consideradas no período</h2>
          {report.data?.recentExpenses.length === 0 ? (
            <p className={muted}>Nenhuma despesa registrada neste período.</p>
          ) : (
            <ol className="divide-y divide-[var(--border-subtle)]">
              {report.data?.recentExpenses.map(e => (
                <li key={e.id} className="space-y-2 py-3">
                  <strong>{e.title}</strong>
                  <p className={muted}>
                    {e.currency
                      ? money(e.amountCents, e.currency)
                      : "Valor com moeda ainda não definida"}{" "}
                    ·{" "}
                    {e.recurrence === "MONTHLY"
                      ? "Recorrente mensal"
                      : formatOrganizationDate(
                          e.occurredAt,
                          timezone,
                          "Data indisponível",
                          { dateStyle: "short" }
                        )}
                  </p>
                  {!e.currency ? (
                    <Button
                      variant="outline"
                      onClick={() =>
                        currencyForm.start({ id: e.id, currency: "" })
                      }
                    >
                      Definir moeda original
                    </Button>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          <p className={muted}>
            Até 50 despesas, priorizando as que precisam definir a moeda.
            Despesas recorrentes ativas são consideradas uma vez no mês.
          </p>
        </section>
        <p className={`${muted} mt-3`}>
          Resultado dos registros = recebimentos menos reembolsos e despesas do
          período. Não é saldo bancário, lucro contábil nem previsão de caixa;
          não inclui compromissos ainda não registrados. Não há conversão entre
          moedas.
        </p>
      </ReadState>
      <Editor
        form={currencyForm}
        title="Definir moeda da despesa"
        submitLabel="Confirmar moeda"
      >
        <Field
          label="Moeda original (código de 3 letras)"
          required
          minLength={3}
          maxLength={3}
          placeholder="BRL"
          value={currencyForm.values.currency}
          onChange={e =>
            currencyForm.edit("currency", e.target.value.toUpperCase())
          }
        />
        <p className={muted}>
          Consulte o comprovante e informe a moeda original. O valor numérico é
          preservado, sem conversão.
        </p>
      </Editor>
      <Editor
        form={form}
        title="Registrar despesa"
        submitLabel="Salvar despesa"
      >
        <Field
          label="Descrição da despesa"
          required
          minLength={2}
          maxLength={180}
          value={form.values.title}
          onChange={e => form.edit("title", e.target.value)}
        />
        <Field
          label={`Valor (${currency ?? "moeda da empresa"})`}
          required
          inputMode="decimal"
          value={form.values.amount}
          onChange={e => form.edit("amount", e.target.value)}
        />
        <Field
          label="Data da despesa"
          required
          type="date"
          value={form.values.date}
          onChange={e => form.edit("date", e.target.value)}
        />
        <p className={muted}>
          Registre uma despesa operacional efetiva. Não cria pagamento bancário
          nem baixa uma cobrança.
        </p>
      </Editor>
    </Workspace>
  );
}

const orderStatusLabel: Record<SalesOrderListItem["status"], string> = {
  OPEN: "Aberto · estoque reservado",
  FULFILLED: "Expedido",
  CANCELED: "Cancelado",
};
const orderStatusTone: Record<SalesOrderListItem["status"], string> = {
  OPEN: "border-[var(--accent-primary)] bg-[var(--accent-soft)]",
  FULFILLED:
    "border-[var(--border-subtle)] bg-[var(--surface-base,transparent)]",
  CANCELED: "border-[var(--border-subtle)] text-[var(--text-muted)]",
};
const chargeStatusLabel = {
  PENDING: "pendente",
  PAID: "paga",
  OVERDUE: "vencida",
  CANCELED: "cancelada",
} as const;
type OrderLineDraft = { productId: string; quantity: string; price: string };

function SalesOrderDetail({
  id,
  onChanged,
}: {
  id: string;
  onChanged: () => void;
}) {
  const { timezone } = useOrganizationLocale();
  const detail = trpc.commerce.salesOrder.useQuery(
    { id },
    transientReadOptions
  );
  const fulfill = trpc.commerce.fulfillSalesOrder.useMutation();
  const cancel = trpc.commerce.cancelSalesOrder.useMutation();
  const charge = trpc.commerce.chargeSalesOrder.useMutation();
  const giveBack = trpc.commerce.returnSalesOrder.useMutation();
  const returnForm = useCommerceForm(
    { reason: "", quantities: "{}" },
    v => {
      const rows: Record<string, { sellable: string; damaged: string }> = JSON.parse(v.quantities);
      const current = detail.data;
      const lines = (current?.lines ?? []).flatMap(line => {
        const row = rows[line.id] ?? { sellable: "", damaged: "" };
        const sellable = row.sellable.trim() ? integer(row.sellable, 0) : 0;
        const damaged = row.damaged.trim() ? integer(row.damaged, 0) : 0;
        if (sellable + damaged > line.shippedQuantity - line.returnedQuantity)
          throw new Error(`${line.sku}: a devolução excede as unidades enviadas e ainda não devolvidas.`);
        return [
          ...(sellable ? [{ orderLineId: line.id, quantity: sellable, condition: "SELLABLE" as const }] : []),
          ...(damaged ? [{ orderLineId: line.id, quantity: damaged, condition: "DAMAGED" as const }] : []),
        ];
      });
      if (!lines.length) throw new Error("Informe a quantidade devolvida de pelo menos um item.");
      return { reason: text(v.reason, 3, "Motivo"), lines };
    },
    (payload, entryKey) => giveBack.mutateAsync({ id, entryKey, ...payload }),
    () => {
      void detail.refetch();
      onChanged();
    }
  );
  const returnRows: Record<string, { sellable: string; damaged: string }> = JSON.parse(
    returnForm.values.quantities
  );
  const chargeForm = useCommerceForm(
    { due: "" },
    v => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.due)) throw new Error("Informe a data de vencimento.");
      // Noon UTC keeps the civil due date stable across organization timezones.
      return { dueDate: `${v.due}T12:00:00.000Z` };
    },
    (payload, entryKey) => charge.mutateAsync({ id, entryKey, ...payload }),
    () => {
      void detail.refetch();
      onChanged();
    }
  );
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const cancelForm = useCommerceForm(
    { reason: "" },
    v => ({ reason: text(v.reason, 3, "Motivo") }),
    payload => cancel.mutateAsync({ id, ...payload }),
    () => {
      void detail.refetch();
      onChanged();
    }
  );
  const order = detail.data;
  const busy = fulfill.isPending || cancel.isPending || charge.isPending || giveBack.isPending;
  const runFulfill = async () => {
    setError("");
    try {
      await fulfill.mutateAsync({ id });
      setConfirming(false);
      void detail.refetch();
      onChanged();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Não foi possível confirmar a expedição."
      );
    }
  };
  const premiumSkin = isPremiumSkinEnabled();
  const journey = premiumSkin && order ? salesJourney(order) : null;
  const next = premiumSkin && order ? salesNextStep(order) : null;
  const activeCharge = order?.charges.find(c => c.status !== "CANCELED");
  const financeLink = activeCharge ? `/finances?chargeId=${encodeURIComponent(activeCharge.id)}` : "/finances";
  const openActions = order ? (
    <>
          {order.status === "OPEN" ? (
            confirming ? (
              <div
                role="group"
                aria-label="Confirmar expedição"
                className="flex flex-wrap items-center gap-2"
              >
                <p className="w-full text-sm">
                  A expedição baixa o estoque reservado e não pode ser desfeita
                  por cancelamento.
                </p>
                <Button disabled={busy} onClick={() => void runFulfill()}>
                  {fulfill.isPending ? "Confirmando…" : "Confirmar expedição"}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  Voltar
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => setConfirming(true)}>
                  {order.shipments.length ? "Enviar o restante" : "Expedir pedido"}
                </Button>
                <Link href={`/picking?order=${order.id}`} className="inline-flex min-h-11 items-center px-2 text-sm underline">
                  Separar parcialmente
                </Link>
                {order.lines.some(line => line.shippedQuantity > 0) ? (
                  <p className={`${muted} w-full`}>
                    Já houve envio: o pedido não pode ser cancelado. Use devolução para o que foi enviado.
                  </p>
                ) : (
                  <>
                    {/* ECOM-07: editable while open, before any shipment and without an active charge. */}
                    {!order.charges.some(c => c.status !== "CANCELED") ? (
                      <SalesOrderEditButton order={order} onSaved={() => { void detail.refetch(); onChanged(); }} />
                    ) : null}
                    <Button variant="outline" disabled={busy} onClick={() => cancelForm.start()}>
                      Cancelar pedido
                    </Button>
                  </>
                )}
              </div>
            )
          ) : null}
    </>
  ) : null;
  return (
    <ReadState query={detail}>
      {order ? (
        <div className={premiumSkin ? "space-y-4" : "mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3"}>
          {premiumSkin ? (
            <div className="min-w-0 space-y-4">
              <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="break-words text-xl font-bold leading-tight">{order.customer?.name ?? "Venda sem cliente identificado"}</h2>
                  <p className={muted}>{formatOrganizationDate(order.createdAt, timezone, "Data indisponível", { dateStyle: "short", timeStyle: "short" })}{order.channel === "POS" ? " · PDV" : ""}</p>
                </div>
                <strong className="text-2xl font-bold tabular-nums">{money(order.totalCents, order.currency)}</strong>
              </div>
              {journey ? <SalesJourney steps={journey} /> : <p className="font-semibold text-[var(--danger)]">Pedido cancelado</p>}
              {next ? (
                <div data-next-step={next.kind} role="note" className={cn("flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm", next.kind === "overdue" ? "border-[var(--danger)]" : next.kind === "done" ? "border-[var(--border-subtle)]" : "border-[var(--accent-primary)] bg-[var(--accent-soft)]")}>
                  <span className="min-w-0"><strong className="block">Próxima ação: {next.label.toLocaleLowerCase("pt-BR")}</strong><span className="text-[var(--text-secondary)]">{next.detail}</span></span>
                  {next.kind === "pick" || next.kind === "ship-rest" ? <Button asChild className="nexo-brand-action min-h-11"><Link href={`/picking?order=${order.id}`}>Abrir na separação</Link></Button>
                    : next.kind === "await-payment" || next.kind === "overdue" ? <Button asChild variant="outline" className="min-h-11"><Link href={financeLink}>Abrir o Financeiro</Link></Button>
                    : next.kind === "charge" ? <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => chargeForm.start()}>Gerar cobrança</Button> : null}
                </div>
              ) : null}
              {openActions}
            </div>
          ) : null}
          <ul className="space-y-2" aria-label="Itens do pedido">
            {order.lines.map(line => (
              <li
                key={line.id}
                className="flex min-w-0 flex-wrap justify-between gap-2 text-sm"
              >
                <span className="min-w-0 break-words">
                  {line.quantity} × {line.name}{" "}
                  <span className="text-[var(--text-muted)]">({line.sku})</span>
                  {order.status !== "CANCELED" ? (
                    <span className="block text-[var(--text-muted)]">
                      {line.shippedQuantity} de {line.quantity} enviada(s)
                      {line.returnedQuantity ? ` · ${line.returnedQuantity} devolvida(s)` : ""}
                    </span>
                  ) : null}
                </span>
                <span>{money(line.totalCents, order.currency)}</span>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-2 gap-1 text-sm">
            <dt className="text-[var(--text-muted)]">Itens</dt>
            <dd className="text-right">
              {money(order.subtotalCents, order.currency)}
            </dd>
            <dt className="text-[var(--text-muted)]">Desconto</dt>
            <dd className="text-right">
              − {money(order.discountCents, order.currency)}
            </dd>
            <dt className="text-[var(--text-muted)]">Frete</dt>
            <dd className="text-right">
              {money(order.shippingCents, order.currency)}
            </dd>
            <dt className="font-semibold">Total</dt>
            <dd className="text-right font-semibold">
              {money(order.totalCents, order.currency)}
            </dd>
          </dl>
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2">
              Reservas de estoque ({order.reservations.length})
            </summary>
            <ul className="space-y-1">
              {order.reservations.map(r => (
                <li key={r.id} className={muted}>
                  {r.product.sku}: {r.quantity} un. ·{" "}
                  {r.consumedAt
                    ? "baixada"
                    : r.releasedAt
                      ? "liberada"
                      : "reservada"}
                </li>
              ))}
            </ul>
          </details>
          {order.notes ? (
            <p className="whitespace-pre-wrap break-words text-sm">
              {order.notes}
            </p>
          ) : null}
          {order.status === "CANCELED" ? (
            <p className={muted}>
              Cancelado em{" "}
              {formatOrganizationDate(
                order.canceledAt,
                timezone,
                "data indisponível",
                { dateStyle: "short", timeStyle: "short" }
              )}
              {order.cancelReason ? ` · ${order.cancelReason}` : ""}
            </p>
          ) : null}
          {order.status === "FULFILLED" ? (
            <p className={muted}>
              Expedido em{" "}
              {formatOrganizationDate(
                order.fulfilledAt,
                timezone,
                "data indisponível",
                { dateStyle: "short", timeStyle: "short" }
              )}
              .
            </p>
          ) : null}
          {order.returns.length ? (
            <section aria-label="Devoluções do pedido" className="space-y-1 text-sm">
              <h3 className="font-medium">Devoluções</h3>
              <ul className="space-y-1">
                {order.returns.map(r => (
                  <li key={r.id} className={muted}>
                    {formatOrganizationDate(r.createdAt, timezone, "data indisponível", { dateStyle: "short" })}
                    {" · "}
                    {r.lines.reduce((sum, l) => sum + l.quantity, 0)} un. ({r.lines
                      .filter(l => l.condition === "SELLABLE")
                      .reduce((sum, l) => sum + l.quantity, 0)} de volta ao estoque) · crédito sugerido{" "}
                    {money(r.creditCents, r.currency)} · {r.reason}
                  </li>
                ))}
              </ul>
              <p className={muted}>
                O reembolso, quando houver, é feito no Financeiro. Nenhum valor foi movimentado automaticamente.
              </p>
            </section>
          ) : null}
          {order.status !== "CANCELED" &&
          order.lines.some(line => line.returnedQuantity < line.shippedQuantity) ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => returnForm.start({ reason: "", quantities: "{}" })}
            >
              Registrar devolução
            </Button>
          ) : null}
          <Editor form={returnForm} title="Registrar devolução" submitLabel="Registrar devolução">
            <p className={muted}>
              Itens vendáveis voltam ao estoque (kits devolvem seus componentes). Itens avariados ficam
              registrados sem entrada no estoque.
            </p>
            {order.lines
              .filter(line => line.returnedQuantity < line.shippedQuantity)
              .map(line => {
                const row = returnRows[line.id] ?? { sellable: "", damaged: "" };
                const set = (patch: Partial<typeof row>) =>
                  returnForm.edit(
                    "quantities",
                    JSON.stringify({ ...returnRows, [line.id]: { ...row, ...patch } })
                  );
                return (
                  <fieldset key={line.id} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-2">
                    <legend className="px-1 text-sm font-medium">
                      {line.sku} · até {line.shippedQuantity - line.returnedQuantity} un.
                    </legend>
                    <Field
                      label="Vendável"
                      inputMode="numeric"
                      value={row.sellable}
                      onChange={e => set({ sellable: e.target.value })}
                    />
                    <Field
                      label="Avariado"
                      inputMode="numeric"
                      value={row.damaged}
                      onChange={e => set({ damaged: e.target.value })}
                    />
                  </fieldset>
                );
              })}
            <Field
              label="Motivo da devolução"
              required
              minLength={3}
              maxLength={500}
              value={returnForm.values.reason}
              onChange={e => returnForm.edit("reason", e.target.value)}
            />
          </Editor>
          {order.shipments.length ? (
            <section aria-label="Envios do pedido" className="space-y-1 text-sm">
              <h3 className="font-medium">Envios</h3>
              <ul className="space-y-1">
                {order.shipments.map(sh => (
                  <li key={sh.id} className={muted}>
                    {formatOrganizationDate(sh.shippedAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}
                    {" · "}
                    {sh.lines.reduce((n, l) => n + l.quantity, 0)} un.
                    {sh.carrier ? ` · ${sh.carrier}` : ""}
                    {sh.trackingCode ? ` · rastreio ${sh.trackingCode}` : ""}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section aria-label="Cobrança do pedido" className="space-y-2 text-sm">
            {order.charges.length ? (
              <ul className="space-y-1">
                {order.charges.map(c => (
                  <li key={c.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      Cobrança {chargeStatusLabel[c.status]} · vence{" "}
                      {formatOrganizationDate(c.dueDate, timezone, "data indisponível", { dateStyle: "short" })}
                    </span>
                    <span>{money(c.amountCents, c.currency)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={muted}>Nenhuma cobrança gerada para este pedido.</p>
            )}
            {order.charges.some(c => c.status !== "CANCELED") ? (
              <Link href={financeLink} className="inline-flex min-h-11 items-center underline">
                Acompanhar no Financeiro
              </Link>
            ) : order.channel === "POS" ? (
              <p className={muted}>Venda do PDV: recebida no caixa. Não gera cobrança no Financeiro.</p>
            ) : order.status !== "CANCELED" ? (
              order.customer ? (
                <Button variant="outline" disabled={busy} onClick={() => chargeForm.start()}>
                  Gerar cobrança
                </Button>
              ) : (
                <p className={muted}>Para cobrar, o pedido precisa de um cliente identificado.</p>
              )
            ) : null}
          </section>
          <Editor form={chargeForm} title="Gerar cobrança do pedido" submitLabel="Gerar cobrança">
            <p className={muted}>
              Valor do pedido: {money(order.totalCents, order.currency)}. A cobrança é registrada no Financeiro;
              nenhum pagamento é processado automaticamente.
            </p>
            <Field
              label="Vencimento"
              type="date"
              required
              value={chargeForm.values.due}
              onChange={e => chargeForm.edit("due", e.target.value)}
            />
          </Editor>
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          {premiumSkin ? null : openActions}
          <Editor
            form={cancelForm}
            title="Cancelar pedido"
            submitLabel="Cancelar e liberar estoque"
          >
            <p className={muted}>
              As reservas deste pedido serão liberadas uma única vez.
            </p>
            <Field
              label="Motivo do cancelamento"
              required
              minLength={3}
              maxLength={500}
              value={cancelForm.values.reason}
              onChange={e => cancelForm.edit("reason", e.target.value)}
            />
          </Editor>
        </div>
      ) : null}
    </ReadState>
  );
}

/**
 * The month has shipped sales when any row exists, classified or not: sales without customer/category and
 * old sales without a recorded category (ECOM-15) also count — otherwise the screen would wrongly say "no sales".
 */
export function abcHasSales(data: Pick<AbcReport, "rows" | "unidentified" | "legacyUnclassified">) {
  return data.rows.length > 0 || Boolean(data.unidentified) || Boolean(data.legacyUnclassified);
}

const abcDimensionTitle = { product: "produtos", customer: "clientes", category: "categorias" } as const;

function AbcSection({ active, initialMonth }: { active: boolean; initialMonth: string | null }) {
  const [month, setMonth] = useState(() => (/^\d{4}-(0[1-9]|1[0-2])$/.test(initialMonth ?? "") ? initialMonth! : ""));
  const [metric, setMetric] = useState<"revenue" | "quantity" | "margin">(
    "revenue"
  );
  const [dimension, setDimension] = useState<"product" | "customer" | "category">("product");
  const [legacyPolicy, setLegacyPolicy] = useState<"current" | "separate">("current");
  const [categoryView, setCategoryView] = useState<"analytic" | "tree">("analytic");
  const report = trpc.commerce.salesAbc.useQuery(
    { month: month || undefined, metric, dimension, legacyPolicy, categoryView },
    { ...transientReadOptions, enabled: active }
  );
  const data: AbcReport | undefined = report.data;
  const utils = trpc.useUtils();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportCsv = async () => {
    setExporting(true);
    setExportError("");
    try {
      const file = await utils.commerce.exportSalesAbc.fetch({ month: month || undefined, metric, dimension, legacyPolicy, categoryView });
      const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), { href: url, download: file.filename }).click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Não foi possível exportar a curva ABC. Tente novamente.");
    } finally {
      setExporting(false);
    }
  };
  const format = (value: number) =>
    !data
      ? ""
      : metric === "quantity"
        ? `${new Intl.NumberFormat("pt-BR").format(value)} un.`
        : money(value, data.currency);
  const classTone = {
    A: "bg-[var(--accent-primary)] text-[var(--accent-contrast,#0b0b0b)]",
    B: "bg-[var(--text-primary,currentColor)] text-[var(--surface-elevated)]",
    C: "border border-[var(--border-subtle)]",
  } as const;
  return (
    <section aria-labelledby="abc-title" className={`${panel} space-y-4`}>
      <div className="space-y-1">
        <h2 id="abc-title" className="text-lg font-semibold">
          Curva ABC de {abcDimensionTitle[dimension]}
        </h2>
        <p className={muted}>
          Contribuição acumulada dos pedidos expedidos no mês: A até{" "}
          {data?.thresholds.aPct ?? 80}%, B até {data?.thresholds.bPct ?? 95}%,
          C no restante. O item que cruza a fronteira fica na classe anterior.
          Receita considera os itens sem frete e sem rateio de desconto.
        </p>
      </div>
      <AppFiltersBar>
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Mês (vazio = mês atual)</span>
          <Input
            type="month"
            value={month}
            onChange={e => setMonth(e.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Classificar</span>
          <AppSelect
            ariaLabel="Dimensão da curva ABC"
            value={dimension}
            onValueChange={v => setDimension(v as typeof dimension)}
            options={[
              { value: "product", label: "Produtos" },
              { value: "customer", label: "Clientes" },
              { value: "category", label: "Categorias" },
            ]}
          />
        </label>
        {dimension === "category" ? (
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>Visão</span>
            <AppSelect
              ariaLabel="Visão da curva por categoria"
              value={categoryView}
              onValueChange={v => setCategoryView(v as typeof categoryView)}
              options={[
                { value: "analytic", label: "Analítica (cada categoria)" },
                { value: "tree", label: "Árvore (consolidada)" },
              ]}
            />
          </label>
        ) : null}
        {dimension === "category" ? (
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>Vendas antigas</span>
            <AppSelect
              ariaLabel="Tratamento das vendas sem categoria registrada"
              value={legacyPolicy}
              onValueChange={v => setLegacyPolicy(v as typeof legacyPolicy)}
              options={[
                { value: "current", label: "Pela categoria atual (estimado)" },
                { value: "separate", label: "Em linha separada" },
              ]}
            />
          </label>
        ) : null}
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Métrica</span>
          <AppSelect
            ariaLabel="Métrica da curva ABC"
            value={metric}
            onValueChange={v => setMetric(v as typeof metric)}
            options={[
              { value: "revenue", label: "Faturamento" },
              { value: "quantity", label: "Quantidade" },
              { value: "margin", label: "Margem" },
            ]}
          />
        </label>
      </AppFiltersBar>
      <ReadState query={report}>
        {data && !abcHasSales(data) ? (
          <AppEmptyState
            title="Sem vendas expedidas neste mês"
            description="A curva aparece quando houver pedidos expedidos. Pedidos abertos ou cancelados não entram no cálculo."
          />
        ) : data ? (
          <>
            <Button variant="outline" disabled={exporting} onClick={() => void exportCsv()}>
              {exporting ? "Exportando…" : "Exportar CSV"}
            </Button>
            {exportError ? <p role="alert" className="text-sm text-[var(--danger)]">{exportError}</p> : null}
            <p className={muted}>
              {data.dimension !== "product"
                ? `Classificado ${format(data.total)} (${data.dimension === "category" ? "produtos com categoria" : "clientes identificados"}) · total geral ${format(data.grandTotal ?? data.total)}`
                : `Total ${format(data.total)}`} · {data.month} ({data.timezone})
              {data.excludedOtherCurrencyOrders
                ? ` · ${data.excludedOtherCurrencyOrders} pedido(s) em outra moeda fora do cálculo`
                : ""}
            </p>
            {data.tree ? <AbcCategoryTree data={data} format={format} /> : null}
            <ol className={data.tree ? "hidden" : "space-y-2"}>
              {data.rows.map(row => (
                <li
                  key={row.productId ?? row.customerId ?? row.categoryId ?? row.name}
                  className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[auto_1fr_auto]"
                >
                  <span
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold ${row.abcClass ? classTone[row.abcClass] : "border border-dashed border-[var(--border-subtle)]"}`}
                    aria-label={
                      row.abcClass
                        ? `Classe ${row.abcClass}`
                        : "Sem contribuição positiva"
                    }
                  >
                    {row.abcClass ?? "–"}
                  </span>
                  <span className="min-w-0">
                    <span
                      className="block break-words font-medium sm:truncate"
                      title={row.name}
                    >
                      {row.name}
                    </span>
                    <span className={`${muted} block truncate`}>
                      {data.dimension === "product" ? row.sku : `${row.orders ?? 0} pedido(s)`}
                    </span>
                    {!row.marginComplete ? (
                      <span className="block break-words text-xs font-medium text-[var(--text-primary)]">
                        Margem incompleta: {format(row.unknownCostRevenueCents)} vendidos sem custo conhecido
                      </span>
                    ) : null}
                    {row.estimated ? (
                      <span className={`${muted} block break-words`}>
                        Inclui {format(row.estimated.value)} de vendas antigas estimadas pela categoria atual
                      </span>
                    ) : null}
                  </span>
                  <span className="col-start-2 text-sm sm:col-start-auto sm:text-right">
                    <strong className="block">{format(row.value)}</strong>
                    <span className={muted}>
                      {row.sharePct === null
                        ? "fora do cálculo"
                        : `${row.sharePct}% · acum. ${row.cumulativePct}%`}
                    </span>
                  </span>
                  {row.sharePct !== null ? (
                    <span
                      aria-hidden="true"
                      className="col-span-full h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]"
                    >
                      <span
                        className="block h-full rounded-full bg-[var(--accent-primary)]"
                        style={{
                          width: `${Math.max(1, Math.min(100, row.sharePct))}%`,
                        }}
                      />
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
            {data.unidentified ? (
              <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-xl border border-dashed border-[var(--border-subtle)] p-3 sm:grid-cols-[auto_1fr_auto]">
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] text-sm font-bold"
                  aria-label="Sem classe ABC"
                >
                  –
                </span>
                <span className="min-w-0">
                  <span className="block font-medium">{data.unidentified.name}</span>
                  <span className={`${muted} block`}>{data.unidentified.orders} pedido(s) · entra no total, sem classe</span>
                </span>
                <strong className="col-start-2 text-sm sm:col-start-auto sm:text-right">{format(data.unidentified.value)}</strong>
              </div>
            ) : null}
            {data.margin && !data.margin.complete ? (
              <p role="note" className="rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2 text-sm">
                <strong>Margem incompleta.</strong> {data.margin.unknownCostLines} item(ns) vendido(s) sem custo conhecido
                ({money(data.margin.unknownCostRevenueCents, data.currency)} de faturamento) ficam fora da margem — não
                são tratados como custo zero. Margem conhecida: {money(data.margin.knownCents, data.currency)}.
              </p>
            ) : null}
            {data.legacyUnclassified ? (
              <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-xl border border-dashed border-[var(--border-subtle)] p-3 sm:grid-cols-[auto_1fr_auto]">
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] text-sm font-bold"
                  aria-label="Sem classe ABC"
                >
                  –
                </span>
                <span className="min-w-0">
                  <span className="block font-medium">{data.legacyUnclassified.name}</span>
                  <span className={`${muted} block`}>
                    {data.legacyUnclassified.orders} pedido(s) · vendidos antes do registro da categoria na venda · entra no total, sem classe
                  </span>
                </span>
                <strong className="col-start-2 text-sm sm:col-start-auto sm:text-right">{format(data.legacyUnclassified.value)}</strong>
              </div>
            ) : null}
            {data.legacy ? (
              <p className={muted}>
                {data.legacy.orders} pedido(s) deste mês ({format(data.legacy.value)}) são anteriores ao registro da
                categoria na venda.{" "}
                {data.legacy.policy === "current"
                  ? "Foram atribuídos pela categoria atual do produto e aparecem como estimados."
                  : "Estão na linha de vendas antigas, fora das categorias."}
              </p>
            ) : null}
            {data.reconciliation ? (
              <p className={muted} role="note">
                {data.reconciliation.matches
                  ? data.dimension === "category"
                    ? `Conferido: categorias${data.tree ? " principais (consolidadas)" : ""} + vendas sem categoria${data.legacyUnclassified ? " + vendas antigas" : ""} = total por produtos (${format(data.grandTotal ?? 0)}).${data.reconciliation.hierarchyMatches === false ? " Atenção: a soma dos valores próprios não confere com o consolidado." : ""}`
                    : `Conferido: clientes + vendas sem cliente = total por produtos (${format(data.grandTotal ?? 0)}).`
                  : `Atenção: os totais por ${data.dimension === "category" ? "categoria" : "cliente"} não conferem com os totais por produto.`}{" "}
                {data.reconciliation.policy}
              </p>
            ) : null}
          </>
        ) : null}
      </ReadState>
    </section>
  );
}

export function SalesOrdersPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const [salesView, setSalesView] = useRouteView(["orders", "monitor", "abc"] as const, "orders");
  const routeParams = new URLSearchParams(useSearch());
  const routeOrder = routeParams.get("order");
  const routeStatus = (["OPEN", "FULFILLED", "CANCELED"] as const).find(value => value === routeParams.get("status"));
  const { currency, timezone } = useOrganizationLocale();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<"" | SalesOrderListItem["status"]>(routeStatus ?? "");
  const [expanded, setExpanded] = useState<string | null>(routeOrder);
  // Atalhos de outras telas: ?order= abre o pedido, ?status= filtra a carteira.
  useEffect(() => { if (routeOrder) { setSalesView("orders"); setExpanded(routeOrder); } }, [routeOrder, setSalesView]);
  useEffect(() => { if (routeStatus) { setStatus(routeStatus); setPage(1); } }, [routeStatus]);
  const orderOrigin = useRef<HTMLElement | null>(null);
  const restoreFocus = (event: Event, origin: HTMLElement | null) => {
    event.preventDefault();
    if (origin?.isConnected && origin !== document.body) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("sales-orders-tab")?.focus({ preventScroll: true });
  };
  const [notice, setNotice] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const orders = trpc.commerce.salesOrders.useQuery(
    { page, status: status || undefined },
    transientReadOptions
  );
  const create = trpc.commerce.createSalesOrder.useMutation();
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.commerce.salesOrders.invalidate();
    void utils.commerce.salesAbc.invalidate();
    void utils.commerce.products.invalidate();
    void utils.commerce.pickingQueue.invalidate();
    void utils.commerce.pickingOrder.invalidate();
    void utils.commerce.salesMonitor.invalidate();
  };
  const emptyLine: OrderLineDraft = { productId: "", quantity: "1", price: "" };
  const form = useCommerceForm(
    {
      customer: "",
      discount: "0,00",
      shipping: "0,00",
      notes: "",
      lines: JSON.stringify([emptyLine]),
    },
    v => {
      const rows: OrderLineDraft[] = JSON.parse(v.lines);
      if (rows.some(r => !r.productId))
        throw new Error("Selecione o produto de cada item.");
      if (new Set(rows.map(r => r.productId)).size !== rows.length)
        throw new Error(
          "O mesmo produto aparece em mais de um item. Some as quantidades."
        );
      return {
        expectedCurrency: requiredCurrency(currency),
        customerId: v.customer || undefined,
        discountCents: amount(v.discount, true),
        shippingCents: amount(v.shipping, true),
        notes: v.notes.trim() || undefined,
        lines: rows.map(r => ({
          productId: r.productId,
          quantity: integer(r.quantity, 1),
          unitPriceCents: amount(r.price, true),
        })),
      };
    },
    (payload, entryKey) => create.mutateAsync({ ...payload, entryKey }),
    () => {
      setNotice("Pedido registrado e estoque reservado.");
      setProductSearch("");
      refresh();
    }
  );
  // Produtos e clientes só interessam ao formulário: a carteira abre sem essas consultas.
  const productTerm = useDebouncedValue(productSearch).trim();
  const products = trpc.commerce.products.useQuery({ page: 1, q: productTerm }, { ...transientReadOptions, enabled: form.open });
  const customers = trpc.customers.list.useQuery(undefined, { ...transientReadOptions, enabled: form.open });
  const sellable = (products.data?.items ?? []).filter(
    p => p.active !== false && (p.kind === "SIMPLE" || p.kind === "VARIANT" || p.kind === "KIT")
  );
  const seenProducts = useSeenRecords<Product>(sellable);
  const available = (p: Product) =>
    p.kind === "KIT" ? (p.availableKits ?? 0) : p.onHand - p.reservedQuantity;
  const saleOption = (p: Product) => ({ value: p.id, label: `${p.sku} · ${p.name} (${available(p)} disp.)` });
  const lines: OrderLineDraft[] = JSON.parse(form.values.lines);
  const setLines = (next: OrderLineDraft[]) =>
    form.edit("lines", JSON.stringify(next));
  const people = normalizeArrayPayload<{ id: string; name: string }>(
    customers.data
  );
  const preview = (() => {
    try {
      const sum = lines.reduce(
        (total, l) => total + amount(l.price, true) * integer(l.quantity, 1),
        0
      );
      return (
        sum -
        amount(form.values.discount, true) +
        amount(form.values.shipping, true)
      );
    } catch {
      return null;
    }
  })();
  // Totais da carteira inteira: vêm na própria resposta da lista e não dependem da página nem do filtro.
  const totals = useLastKnown(orders.data?.totals);
  const orderMetrics = [
    { status: "OPEN", label: "A enviar", tone: "orange", icon: <Clock /> },
    { status: "FULFILLED", label: "Enviados", tone: "green", icon: <Truck /> },
    { status: "CANCELED", label: "Cancelados", tone: "red", icon: <XCircle /> },
  ] as const;
  const metricValue = (metric: typeof orderMetrics[number]) => orders.isError ? "Indisponível" : totals ? String(totals[metric.status]) : "—";
  return (
    <Workspace
      salesPremium={premiumSkin}
      title="Pedidos de venda"
      description="Venda de mercadorias com reserva imediata no estoque. A expedição baixa as unidades reservadas; o cancelamento devolve a reserva."
      action={
        <Button className={premiumSkin ? "nexo-brand-action min-h-11 w-full rounded-xl sm:w-auto" : undefined} onClick={() => form.start()}>
          <Plus className="mr-2 h-4 w-4" />
          Novo pedido
        </Button>
      }
    >
      {notice ? (
        <p role="status" className={muted}>
          {notice}
        </p>
      ) : null}
      {premiumSkin ? (
        <nav aria-label="Visualizações de vendas" className="grid min-w-0 grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] p-1">
          {([["orders", "Pedidos"], ["monitor", "Monitor de vendas"], ["abc", "Curva ABC"]] as const).map(([view, label]) => (
            <button key={view} id={`sales-${view}-tab`} type="button" className={cn("min-h-11 min-w-0 rounded-lg px-1 text-xs font-semibold sm:text-sm focus-visible:outline-2 focus-visible:outline-[var(--ring)]", salesView === view ? "nexo-brand-action" : "text-[var(--text-secondary)]")} aria-pressed={salesView === view} onClick={() => setSalesView(view)}>{label}</button>
          ))}
        </nav>
      ) : null}
      <div className={cn("min-w-0", premiumSkin && salesView !== "monitor" && "hidden")}>
        <SalesMonitorSection active={!premiumSkin || salesView === "monitor"} />
      </div>
      <section aria-label="Carteira de pedidos" className={cn("min-w-0 space-y-4", premiumSkin && salesView !== "orders" && "hidden")}>
      {premiumSkin ? (
        <section aria-label="Indicadores de pedidos" className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
          {orderMetrics.map(metric => <MetricCard key={metric.status} label={metric.label} value={metricValue(metric)} note={status === metric.status ? "Filtro ativo" : "Carteira inteira"} tone={metric.tone} icon={metric.icon} onOpen={() => { setStatus(status === metric.status ? "" : metric.status); setPage(1); }} />)}
        </section>
      ) : null}
      <AppFiltersBar>
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Situação</span>
          <AppSelect
            ariaLabel="Filtrar pedidos por situação"
            value={status || "ALL"}
            onValueChange={v => {
              setStatus(v === "ALL" ? "" : (v as SalesOrderListItem["status"]));
              setPage(1);
            }}
            options={[
              { value: "ALL", label: "Todas" },
              { value: "OPEN", label: "Abertos" },
              { value: "FULFILLED", label: "Expedidos" },
              { value: "CANCELED", label: "Cancelados" },
            ]}
          />
        </label>
        {premiumSkin && status ? <Button type="button" variant="ghost" onClick={() => { setStatus(""); setPage(1); }}>Limpar filtro</Button> : null}
      </AppFiltersBar>
      <ReadState query={orders}>
        {orders.data?.items.length === 0 ? (
          // F2 · Lote 3: com filtro de situação é "sem resultado"; sem filtro é primeira utilização, com a ação de registrar.
          status ? (
            <AppEmptyState
              title="Nenhum pedido nesta situação"
              description="Nenhum pedido de venda corresponde ao filtro escolhido."
              action={<Button type="button" variant="outline" className="min-h-11" onClick={() => { setStatus(""); setPage(1); }}>Limpar filtro</Button>}
            />
          ) : (
            <AppEmptyState
              title="Nenhum pedido de venda"
              description="Registre um pedido para reservar mercadorias do estoque. Ordens de serviço continuam no módulo próprio."
              action={<Button type="button" className="min-h-11" data-empty-cta="sales-order" onClick={() => form.start()}><Plus className="mr-2 h-4 w-4" />Novo pedido</Button>}
            />
          )
        ) : (
          <ul className={cn("grid gap-3 lg:grid-cols-2", premiumSkin && "items-start")}>
            {orders.data?.items.map(order => (
              <li key={order.id} className={`${panel} space-y-2`}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className={cn("font-semibold", premiumSkin ? "break-words" : "truncate")}>
                      {order.customer?.name ?? "Venda sem cliente identificado"}
                    </h2>
                    <p className={muted}>
                      {formatOrganizationDate(
                        order.createdAt,
                        timezone,
                        "Data indisponível",
                        { dateStyle: "short", timeStyle: "short" }
                      )}
                      {" · "}
                      {order.lineCount}{" "}
                      {order.lineCount === 1 ? "item" : "itens"}
                    </p>
                  </div>
                  <span
                    className={`rounded-lg border px-2 py-1 text-xs ${orderStatusTone[order.status]}`}
                  >
                    {orderStatusLabel[order.status]}
                  </span>
                </div>
                <strong className={cn("block text-xl", premiumSkin && "break-words tabular-nums")}>
                  {money(order.totalCents, order.currency)}
                </strong>
                {premiumSkin && order.status === "OPEN" && order.pendingUnits ? (
                  <div data-order-next="ship" className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2 text-sm">
                    <span className="min-w-0"><strong>{order.partiallyShipped ? "Enviar o restante" : "Separar e enviar"}</strong> · {order.pendingUnits} un. reservada(s)</span>
                    <Button asChild size="sm" className="nexo-brand-action min-h-11"><Link href={`/picking?order=${order.id}`}>Separar</Link></Button>
                  </div>
                ) : null}
                {premiumSkin && order.status === "FULFILLED" && order.charge !== undefined ? (
                  // F2 · Lote 7: situação da cobrança vinda da própria lista (a cobrança não cancelada mais recente).
                  <div data-order-charge={order.channel === "POS" ? "pos" : order.charge?.status ?? "none"} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm",
                    order.charge?.status === "OVERDUE" ? "border-[var(--danger)] text-[var(--danger)]" : !order.charge && order.channel !== "POS" ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]")}>
                    <span className="min-w-0">
                      {order.channel === "POS" ? "Recebido no caixa do PDV"
                        : !order.charge ? <><strong>Sem cobrança</strong>{order.customer ? " · gere a cobrança no detalhe" : " · sem cliente identificado"}</>
                        : order.charge.status === "PAID" ? <>Cobrança <strong>paga</strong> · {money(order.charge.amountCents, order.currency)}</>
                        : order.charge.status === "OVERDUE" ? <><strong>Cobrança vencida</strong> em {formatOrganizationDate(order.charge.dueDate, timezone, "data indisponível", { dateStyle: "short" })}</>
                        : <>A receber · vence {formatOrganizationDate(order.charge.dueDate, timezone, "data indisponível", { dateStyle: "short" })}</>}
                    </span>
                    {order.channel !== "POS" && (order.charge?.status === "OVERDUE" || order.charge?.status === "PENDING") ? <Button asChild size="sm" variant="outline" className="min-h-11"><Link href={`/finances?chargeId=${encodeURIComponent(order.charge.id)}`}>Financeiro</Link></Button> : null}
                  </div>
                ) : null}
                <Button
                  variant="outline"
                  aria-expanded={!premiumSkin ? expanded === order.id : undefined}
                  aria-haspopup={premiumSkin ? "dialog" : undefined}
                  onClick={event => {
                    if (premiumSkin) { orderOrigin.current = event.currentTarget; setExpanded(order.id); }
                    else setExpanded(expanded === order.id ? null : order.id);
                  }}
                >
                  {!premiumSkin && expanded === order.id ? "Ocultar detalhes" : "Ver detalhes"}
                </Button>
                {!premiumSkin && expanded === order.id ? (
                  <SalesOrderDetail id={order.id} onChanged={refresh} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <Pager label="Páginas de pedidos" page={page} pages={orders.data?.pages ?? 1} onPage={setPage} />
      </ReadState>
      </section>
      <div className={cn("min-w-0", premiumSkin && salesView !== "abc" && "hidden")}>
        <AbcSection active={!premiumSkin || salesView === "abc"} initialMonth={routeParams.get("month")} />
      </div>
      {premiumSkin && <>
        <DetailModal open={Boolean(expanded)} onOpenChange={next => { if (!next) setExpanded(null); }} onCloseAutoFocus={event => restoreFocus(event, orderOrigin.current)} title="Detalhes do pedido" description="Itens, reservas, expedição, cobrança e devoluções" icon={<ShoppingCart />} size="lg">
          {expanded && <SalesOrderDetail key={expanded} id={expanded} onChanged={refresh} />}
        </DetailModal>
      </>}
      <Editor
        form={form}
        title="Novo pedido de venda"
        submitLabel="Registrar e reservar"
      >
        <ReadState query={customers}>
          <label className="grid gap-2 text-sm">
            Cliente (opcional)
            <AppSelect
              ariaLabel="Cliente do pedido"
              value={form.values.customer || "NONE"}
              onValueChange={v => form.edit("customer", v === "NONE" ? "" : v)}
              options={[
                { value: "NONE", label: "Sem cliente identificado" },
                ...people.map(c => ({ value: c.id, label: c.name })),
              ]}
            />
          </label>
        </ReadState>
        <Field
          label="Buscar produto por nome, SKU ou código"
          type="search"
          maxLength={120}
          value={productSearch}
          onChange={e => setProductSearch(e.target.value)}
        />
        <ProductSearchStatus query={products} found={sellable.length} />
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2 text-sm font-medium">Itens</legend>
          {lines.map((line, index) => {
            const selected = seenProducts.get(line.productId);
            return (
              <div
                key={index}
                className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_6rem_8rem]"
              >
                <label className="grid min-w-0 gap-1 text-xs font-medium">
                  <span>Produto</span>
                  <AppSelect
                    ariaLabel={`Produto do item ${index + 1}`}
                    placeholder="Selecione o produto"
                    value={line.productId}
                    onValueChange={v => {
                      const product = seenProducts.get(v);
                      const next = [...lines];
                      next[index] = {
                        ...line,
                        productId: v,
                        price: product
                          ? (product.saleCents / 100)
                              .toFixed(2)
                              .replace(".", ",")
                          : line.price,
                      };
                      setLines(next);
                    }}
                    options={withChosen(sellable.map(saleOption), [selected && saleOption(selected)])}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs font-medium">
                  <span>Quantidade</span>
                  <Input
                    aria-label={`Quantidade do item ${index + 1}`}
                    inputMode="numeric"
                    value={line.quantity}
                    onChange={e => {
                      const next = [...lines];
                      next[index] = { ...line, quantity: e.target.value };
                      setLines(next);
                    }}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs font-medium">
                  <span>Preço unitário</span>
                  <Input
                    aria-label={`Preço unitário do item ${index + 1}`}
                    inputMode="decimal"
                    value={line.price}
                    onChange={e => {
                      const next = [...lines];
                      next[index] = { ...line, price: e.target.value };
                      setLines(next);
                    }}
                  />
                </label>
                {selected ? (
                  <p className={`${muted} sm:col-span-3`}>
                    Disponível agora: {available(selected)}
                  </p>
                ) : null}
                {lines.length > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="sm:col-span-3 sm:justify-self-start"
                    onClick={() =>
                      setLines(lines.filter((_, i) => i !== index))
                    }
                  >
                    Remover item
                  </Button>
                ) : null}
              </div>
            );
          })}
          {lines.length < 100 ? (
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              onClick={() => setLines([...lines, emptyLine])}
            >
              <Plus className="mr-2 h-4 w-4" />
              Adicionar item
            </Button>
          ) : null}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={`Desconto (${currency ?? "moeda da empresa"})`}
            inputMode="decimal"
            value={form.values.discount}
            onChange={e => form.edit("discount", e.target.value)}
          />
          <Field
            label={`Frete (${currency ?? "moeda da empresa"})`}
            inputMode="decimal"
            value={form.values.shipping}
            onChange={e => form.edit("shipping", e.target.value)}
          />
        </div>
        <label className="grid gap-2 text-sm">
          Observações (opcional)
          <textarea
            className="min-h-20 w-full rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-[var(--field-text)]"
            maxLength={1000}
            value={form.values.notes}
            onChange={e => form.edit("notes", e.target.value)}
          />
        </label>
        <p className="text-sm">
          Total estimado:{" "}
          <strong>
            {preview === null || !currency
              ? "revise os valores"
              : money(preview, currency)}
          </strong>
          <span className={`${muted} block`}>
            O valor final é calculado e confirmado pelo servidor.
          </span>
        </p>
      </Editor>
    </Workspace>
  );
}

import { useState } from "react";
import { Download, Search } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { plural } from "@/components/purchases/purchase-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money } from "@/pages/CommercePages";
import type { StockAging } from "@shared/commerce";
import { FigureFilter } from "./FigureFilter";
import { card } from "./SalesMonth";
import { agingSituations, agingText, percent } from "./indicator-rules";

const ALL = "all";
type Row = StockAging["rows"][number];
export type IdleProduct = Row & { currency: string };
const DEFAULTS = { days: "90", categoryId: ALL, sort: "days" };
const toneOf = (row: Pick<Row, "class">) => agingSituations.find(item => item.key === row.class)!.color;
const place = (row: Row) => [row.sku, row.category].filter(Boolean).join(", ");

/** Produtos com saldo e sem venda no período. Busca, contagens, ordem e páginas são da API. */
export function IdleStock({ active, selectedId, onOpen, onReset }: { active: boolean; selectedId: string | undefined; onOpen: (product: IdleProduct, origin: HTMLElement) => void; onReset: () => void }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(DEFAULTS);
  const [situation, setSituation] = useState<"" | Row["class"]>("");
  const [page, setPage] = useState(1);
  const [file, setFile] = useState<"" | "busy" | "failed">("");
  const utils = trpc.useUtils();
  const input = {
    days: Number(filters.days) as 30 | 60 | 90 | 180, sort: filters.sort as "days" | "value", categoryId: filters.categoryId === ALL ? undefined : filters.categoryId,
    class: situation || ("all" as const), status: "active" as const, q: useDebouncedValue(search).trim() || undefined,
  };
  const report = trpc.commerce.stockAging.useQuery({ ...input, page }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  const categories = trpc.commerce.productCategories.useQuery(undefined, { ...transientReadOptions, enabled: active });
  useExistingPage(page, setPage, report);
  const choose = (change: () => void) => { change(); setPage(1); onReset(); };
  const set = (key: keyof typeof DEFAULTS) => (value: string) => choose(() => setFilters(previous => ({ ...previous, [key]: value })));
  const data = report.data, summary = data?.summary;
  const narrowed = Boolean(search.trim() || situation || filters.categoryId !== ALL || filters.days !== DEFAULTS.days);
  const clear = () => choose(() => { setSearch(""); setSituation(""); setFilters(DEFAULTS); });
  const cost = (cents: number | undefined) => (cents === undefined || !data ? undefined : `${money(cents, data.currency)} ao custo`);
  const figures = {
    STAGNANT: { count: summary?.stagnant, detail: cost(summary?.stagnantCents) },
    NEVER_SOLD: { count: summary?.neverSold, detail: cost(summary?.neverSoldCents) },
    NEW: { count: summary?.new, detail: summary && "ainda no prazo de venda" },
  };
  const download = async () => {
    setFile("busy");
    try {
      const { csv, filename } = await utils.commerce.exportStockAging.fetch(input);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), { href: url, download: filename }).click();
      URL.revokeObjectURL(url);
      setFile("");
    } catch {
      setFile("failed");
    }
  };
  return (
    <section aria-label="Estoque parado" className={cn("@container", card)}>
      <FigureFilter label="Situação do estoque parado" failed={report.isError} value={situation} onChange={key => choose(() => setSituation(situation === key ? "" : key))} className="grid-cols-1 @xl:grid-cols-3"
        figures={agingSituations.map(item => ({ ...item, value: figures[item.key].count?.toLocaleString("pt-BR"), detail: figures[item.key].detail }))} />
      <div role="search" aria-label="Buscar e filtrar o estoque parado" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-full @xl:grow-[4] @xl:basis-32">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar por nome ou SKU" placeholder="Nome ou SKU" maxLength={120} autoComplete="off" className="min-h-11 pl-9 pr-2" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @xl:basis-28"><AppSelect ariaLabel="Tempo sem venda" value={filters.days} onValueChange={set("days")} options={["30", "60", "90", "180"].map(value => ({ value, label: `Há ${value} dias` }))} /></div>
        <div className="min-w-0 flex-1 basis-36 @xl:basis-28"><AppSelect ariaLabel="Categoria" value={filters.categoryId} onValueChange={set("categoryId")}
          options={[{ value: ALL, label: "Categorias" }, ...(categories.data ?? []).map(item => ({ value: item.id, label: `${item.path ?? item.name}${item.active ? "" : " (inativa)"}` }))]} /></div>
        <div className="min-w-0 flex-1 basis-36 @xl:basis-28"><AppSelect ariaLabel="Ordem da lista" value={filters.sort} onValueChange={set("sort")} options={[{ value: "days", label: "Mais dias" }, { value: "value", label: "Maior valor" }]} /></div>
        <Button type="button" variant="outline" className="min-h-11 px-3 @max-xl:flex-1 @max-xl:basis-36" aria-label="Baixar planilha" disabled={file === "busy" || !data?.total} onClick={() => void download()}><Download aria-hidden="true" className="size-4" />{file === "busy" ? "Baixando…" : "Planilha"}</Button>
        {file === "failed" ? <p role="alert" className="basis-full text-[13px] text-[var(--danger)]">Não foi possível baixar a planilha. Tente de novo.</p> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {report.isPlaceholderData ? "Atualizando a lista…" : data?.total ? `${plural(data.total, "produto", "produtos")}. Parados e sem venda somam ${money(data.summary.immobilizedCents, data.currency)}${data.summary.stockCents ? `, ${percent((data.summary.immobilizedCents / data.summary.stockCents) * 100)} do estoque ao custo (${money(data.summary.stockCents, data.currency)})` : ""}.${data.summary.unknownCostProducts ? " Produto sem custo informado fica fora da soma." : ""}` : null}
      </p>
      <ReadState query={report}>
        {data?.total === 0 ? (
          <div className="p-4 pt-0">
            {narrowed ? <AppEmptyState title="Nenhum produto encontrado" description="Nenhum produto com saldo corresponde à busca e aos filtros escolhidos." action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="idle-filter" onClick={clear}>Limpar filtros</Button>} />
              : <AppEmptyState title="Nada parado" description="Todo produto com saldo teve venda no período." />}
          </div>
        ) : (
          <ul aria-label="Produtos parados" aria-busy={report.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]", report.isPlaceholderData && "opacity-60")}>
            {data?.rows.map(row => (
              <li key={row.productId} data-idle-row={row.sku} className={cn("relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 transition-colors @xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_7.5rem]", selectedId === row.productId ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]")}>
                <div className="min-w-0">
                  <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
                    <button type="button" data-idle-open={row.sku} aria-haspopup="dialog" aria-current={selectedId === row.productId || undefined} onClick={event => onOpen({ ...row, currency: data.currency }, event.currentTarget)} style={{ minHeight: 0 }}
                      className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]">{row.name}<span className="sr-only">, ver detalhes</span></button>
                  </h2>
                  <p className="break-words text-[13px] text-[var(--text-secondary)]">{place(row)}</p>
                </div>
                <p className="whitespace-nowrap text-right text-[13px] text-[var(--text-secondary)] @xl:order-1"><strong className="block text-[15px] font-semibold tabular-nums text-[var(--text-primary)]">{row.immobilizedCents === null ? "Sem custo" : money(row.immobilizedCents, data.currency)}</strong>{row.available.toLocaleString("pt-BR")} un.</p>
                <p className="col-span-full min-w-0 text-sm font-semibold @xl:col-span-1" style={{ color: toneOf(row) }}>{agingText(row)}</p>
              </li>
            ))}
          </ul>
        )}
        {(data?.pages ?? 1) > 1 ? <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas do estoque parado" page={page} pages={data?.pages ?? 1} busy={report.isPlaceholderData} onPage={setPage} /></div> : null}
      </ReadState>
    </section>
  );
}

export function IdleProductDetail({ product, timezone }: { product: IdleProduct; timezone: string | undefined }) {
  const date = (value: string | null, empty: string) => (value ? formatOrganizationDate(value, timezone, "data indisponível", { dateStyle: "short" }) : empty);
  const facts = [
    ["Disponível", `${product.available.toLocaleString("pt-BR")} un.`],
    ...(product.reserved ? [["Reservado", `${product.reserved.toLocaleString("pt-BR")} un.`]] : []),
    ...(product.damaged ? [["Avariado, fora do valor", `${product.damaged.toLocaleString("pt-BR")} un.`]] : []),
    ["Custo unitário", product.unitCostCents === null ? "Não informado" : money(product.unitCostCents, product.currency)],
    ["Dinheiro parado", product.immobilizedCents === null ? "Falta informar o custo" : money(product.immobilizedCents, product.currency)],
    ["Última venda", date(product.lastSaleAt, "Nenhuma")],
    ["Última entrada", date(product.lastEntryAt, "Nenhuma")],
    ["Cadastro", date(product.createdAt, "Não informado")],
  ];
  return (
    <div className="min-w-0 space-y-4 text-sm">
      <div className="min-w-0"><h2 className="break-words text-xl font-bold leading-tight">{product.name}</h2><p className="break-words text-[13px] text-[var(--text-secondary)]">{place(product)}{product.brand ? `, ${product.brand}` : ""}</p></div>
      <p className="text-lg font-bold" style={{ color: toneOf(product) }}>{agingText(product)}</p>
      <dl className="divide-y divide-[var(--border-subtle)]">{facts.map(([label, value]) => <div key={label} className="flex justify-between gap-3 py-2"><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="text-right font-semibold tabular-nums">{value}</dd></div>)}</dl>
      <Button asChild variant="outline" className="min-h-11 w-full"><Link href={`/inventory?product=${product.productId}`}>Abrir no Estoque</Link></Button>
    </div>
  );
}

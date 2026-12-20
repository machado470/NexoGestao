import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { Button } from "@/components/ui/button";
import { AppSelect } from "@/components/app-system";
import type { StockAging } from "@shared/commerce";
import { FlowTile } from "./CommercialInsightsPage";
import { ReadState, money, muted, panel } from "./CommercePages";

type Days = 30 | 60 | 90 | 180;
type Row = StockAging["rows"][number];
const count = new Intl.NumberFormat("pt-BR");
const ALL = "all";

const classTone: Record<Row["class"], string> = {
  STAGNANT: "border-[var(--accent-primary)] bg-[var(--accent-soft)]",
  NEVER_SOLD: "border-[var(--border-subtle)]",
  NEW: "border-dashed border-[var(--border-subtle)] text-[var(--text-muted)]",
};

/** Text for the "time without sale" of a row: never a guessed date. */
export function agingText(row: Pick<Row, "class" | "daysWithoutSale" | "daysSinceCreated">) {
  if (row.class === "STAGNANT") return `${count.format(row.daysWithoutSale ?? 0)} dias sem venda`;
  if (row.class === "NEVER_SOLD") return `Nunca vendido · cadastrado há ${count.format(row.daysSinceCreated)} dias`;
  return `Novo · cadastrado há ${count.format(row.daysSinceCreated)} dia(s)`;
}

/**
 * ECOM-18 — estoque parado: produtos com saldo disponível e baixa movimentação comercial. Somente leitura,
 * com as regras exibidas; dados ausentes aparecem como "—" e o valor só considera custo conhecido.
 */
/** Lote F: o envelhecimento de estoque é do módulo Estoque; sem ele, a seção some dos indicadores. */
export function StockAgingSection() {
  const stockAvailable = useModuleAvailable("estoque_produtos");
  if (!stockAvailable) return null;
  return <StockAgingReport />;
}

function StockAgingReport() {
  const { timezone } = useOrganizationLocale();
  const [days, setDays] = useState<Days>(90);
  const [categoryId, setCategoryId] = useState(ALL);
  const [brandId, setBrandId] = useState(ALL);
  const [status, setStatus] = useState<"active" | "inactive" | "all">("active");
  const [sort, setSort] = useState<"days" | "value">("days");
  const input = {
    days,
    status,
    sort,
    class: "all" as const,
    categoryId: categoryId === ALL ? undefined : categoryId,
    brandId: brandId === ALL ? undefined : brandId,
  };
  const report = trpc.commerce.stockAging.useQuery(input, transientReadOptions);
  const categories = trpc.commerce.productCategories.useQuery(undefined, transientReadOptions);
  const brands = trpc.commerce.productBrands.useQuery(undefined, transientReadOptions);
  const utils = trpc.useUtils();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const data = report.data;
  const date = (iso: string | null) => (iso ? formatOrganizationDate(iso, timezone, "—", { dateStyle: "short" }) : "—");
  const value = (cents: number | null) => (cents === null || !data ? "—" : money(cents, data.currency));
  const exportCsv = async () => {
    setExporting(true);
    setExportError("");
    try {
      const file = await utils.commerce.exportStockAging.fetch(input);
      const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), { href: url, download: file.filename }).click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Não foi possível exportar. Tente novamente.");
    } finally {
      setExporting(false);
    }
  };
  return (
    <section aria-labelledby="aging-title" className={`${panel} space-y-4`}>
      <div className="min-w-0 space-y-1">
        <h2 id="aging-title" className="text-lg font-semibold">
          Estoque parado
        </h2>
        <p className={muted}>
          Produtos com saldo disponível sem venda no período. Independe do mês escolhido acima: considera toda a
          história de vendas até hoje.
        </p>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          <span>Sem venda há</span>
          <AppSelect
            ariaLabel="Período sem venda"
            value={String(days)}
            onValueChange={v => setDays(Number(v) as Days)}
            options={[30, 60, 90, 180].map(d => ({ value: String(d), label: `${d} dias ou mais` }))}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          <span>Categoria</span>
          <AppSelect
            ariaLabel="Filtrar por categoria"
            value={categoryId}
            onValueChange={setCategoryId}
            options={[{ value: ALL, label: "Todas" }, ...(categories.data ?? []).map(c => ({ value: c.id, label: c.active ? c.path ?? c.name : `${c.path ?? c.name} (inativa)` }))]}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          <span>Marca</span>
          <AppSelect
            ariaLabel="Filtrar por marca"
            value={brandId}
            onValueChange={setBrandId}
            options={[{ value: ALL, label: "Todas" }, ...(brands.data ?? []).map(b => ({ value: b.id, label: b.active ? b.name : `${b.name} (inativa)` }))]}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          <span>Situação do produto</span>
          <AppSelect
            ariaLabel="Situação do produto"
            value={status}
            onValueChange={v => setStatus(v as typeof status)}
            options={[
              { value: "active", label: "Ativos" },
              { value: "inactive", label: "Inativos" },
              { value: "all", label: "Todos" },
            ]}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          <span>Ordenar por</span>
          <AppSelect
            ariaLabel="Ordenação do estoque parado"
            value={sort}
            onValueChange={v => setSort(v as typeof sort)}
            options={[
              { value: "days", label: "Tempo sem venda" },
              { value: "value", label: "Capital imobilizado" },
            ]}
          />
        </label>
      </div>
      <ReadState query={report}>
        {data ? (
          <>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <FlowTile
                title="Parados"
                value={count.format(data.summary.stagnant)}
                detail={`Já venderam, mas não nos últimos ${data.filters.days} dias`}
                definition="Última venda válida mais antiga que o período."
              />
              <FlowTile
                title="Sem vendas registradas"
                value={count.format(data.summary.neverSold)}
                detail={`Cadastrados há mais de ${data.filters.days} dias`}
                definition="Nenhuma venda expedida e não devolvida desde o cadastro."
              />
              <FlowTile
                title="Capital imobilizado"
                value={money(data.summary.immobilizedCents, data.currency)}
                detail={
                  data.summary.unknownCostProducts
                    ? `${data.summary.unknownCostProducts} produto(s) sem custo conhecido fora da soma`
                    : "Todos os itens com custo conhecido"
                }
                definition="Disponível × custo, somando parados e sem vendas."
              />
              <FlowTile
                title="Fora da análise"
                value={count.format(data.summary.new + data.summary.moving)}
                detail={`${data.summary.new} recém-cadastrado(s) · ${data.summary.moving} com venda no período`}
                definition={`${data.summary.withoutAvailable} produto(s) sem saldo disponível não entram.`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={exporting || !data.rows.length} onClick={() => void exportCsv()}>
                {exporting ? "Exportando…" : "Exportar CSV"}
              </Button>
              {exportError ? <p role="alert" className="text-sm text-[var(--danger)]">{exportError}</p> : null}
            </div>
            {data.rows.length === 0 ? (
              <p className="text-sm">Nenhum produto com saldo disponível está parado pelos filtros escolhidos.</p>
            ) : (
              <ul className="grid min-w-0 gap-3 md:grid-cols-2" aria-label="Produtos parados, sem vendas e recém-cadastrados">
                {data.rows.map(row => (
                  <li key={row.productId} className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0">
                        <strong className="block break-words">{row.name}</strong>
                        <span className={muted}>
                          {row.sku}
                          {row.category ? ` · ${row.category}` : ""}
                          {row.brand ? ` · ${row.brand}` : ""}
                          {row.active ? "" : " · inativo"}
                        </span>
                      </span>
                      <span className={`rounded-lg border px-2 py-0.5 text-xs ${classTone[row.class]}`}>{row.classLabel}</span>
                    </div>
                    <p className="text-sm font-medium">{agingText(row)}</p>
                    <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1 text-sm">
                      <div className="min-w-0">
                        <dt className={muted}>Disponível</dt>
                        <dd className="tabular-nums">{count.format(row.available)} un.</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className={muted}>Capital imobilizado</dt>
                        <dd className="tabular-nums">{value(row.immobilizedCents)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className={muted}>Última venda</dt>
                        <dd>{date(row.lastSaleAt)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className={muted}>Última entrada</dt>
                        <dd>{date(row.lastEntryAt)}</dd>
                      </div>
                    </dl>
                    {row.reserved || row.damaged ? (
                      <p className={muted}>
                        {row.reserved ? `${row.reserved} reservada(s)` : ""}
                        {row.reserved && row.damaged ? " · " : ""}
                        {row.damaged ? `${row.damaged} avariada(s) fora do valor` : ""}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Como calculamos</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {data.rules.map(rule => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </details>
          </>
        ) : null}
      </ReadState>
    </section>
  );
}

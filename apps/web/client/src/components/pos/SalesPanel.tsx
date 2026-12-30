import { useState } from "react";
import { X } from "lucide-react";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { FigureFilter } from "@/components/indicators/FigureFilter";
import { plural } from "@/components/purchases/purchase-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money } from "@/pages/CommercePages";
import type { PosPeriod, PosSaleItem, PosSituation } from "@shared/pos";
import { NO_CUSTOMER, paymentMethodLabel, when } from "./pos-rules";
import { RecordRow, card, quiet } from "./pos-ui";

const ALL = "all";
const periods: { value: PosPeriod; label: string }[] = [
  { value: "today", label: "Hoje" }, { value: "yesterday", label: "Ontem" }, { value: "7", label: "Últimos 7 dias" }, { value: "30", label: "Últimos 30 dias" }, { value: "all", label: "Qualquer data" },
];
export type SalesFilter = { period: PosPeriod; situation: "" | PosSituation; operator: string; session: { id: string; label: string } | null };
export const todaySales: SalesFilter = { period: "today", situation: "", operator: ALL, session: null };

export function saleNote(sale: Pick<PosSaleItem, "pending" | "returned" | "methods">) {
  if (sale.pending) return { text: "Reembolso a confirmar", tone: "var(--warning)" };
  if (sale.returned) return { text: "Com devolução", tone: "var(--danger)" };
  return { text: sale.methods?.map(method => paymentMethodLabel[method]).join(" e ") ?? "", tone: undefined };
}

/** Vendas do PDV: o servidor decide o que cada pessoa vê, conta, filtra e pagina. */
export function SalesPanel({ active, supervisor, timezone, filter, onFilter, selected, onOpen, onReset }: {
  active: boolean;
  supervisor: boolean;
  timezone: string | undefined;
  filter: SalesFilter;
  onFilter: (filter: SalesFilter) => void;
  selected: string | undefined;
  onOpen: (id: string, origin: HTMLElement) => void;
  onReset: () => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search).trim();
  const [shown, setShown] = useState(filter);
  // Um filtro pedido por outra aba ("Ver vendas deste caixa") começa na primeira página e sem a busca anterior.
  if (shown !== filter) { setShown(filter); setPage(1); if (filter.session || filter.situation !== shown.situation) setSearch(""); }
  const list = trpc.pos.sales.useQuery({
    q, page, period: filter.period, situation: filter.situation || undefined, sessionId: filter.session?.id,
    operatorUserId: supervisor && filter.operator !== ALL && !filter.session ? filter.operator : undefined,
  }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  useExistingPage(page, setPage, list);
  const data = list.data, stale = list.isPlaceholderData;
  const set = (change: Partial<SalesFilter>) => { onFilter({ ...filter, ...change }); setPage(1); onReset(); };
  const narrowed = Boolean(q || filter.situation || filter.session || filter.operator !== ALL || filter.period !== "today");
  const value = (cents: number) => money(cents, data!.currency);
  const figure = (key: keyof NonNullable<typeof data>["totals"]) => ({ value: data?.totals[key].count.toLocaleString("pt-BR"), detail: data && value(data.totals[key].cents) });
  const label = (long: string, short: string) => <><span className="@max-xl:hidden">{long}</span><span className="@xl:hidden">{short}</span></>;
  return (
    <section aria-label="Vendas" className={cn("@container", card)}>
      <FigureFilter
        label="Situação da venda" failed={list.isError} value={filter.situation || "all"} className={cn("grid-cols-3", stale && "opacity-60")}
        onChange={key => set({ situation: key === "all" || key === filter.situation ? "" : key })}
        figures={[
          { key: "all" as const, label: "Vendas", color: "var(--accent-primary)", ...figure("all") },
          { key: "returned" as const, label: label("Com devolução", "Devoluções"), color: "var(--danger)", ...figure("returned") },
          { key: "pending" as const, label: label("Reembolso a confirmar", "A confirmar"), color: "var(--warning)", ...figure("pending") },
        ]}
      />
      <div role="search" aria-label="Buscar e filtrar vendas" className="flex min-w-0 flex-wrap gap-2 border-t border-[var(--border-subtle)] p-3">
        <Input type="search" aria-label="Buscar venda" placeholder="Comprovante, cliente ou produto" maxLength={120} autoComplete="off" className="min-w-0 flex-[2_1_13rem]" value={search} onChange={event => { setSearch(event.target.value); setPage(1); onReset(); }} />
        {filter.session ? (
          <span className="inline-flex min-h-11 min-w-0 flex-[1_1_13rem] items-center justify-between gap-1 rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] pl-3 text-sm font-semibold"><span className="min-w-0 truncate">{filter.session.label}</span><Button type="button" variant="ghost" size="icon-lg" aria-label="Ver vendas de todos os caixas" onClick={() => set({ session: null })}><X aria-hidden="true" className="size-4" /></Button></span>
        ) : (
          <>
            <div className="min-w-0 flex-[1_1_8.5rem]"><AppSelect ariaLabel="Período" value={filter.period} onValueChange={next => set({ period: next as PosPeriod })} options={periods} /></div>
            {supervisor ? <div className="min-w-0 flex-[1_1_8.5rem]"><AppSelect ariaLabel="Operador" value={filter.operator} onValueChange={next => set({ operator: next })} options={[{ value: ALL, label: "Toda a equipe" }, ...(data?.operators ?? []).map(item => ({ value: item.id, label: item.name ?? "Sem nome" }))]} /></div> : null}
          </>
        )}
      </div>
      <p role="status" className={cn("px-4 pb-2.5", quiet)}>{stale ? "Atualizando…" : data ? `${plural(data.total, "venda", "vendas")}${data.total > 1 ? ", da mais nova para a mais antiga" : ""}${supervisor ? "" : ". Você vê as vendas do seu caixa"}` : null}</p>
      <ReadState query={list}>
        {data?.total === 0 ? (
          <div className="border-t border-[var(--border-subtle)] p-4"><AppEmptyState title="Nenhuma venda aqui" description={narrowed ? "Troque o período ou a busca." : "As vendas de hoje aparecem aqui."} action={narrowed ? <Button type="button" variant="outline" className="min-h-11" onClick={() => { setSearch(""); set(todaySales); }}>Limpar filtros</Button> : undefined} /></div>
        ) : data ? (
          <ul aria-label="Lista de vendas" aria-busy={stale} className={cn("divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]", stale && "opacity-60")}>
            {data.items.map(sale => {
              const note = saleNote(sale);
              return <RecordRow key={sale.id} id={sale.id} title={sale.customerName ?? NO_CUSTOMER} meta={[sale.receiptNumber, when(sale.createdAt, timezone), supervisor ? sale.operatorName : null].filter(Boolean).join(", ")} note={note.text} tone={note.tone} value={value(sale.totalCents)} selected={selected === sale.id} onOpen={origin => onOpen(sale.id, origin)} />;
            })}
          </ul>
        ) : null}
        {(data?.pages ?? 1) > 1 ? <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de vendas" page={page} pages={data!.pages} busy={stale} onPage={setPage} /></div> : null}
      </ReadState>
    </section>
  );
}

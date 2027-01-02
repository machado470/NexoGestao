import { useState } from "react";
import { Download } from "lucide-react";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { FigureFilter } from "@/components/indicators/FigureFilter";
import { plural } from "@/components/purchases/purchase-rules";
import { Button } from "@/components/ui/button";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useConfirmedTimezone } from "@/contexts/OrganizationLocaleContext";
import { organizationToday, shiftDay } from "@/lib/local-date-time";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money as recorded } from "@/pages/CommercePages";
import type { CashSession, CashTeamItem } from "@shared/pos";
import { CloseRegister } from "./CloseRegister";
import { Movements } from "./Movements";
import { differenceText, drawerFacts, paymentMethodLabel, when } from "./pos-rules";
import { Facts, Problem, RecordRow, card, quiet } from "./pos-ui";

const ALL = "all";
const days = [{ value: "7", label: "Últimos 7 dias" }, { value: "30", label: "Últimos 30 dias" }, { value: "90", label: "Últimos 90 dias" }];
const NAMELESS = "Operador sem nome";

export function registerNote(item: Pick<CashTeamItem, "status" | "stale" | "differenceCents">, money: (cents: number) => string) {
  if (item.status === "OPEN") return item.stale ? { text: "Aberto há mais de um dia", tone: "var(--warning)" } : { text: "Aberto", tone: "var(--success)" };
  const difference = item.differenceCents ?? 0;
  return { text: differenceText(difference, money), tone: difference ? "var(--danger)" : undefined };
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Caixas da equipe: os abertos primeiro, inclusive os esquecidos de outros dias. */
export function TeamPanel({ active, timezone, selected, onOpen, onReset, onPending }: { active: boolean; timezone: string | undefined; selected: string | undefined; onOpen: (id: string, origin: HTMLElement) => void; onReset: () => void; onPending: () => void }) {
  const [filters, setFilters] = useState({ days: "7", operator: ALL, situation: "" as "" | "open" | "difference" });
  const { confirm: confirmTimezone } = useConfirmedTimezone(active, filters);
  const [page, setPage] = useState(1);
  const [file, setFile] = useState<"" | "busy" | "failed">("");
  const utils = trpc.useUtils();
  const operatorUserId = filters.operator === ALL ? undefined : filters.operator;
  const list = trpc.pos.sessions.useQuery({ days: Number(filters.days) as 7 | 30 | 90, situation: filters.situation || undefined, operatorUserId, page }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  useExistingPage(page, setPage, list);
  const data = list.data, stale = list.isPlaceholderData;
  const money = (cents: number) => recorded(cents, data!.currency);
  const set = (change: Partial<typeof filters>) => { setFilters(current => ({ ...current, ...change })); setPage(1); onReset(); };
  const download = async () => {
    setFile("busy");
    try {
      await confirmTimezone();
      const to = organizationToday(timezone);
      const { csv, filename } = await utils.pos.exportCashReport.fetch({ from: shiftDay(to, 1 - Number(filters.days)), to, operatorUserId });
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), { href: url, download: filename }).click();
      URL.revokeObjectURL(url);
      setFile("");
    } catch { setFile("failed"); }
  };
  const label = (long: string, short: string) => <><span className="@max-xl:hidden">{long}</span><span className="@xl:hidden">{short}</span></>;
  return (
    <div className="grid min-w-0 gap-4">
      {data?.pendingRefunds.count ? (
        <button type="button" onClick={onPending} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-[var(--warning)] px-4 py-1.5 text-left text-sm font-semibold text-[var(--warning)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><span>{plural(data.pendingRefunds.count, "reembolso a confirmar", "reembolsos a confirmar")}, {money(data.pendingRefunds.cents)}</span><span className="shrink-0 underline underline-offset-4">Ver vendas</span></button>
      ) : null}
      <section aria-label="Caixas da equipe" className={cn("@container", card)}>
        <FigureFilter
          label="Situação do caixa" failed={list.isError} value={filters.situation || "all"} className={cn("grid-cols-3", stale && "opacity-60")}
          onChange={key => set({ situation: key === "all" || key === filters.situation ? "" : key })}
          figures={[
            { key: "all" as const, label: "Todos", color: "var(--accent-primary)", value: data?.totals.all.count.toLocaleString("pt-BR"), detail: data && `${money(data.totals.all.soldCents)} vendidos` },
            { key: "open" as const, label: "Abertos", color: "var(--success)", value: data?.totals.open.count.toLocaleString("pt-BR"), detail: data && (data.totals.open.stale ? `${data.totals.open.stale.toLocaleString("pt-BR")} de outro dia` : data.totals.open.count ? "todos de hoje" : "nenhum agora"), tone: data?.totals.open.stale ? "var(--warning)" : undefined },
            { key: "difference" as const, label: label("Com diferença", "Diferença"), color: "var(--danger)", value: data?.totals.difference.count.toLocaleString("pt-BR"), detail: data && (data.totals.difference.count ? differenceText(data.totals.difference.cents, money) : "tudo certo") },
          ]}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] p-3">
          <div className="min-w-0 flex-[1_1_9rem]"><AppSelect ariaLabel="Período dos caixas" value={filters.days} onValueChange={next => set({ days: next })} options={days} /></div>
          <div className="min-w-0 flex-[1_1_9rem]"><AppSelect ariaLabel="Operador dos caixas" value={filters.operator} onValueChange={next => set({ operator: next })} options={[{ value: ALL, label: "Toda a equipe" }, ...(data?.operators ?? []).map(item => ({ value: item.id, label: item.name ?? NAMELESS }))]} /></div>
          <Button type="button" variant="outline" className="min-h-11 flex-[0_1_auto]" disabled={file === "busy"} onClick={() => void download()}><Download aria-hidden="true" className="size-4" />{file === "busy" ? "Preparando…" : "Planilha"}</Button>
        </div>
        <Problem className="px-4 pb-3">{file === "failed" ? "Não foi possível baixar a planilha. Tente de novo." : null}</Problem>
        <p role="status" className={cn("px-4 pb-2.5", quiet)}>{stale ? "Atualizando…" : data ? `${plural(data.total, "caixa", "caixas")}${data.total > 1 ? ", os abertos primeiro" : ""}` : null}</p>
        <ReadState query={list}>
          {data?.total === 0 ? <div className="border-t border-[var(--border-subtle)] p-4"><AppEmptyState title="Nenhum caixa aqui" description="Troque o período ou a situação." /></div> : data ? (
            <ul aria-label="Lista de caixas" aria-busy={stale} className={cn("divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]", stale && "opacity-60")}>
              {data.items.map(item => {
                const note = registerNote(item, money);
                return <RecordRow key={item.id} id={item.id} title={item.operatorName ?? NAMELESS} meta={`${capital(when(item.openedAt, timezone))}, ${plural(item.salesCount, "venda", "vendas")}`} note={note.text} tone={note.tone} value={money(item.totalSoldCents)} selected={selected === item.id} onOpen={origin => onOpen(item.id, origin)} />;
              })}
            </ul>
          ) : null}
          {(data?.pages ?? 1) > 1 ? <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de caixas" page={page} pages={data!.pages} busy={stale} onPage={setPage} /></div> : null}
        </ReadState>
      </section>
    </div>
  );
}

/** Um caixa da equipe. Aberto, mostra só o que não revela o esperado e pode ser fechado com motivo. */
export function RegisterDetail({ id, userId, timezone, onSales, onChanged, onOwnClosed }: {
  id: string; userId: string | undefined; timezone: string | undefined; onSales: (session: { id: string; label: string }) => void; onChanged: () => void; onOwnClosed: (session: CashSession) => void;
}) {
  const query = trpc.pos.sessionReport.useQuery({ sessionId: id }, { ...transientReadOptions, staleTime: 0 });
  const session = query.data;
  if (query.error?.data?.code === "NOT_FOUND") return <AppEmptyState title="Caixa não encontrado" description="Este caixa não existe ou não pertence a esta empresa." />;
  if (!session) return <ReadState query={query}>{null}</ReadState>;
  const money = (cents: number) => recorded(cents, session.currency);
  const name = session.operatorName ?? "operador sem nome", own = session.operatorUserId === userId;
  return (
    <div className="grid min-w-0 gap-3.5 text-sm">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="break-words text-[17px] font-bold leading-tight">Caixa de {name}</h2><p className={cn("mt-1", quiet)}>Aberto {when(session.openedAt, timezone)}{session.closedAt ? `, fechado ${when(session.closedAt, timezone)}${session.closedByName ? ` por ${session.closedByName}` : ""}` : ""}</p></div>
        <strong className="shrink-0 text-lg tabular-nums">{money(session.totalSoldCents)}</strong>
      </div>
      {session.byMethod?.length ? <Facts facts={session.byMethod.map(item => ({ label: `${paymentMethodLabel[item.method]}, ${plural(item.count, "venda", "vendas")}`, value: money(item.amountCents) }))} /> : null}
      <div className="border-t border-[var(--border-subtle)] pt-1.5"><Facts facts={drawerFacts(session, money)} />{session.closingNotes ? <p className={cn("break-words pt-1", quiet)}>Observação: {session.closingNotes}</p> : null}</div>
      <Movements session={session} supervisor timezone={timezone} money={money} onChanged={() => { void query.refetch(); onChanged(); }} />
      <Button type="button" variant="outline" className="min-h-11" onClick={() => onSales({ id: session.id, label: `Caixa de ${name}, ${when(session.openedAt, timezone)}` })}>Ver vendas deste caixa</Button>
      {session.status === "OPEN" ? (
        <section aria-label="Fechar este caixa" className="grid gap-3 border-t border-[var(--border-subtle)] pt-3.5">
          <h3 className="font-semibold">Fechar este caixa</h3>
          <CloseRegister sessionId={session.id} another={!own} money={money} onClosed={closed => { void query.refetch(); onChanged(); if (own) onOwnClosed(closed); }} />
        </section>
      ) : null}
    </div>
  );
}

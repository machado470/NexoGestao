import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppSelect } from "@/components/app-system";
import type { CashReport } from "@shared/pos";

const panel = "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
const muted = "text-sm text-[var(--text-muted)]";
const ALL = "__all__";

/** Local calendar day (YYYY-MM-DD) of `now` in the company timezone. */
export function localDay(now: Date, timeZone?: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Validates the period typed by the supervisor (pure, tested): ordered, real dates, at most 92 days. */
export function cashReportRange(from: string, to: string) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to)) return { ok: false as const, error: "Informe as duas datas." };
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return { ok: false as const, error: "Data inválida." };
  if (b < a) return { ok: false as const, error: "A data final é anterior à inicial." };
  const days = Math.round((b - a) / 86_400_000) + 1;
  if (days > 92) return { ok: false as const, error: "Escolha um período de até 92 dias." };
  return { ok: true as const, days };
}

/** "Sobra"/"Falta"/"Sem diferença" for a closing difference (counted − expected). */
export function differenceLabel(cents: number) {
  return cents > 0 ? "Sobra" : cents < 0 ? "Falta" : "Sem diferença";
}

type Totals = CashReport["totalsByCurrency"][number];

function TotalsList({ t, money }: { t: Omit<Totals, "currency">; money: (c: number) => string }) {
  return (
    <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
      <dt>Sessões (abertas)</dt><dd>{t.sessions} ({t.openSessions})</dd>
      <dt>Vendas</dt><dd>{t.salesCount} · {money(t.totalSoldCents)}</dd>
      <dt>Dinheiro / Pix / Cartão</dt><dd>{money(t.receivedByMethod.CASH)} / {money(t.receivedByMethod.PIX)} / {money(t.receivedByMethod.CARD)}</dd>
      <dt>Troco entregue</dt><dd>{money(t.changeGivenCents)}</dd>
      <dt>Suprimentos / sangrias</dt><dd>{money(t.suppliesCents)} / {money(t.withdrawalsCents)}</dd>
      <dt>Estornos de movimento</dt><dd>{t.reversalsCount} · {money(t.reversedSuppliesCents + t.reversedWithdrawalsCents)}</dd>
      <dt>Reembolsos em dinheiro do caixa</dt><dd>− {money(t.cashRefundsCents)}</dd>
      <dt>Reembolsos das vendas (confirmados / pendentes)</dt><dd>{money(t.refundsOnSales.confirmedCents)} / {money(t.refundsOnSales.pendingCents)}</dd>
      <dt>Fechamentos: esperado / contado</dt><dd>{money(t.expectedCents)} / {money(t.countedCents)}</dd>
      <dt className="font-medium">Diferença de fechamento</dt>
      <dd className="font-medium">{differenceLabel(t.differenceCents)} {money(Math.abs(t.differenceCents))}{t.sessionsWithDifference ? ` · ${t.sessionsWithDifference} sessão(ões)` : ""}</dd>
    </dl>
  );
}

/**
 * §31 — relatório de caixa por operador e período (supervisores): vendas, reembolsos, estornos de suprimento/sangria e
 * diferenças de fechamento, por moeda, sem converter valores; o CSV usa os mesmos números e a exportação é auditada.
 */
export function CashReportSection() {
  const { timezone } = useOrganizationLocale();
  const today = localDay(new Date(), timezone);
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [operator, setOperator] = useState(ALL);
  const [page, setPage] = useState(1);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const range = cashReportRange(from, to);
  const input = { from, to, ...(operator === ALL ? {} : { operatorUserId: operator }) };
  const report = trpc.pos.cashReport.useQuery({ ...input, page }, { retry: false, enabled: range.ok });
  const utils = trpc.useUtils();
  const r = report.data;
  const fmt = (currency: string) => (c: number | null | undefined) =>
    c === null || c === undefined ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(c / 100);
  const operatorOptions = [{ value: ALL, label: "Todos os operadores" }, ...Array.from(new Map((r?.operators ?? []).map(o => [o.operatorUserId, o.operatorName ?? "Operador sem nome"]))).map(([value, label]) => ({ value, label }))];
  const download = async () => {
    setExportError("");
    setExporting(true);
    try {
      const file = await utils.pos.exportCashReport.fetch(input);
      const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), { href: url, download: file.filename }).click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof Error && e.message ? e.message : "Não foi possível exportar o relatório.");
    } finally {
      setExporting(false);
    }
  };
  return (
    <section aria-labelledby="cash-report" className={`${panel} space-y-3`}>
      <h2 id="cash-report" className="text-lg font-semibold">Relatório de caixa por operador</h2>
      <p className={muted}>Sessões abertas no período (fuso da empresa). Diferença = contado − esperado no fechamento.</p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">De<Input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
        <label className="grid gap-1 text-sm font-medium">Até<Input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
        <label className="grid gap-1 text-sm font-medium">
          Operador
          <AppSelect ariaLabel="Operador do relatório de caixa" value={operator} onValueChange={v => { setOperator(v); setPage(1); }} options={operatorOptions} />
        </label>
      </div>
      {!range.ok ? <p role="alert" className="text-[var(--danger)]">{range.error}</p> : null}
      {report.isLoading && range.ok ? <p role="status">Carregando…</p> : null}
      {report.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o relatório de caixa.</p> : null}
      {r && !r.sessions.total ? <p className={muted}>Nenhuma sessão de caixa aberta neste período.</p> : null}
      {r && r.sessions.total ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void download()} disabled={exporting}>{exporting ? "Exportando…" : "Baixar CSV"}</Button>
            <span className={muted} role={r.ledgerCheck.matches ? undefined : "alert"}>
              {r.ledgerCheck.matches ? "Pagamentos do PDV conferem com o razão." : "Pagamentos do PDV divergem do razão — abra Razão e conciliação."}
            </span>
          </div>
          {exportError ? <p role="alert" className="text-[var(--danger)]">{exportError}</p> : null}
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            {r.totalsByCurrency.map(t => (
              <article key={t.currency} aria-label={`Total do período em ${t.currency}`} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                <h3 className="font-medium">Total do período · {t.currency}</h3>
                <TotalsList t={t} money={c => fmt(t.currency)(c)} />
              </article>
            ))}
          </div>
          <h3 className="font-medium">Por operador</h3>
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            {r.operators.map(o => (
              <article key={`${o.operatorUserId}-${o.currency}`} aria-label={`Operador ${o.operatorName ?? o.operatorUserId}`} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                <h4 className="break-words font-medium">{o.operatorName ?? "Operador sem nome"} · {o.currency}</h4>
                <TotalsList t={o} money={c => fmt(o.currency)(c)} />
              </article>
            ))}
          </div>
          <h3 className="font-medium">Sessões</h3>
          <ul className="grid min-w-0 gap-2">
            {r.sessions.items.map(s => {
              const m = fmt(s.currency);
              return (
                <li key={s.id} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                  <span className="flex min-w-0 flex-wrap justify-between gap-2">
                    <strong className="break-words">{s.operatorName ?? "Operador sem nome"}</strong>
                    <span>{s.status === "OPEN" ? "Aberta" : "Fechada"}</span>
                  </span>
                  <span className={muted}>
                    {formatOrganizationDate(s.openedAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}
                    {s.closedAt ? ` → ${formatOrganizationDate(s.closedAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}` : ""}
                  </span>
                  <span className="tabular-nums">
                    Fundo {m(s.openingCents)} · vendas {m(s.totalSoldCents)} · reembolsos em dinheiro {m(s.cashRefundsCents)}
                    {s.status === "OPEN" ? ` · esperado agora ${m(s.expectedNowCents)}` : ` · esperado ${m(s.expectedCents)} · contado ${m(s.countedCents)} · ${differenceLabel(s.differenceCents)} ${m(Math.abs(s.differenceCents))}`}
                  </span>
                </li>
              );
            })}
          </ul>
          {r.sessions.pages > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</Button>
              <span className={muted}>Página {r.sessions.page} de {r.sessions.pages}</span>
              <Button variant="outline" disabled={page >= r.sessions.pages} onClick={() => setPage(p => p + 1)}>Próxima</Button>
            </div>
          ) : null}
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Como cada valor é calculado</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">{Object.values(r.definitions).map(d => <li key={d}>{d}</li>)}</ul>
          </details>
        </>
      ) : null}
    </section>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ExportFile } from "@shared/ledger";

const panel = "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
const muted = "text-sm text-[var(--text-muted)]";
const methodLabel: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };

function save(file: ExportFile) {
  const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
  Object.assign(document.createElement("a"), { href: url, download: file.filename }).click();
  URL.revokeObjectURL(url);
}

/** Parses a threshold typed by the admin (pure, tested): whole days from 1 to 365. */
export function alertDays(text: string) {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 365 ? n : null;
}

/** §31 — arquivos para o contador: razão de recebimentos e liquidações do mês (CSV; a exportação é auditada). */
export function LedgerExportsSection({ month }: { month: string }) {
  const utils = trpc.useUtils();
  const [busy, setBusy] = useState<"" | "entries" | "settlements">("");
  const [error, setError] = useState("");
  const run = async (kind: "entries" | "settlements") => {
    setError("");
    setBusy(kind);
    try {
      save(kind === "entries" ? await utils.ledger.exportEntries.fetch({ month }) : await utils.ledger.exportSettlements.fetch({ month }));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não foi possível exportar.");
    } finally {
      setBusy("");
    }
  };
  return (
    <section aria-labelledby="ledger-exports" className={`${panel} space-y-3`}>
      <h2 id="ledger-exports" className="text-lg font-semibold">Arquivos para o contador</h2>
      <p className={muted}>
        CSV do mês {month} (separador vírgula, UTF-8 com BOM, valores com ponto decimal, datas no fuso da empresa). Reembolsos e estornos aparecem
        negativos; o total do arquivo confere com o líquido recebido do resumo. Cada exportação fica registrada na auditoria.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={Boolean(busy) || !month} onClick={() => void run("entries")}>{busy === "entries" ? "Exportando…" : "Baixar razão de recebimentos"}</Button>
        <Button variant="outline" disabled={Boolean(busy) || !month} onClick={() => void run("settlements")}>{busy === "settlements" ? "Exportando…" : "Baixar liquidações"}</Button>
      </div>
      {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
    </section>
  );
}

/** §31 — alertas: recebimentos sem liquidação há N dias e reembolsos do PDV pendentes há M dias (limites por empresa). */
export function LedgerAlertsSection({ isAdmin }: { isAdmin: boolean }) {
  const { timezone } = useOrganizationLocale();
  const alerts = trpc.ledger.alerts.useQuery(undefined, { retry: false });
  const update = trpc.ledger.updateAlertSettings.useMutation();
  const [overdue, setOverdue] = useState("");
  const [refund, setRefund] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const a = alerts.data;
  useEffect(() => {
    if (!a) return;
    setOverdue(String(a.settings.settlementOverdueDays));
    setRefund(String(a.settings.pendingRefundDays));
  }, [a?.settings.settlementOverdueDays, a?.settings.pendingRefundDays]);
  const money = (cents: number, currency: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(cents / 100);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSaved(false);
    const settlementOverdueDays = alertDays(overdue);
    const pendingRefundDays = alertDays(refund);
    if (settlementOverdueDays === null || pendingRefundDays === null) return setError("Use dias inteiros de 1 a 365.");
    try {
      await update.mutateAsync({ settlementOverdueDays, pendingRefundDays });
      setSaved(true);
      await alerts.refetch();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Não foi possível salvar os limites.");
    }
  };
  return (
    <section aria-labelledby="ledger-alerts" className={`${panel} space-y-3`}>
      <h2 id="ledger-alerts" className="text-lg font-semibold">Alertas de liquidação e reembolso</h2>
      {alerts.isLoading ? <p role="status">Carregando…</p> : null}
      {alerts.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar os alertas.</p> : null}
      {a ? (
        <>
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            <article aria-label="Recebimentos sem liquidação" className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
              <h3 className="font-medium">Pix/cartão/transferência sem liquidação há mais de {a.settings.settlementOverdueDays} dia(s)</h3>
              {a.overdueSettlements.count ? (
                <>
                  <p role="alert" className="mt-1 font-medium">{a.overdueSettlements.count} recebimento(s): {a.overdueSettlements.byCurrency.map(c => money(c.amountCents, c.currency)).join(" + ")}</p>
                  <ul className="mt-2 space-y-1 tabular-nums">
                    {a.overdueSettlements.items.map(i => (
                      <li key={i.entryId}>{methodLabel[i.method]} · {money(i.amountCents, i.currency)} · {formatOrganizationDate(i.occurredAt, timezone, "—", { dateStyle: "short" })} · {i.ageDays} dia(s){i.fullyRefunded ? " · estornado integralmente" : i.refundedCents ? ` · estornado ${money(i.refundedCents, i.currency)}` : ""}</li>
                    ))}
                  </ul>
                </>
              ) : <p className={muted}>Nenhum recebimento atrasado.</p>}
              {a.overdueSettlements.fullyRefundedCount ? (
                <p className={`${muted} mt-2`}>{a.overdueSettlements.fullyRefundedCount} estornado(s) integralmente antes da liquidação: confira no extrato se a operadora chegou a creditar o valor (a regra de encerramento depende de decisão do proprietário).</p>
              ) : null}
            </article>
            <article aria-label="Reembolsos pendentes" className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
              <h3 className="font-medium">Reembolsos do PDV pendentes há mais de {a.settings.pendingRefundDays} dia(s)</h3>
              {a.pendingRefunds.count ? (
                <>
                  <p role="alert" className="mt-1 font-medium">{a.pendingRefunds.count} reembolso(s): {a.pendingRefunds.byCurrency.map(c => money(c.amountCents, c.currency)).join(" + ")}</p>
                  <ul className="mt-2 space-y-1 tabular-nums">
                    {a.pendingRefunds.items.map(i => (
                      <li key={i.refundId}>{methodLabel[i.method]} · {money(i.amountCents, i.currency)} · {formatOrganizationDate(i.createdAt, timezone, "—", { dateStyle: "short" })} · {i.ageDays} dia(s)</li>
                    ))}
                  </ul>
                </>
              ) : <p className={muted}>Nenhum reembolso pendente além do limite.</p>}
            </article>
          </div>
          {a.openDisputes?.count ? (
            <article aria-label="Contestações abertas" className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
              <h3 className="font-medium">Contestações (chargebacks) abertas no provedor</h3>
              <p role="alert" className="mt-1 font-medium">{a.openDisputes.count} contestação(ões): {a.openDisputes.byCurrency.map(c => money(c.amountCents, c.currency)).join(" + ")}</p>
              <ul className="mt-2 space-y-1 tabular-nums">
                {a.openDisputes.items.map(d => (
                  <li key={d.id}>{money(d.amountCents, d.currency)} · {d.statusLabel} · aberta em {formatOrganizationDate(d.openedAt, timezone, "—", { dateStyle: "short" })}</li>
                ))}
              </ul>
              <p className={`${muted} mt-2`}>Somente aviso: a contestação não altera o resultado, o razão nem a conciliação. Responda no painel do provedor.</p>
            </article>
          ) : null}
          {isAdmin ? (
            <form onSubmit={e => void submit(e)} className="grid min-w-0 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="grid gap-1 text-sm font-medium">Dias até alertar liquidação<Input inputMode="numeric" value={overdue} onChange={e => setOverdue(e.target.value)} /></label>
              <label className="grid gap-1 text-sm font-medium">Dias até alertar reembolso pendente<Input inputMode="numeric" value={refund} onChange={e => setRefund(e.target.value)} /></label>
              <Button type="submit" disabled={update.isPending}>Salvar limites</Button>
            </form>
          ) : <p className={muted}>Limites definidos pelo administrador{a.settings.configured ? "" : " (padrão do sistema)"}.</p>}
          {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
          {saved ? <p role="status">Limites salvos e registrados na auditoria.</p> : null}
        </>
      ) : null}
    </section>
  );
}

const retroKind: Record<string, string> = {
  RECEIPT_ENTRY: "Recebimento/estorno", SETTLEMENT: "Taxa de liquidação", EXPENSE_CREATED: "Despesa lançada", EXPENSE_UPDATED: "Despesa editada",
  EXPENSE_ARCHIVED: "Despesa arquivada", EXPENSE_DELETED: "Despesa excluída", TIMEZONE_CHANGED: "Fuso horário",
};

/** §36 (G2) — o que foi registrado no mês e muda meses anteriores (somente leitura; não existe fechamento de mês). */
export function LedgerRetroactiveSection({ month }: { month: string }) {
  const { timezone } = useOrganizationLocale();
  const report = trpc.ledger.retroactiveChanges.useQuery({ month }, { retry: false, enabled: month !== "" });
  const r = report.data;
  const money = (cents: number, currency: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(cents / 100);
  return (
    <section aria-labelledby="ledger-retroactive" className={`${panel} space-y-3`}>
      <h2 id="ledger-retroactive" className="text-lg font-semibold">Lançamentos que alteram meses anteriores</h2>
      <p className={muted}>Registros feitos em {month} com data em meses anteriores. Os resultados desses meses mudaram; confira antes de reenviar ao contador.</p>
      {report.isLoading ? <p role="status">Carregando…</p> : null}
      {report.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar os lançamentos retroativos.</p> : null}
      {r ? (
        r.count ? (
          <>
            <p role="alert" className="font-medium">{r.count} lançamento(s): {r.byAffectedMonth.map(b => `${b.month === "*" ? "todos os meses" : b.month} (${b.count})`).join(", ")}</p>
            <ul className="space-y-1 text-sm tabular-nums">
              {r.items.map(i => (
                <li key={`${i.kind}-${i.id}`} className="min-w-0 break-words">
                  {retroKind[i.kind] ?? i.kind} · {i.affectedMonth === "*" ? "todos os meses" : i.affectedMonth}
                  {i.amountCents !== null && i.currency ? ` · ${money(i.amountCents, i.currency)}` : ""} · {i.detail} · registrado em {formatOrganizationDate(i.recordedAt, timezone, "—", { dateStyle: "short" })}
                </li>
              ))}
            </ul>
            {r.truncated ? <p className={muted}>Lista resumida; os totais por mês são exatos.</p> : null}
          </>
        ) : <p className={muted}>Nada registrado neste mês altera meses anteriores.</p>
      ) : null}
    </section>
  );
}

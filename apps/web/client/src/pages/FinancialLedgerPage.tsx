import { Fragment, useEffect, useRef, useState, type MouseEvent } from "react";
import { Link } from "wouter";
import { organizationToday, parseLocalDateTimeInput } from "@/lib/local-date-time";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { FinanceAreaNavigation } from "@/components/FinanceAreaNavigation";
import { FinanceReviewSection } from "./FinanceReviewSection";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/contexts/AuthContext";
import { useConfirmedTimezone, useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppPageShell, AppSelect } from "@/components/app-system";
import { AppPageHeader } from "@/components/internal-page-system";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { MonthNavigator } from "@/components/MonthNavigator";
import { ledgerAreaOf, type LedgerArea } from "@/lib/ledger-areas";
import { cn } from "@/lib/utils";
import { FinanceComparison } from "./FinanceComparison";
import { Landmark } from "lucide-react";
import { FormModal } from "@/components/app-modal-system";
import { feesDisplay, type LedgerEntries, type LedgerMonitor } from "@shared/ledger";
import { moneyInput } from "@/components/pos/pos-rules";
import { LedgerAlertsSection, LedgerExportsSection, LedgerRetroactiveSection } from "./LedgerReportsSection";
import { ReportScheduleSection } from "./ReportScheduleSection";

const panel = "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
const muted = "text-sm text-[var(--text-muted)]";
const key = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
export const originLabel = { CHARGES: "Cobranças", POS: "PDV (caixa)" } as const;
export const methodLabel = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" } as const;
export const checkLabel: Record<string, string> = {
  CHARGE_PAYMENT_WITHOUT_ENTRY: "Pagamentos de cobrança sem entrada no razão",
  CHARGE_REFUND_WITHOUT_ENTRY: "Estornos de cobrança sem entrada",
  CHARGE_REFUND_REVERSAL_WITHOUT_ENTRY: "Reversões de estorno sem entrada",
  POS_PAYMENT_WITHOUT_ENTRY: "Pagamentos do PDV sem entrada",
  POS_REFUND_WITHOUT_ENTRY: "Reembolsos confirmados do PDV sem entrada",
  ENTRY_WITHOUT_MATCHING_SOURCE: "Entradas sem documento correspondente",
  POS_SALE_WITH_CHARGE: "Vendas do PDV com cobrança (dupla contagem)",
};

/** Fee typed by the user → settlement preview (pure, tested): never negative, never above the received amount. */
export function settlementPreview(amountCents: number, feeText: string) {
  const fee = moneyInput(feeText.trim() === "" ? "0" : feeText);
  if (fee === null) return { ok: false as const, error: "Taxa inválida (use 12,34)." };
  if (fee > amountCents) return { ok: false as const, error: "A taxa não pode superar o valor recebido." };
  return { ok: true as const, feeCents: fee, netCents: amountCents - fee };
}

/** True only when every total and every document check of the reconciliation is clean. */
export { reconciliationClean } from "./financeReviewChecks";
import { reconciliationClean } from "./financeReviewChecks";

/**
 * ADR 0005 fase 2 — razão único de recebimentos: vendas brutas, recebido, reembolsos, taxas e líquido por origem;
 * conciliação paralela (documentos × razão) que libera ou bloqueia a troca dos KPIs; liquidação manual de Pix/cartão.
 */
const ledgerAreas: readonly { key: LedgerArea; label: string }[] = [
  { key: "summary", label: "Resumo" },
  { key: "recon", label: "Conferência" },
  { key: "entries", label: "Movimentações" },
  { key: "closing", label: "Fechamento" },
];

export function FinancialLedgerPage() {
  const { role } = useAuth();
  const premiumSkin = isPremiumSkinEnabled();
  const isAdmin = role === "ADMIN";
  const { timezone } = useOrganizationLocale();
  const [selectedMonth, setMonth] = useState("");
  const month = selectedMonth || organizationToday(timezone).slice(0, 7);
  const summary = trpc.ledger.summary.useQuery({ month }, { retry: false, enabled: month !== "" });
  const money = (cents: number | null | undefined, currency?: string) => formatRecordedMoney(cents, currency, "—");
  const monitor = trpc.ledger.monitor.useQuery(undefined, { retry: false, enabled: premiumSkin });
  const [view, setView] = useState<LedgerArea>(() => ledgerAreaOf(typeof window === "undefined" ? "" : window.location.hash) ?? "summary");
  const viewIds = useSegmentedTabsIds("ledger");
  const pendingAnchor = useRef(typeof window === "undefined" ? "" : window.location.hash);
  const [anchorTurn, setAnchorTurn] = useState(0);
  const openAnchor = (hash: string) => {
    const target = ledgerAreaOf(hash);
    if (!target) return false;
    pendingAnchor.current = hash;
    setView(target);
    setAnchorTurn(turn => turn + 1);
    return true;
  };
  // A seção só existe na tela depois que a área dela aparece: a rolagem espera a troca.
  useEffect(() => {
    if (!premiumSkin || !ledgerAreaOf(pendingAnchor.current)) return;
    document.getElementById(pendingAnchor.current.slice(1))?.scrollIntoView({ block: "start" });
    pendingAnchor.current = "";
  }, [premiumSkin, anchorTurn]);
  const followAnchor = (event: MouseEvent<HTMLDivElement>) => {
    if (!premiumSkin || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href^="#"]');
    if (link && openAnchor(link.getAttribute("href") ?? "")) event.preventDefault();
  };
  // As áreas continuam montadas: filtros e página das movimentações não se perdem ao trocar de área.
  const area = (key: LedgerArea, first = false) =>
    premiumSkin
      ? { className: cn("grid min-w-0 gap-4", view !== key && "hidden"), ...(key === "closing" && !first ? { role: "group", "aria-label": "Arquivos e relatórios do fechamento" } : { role: "tabpanel", id: viewIds.panelId(key), "aria-labelledby": viewIds.tabId(key) }) }
      : { className: "contents" };
  return (
    <AppPageShell onClick={followAnchor} className={"operational-mobile-page mobile-module-page min-w-0 gap-4" + (premiumSkin ? " nexo-dash" : "")}>
      {premiumSkin ? <section aria-label="Razão e conciliação" className="nexo-dash-hero rounded-2xl border border-[var(--border-subtle)] p-4"><div className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><Landmark className="size-5" /></span><div className="min-w-0"><h1 className="text-[22px] font-bold leading-tight">Razão e conciliação</h1><p className={muted}>Conferência, liquidações e histórico.</p></div></div></section> : <AppPageHeader title="Razão e conciliação" description="Recebimentos de cobranças e do PDV em um único razão, com conciliação e liquidação manual." />}
      <FinanceAreaNavigation current="/financial-ledger" />
      {premiumSkin ? <SegmentedTabs tabs={ledgerAreas} value={view} onChange={setView} label="Áreas da conciliação" ids={viewIds} className="grid grid-cols-2 sm:flex" /> : <nav aria-label="Seções do razão" className="grid grid-cols-2 gap-1 text-center text-xs sm:grid-cols-4 sm:text-sm">{[["#ledger-summary","Resumo"],["#ledger-recon","Conciliação"],["#ledger-settlements","Movimentações"],["#finance-review","Pré-fechamento"]].map(([href,label]) => <a key={href} href={href} className="flex min-h-11 min-w-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] px-1 hover:bg-[var(--accent-soft)]">{label}</a>)}</nav>}
      {premiumSkin ? <div className="max-w-sm"><MonthNavigator label="Mês em conferência" month={month} currentMonth={organizationToday(timezone).slice(0, 7)} onChange={setMonth} /></div> : <label className="grid max-w-xs gap-1 text-sm font-medium">
        Mês
        <Input type="month" value={month} onChange={e => setMonth(e.target.value)} />
      </label>}
      {!timezone && <p role="note" className={muted}>Fuso da empresa ainda não confirmado: escolha o mês ou aguarde a confirmação. Para confirmar novas liquidações, defina o fuso da empresa em Configurações.</p>}
      {premiumSkin && monitor.data && monitor.data.state !== "OK" && view !== "recon" ? (
        <div role="alert" className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger)] p-3 text-sm">
          <span className="min-w-0 font-medium text-[var(--danger)]">{monitorStateLabel[monitor.data.state]}</span>
          <Button variant="outline" className="min-h-11" onClick={() => openAnchor("#ledger-monitor")}>Ver conferência</Button>
        </div>
      ) : null}
      <div {...area("closing", true)}><FinanceReviewSection month={month} /></div>
      <div {...area("summary")}>
        {isAdmin ? <MonthlyResultSection month={month} money={money} /> : null}
      <section aria-labelledby="ledger-summary" className={`${panel} space-y-3`}>
        <h2 id="ledger-summary" className="text-lg font-semibold">Resumo do mês</h2>
        {summary.isLoading ? <p role="status">Carregando…</p> : null}
        {summary.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o resumo.</p> : null}
        {summary.data && !summary.data.rows.length ? <p className={muted}>Nenhum recebimento neste mês.</p> : null}
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          {summary.data?.rows.map(r => (
            <article key={`${r.origin}-${r.currency}`} aria-label={`${originLabel[r.origin]} em ${r.currency}`} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
              <h3 className="font-medium">{originLabel[r.origin]} · {r.currency}</h3>
              {premiumSkin && <div className="mt-3"><FinanceComparison currency={r.currency} items={[{label: "Recebido", cents: r.receivedCents, tone: "success"}, {label: "Aguardando liquidação", cents: r.pendingSettlementCents, tone: "accent"}]} /></div>}
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
                <dt>{r.origin === "POS" ? "Vendas brutas" : "Cobranças quitadas"}</dt><dd>{money(r.grossSalesCents, r.currency)}</dd>
                <dt>Recebido</dt><dd>{money(r.receivedCents, r.currency)}</dd>
                <dt>Reembolsos/estornos</dt><dd>− {money(r.refundedCents, r.currency)}</dd>
                <dt className="font-medium">Líquido recebido</dt><dd className="font-medium">{money(r.netReceiptsCents, r.currency)}</dd>
                {r.voidedFeesCents ? (
                  <>
                    <dt>Taxas das liquidações do mês</dt><dd>− {money(r.settlementFeesCents ?? 0, r.currency)}</dd>
                    <dt>Taxas de liquidações anuladas no mês</dt><dd>+ {money(r.voidedFeesCents, r.currency)}</dd>
                  </>
                ) : null}
                <dt>{r.voidedFeesCents ? "Taxas líquidas do mês" : "Taxas (liquidações)"}</dt>
                <dd>{r.feesCents < 0 ? `+ ${money(-r.feesCents, r.currency)}` : r.feesCents > 0 ? `− ${money(r.feesCents, r.currency)}` : money(0, r.currency)}</dd>
                <dt className="font-medium">Líquido após taxas</dt><dd className="font-medium">{money(r.netAfterFeesCents, r.currency)}</dd>
                <dt>Aguardando liquidação</dt><dd>{r.pendingSettlementCount} · {money(r.pendingSettlementCents, r.currency)}</dd>
              </dl>
            </article>
          ))}
        </div>
        {summary.data ? (
          <details className="text-sm">
            <summary className="-my-2 cursor-pointer py-2 font-medium">Como cada valor é calculado</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">{Object.values(summary.data.definitions).map(d => <li key={d}>{d}</li>)}</ul>
          </details>
        ) : null}
      </section>
      </div>
      <div {...area("recon")}>
        <LedgerAlertsSection isAdmin={isAdmin} />
        <MonitorSection isAdmin={isAdmin} />
        <ReconciliationSection month={month} isAdmin={isAdmin} money={money} />
      </div>
      <div {...area("entries")}><SettlementsSection key={month} month={month} money={money} /></div>
      <div {...area("closing")}>
        <LedgerExportsSection month={month} />
        <LedgerRetroactiveSection month={month} />
        <ReportScheduleSection isAdmin={isAdmin} />
      </div>
    </AppPageShell>
  );
}

export const monitorStateLabel: Record<LedgerMonitor["state"], string> = {
  OK: "Tudo certo: gravação ativa e documentos conciliados com o razão",
  DIVERGED: "Divergência entre documentos e razão",
  RECORDING_DISABLED: "Gravação do razão desativada (rollback ou falha de banco)",
};
export const signalLabel = {
  RECORDING_REJECTED: "Gravações recusadas pelo banco",
  IMMUTABLE_VIOLATION: "Tentativas de alterar registros imutáveis",
  PARALLEL_DIVERGENCE: "Leituras de KPI com divergência paralela",
} as const;

/** What the operator should do for a monitor state (pure, tested). */
/**
 * §34 — ADR 0006 opção B: resultado do mês depois de taxas como número principal, com o resultado antes de taxas
 * preservado ao lado. Só ADMIN (mesma regra da API `GET /expenses/monthly-result`).
 */
function MonthlyResultSection({ month, money }: { month: string; money: (c: number | null | undefined, cur?: string) => string }) {
  const result = trpc.expenses.getMonthlyFinancialResult.useQuery({ month }, { retry: false, enabled: month !== "" });
  const r = result.data;
  const fees = r ? feesDisplay(r.feesMonth) : null;
  return (
    <section aria-labelledby="monthly-result" className={`${panel} space-y-3`}>
      <h2 id="monthly-result" className="text-lg font-semibold">Resultado do mês</h2>
      {result.isLoading ? <p role="status">Carregando…</p> : null}
      {result.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o resultado do mês.</p> : null}
      {r && fees ? (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] p-3">
              <p className="text-sm font-medium">Resultado depois de taxas</p>
              <p className={`break-words text-2xl font-semibold tabular-nums ${r.netMonthlyResultAfterFees < 0 ? "text-[var(--danger)]" : ""}`} data-testid="monthly-result-after-fees">
                {money(r.netMonthlyResultAfterFees, r.currency)}
              </p>
            </div>
            <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
              <p className={muted}>Resultado antes de taxas</p>
              <p className="break-words text-xl font-medium tabular-nums" data-testid="monthly-result-before-fees">{money(r.netMonthlyResult, r.currency)}</p>
            </div>
          </div>
          <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm tabular-nums">
            <dt>Recebido</dt><dd>{money(r.totalRevenueMonth, r.currency)}</dd>
            <dt>Reembolsos/estornos</dt><dd>− {money(r.refundedAmountMonth, r.currency)}</dd>
            <dt>Despesas</dt><dd>− {money(r.totalExpensesMonth, r.currency)}</dd>
            <dt className="font-medium">Resultado antes de taxas</dt><dd className="font-medium">{money(r.netMonthlyResult, r.currency)}</dd>
            {r.feesBreakdown.voidedFeesCents ? (
              <>
                <dt>Taxas das liquidações do mês</dt><dd>− {money(r.feesBreakdown.settlementFeesCents, r.currency)}</dd>
                <dt>Taxas de liquidações anuladas no mês</dt><dd>+ {money(r.feesBreakdown.voidedFeesCents, r.currency)}</dd>
              </>
            ) : null}
            <dt>{r.feesBreakdown.voidedFeesCents ? "Taxas líquidas do mês" : "Taxas de recebimento"}</dt>
            <dd>{fees.sign ? `${fees.sign} ` : ""}{money(fees.cents, r.currency)}</dd>
            <dt className="font-medium">Resultado depois de taxas</dt><dd className="font-medium">{money(r.netMonthlyResultAfterFees, r.currency)}</dd>
          </dl>
          {fees.tone === "increases" ? (
            <p className={muted}>As anulações de liquidação deste mês superaram as taxas novas: o resultado depois de taxas ficou maior que o antes de taxas.</p>
          ) : null}
          {r.expensesOtherCurrencies?.length ? (
            <p className={muted}>
              Despesas em outras moedas (fora do resultado, sem conversão): {r.expensesOtherCurrencies.map(o => money(o.totalExpenses, o.currency)).join(" · ")}
            </p>
          ) : null}
          {r.legacyArchivedRecurring?.count ? (
            <p className={muted}>
              {r.legacyArchivedRecurring.count} despesa(s) recorrente(s) arquivada(s) antes de dezembro/2026 sem data de encerramento
              {r.legacyArchivedRecurring.amountCents ? ` (${money(r.legacyArchivedRecurring.amountCents, r.currency)} por mês)` : ""} não entram em nenhum mês até decisão do proprietário.
            </p>
          ) : null}
          {r.feesOtherCurrencies.length ? (
            <p className={muted}>
              Taxas em outras moedas (fora do resultado, sem conversão): {r.feesOtherCurrencies.map(o => money(o.feesCents, o.currency)).join(" · ")}
            </p>
          ) : null}
          <p className={muted}>
            Taxas pela data da liquidação; uma liquidação anulada depois entra como lançamento inverso no mês da anulação, sem alterar meses anteriores.
            Recebimentos ainda sem liquidação não têm taxa (veja "Aguardando liquidação").
          </p>
        </>
      ) : null}
    </section>
  );
}

export function monitorAdvice(m: Pick<LedgerMonitor, "state" | "kpiSource">) {
  if (m.state === "RECORDING_DISABLED")
    return m.kpiSource === "LEDGER"
      ? "Volte a fonte dos KPIs para os documentos e rode o script de reativação do razão; nada é apagado."
      : "Rode o script de reativação do razão (backfill idempotente) antes de usar o razão como fonte.";
  if (m.state === "DIVERGED")
    return m.kpiSource === "LEDGER"
      ? "Revise as diferenças abaixo; se não forem explicadas, volte a fonte dos KPIs para os documentos."
      : "Revise as diferenças abaixo antes de trocar a fonte dos KPIs.";
  return "Nenhuma ação necessária.";
}

/** §30 — monitoring of the receipts ledger: recording health, reconciliation and runtime failures. */
function MonitorSection({ isAdmin }: { isAdmin: boolean }) {
  const { timezone } = useOrganizationLocale();
  const monitor = trpc.ledger.monitor.useQuery(undefined, { retry: false });
  const run = trpc.ledger.runMonitor.useMutation();
  const utils = trpc.useUtils();
  const [error, setError] = useState("");
  const m = monitor.data;
  const check = async () => {
    setError("");
    try {
      await run.mutateAsync();
      await utils.ledger.monitor.invalidate();
    } catch (err) {
      setError(errorText(err, "Não foi possível verificar agora."));
    }
  };
  return (
    <section aria-labelledby="ledger-monitor" className={`${panel} space-y-3`}>
      <h2 id="ledger-monitor" className="text-lg font-semibold">Monitoramento do razão</h2>
      {monitor.isLoading ? <p role="status">Carregando…</p> : null}
      {monitor.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o monitoramento.</p> : null}
      {m ? (
        <>
          <p role={m.state === "OK" ? "status" : "alert"} className={m.state === "OK" ? "font-medium" : "font-medium text-[var(--danger)]"}>
            {monitorStateLabel[m.state]}
          </p>
          <p className={muted}>{monitorAdvice(m)}</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm tabular-nums">
            <dt>Gatilhos de gravação e proteção ativos</dt>
            <dd>{m.recording.checked - m.recording.missing.length - m.recording.disabled.length} de {m.recording.checked}</dd>
            <dt>Fonte dos KPIs</dt><dd>{m.kpiSource === "LEDGER" ? "Razão" : "Documentos"}</dd>
            {(Object.keys(signalLabel) as Array<keyof typeof signalLabel>).map(k => (
              <Fragment key={k}><dt>{signalLabel[k]}</dt><dd>{m.signals.byKind[k]}</dd></Fragment>
            ))}
          </dl>
          {[...m.recording.missing, ...m.recording.disabled].length ? (
            <p className="text-sm">Gatilhos fora do ar: {[...m.recording.missing, ...m.recording.disabled].join(", ")}</p>
          ) : null}
          {m.reconciliation.issues.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {m.reconciliation.issues.map(i => <li key={i.check}>{checkLabel[i.check] ?? i.check}: {i.count}</li>)}
            </ul>
          ) : null}
          <p className={muted}>
            Falhas contadas nesta instância da API desde o último início. Última verificação: {formatOrganizationDate(m.checkedAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}.
            {m.lastAlert ? ` Último registro auditado: ${m.lastAlert.action === "LEDGER_MONITOR_ALERT" ? "alerta" : "resolvido"} em ${formatOrganizationDate(m.lastAlert.at, timezone, "—", { dateStyle: "short", timeStyle: "short" })}.` : ""}
          </p>
          <p className={muted}>{m.policy}</p>
          {isAdmin ? (
            <Button type="button" variant="outline" onClick={() => void check()} disabled={run.isPending}>
              {run.isPending ? "Verificando…" : "Verificar agora"}
            </Button>
          ) : null}
          {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
        </>
      ) : null}
    </section>
  );
}

function ReconciliationSection({ month, isAdmin, money }: { month: string; isAdmin: boolean; money: (c: number | null | undefined, cur?: string) => string }) {
  const { timezone } = useOrganizationLocale();
  const [scope, setScope] = useState<"all" | "month">("all");
  const recon = trpc.ledger.reconciliation.useQuery(scope === "all" ? {} : { month }, { retry: false, enabled: scope === "all" || month !== "" });
  const source = trpc.ledger.kpiSource.useQuery(undefined, { retry: false });
  const switcher = trpc.ledger.switchKpiSource.useMutation();
  const utils = trpc.useUtils();
  const [confirm, setConfirm] = useState<"LEDGER" | "LEGACY" | null>(null);
  const [error, setError] = useState("");
  const r = recon.isError || recon.isFetching ? undefined : recon.data;
  const doSwitch = async () => {
    if (!confirm) return;
    setError("");
    try {
      await switcher.mutateAsync({ target: confirm });
      setConfirm(null);
      void source.refetch();
      void utils.ledger.summary.invalidate();
      void utils.finance.charges.receivedByOrigin.invalidate();
    } catch (err) {
      setConfirm(null);
      setError(errorText(err, "A fonte dos KPIs não foi alterada."));
      void recon.refetch();
    }
  };
  return (
    <section aria-labelledby="ledger-recon" className={`${panel} space-y-3`}>
      <h2 id="ledger-recon" className="text-lg font-semibold">Conciliação paralela</h2>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <label className="grid min-w-[12rem] gap-1 text-sm font-medium">
          Escopo
          <AppSelect ariaLabel="Escopo da conciliação" value={scope} onValueChange={v => setScope(v as typeof scope)} options={[{ value: "all", label: "Todo o histórico" }, { value: "month", label: `Mês ${month}` }]} />
        </label>
        <Button variant="outline" onClick={() => void recon.refetch()}>Conciliar novamente</Button>
      </div>
      {recon.isLoading ? <p role="status">Conciliando…</p> : null}
      {recon.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível conciliar.</p> : null}
      {r ? (
        <>
          <p role="status" className={`rounded-xl border px-3 py-2 text-sm font-medium ${r.status === "MATCHED" ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--danger)] text-[var(--danger)]"}`}>
            {r.status === "MATCHED" ? "Conciliado: documentos e razão conferem." : "Divergência encontrada: a troca dos KPIs para o razão fica bloqueada."}
          </p>
          <ul aria-label="Totais pelos documentos e pelo razão" className="grid min-w-0 gap-2 sm:grid-cols-2">
            {(["CHARGES", "POS"] as const).map(o => (
              <li key={o} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm tabular-nums">
                <span className="flex flex-wrap justify-between gap-2">
                  <strong>{originLabel[o]}</strong>
                  <span className={r.totals[o].matches ? "" : "font-medium text-[var(--danger)]"}>{r.totals[o].matches ? "Confere" : "Diverge"}</span>
                </span>
                <p className={muted}>Verificação documental por origem; valores monetários são exibidos separadamente por moeda.</p>
              </li>
            ))}
          </ul>
          {r.byMethod.some(m => !m.matches) || r.byCurrencyCompare.some(c => !c.matches) ? (
            <ul aria-label="Divergências por forma de pagamento e moeda" className="space-y-1 text-sm">
              {r.byMethod.filter(m => !m.matches).map(m => (
                <li key={`${m.origin}-${m.method}`} className="grid min-w-0 grid-cols-[1fr_auto] items-start gap-2 text-[var(--danger)]">
                  <span className="min-w-0 break-words">{originLabel[m.origin]} · {methodLabel[m.method as keyof typeof methodLabel] ?? m.method}</span>
                  <span>Diverge</span>
                </li>
              ))}
              {r.byCurrencyCompare.filter(c => !c.matches).map(c => (
                <li key={`cur-${c.currency}`} className="grid min-w-0 grid-cols-[1fr_auto] items-start gap-2 text-[var(--danger)]">
                  <span className="min-w-0 break-words">Moeda {c.currency}</span>
                  <span className="min-w-0 break-words tabular-nums">Recebido: {money(c.legacy.receivedCents, c.currency)} / {money(c.ledger.receivedCents, c.currency)} · Estornado: {money(c.legacy.refundedCents, c.currency)} / {money(c.ledger.refundedCents, c.currency)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid min-w-0 gap-2 sm:grid-cols-2" aria-label="Comparação monetária por moeda">{r.byCurrencyCompare.map(c => <article key={c.currency} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm"><h3 className="font-medium">{c.currency} · {c.matches ? "Confere" : "Diverge"}</h3><p className={muted}>Documentos: recebido {money(c.legacy.receivedCents, c.currency)} · estornado {money(c.legacy.refundedCents, c.currency)}</p><p className={muted}>Razão: recebido {money(c.ledger.receivedCents, c.currency)} · estornado {money(c.ledger.refundedCents, c.currency)}</p></article>)}</div>
          <ul aria-label="Verificações por documento" className="space-y-1 text-sm">
            {r.checks.map(c => (
              <li key={c.check} className="grid min-w-0 grid-cols-[1fr_auto] items-start gap-2">
                <span className="min-w-0 break-words">{checkLabel[c.check] ?? c.check}</span>
                <span className={c.count ? "font-medium text-[var(--danger)]" : muted}>{c.count ? `${c.count} (ex.: ${c.sample.slice(0, 3).map(id => id.slice(0, 8)).join(", ")})` : "0"}</span>
              </li>
            ))}
          </ul>
          <p className={muted}>{r.policy}</p>
        </>
      ) : null}
      <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
        <p>
          KPIs do Financeiro lidos de: <strong>{source.isError || !source.data ? "Fonte indisponível" : source.data.kpiSource === "LEDGER" ? "razão de recebimentos" : "documentos (legado)"}</strong>
          {source.data?.switchedAt ? <span className={muted}> · desde {formatOrganizationDate(source.data.switchedAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}</span> : null}
        </p>
        {error ? <p role="alert" className="break-words text-[var(--danger)]">{error}</p> : null}
        {isAdmin ? (
          source.data?.kpiSource === "LEDGER" ? (
            <Button variant="outline" onClick={() => setConfirm("LEGACY")}>Voltar KPIs para os documentos</Button>
          ) : (
            <Button disabled={!source.data || source.isError || !r || !reconciliationClean(r) || scope !== "all"} onClick={() => setConfirm("LEDGER")}>Usar o razão nos KPIs</Button>
          )
        ) : (
          <p className={muted}>Somente administradores trocam a fonte dos KPIs.</p>
        )}
        {isAdmin && source.data?.kpiSource !== "LEDGER" && scope !== "all" ? <p className={muted}>A troca exige a conciliação de todo o histórico.</p> : null}
      </div>
      <FormModal
        open={confirm !== null}
        onOpenChange={o => { if (!o && !switcher.isPending) setConfirm(null); }}
        title={confirm === "LEDGER" ? "Usar o razão nos KPIs" : "Voltar KPIs para os documentos"}
        closeBlocked={switcher.isPending}
        footer={<><Button variant="outline" disabled={switcher.isPending} onClick={() => setConfirm(null)}>Cancelar</Button><Button disabled={switcher.isPending} onClick={() => void doSwitch()}>{switcher.isPending ? "Aplicando…" : "Confirmar"}</Button></>}
      >
        <p className="text-sm">
          {confirm === "LEDGER"
            ? "A API reconcilia todo o histórico novamente; se houver qualquer divergência, a troca é recusada. Os valores exibidos não mudam — muda a fonte."
            : "Os KPIs voltam a ser calculados pelos documentos. O razão continua sendo gravado; nada é apagado."}
        </p>
      </FormModal>
    </section>
  );
}

function SettlementsSection({ month, money }: { month: string; money: (c: number | null | undefined, cur?: string) => string }) {
  const { timezone } = useOrganizationLocale();
  const canOpenCharge = useModuleAvailable("gestao_servicos");
  const [filter, setFilter] = useState<"PENDING" | "SETTLED" | "ALL">("PENDING");
  const [origin, setOrigin] = useState<"ALL" | "CHARGES" | "POS">("ALL");
  const [page, setPage] = useState(1);
  const entries = trpc.ledger.entries.useQuery({ month, settlement: filter === "ALL" ? undefined : filter, origin: origin === "ALL" ? undefined : origin, page }, { retry: false, enabled: month !== "" });
  const [selected, setSelected] = useState<LedgerEntries["items"][number] | null>(null);
  const items = entries.data?.items ?? [];
  return (
    <section aria-labelledby="ledger-settlements" className={`${panel} space-y-3`}>
      <h2 id="ledger-settlements" className="text-lg font-semibold">Movimentações e liquidações</h2>
      <p className={muted}>Conciliação manual: confira o extrato do banco ou da operadora e registre a data do crédito e a taxa cobrada.</p>
      <label className="grid max-w-xs gap-1 text-sm font-medium">
        Mostrar
        <AppSelect ariaLabel="Filtro de liquidação" value={filter} onValueChange={v => { setFilter(v as typeof filter); setPage(1); }} options={[{ value: "PENDING", label: "Aguardando liquidação" }, { value: "SETTLED", label: "Liquidados" }, { value: "ALL", label: "Todos os lançamentos" }]} />
      </label>
      <label className="grid max-w-xs gap-1 text-sm font-medium">Origem<AppSelect ariaLabel="Origem do lançamento" value={origin} onValueChange={v => { setOrigin(v as typeof origin); setPage(1); }} options={[{value:"ALL",label:"Todas"},{value:"CHARGES",label:"Cobranças"},{value:"POS",label:"PDV"}]} /></label>
      {entries.isFetching ? <p role="status">Consultando lançamentos…</p> : null}
      {entries.isError ? <div role="alert" className="text-[var(--danger)]">Não foi possível carregar os recebimentos. <Button variant="outline" onClick={() => void entries.refetch()}>Tentar novamente</Button></div> : null}
      {entries.data && !items.length && !entries.isFetching && !entries.isError ? <p className={muted}>Nenhum lançamento nesta página e filtro.</p> : null}
      <ul className="grid min-w-0 gap-2 lg:grid-cols-2">
        {(!entries.isError ? items : []).map(e => (
          <li key={e.id} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
            <span className="flex min-w-0 flex-wrap justify-between gap-2">
              <strong>{originLabel[e.origin]} · {methodLabel[e.method]}</strong>
              <span className="tabular-nums">{e.kind === "REFUND" ? "− " : ""}{money(e.amountCents, e.currency)}</span>
            </span>
            <span className={muted}>
              {formatOrganizationDate(e.occurredAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}
              {e.recordedVia === "BACKFILL" ? " · registro histórico" : ""}
            </span>
            <span className={muted}>{e.kind === "REFUND" ? "Estorno/reembolso" : e.kind === "REFUND_REVERSAL" ? "Reversão de estorno" : e.settlement ? "Liquidado" : e.settleable ? "Aguardando liquidação" : "Recebimento em caixa"}</span>
            {e.chargeId && canOpenCharge && <Link href={`/finances?chargeId=${encodeURIComponent(e.chargeId)}`} className="inline-flex min-h-11 items-center underline text-[var(--nx-brand-text,var(--accent-primary))]">Consultar cobrança de origem</Link>}
            {e.salesOrderId && <span className="break-all text-xs text-[var(--text-muted)]">Pedido de origem: {e.salesOrderId}</span>}
            {e.settlement ? (
              <span className="tabular-nums">Taxa {money(e.settlement.feeCents, e.currency)} · líquido {money(e.settlement.netCents, e.currency)} · {formatOrganizationDate(e.settlement.settledAt, timezone, "—", { dateStyle: "short" })}{e.settlement.reference ? ` · ${e.settlement.reference}` : ""}</span>
            ) : null}
            {(e.settleable || e.settlement) && <Button variant="outline" className="justify-self-start" disabled={entries.isFetching} onClick={() => setSelected(e)}>{e.settlement ? "Anular liquidação" : "Liquidar"}</Button>}
          </li>
        ))}
      </ul>
      {entries.data && !entries.isError && <div className="flex flex-wrap items-center gap-2 text-sm"><Button variant="outline" disabled={page <= 1 || entries.isFetching} onClick={() => setPage(n => n - 1)}>Anterior</Button><span role="status">Página {page} de {entries.data.pages} · {entries.data.total} lançamentos</span><Button variant="outline" disabled={page >= entries.data.pages || entries.isFetching} onClick={() => setPage(n => n + 1)}>Próxima</Button></div>}
      {selected ? <SettleModal entry={selected} money={money} onClose={() => { setSelected(null); void entries.refetch(); }} /> : null}
    </section>
  );
}

function SettleModal({ entry, money, onClose }: { entry: LedgerEntries["items"][number]; money: (c: number | null | undefined, cur?: string) => string; onClose: () => void }) {
  const settle = trpc.ledger.settle.useMutation();
  const voidIt = trpc.ledger.voidSettlement.useMutation();
  const utils = trpc.useUtils();
  const [fee, setFee] = useState("0,00");
  const { timezone } = useOrganizationLocale();
  const [creditDate, setDate] = useState<string | null>(null);
  const date = creditDate ?? organizationToday(timezone);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [entryKey] = useState(() => key("settle"));
  const [error, setError] = useState("");
  const preview = settlementPreview(entry.amountCents, fee);
  const { confirm: confirmTimezone, checking } = useConfirmedTimezone(true, { date, fee, reference });
  const busy = settle.isPending || voidIt.isPending || checking;
  const done = () => {
    void utils.ledger.summary.invalidate();
    void utils.ledger.alerts.invalidate();
    void utils.ledger.retroactiveChanges.invalidate();
    void utils.expenses.getMonthlyFinancialResult.invalidate();
    void utils.commerce.health.invalidate();
    void utils.finance.charges.receivedByOrigin.invalidate();
    onClose();
  };
  const submit = async () => {
    setError("");
    try {
      if (entry.settlement) {
        if (reason.trim().length < 3) return setError("Informe o motivo da anulação.");
        await voidIt.mutateAsync({ settlementId: entry.settlement.id, reason: reason.trim() });
      } else {
        if (!preview.ok) return setError(preview.error);
        if (!timezone) return setError("Aguarde a confirmação do fuso da empresa.");
        const credit = parseLocalDateTimeInput(`${date}T12:00`, undefined, timezone);
        if (!credit) return setError("Informe uma data válida no fuso da empresa.");
        await confirmTimezone();
        await settle.mutateAsync({ entryId: entry.id, entryKey, feeCents: preview.feeCents, settledAt: credit.toISOString(), ...(reference.trim() ? { reference: reference.trim() } : {}) });
      }
      done();
    } catch (err) {
      setError(errorText(err, "A operação não foi registrada."));
    }
  };
  return (
    <FormModal
      open
      onOpenChange={o => { if (!o && !busy) onClose(); }}
      closeBlocked={busy}
      title={entry.settlement ? "Anular liquidação" : "Liquidar recebimento"}
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button disabled={busy || (!entry.settlement && !timezone)} onClick={() => void submit()}>{busy ? "Registrando…" : entry.settlement ? "Anular" : "Registrar liquidação"}</Button></>}
    >
      <div className="grid min-w-0 gap-3 text-sm">
        <p>{originLabel[entry.origin]} · {methodLabel[entry.method]} · recebido <strong>{money(entry.amountCents, entry.currency)}</strong></p>
        {entry.settlement ? (
          <label className="grid gap-1 font-medium">Motivo da anulação<Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
        ) : (
          <>
            <label className="grid gap-1 font-medium">Data do crédito<Input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
            <label className="grid gap-1 font-medium">Taxa cobrada<Input inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} /></label>
            <label className="grid gap-1 font-medium">Referência do extrato (opcional)<Input value={reference} maxLength={120} onChange={e => setReference(e.target.value)} /></label>
            <p className="tabular-nums" role="status">{preview.ok ? `Líquido creditado: ${money(preview.netCents, entry.currency)}` : preview.error}</p>
          </>
        )}
        {error ? <p role="alert" className="break-words text-[var(--danger)]">{error}</p> : null}
        <p className={muted}>Liquidações nunca são editadas; para corrigir, anule e registre outra.</p>
      </div>
    </FormModal>
  );
}

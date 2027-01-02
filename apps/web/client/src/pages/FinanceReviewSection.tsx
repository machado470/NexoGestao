import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { reconciliationClean } from "./financeReviewChecks";

export type ReviewCheck = { label: string; href: string; state: "review" | "clear" | "unknown"; detail: string };

export function reviewCheck(label: string, href: string, count: number | null | undefined, detail: string): ReviewCheck {
  const valid = typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
  return {label, href, state: !valid ? "unknown" : count === 0 ? "clear" : "review", detail: valid ? count + " · " + detail : "Consulta indisponível ou em atualização"};
}

/** Checklist informativo, não aprova, fecha, bloqueia ou altera o mês (ADR 0007 proposta). */
export function FinanceReviewSection({month}: {month: string}) {
  const recon = trpc.ledger.reconciliation.useQuery({month}, { retry: false, enabled: month !== "" });
  const alerts = trpc.ledger.alerts.useQuery(undefined, {retry:false});
  const retro = trpc.ledger.retroactiveChanges.useQuery({month}, { retry: false, enabled: month !== "" });
  const r = recon.isError || recon.isFetching ? undefined : recon.data;
  const a = alerts.isError || alerts.isFetching ? undefined : alerts.data;
  const t = retro.isError || retro.isFetching ? undefined : retro.data;
  const checks = [
    reviewCheck("Conciliação do mês", "#ledger-recon", r ? reconciliationClean(r) ? 0 : 1 : null, "resultado da verificação"),
    reviewCheck("Liquidações em atraso", "#ledger-alerts", a?.overdueSettlements.count, "alertas atuais da empresa"),
    reviewCheck("Reembolsos pendentes", "#ledger-alerts", a?.pendingRefunds.count, "alertas atuais da empresa"),
    reviewCheck("Contestações abertas", "#ledger-alerts", a?.openDisputes?.count, "alertas atuais da empresa"),
    reviewCheck("Alterações retroativas", "#ledger-retroactive", t?.count, "registros feitos no mês que alteram meses anteriores"),
  ];
  return <section aria-labelledby="finance-review" className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="finance-review" className="text-lg font-semibold">Preparação para conferência mensal</h2><Button variant="outline" size="sm" disabled={recon.isFetching || alerts.isFetching || retro.isFetching} onClick={() => { void recon.refetch(); void alerts.refetch(); void retro.refetch(); }}>Atualizar</Button></div>
    <p className="text-sm text-[var(--text-muted)]">Mês {month}. Checklist somente de leitura; não certifica resultado contábil, não fecha nem bloqueia o período.</p>
    <ul className="divide-y divide-[var(--border-subtle)]">{checks.map(c => <li key={c.label} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3"><div className="min-w-0 flex-1"><p className="font-medium">{c.label}</p><p className="break-words text-xs text-[var(--text-muted)]">{c.detail}</p></div><a href={c.href} className="inline-flex min-h-11 items-center text-sm underline text-[var(--nx-brand-text,var(--accent-primary))]">{c.state === "unknown" ? "Não verificado" : c.state === "clear" ? "Sem ocorrência" : "Revisar"}</a></li>)}</ul>
    <p className="text-xs text-[var(--text-muted)]">Alertas de liquidação, reembolso e contestação são globais, não restritos ao mês escolhido. Fechamento formal depende das regras da ADR 0007.</p>
  </section>;
}

import { Archive, RefreshCw } from "lucide-react";
import { AppPageShell } from "@/components/app-system";
import { ModuleBanner, StateBlock } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { cn } from "@/lib/utils";

/**
 * F2 · Lote 12.1 — relatório de retenção (somente leitura). Mostra, por categoria, quantos registros existem e quantos
 * seriam elegíveis pela regra proposta. Nada é apagado ou anonimizado: as regras são propostas até a decisão.
 */
export const RETENTION_ACTION_LABEL: Record<string, string> = {
  MANTER: "Manter",
  APAGAR: "Apagar (proposta)",
  ANONIMIZAR: "Anonimizar (proposta)",
  AGREGAR: "Agregar e apagar o detalhe (proposta)",
};

const fmt = (n: number) => n.toLocaleString("pt-BR");

export default function RetentionReportPage() {
  const report = trpc.settings.retentionReport.useQuery(undefined, transientReadOptions);
  const groups = report.data
    ? [...new Set(report.data.categories.map(c => c.group))].map(group => ({ group, items: report.data!.categories.filter(c => c.group === group) }))
    : [];

  return (
    <AppPageShell className="operational-mobile-page mobile-module-page min-w-0 gap-4" data-retention-report>
      <ModuleBanner
        title="Retenção de dados"
        description="Quanto existe e quanto seria elegível pela proposta. Somente leitura."
        icon={<Archive className="size-5 stroke-[1.7]" />}
        action={<Button variant="outline" size="icon-lg" aria-label="Atualizar relatório" disabled={report.isFetching} onClick={() => void report.refetch()}><RefreshCw aria-hidden="true" className={cn("size-4", report.isFetching && "animate-spin motion-reduce:animate-none")} /></Button>}
      />
      {report.isLoading ? <StateBlock kind="loading" title="Calculando volumes" /> : null}
      {report.isError ? <StateBlock kind="error" title="Relatório indisponível" description="Não foi possível calcular os volumes agora." action={{ label: "Tentar novamente", onClick: () => void report.refetch() }} /> : null}
      {report.data ? (
        <>
          <section aria-label="Resumo" className="grid min-w-0 gap-3 sm:grid-cols-3">
            <article className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Registros nas categorias</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{fmt(report.data.totals.records)}</p>
            </article>
            <article className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Elegíveis pela proposta</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{fmt(report.data.totals.eligible)}</p>
            </article>
            <article className="rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-soft)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Situação</p>
              <p className="mt-2 text-sm font-semibold">Proposta, sem exclusões</p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">{report.data.notice}</p>
            </article>
          </section>
          {groups.map(({ group, items }) => (
            <section key={group} aria-label={group} className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
              <h2 className="px-1 text-sm font-semibold">{group}</h2>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {items.map(item => (
                  <li key={item.key} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-3">
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium">{item.label}</span>
                      <span className="block break-words text-xs text-[var(--text-muted)]">{item.rule}{item.note ? ` · ${item.note}` : ""}</span>
                    </span>
                    <span className="text-sm tabular-nums text-[var(--text-secondary)]"><span className="sm:hidden">Total: </span>{fmt(item.total)}{item.eligible === null ? " · não vence por idade" : <> · <span className="font-semibold text-[var(--text-primary)]">{fmt(item.eligible)}</span> elegíveis</>}</span>
                    <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs font-medium", item.action === "MANTER" ? "bg-[var(--surface-elevated)] text-[var(--text-secondary)]" : "bg-[var(--accent-soft)] text-[var(--accent-text)]")}>{RETENTION_ACTION_LABEL[item.action]}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section aria-label="Simulação por plano" className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
            <h2 className="px-1 text-sm font-semibold">Simulação por plano</h2>
            <p className="mt-1 px-1 text-xs text-[var(--text-muted)]">Quantos eventos do histórico operacional ficariam fora de cada janela em estudo. É uma hipótese: nenhuma janela está em vigor.</p>
            <ul className="mt-2 grid min-w-0 grid-cols-2 gap-3 px-1 sm:grid-cols-4">
              {report.data.planWindows.map(window => (
                <li key={window.plan} className="min-w-0 py-1">
                  <span className="block text-xs text-[var(--text-secondary)]">{window.plan}, {window.days} dias</span>
                  <span className="block text-lg font-semibold tabular-nums">{fmt(window.outside)}</span>
                </li>
              ))}
            </ul>
          </section>
          <p className="px-1 text-xs text-[var(--text-muted)]">Calculado em {new Date(report.data.evaluatedAt).toLocaleString("pt-BR")}. Prazos legais a confirmar com a assessoria jurídica e contábil.</p>
        </>
      ) : null}
    </AppPageShell>
  );
}

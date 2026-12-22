import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";

import {
  AppEmptyState,
  AppSectionCard,
  AppSelect,
  AppStatusBadge,
} from "@/components/app-system";
import {
  AppFiltersBar,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import type { AppRouter } from "../../../server/routers";

type Outbox = inferRouterOutputs<AppRouter>["operations"]["tenantOutbox"];
type OutboxEvent = Outbox["events"]["items"][number];
type Filter = NonNullable<Outbox["filters"]["status"]>;

export const outboxStatusLabels: Record<Filter, string> = {
  PENDING: "Pendente",
  RETRY: "Aguardando nova tentativa",
  PROCESSING: "Em processamento",
  PROCESSED: "Processado",
  FAILED: "Falhou",
  STALLED: "Processamento interrompido",
  DELAYED: "Atrasado",
};

const statusTone: Record<OutboxEvent["status"], "neutral" | "success" | "warning" | "danger"> = {
  PENDING: "neutral",
  RETRY: "warning",
  PROCESSING: "neutral",
  PROCESSED: "success",
  FAILED: "danger",
};

/** "2026-12-01" (local) → ISO instant at local midnight; `endOfDay` moves to the next midnight. */
export function localDayToIso(day: string, endOfDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d + (endOfDay ? 1 : 0));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function formatDuration(ms: number | null) {
  if (ms === null) return "Nenhum evento aguardando";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "menos de 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} dias`;
}

function formatInstant(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

const muted = "text-xs text-[var(--text-secondary)]";

/**
 * ECOM-21 — saúde da Outbox da empresa. Somente leitura: não há reenvio nem reprocessamento aqui;
 * as novas tentativas continuam exclusivamente com o processador existente.
 */
export function OutboxHealthSection() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [eventType, setEventType] = useState("");
  const [status, setStatus] = useState<Filter | "ALL">("ALL");
  const [page, setPage] = useState(1);
  const typeValid = eventType === "" || /^[A-Z][A-Z0-9_]{0,79}$/.test(eventType);
  const input = {
    from: localDayToIso(from),
    to: localDayToIso(to, true),
    eventType: eventType && typeValid ? eventType : undefined,
    status: status === "ALL" ? undefined : status,
    page,
  };
  const outbox = trpc.operations.tenantOutbox.useQuery(input, { placeholderData: previous => previous });
  const data = outbox.data;
  const update = (fn: () => void) => {
    fn();
    setPage(1);
  };

  return (
    <AppSectionBlock
      title="Fila de eventos (Outbox)"
      subtitle="Eventos internos da sua empresa: pendências, falhas, tentativas e atrasos. Painel apenas para consulta."
      compact
    >
      <AppSectionCard className="space-y-4 p-3">
        <AppFiltersBar>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>De</span>
            <Input type="date" value={from} onChange={e => update(() => setFrom(e.target.value))} />
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>Até</span>
            <Input type="date" value={to} onChange={e => update(() => setTo(e.target.value))} />
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>Tipo de evento</span>
            <AppSelect
              ariaLabel="Tipo de evento"
              value={eventType || "ALL"}
              onValueChange={v => update(() => setEventType(v === "ALL" ? "" : v))}
              options={[
                { value: "ALL", label: "Todos" },
                ...(data?.byType ?? []).map(t => ({ value: t.eventType, label: t.eventType })),
                ...(eventType && !data?.byType.some(t => t.eventType === eventType)
                  ? [{ value: eventType, label: eventType }]
                  : []),
              ]}
            />
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span>Situação</span>
            <AppSelect
              ariaLabel="Situação do evento"
              value={status}
              onValueChange={v => update(() => setStatus(v as Filter | "ALL"))}
              options={[
                { value: "ALL", label: "Todas" },
                ...(Object.keys(outboxStatusLabels) as Filter[]).map(value => ({ value, label: outboxStatusLabels[value] })),
              ]}
            />
          </label>
        </AppFiltersBar>
        <p className={muted}>
          Sem datas, mostra os últimos 7 dias (máximo de 31 dias por consulta). Datas no fuso do seu navegador.
        </p>

        {outbox.isLoading ? <AppPageLoadingState description="Carregando a fila de eventos..." /> : null}
        {outbox.error ? (
          <AppPageErrorState
            title="Fila de eventos indisponível"
            description={outbox.error.message || "Não foi possível consultar a fila de eventos desta organização."}
            onAction={() => void outbox.refetch()}
          />
        ) : null}

        {data && !outbox.error ? (
          <>
            <p className={muted}>
              Período {formatInstant(data.period.from)} a {formatInstant(data.period.to)} · consultado em{" "}
              {formatInstant(data.generatedAt)}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <Metric label="Pendentes" value={data.totals.PENDING + data.totals.RETRY} detail={`${data.totals.RETRY} aguardando nova tentativa`} />
              <Metric label="Em processamento" value={data.totals.PROCESSING} />
              <Metric label="Processados" value={data.totals.PROCESSED} />
              <Metric label="Falhas" value={data.totals.FAILED} tone={data.totals.FAILED ? "danger" : undefined} detail={`após ${data.thresholds.maxAttempts} tentativas`} />
              <Metric label="Interrompidos" value={data.stalled} tone={data.stalled ? "warning" : undefined} detail={`travados há mais de ${formatDuration(data.thresholds.lockTimeoutMs)}`} />
              <Metric label="Atrasados" value={data.delayed} tone={data.delayed ? "warning" : undefined} detail={`aguardando há mais de ${formatDuration(data.thresholds.delayAlertMs)}`} />
              <Metric label="Com novas tentativas" value={data.retried} detail={`máximo de ${data.maxAttempts} tentativas`} />
              <Metric label="Maior espera" text={formatDuration(data.maxDelayMs)} />
            </div>
            <p className="text-sm text-[var(--text-primary)]">
              Último processamento bem-sucedido:{" "}
              <strong>
                {data.lastProcessed
                  ? `${formatInstant(data.lastProcessed.at)} (${data.lastProcessed.eventType})`
                  : "nenhum registrado"}
              </strong>
            </p>

            {data.byType.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-sm">
                  <caption className="sr-only">Eventos por tipo</caption>
                  <thead>
                    <tr className="text-left text-xs text-[var(--text-secondary)]">
                      <th className="py-1 pr-3 font-medium">Tipo</th>
                      <th className="py-1 pr-3 text-right font-medium">Total</th>
                      <th className="py-1 pr-3 text-right font-medium">Em aberto</th>
                      <th className="py-1 pr-3 text-right font-medium">Processados</th>
                      <th className="py-1 text-right font-medium">Falhas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byType.map(t => (
                      <tr key={t.eventType} className="border-t border-[var(--border-subtle)]">
                        <td className="py-1.5 pr-3 font-mono text-xs break-all">{t.eventType}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{t.total}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{t.pending}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{t.processed}</td>
                        <td className="py-1.5 text-right tabular-nums">{t.failed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {data.events.items.length === 0 ? (
              <AppEmptyState title="Nenhum evento encontrado" description="Não há eventos para os filtros escolhidos." />
            ) : (
              <ul className="space-y-2" aria-label="Eventos">
                {data.events.items.map(event => (
                  <li key={event.id} className="rounded-md border border-[var(--border-subtle)] p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs break-all text-[var(--text-primary)]">{event.eventType}</span>
                      <div className="flex flex-wrap gap-1.5">
                        <AppStatusBadge label={outboxStatusLabels[event.status]} tone={statusTone[event.status]} />
                        {event.condition ? (
                          <AppStatusBadge label={outboxStatusLabels[event.condition]} tone="warning" />
                        ) : null}
                      </div>
                    </div>
                    <p className={`${muted} mt-1`}>
                      {event.aggregateType} · criado {formatInstant(event.createdAt)} · tentativas {event.attempts}
                      {event.processedAt ? ` · processado ${formatInstant(event.processedAt)}` : ""}
                      {event.status === "PENDING" || event.status === "RETRY" ? ` · disponível ${formatInstant(event.availableAt)}` : ""}
                      {event.lockedAt && event.status === "PROCESSING" ? ` · em processamento desde ${formatInstant(event.lockedAt)}` : ""}
                    </p>
                    {event.error ? (
                      <p className="mt-1 text-xs break-words text-[var(--text-primary)]">
                        <span className="font-medium">Último erro (dados sensíveis ocultados):</span> {event.error}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={muted}>
                {data.events.total} eventos · página {data.events.page} de {data.events.pages}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1 || outbox.isFetching} onClick={() => setPage(p => p - 1)}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" disabled={page >= data.events.pages || outbox.isFetching} onClick={() => setPage(p => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
            <p className={muted}>{data.reprocessing}</p>
          </>
        ) : null}
      </AppSectionCard>
    </AppSectionBlock>
  );
}

function Metric({
  label,
  value,
  text,
  detail,
  tone,
}: {
  label: string;
  value?: number;
  text?: string;
  detail?: string;
  tone?: "warning" | "danger";
}) {
  // Tone marks the card border (and an accessible label); the number keeps the primary text color for WCAG AA.
  const border =
    tone === "danger" ? "border-[var(--danger)]" : tone === "warning" ? "border-[var(--warning)]" : "border-[var(--border-subtle)]";
  return (
    <div className={`min-w-0 rounded-md border p-2.5 ${border}`}>
      <p className={muted}>
        {label}
        {tone ? <span className="sr-only"> (requer atenção)</span> : null}
      </p>
      <p className="text-lg font-semibold tabular-nums text-[var(--text-primary)]">{text ?? value}</p>
      {detail ? <p className={`${muted} break-words`}>{detail}</p> : null}
    </div>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { AppSelect } from "@/components/app-system";
import type { ReportRuns, ReportSchedule, ReportScheduleInput } from "@shared/ledger";

const panel = "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
const muted = "text-sm text-[var(--text-muted)]";
export const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const FREQUENCY_LABEL = { DAILY: "Diário", WEEKLY: "Semanal", MONTHLY: "Mensal" } as const;
const STATUS_LABEL: Record<string, string> = {
  "IN_APP:SENT": "no app",
  "EMAIL:SENT": "por e-mail",
  "EMAIL:EMAIL_DISABLED": "e-mail desligado",
  "IN_APP:NOT_ELIGIBLE": "sem permissão",
  "EMAIL:NOT_ELIGIBLE": "sem permissão",
  "IN_APP:SKIPPED_EMPTY": "sem movimento",
  "EMAIL:SKIPPED_EMPTY": "sem movimento",
};

/** Human description of when the report runs (pure, tested). */
export function scheduleDescription(s: Pick<ReportSchedule, "frequency" | "hourLocal" | "weekday" | "monthDay">) {
  const hour = `${String(s.hourLocal).padStart(2, "0")}:00`;
  if (s.frequency === "DAILY") return `Todo dia às ${hour}, com o dia anterior`;
  if (s.frequency === "WEEKLY") return `Toda ${WEEKDAYS[s.weekday ?? 1]} às ${hour}, com os 7 dias anteriores`;
  return `Todo dia ${s.monthDay ?? 1} às ${hour}, com o mês anterior`;
}

/** Form state → API input (pure, tested): only the fields of the chosen frequency; recipients with no channel dropped. */
export function toScheduleInput(f: ReportScheduleInput): ReportScheduleInput {
  const { weekday, monthDay, ...rest } = f;
  return {
    ...rest,
    ...(f.frequency === "WEEKLY" ? { weekday: weekday ?? 1 } : {}),
    ...(f.frequency === "MONTHLY" ? { monthDay: monthDay ?? 1 } : {}),
    recipients: f.recipients.filter(r => r.inApp || r.email || r.immediateAlerts),
  };
}

/** Delivery counts of a run in words (pure, tested). */
export function deliverySummary(d: ReportRuns["runs"][number]["deliveries"]) {
  return Object.entries(d)
    .map(([k, n]) => `${n} ${STATUS_LABEL[k] ?? k.toLowerCase()}`)
    .join(" · ");
}

/**
 * §32 (AUD-24) — relatório financeiro automático: resumo do período (autoridade financeira), alertas de liquidação e
 * reembolso e diagnóstico do razão, entregue como notificação interna pela Outbox. E-mail externo desligado.
 */
export function ReportScheduleSection({ isAdmin }: { isAdmin: boolean }) {
  const { timezone } = useOrganizationLocale();
  const schedule = trpc.ledger.reportSchedule.useQuery(undefined, { retry: false });
  const runs = trpc.ledger.reportRuns.useQuery(undefined, { retry: false });
  const save = trpc.ledger.updateReportSchedule.useMutation();
  const preview = trpc.ledger.previewReport.useMutation();
  const [form, setForm] = useState<ReportScheduleInput | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const s = schedule.data;
  useEffect(() => {
    if (!s) return;
    setForm({
      enabled: s.enabled, frequency: s.frequency, hourLocal: s.hourLocal, weekday: s.weekday ?? 1, monthDay: s.monthDay ?? 1,
      includeSummary: s.includeSummary, includeAlerts: s.includeAlerts, includeDiagnostics: s.includeDiagnostics, skipWhenEmpty: s.skipWhenEmpty,
      recipients: s.options.map(o => {
        const r = s.recipients.find(x => x.userId === o.userId);
        return { userId: o.userId, inApp: r?.inApp ?? false, email: r?.email ?? false, immediateAlerts: r?.immediateAlerts ?? false };
      }),
    });
  }, [s?.updatedAt, s?.configured]);
  const set = (patch: Partial<ReportScheduleInput>) => { setSaved(false); setForm(f => (f ? { ...f, ...patch } : f)); };
  const setRecipient = (userId: string, patch: Partial<ReportScheduleInput["recipients"][number]>) =>
    set({ recipients: (form?.recipients ?? []).map(r => (r.userId === userId ? { ...r, ...patch } : r)) });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setError("");
    try {
      await save.mutateAsync(toScheduleInput(form));
      setSaved(true);
      await Promise.all([schedule.refetch(), runs.refetch()]);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Não foi possível salvar o relatório automático.");
    }
  };
  const nameOf = (userId: string) => {
    const o = s?.options.find(x => x.userId === userId);
    return `${o?.name ?? "Usuário sem nome"} (${o?.role === "ADMIN" ? "administrador" : "gerente"})`;
  };
  const check = (label: string, checked: boolean, onChange: (v: boolean) => void, disabled = !isAdmin) => (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span className="min-w-0 break-words">{label}</span>
    </label>
  );
  return (
    <section aria-labelledby="report-schedule" className={`${panel} space-y-3`}>
      <h2 id="report-schedule" className="text-lg font-semibold">Relatório financeiro automático</h2>
      <p className={muted}>
        Resumo do período a partir dos recebimentos registrados, alertas de liquidação e reembolso e situação do razão, entregue como
        notificação no app aos administradores e gerentes escolhidos. Horários no fuso da empresa ({s?.timeZone ?? timezone}).
      </p>
      {schedule.isLoading ? <p role="status">Carregando…</p> : null}
      {schedule.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o relatório automático.</p> : null}
      {s && form ? (
        <>
          <p className="text-sm font-medium">
            {s.enabled ? `Ativo — ${scheduleDescription(s)}.` : "Desativado."}
            {s.nextDueAt ? ` Próximo envio: ${formatOrganizationDate(s.nextDueAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}.` : ""}
          </p>
          <form onSubmit={e => void submit(e)} className="grid min-w-0 gap-3">
            {check("Enviar relatório automático", form.enabled, v => set({ enabled: v }))}
            {isAdmin ? (
            <div className="grid min-w-0 gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-sm font-medium">
                Frequência
                <AppSelect ariaLabel="Frequência do relatório" value={form.frequency} onValueChange={v => set({ frequency: v as ReportScheduleInput["frequency"] })} options={Object.entries(FREQUENCY_LABEL).map(([value, label]) => ({ value, label }))} />
              </label>
              {form.frequency === "WEEKLY" ? (
                <label className="grid gap-1 text-sm font-medium">
                  Dia da semana
                  <AppSelect ariaLabel="Dia da semana do relatório" value={String(form.weekday ?? 1)} onValueChange={v => set({ weekday: Number(v) })} options={WEEKDAYS.map((label, i) => ({ value: String(i), label }))} />
                </label>
              ) : null}
              {form.frequency === "MONTHLY" ? (
                <label className="grid gap-1 text-sm font-medium">
                  Dia do mês
                  <AppSelect ariaLabel="Dia do mês do relatório" value={String(form.monthDay ?? 1)} onValueChange={v => set({ monthDay: Number(v) })} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />
                </label>
              ) : null}
              <label className="grid gap-1 text-sm font-medium">
                Horário
                <AppSelect ariaLabel="Horário do relatório" value={String(form.hourLocal)} onValueChange={v => set({ hourLocal: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, "0")}:00` }))} />
              </label>
            </div>
            ) : null}
            <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2">
              <legend className="mb-1 text-sm font-medium">Conteúdo</legend>
              {check("Resumo dos recebimentos do período", form.includeSummary, v => set({ includeSummary: v }))}
              {check("Alertas de liquidação e reembolso", form.includeAlerts, v => set({ includeAlerts: v }))}
              {check("Situação do razão e da conciliação", form.includeDiagnostics, v => set({ includeDiagnostics: v }))}
              {check("Não enviar quando não houver movimento nem alerta", form.skipWhenEmpty, v => set({ skipWhenEmpty: v }))}
            </fieldset>
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-1 text-sm font-medium">Destinatários</legend>
              {s.options.length === 0 ? <p className={muted}>Nenhum administrador ou gerente ativo.</p> : null}
              {form.recipients.map(r => (
                <div key={r.userId} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-3">
                  <span className="break-words text-sm font-medium">{nameOf(r.userId)}</span>
                  <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
                    {check("No app", r.inApp, v => setRecipient(r.userId, { inApp: v }))}
                    {check("Alertas imediatos do razão", r.immediateAlerts, v => setRecipient(r.userId, { immediateAlerts: v }))}
                    {check(s.emailDelivery === "DISABLED" ? "E-mail (desligado neste ambiente)" : "E-mail", r.email, v => setRecipient(r.userId, { email: v }))}
                  </div>
                </div>
              ))}
              {s.recipients.some(r => !r.eligible) ? <p role="alert" className="text-sm text-[var(--danger)]">Há destinatários sem permissão ou inativos; eles não recebem nada até serem removidos ou reativados.</p> : null}
            </fieldset>
            <div className="flex flex-wrap gap-2">
              {isAdmin ? <Button type="submit" disabled={save.isPending}>Salvar relatório automático</Button> : null}
              <Button type="button" variant="outline" disabled={preview.isPending} onClick={() => preview.mutate()}>Ver prévia</Button>
            </div>
            {!isAdmin ? <p className={muted}>Somente administradores alteram a agenda e os destinatários.</p> : null}
            {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
            {saved ? <p role="status">Relatório automático salvo e registrado na auditoria.</p> : null}
          </form>
          {preview.data ? (
            <article aria-label="Prévia do relatório" className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
              <h3 className="font-medium">{preview.data.notification.title}</h3>
              <p className="mt-1 break-words">{preview.data.notification.message}</p>
            </article>
          ) : null}
          {preview.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível gerar a prévia.</p> : null}
          <h3 className="font-medium">Últimos envios</h3>
          {runs.data && !runs.data.runs.length && !runs.data.pending.length ? <p className={muted}>Nenhum relatório enviado ainda.</p> : null}
          <ul className="grid min-w-0 gap-2">
            {runs.data?.pending.map(p => (
              <li key={p.periodKey} className="rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                Na fila ({p.status === "FAILED" ? "falhou — verifique a saúde operacional" : p.status === "RETRY" ? `nova tentativa ${p.attempts}` : "aguardando"})
              </li>
            ))}
            {runs.data?.runs.map(r => (
              <li key={r.id} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                <strong className="break-words">{r.title}</strong>
                <span className={muted}>
                  {formatOrganizationDate(r.createdAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}
                  {r.outbox && r.outbox.attempts > 1 ? ` · ${r.outbox.attempts} tentativas` : ""}
                </span>
                <span>{deliverySummary(r.deliveries) || "Nenhum destinatário"}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

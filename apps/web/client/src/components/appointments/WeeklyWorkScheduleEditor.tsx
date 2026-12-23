import { useId } from "react";
import { Clock, Plus, Trash2 } from "lucide-react";
import { AppInput } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { emptyWorkWeek, parseWorkSchedule, weekdayLabels, type WorkScheduleDraft } from "@/lib/weekly-work-schedule";

export function WeeklyWorkScheduleEditor({ value, onChange }: {
  value: WorkScheduleDraft | null | undefined;
  onChange: (value: WorkScheduleDraft | null) => void;
}) {
  const id = useId();
  const parsed = parseWorkSchedule(value);
  const updateDay = (weekday: number, intervals: WorkScheduleDraft[number]["intervals"]) => {
    if (value) onChange(value.map(day => day.weekday === weekday ? { ...day, intervals } : day));
  };
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-xl border border-[var(--modal-section-border)] bg-[var(--modal-section-bg)] p-3">
      <h3 id={id} className="flex items-center gap-2 text-base font-semibold"><Clock aria-hidden="true" className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />Jornada semanal</h3>
      <p className="text-sm text-[var(--text-secondary)]">Horários locais da empresa. Lacunas entre períodos são pausas. Divida jornadas noturnas à meia-noite (24:00 no fim do primeiro dia e 00:00 no início do seguinte).</p>
      {value === undefined ? <p role="alert" className="text-sm text-[var(--text-secondary)]">Jornada não recebida ou inválida. Recarregue os dados antes de configurar.</p>
      : value === null ? <div className="space-y-2">
        <p className="text-sm text-[var(--text-secondary)]">Jornada não configurada. Defina os horários para mostrar a disponibilidade.</p>
        <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => onChange(emptyWorkWeek())}>Configurar jornada</Button>
      </div> : <>
        <p className="text-xs text-[var(--text-muted)]">Adicione períodos aos dias trabalhados. Dias sem períodos serão salvos como folgas explícitas. Nenhum horário é preenchido automaticamente.</p>
        {value.map(day => {
          const label = weekdayLabels[day.weekday - 1];
          return <fieldset key={day.weekday} className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
            <legend className="px-1 text-sm font-semibold">{label}</legend>
            {day.intervals.length === 0 && <p className="text-sm text-[var(--text-secondary)]">Folga</p>}
            {day.intervals.map((period, index) => <div key={index} className="grid min-w-0 grid-cols-2 gap-2">
              {(["start", "end"] as const).map(field => <label key={field} className="min-w-0 space-y-1 text-xs text-[var(--text-secondary)]">
                <span>{field === "start" ? "Entrada" : "Saída"} {index + 1}</span>
                <AppInput type="text" autoComplete="off" placeholder="HH:MM" maxLength={5} className="min-h-11 min-w-0 tabular-nums" value={period[field]} aria-label={label + " " + (field === "start" ? "entrada " : "saída ") + (index + 1)}
                  onChange={event => updateDay(day.weekday, day.intervals.map((item, i) => i === index ? { ...item, [field]: event.target.value } : item))} />
              </label>)}
              <Button type="button" variant="ghost" className="col-span-2 min-h-11 justify-start" aria-label={"Remover período " + (index + 1) + " de " + label} onClick={() => updateDay(day.weekday, day.intervals.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" className="size-4" />Remover período</Button>
            </div>)}
            <Button type="button" variant="outline" className="min-h-11 w-full" disabled={day.intervals.length >= 8} onClick={() => updateDay(day.weekday, [...day.intervals, { start: "", end: "" }])}><Plus aria-hidden="true" className="size-4" />Adicionar período</Button>
          </fieldset>;
        })}
        {parsed.ok ? <p role="status" className="text-sm font-semibold">Jornada semanal planejada: {Math.floor(parsed.minutes / 60)} h {parsed.minutes % 60} min</p> : <p role="alert" className="text-sm text-[var(--text-secondary)]">{parsed.error}</p>}
        <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => onChange(null)}>Remover configuração da jornada</Button>
      </>}
      <p className="text-xs text-[var(--text-muted)]">O cálculo de horários livres e ocupação será integrado em uma etapa posterior.</p>
    </section>
  );
}

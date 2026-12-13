export const weekdayLabels = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"] as const;
export type WorkScheduleDraft = Array<{ weekday: number; intervals: Array<{ start: string; end: string }> }>;
export type WorkSchedule = { version: 1; days: Array<{ weekday: number; intervals: Array<{ startMinute: number; endMinute: number }> }> };
export type ScheduleParseResult = { ok: true; value: WorkSchedule | null; minutes: number } | { ok: false; error: string };

export const emptyWorkWeek = (): WorkScheduleDraft => weekdayLabels.map((_, index) => ({ weekday: index + 1, intervals: [] }));

function clockMinute(value: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return minute < 60 && (hour < 24 || (hour === 24 && minute === 0)) ? hour * 60 + minute : null;
}
function clockText(minute: number): string {
  return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
}

export function parseWorkSchedule(draft: WorkScheduleDraft | null | undefined): ScheduleParseResult {
  if (draft === undefined) return { ok: false, error: "Jornada não recebida ou inválida. Recarregue o cadastro." };
  if (draft === null) return { ok: true, value: null, minutes: 0 };
  if (draft.length !== 7 || new Set(draft.map(day => day.weekday)).size !== 7 || draft.some(day => !Number.isInteger(day.weekday) || day.weekday < 1 || day.weekday > 7))
    return { ok: false, error: "Informe os sete dias da semana." };
  const days: WorkSchedule["days"] = [];
  let minutes = 0;
  for (const day of draft) {
    const intervals: WorkSchedule["days"][number]["intervals"] = [];
    const label = weekdayLabels[day.weekday - 1];
    if (day.intervals.length > 8) return { ok: false, error: label + ": máximo de oito períodos." };
    for (const period of day.intervals) {
      const startMinute = clockMinute(period.start);
      const endMinute = clockMinute(period.end);
      if (startMinute === null || endMinute === null || startMinute >= endMinute)
        return { ok: false, error: label + ": informe início e fim válidos em HH:MM; o fim deve ser posterior ao início." };
      intervals.push({ startMinute, endMinute });
    }
    intervals.sort((a, b) => a.startMinute - b.startMinute);
    if (intervals.some((item, index) => index > 0 && item.startMinute < intervals[index - 1].endMinute))
      return { ok: false, error: label + ": há períodos sobrepostos." };
    minutes += intervals.reduce((sum, item) => sum + item.endMinute - item.startMinute, 0);
    days.push({ weekday: day.weekday, intervals });
  }
  days.sort((a, b) => a.weekday - b.weekday);
  return { ok: true, value: { version: 1, days }, minutes };
}

/** Preserve the distinction between explicit null and absent/malformed data. Never overwrite an unknown source. */
export function readWorkSchedule(raw: unknown): WorkScheduleDraft | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Partial<WorkSchedule>;
  if (value.version !== 1 || !Array.isArray(value.days) || value.days.length !== 7) return undefined;
  const draft: WorkScheduleDraft = [];
  for (const day of value.days) {
    if (!day || !Number.isInteger(day.weekday) || !Array.isArray(day.intervals) || day.intervals.length > 8) return undefined;
    const intervals: WorkScheduleDraft[number]["intervals"] = [];
    for (const item of day.intervals) {
      if (!item || !Number.isInteger(item.startMinute) || !Number.isInteger(item.endMinute) || item.startMinute < 0 || item.endMinute > 1440 || item.startMinute >= item.endMinute) return undefined;
      intervals.push({ start: clockText(item.startMinute), end: clockText(item.endMinute) });
    }
    draft.push({ weekday: day.weekday, intervals });
  }
  const result = parseWorkSchedule(draft);
  if (!result.ok || !result.value) return undefined;
  return result.value.days.map(day => ({ weekday: day.weekday, intervals: day.intervals.map(item => ({ start: clockText(item.startMinute), end: clockText(item.endMinute) })) }));
}
export function sameWorkSchedule(a: WorkScheduleDraft | null | undefined, b: WorkScheduleDraft | null | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

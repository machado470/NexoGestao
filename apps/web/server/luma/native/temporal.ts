/**
 * Luma Language — gramática de expressões de tempo (L1-C).
 *
 * Reconhece expressões em palavras já normalizadas e devolve o tipo de período e a posição na
 * pergunta (para ligar o período à capacidade mais próxima em perguntas compostas). As datas civis
 * são calculadas no fuso da organização (`zonedDayRange`), não no do servidor.
 */
import type { LumaPeriodKind } from "./types";

export type TemporalMatch = { kind: LumaPeriodKind; start: number; end: number };
type Candidate = TemporalMatch & { priority: number };

/** Expressões em ordem de prioridade: a mais longa vence quando começa no mesmo lugar. */
const EXPRESSIONS: ReadonlyArray<{ words: string[]; kind: LumaPeriodKind }> = [
  { words: ["proximos", "7", "dias"], kind: "proximos_7_dias" },
  { words: ["proximos", "sete", "dias"], kind: "proximos_7_dias" },
  { words: ["proximos", "dias"], kind: "proximos_7_dias" },
  { words: ["semana", "que", "vem"], kind: "proxima_semana" },
  { words: ["proxima", "semana"], kind: "proxima_semana" },
  { words: ["semana", "passada"], kind: "semana_passada" },
  { words: ["ultima", "semana"], kind: "semana_passada" },
  { words: ["semana", "anterior"], kind: "semana_passada" },
  { words: ["mes", "que", "vem"], kind: "proximo_mes" },
  { words: ["proximo", "mes"], kind: "proximo_mes" },
  { words: ["mes", "passado"], kind: "mes_passado" },
  { words: ["ultimo", "mes"], kind: "mes_passado" },
  { words: ["mes", "anterior"], kind: "mes_passado" },
  { words: ["ano", "que", "vem"], kind: "ano" },
  { words: ["ano", "passado"], kind: "ano" },
  { words: ["este", "ano"], kind: "ano" },
  { words: ["esse", "ano"], kind: "ano" },
  { words: ["do", "ano"], kind: "ano" },
  { words: ["no", "ano"], kind: "ano" },
  { words: ["anual"], kind: "ano" },
  { words: ["semana", "atual"], kind: "semana_atual" },
  { words: ["esta", "semana"], kind: "semana_atual" },
  { words: ["essa", "semana"], kind: "semana_atual" },
  { words: ["nesta", "semana"], kind: "semana_atual" },
  { words: ["nessa", "semana"], kind: "semana_atual" },
  { words: ["desta", "semana"], kind: "semana_atual" },
  { words: ["dessa", "semana"], kind: "semana_atual" },
  { words: ["da", "semana"], kind: "semana_atual" },
  { words: ["na", "semana"], kind: "semana_atual" },
  { words: ["semanal"], kind: "semana_atual" },
  { words: ["mes", "atual"], kind: "mes_atual" },
  { words: ["este", "mes"], kind: "mes_atual" },
  { words: ["esse", "mes"], kind: "mes_atual" },
  { words: ["neste", "mes"], kind: "mes_atual" },
  { words: ["nesse", "mes"], kind: "mes_atual" },
  { words: ["deste", "mes"], kind: "mes_atual" },
  { words: ["desse", "mes"], kind: "mes_atual" },
  { words: ["do", "mes"], kind: "mes_atual" },
  { words: ["no", "mes"], kind: "mes_atual" },
  { words: ["mensal"], kind: "mes_atual" },
  { words: ["hoje"], kind: "hoje" },
  { words: ["agora"], kind: "atual" },
  { words: ["atualmente"], kind: "atual" },
  { words: ["no", "momento"], kind: "atual" },
  { words: ["depois", "de", "amanha"], kind: "data" },
  { words: ["antes", "de", "ontem"], kind: "data" },
  { words: ["fim", "da", "semana"], kind: "intervalo" },
  { words: ["final", "de", "semana"], kind: "intervalo" },
  { words: ["semana"], kind: "semana_atual" },
  { words: ["mes"], kind: "mes_atual" },
  { words: ["ano"], kind: "ano" },
  { words: ["amanha"], kind: "amanha" },
  { words: ["ontem"], kind: "ontem" },
  { words: ["anteontem"], kind: "data" },
];

/** Dias da semana e fim de semana: datas específicas, sem fonte na L1-C (P2 do Codex na #1405). */
const WEEKDAYS = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];

const NUMBER_WORDS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30, sessenta: 60, noventa: 90 };
const RANGE_OPENERS = ["proximos", "proximas", "ultimos", "ultimas"];
const RANGE_UNITS = ["dia", "dias", "semana", "semanas", "mes", "meses", "ano", "anos"];

/**
 * Intervalo com número ("próximos 30 dias", "últimas 2 semanas"): só "próximos 7 dias" tem fonte; o resto
 * vira `intervalo` (sem fonte), nunca "período não informado" (P2 do Codex na #1405).
 */
function rangeAt(tokens: readonly string[], i: number): Candidate | null {
  if (!RANGE_OPENERS.includes(tokens[i])) return null;
  const raw = tokens[i + 1] ?? "";
  const n = /^\d{1,4}$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
  if (n === undefined || !RANGE_UNITS.includes(tokens[i + 2] ?? "")) return null;
  const nextSeven = tokens[i].startsWith("proxim") && n === 7 && tokens[i + 2] === "dias";
  return { kind: nextSeven ? "proximos_7_dias" : "intervalo", start: i, end: i + 3, priority: -1 };
}

const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function findTemporal(tokens: readonly string[]): TemporalMatch[] {
  const candidates: Candidate[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    EXPRESSIONS.forEach((expr, priority) => {
      if (expr.words.every((w, k) => tokens[i + k] === w)) candidates.push({ kind: expr.kind, start: i, end: i + expr.words.length, priority });
    });
    const t = tokens[i];
    if ((/^\d+$/.test(t) || NUMBER_WORDS[t]) && RANGE_UNITS.includes(tokens[i + 1])) {
      candidates.push({ kind: "intervalo", start: i, end: i + 2, priority: 0 });
    }
    const range = rangeAt(tokens, i);
    if (range) candidates.push(range);
    if (WEEKDAYS.includes(t)) candidates.push({ kind: "data", start: i, end: tokens[i + 1] === "feira" ? i + 2 : i + 1, priority: 0 });
    if (t === "fim" && tokens[i + 1] === "de" && tokens[i + 2] === "semana") candidates.push({ kind: "data", start: i, end: i + 3, priority: -1 });
    if (MONTHS.includes(t)) candidates.push({ kind: "data", start: i, end: i + 1, priority: 0 });
    if (/^(19|20)\d{2}$/.test(t)) candidates.push({ kind: "ano", start: i, end: i + 1, priority: 0 });
    if (t === "dia" && /^\d{1,2}$/.test(tokens[i + 1] ?? "")) candidates.push({ kind: "data", start: i, end: i + 2, priority: 0 });
    if (/^\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?$/.test(t)) candidates.push({ kind: "data", start: i, end: i + 1, priority: 0 });
  }
  // A expressão mais longa vence ("da semana que vem" é "semana que vem", não "da semana"); no empate,
  // a mais específica da lista ("na semana passada" é "semana passada", não "na semana").
  candidates.sort((a, b) => b.end - b.start - (a.end - a.start) || a.priority - b.priority || a.start - b.start);
  const chosen: TemporalMatch[] = [];
  for (const c of candidates) {
    if (chosen.every((o) => c.end <= o.start || c.start >= o.end)) chosen.push({ kind: c.kind, start: c.start, end: c.end });
  }
  return chosen.sort((a, b) => a.start - b.start);
}

/** Data civil (AAAA-MM-DD) de um instante no fuso. */
export function civilDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** Diferença (minutos) entre o fuso e UTC naquele instante. Ex.: São Paulo = -180. */
export function timeZoneOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/**
 * Primeiro instante UTC da data civil no fuso (respeita horário de verão).
 *
 * Onde o relógio pula a meia-noite (00:00 → 01:00, como no Chile e no Brasil até 2019), a meia-noite
 * não existe: o dia começa no primeiro instante válido, 01:00 (P2 do Codex na #1405). Os saltos de
 * horário de verão caem em múltiplos de 15 minutos, então a busca em passos de 15 minutos é exata.
 */
export function zonedStartOfDay(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let instant = guess - timeZoneOffsetMinutes(new Date(guess), timeZone) * 60_000;
  // Segunda passada: o deslocamento pode mudar entre o palpite e a meia-noite local.
  instant = guess - timeZoneOffsetMinutes(new Date(instant), timeZone) * 60_000;
  const QUARTER = 15 * 60_000;
  // Caiu no dia anterior (meia-noite inexistente): avança até o primeiro instante do dia pedido.
  for (let k = 0; k < 12 && civilDate(new Date(instant), timeZone) < date; k += 1) instant += QUARTER;
  // Caiu depois do começo do dia: recua enquanto o instante anterior ainda for do mesmo dia.
  for (let k = 0; k < 12 && civilDate(new Date(instant - QUARTER), timeZone) === date; k += 1) instant -= QUARTER;
  return new Date(instant);
}

/** Soma dias a uma data civil (sem fuso: aritmética de calendário). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Dia da semana (0 = domingo) de uma data civil. */
export function weekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Intervalo [início do primeiro dia, fim do último dia] no fuso, em ISO UTC. */
export function zonedDayRange(first: string, last: string, timeZone: string): { from: string; to: string } {
  const from = zonedStartOfDay(first, timeZone);
  const to = new Date(zonedStartOfDay(addDays(last, 1), timeZone).getTime() - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

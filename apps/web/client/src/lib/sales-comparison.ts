type Day = { date: string; registeredCents: number | null; shippedCents: number | null; registeredOrders: number | null; shippedOrders: number | null };

/** Soma os primeiros `days` dias. Dia que ainda não ocorreu (null) não entra. */
export function sumDays(daily: readonly Day[], key: "registeredCents" | "shippedCents", days: number): number {
  return daily.slice(0, days).reduce((total, day) => total + (day[key] ?? 0), 0);
}
export const elapsedDays = (daily: readonly Day[]) => daily.filter(day => day.registeredCents !== null).length;

/**
 * Compara períodos de mesmo tamanho: no mês em andamento, os mesmos dias do mês anterior; no mês
 * fechado, o mês anterior inteiro. Sem base anterior, não há percentual.
 */
export function comparableSales(current: readonly Day[], previous: readonly Day[], key: "registeredCents" | "shippedCents") {
  const elapsed = elapsedDays(current);
  const running = elapsed < current.length;
  const days = running ? Math.min(elapsed, previous.length) : previous.length;
  const now = sumDays(current, key, elapsed), before = sumDays(previous, key, days);
  return { running, days, now, before, changePct: before > 0 ? ((now - before) / before) * 100 : null };
}

/** Melhor dia do mês pelo valor registrado; empate fica com o primeiro. */
export function bestDay(daily: readonly Day[]): Day | null {
  return daily.reduce<Day | null>((best, day) => ((day.registeredCents ?? 0) > (best?.registeredCents ?? 0) ? day : best), null);
}

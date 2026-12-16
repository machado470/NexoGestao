type DatedAppointment = { startsAt?: unknown; scheduledAt?: unknown; status?: unknown };

/**
 * Próximo agendamento de fato: o primeiro a partir de agora que ainda vale.
 * Passados, concluídos e cancelados nunca aparecem como "próximo".
 */
export function upcomingAppointment<T extends DatedAppointment>(items: readonly T[], now: number = Date.now()): T | undefined {
  const time = (item: T) => new Date(String(item.startsAt ?? item.scheduledAt ?? "")).getTime();
  return items
    .filter(item => ["SCHEDULED", "CONFIRMED"].includes(String(item.status ?? "SCHEDULED").toUpperCase()) && time(item) >= now)
    .sort((a, b) => time(a) - time(b))[0];
}

type BalanceCharge = { id?: unknown; balanceCents?: unknown; amountCents?: unknown; amount?: unknown };
/** Saldo oficial (já sem os pagamentos parciais) quando a API o informa; senão, o valor da cobrança. */
export function chargeBalance(charge: BalanceCharge, known?: ReadonlyMap<string, number>): number {
  if (typeof charge.balanceCents === "number") return charge.balanceCents;
  return known?.get(String(charge.id ?? "")) ?? Number(charge.amountCents ?? charge.amount ?? 0);
}

import type { QueryClient } from "@tanstack/react-query";
import { DateTime } from "luxon";

export type OrganizationLocaleValue = { timezone?: string; currency?: string; ready: boolean; stale: boolean };
type Locale = { timezone: string; currency: string };

const ROOT = "organization-locale";
/** A chave leva a pessoa, a empresa e a sessão deste navegador: resposta atrasada de outro escopo nunca chega a este. */
export const organizationLocaleKey = (scope: string) => [ROOT, scope];

type Read = { data?: Locale; isError: boolean; error: unknown };
const statusOf = (error: unknown) => (error as { data?: { httpStatus?: number } } | null)?.data?.httpStatus;
const denied = (error: unknown) => statusOf(error) === 401 || statusOf(error) === 403;

/** Falha passageira mantém o último valor confirmado neste escopo; recusa de acesso apaga. */
export function confirmedLocale({ data, isError, error }: Read): OrganizationLocaleValue {
  if (!data || (isError && denied(error))) return { ready: false, stale: false };
  return { timezone: data.timezone, currency: data.currency, ready: true, stale: isError };
}

/** Lê o fuso. Recusa de acesso tira o valor do cache: uma falha passageira depois dela não o traz de volta. */
export async function readLocale(client: QueryClient, scope: string, fetcher: () => Promise<Locale>): Promise<Locale> {
  try {
    return await fetcher();
  } catch (error) {
    if (denied(error)) client.getQueryCache().find({ queryKey: organizationLocaleKey(scope), exact: true })?.setState({ data: undefined, dataUpdatedAt: 0 });
    throw error;
  }
}

/** Aplica o que acabou de ser salvo, só na sessão que salvou. Devolve falso quando a pessoa ou a empresa já mudou. */
export async function applySavedLocale(client: QueryClient, { saved, current }: { saved: string | undefined; current: string | undefined }, value: Locale): Promise<boolean> {
  if (!saved || saved !== current) return false;
  const exact = { queryKey: organizationLocaleKey(saved), exact: true };
  // Uma leitura iniciada antes da gravação ainda pode trazer o valor antigo.
  const canceled = client.cancelQueries(exact);
  client.setQueryData(exact.queryKey, { timezone: value.timezone, currency: value.currency });
  await canceled;
  void client.invalidateQueries(exact);
  return true;
}

/** Ao trocar de sessão, nada lido para a anterior continua guardado nem chega depois. */
export function discardOtherLocales(client: QueryClient, scope: string | undefined) {
  const filter = { queryKey: [ROOT], predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[1] !== scope };
  void client.cancelQueries(filter);
  client.removeQueries(filter);
}

const NOT_SAVED = "Não foi possível confirmar o fuso da empresa agora. Nada foi salvo, e o que você digitou continua aqui.";

/**
 * Antes de gravar uma data digitada, relê o fuso no servidor. Sem resposta, ou se ele mudou desde que o rascunho foi
 * começado, nada é gravado: a pessoa confere os horários no fuso novo e salva de novo.
 */
export async function confirmTimezone(client: QueryClient, { scope, isCurrent, fetcher, draft, shown }: {
  scope: string | undefined; isCurrent: () => boolean; fetcher: () => Promise<Locale>; draft: string | undefined; shown: string | undefined;
}): Promise<string> {
  if (!scope || !isCurrent()) throw new Error(NOT_SAVED);
  const exact = { queryKey: organizationLocaleKey(scope), exact: true };
  let fresh: Locale;
  try {
    await client.cancelQueries(exact);
    fresh = await client.fetchQuery({ queryKey: exact.queryKey, queryFn: () => readLocale(client, scope, fetcher), staleTime: 0, retry: false });
  } catch {
    throw new Error(NOT_SAVED);
  }
  if (!isCurrent()) throw new Error(NOT_SAVED);
  if (fresh.timezone !== draft || fresh.timezone !== shown) throw new TimezoneChangedError(fresh.timezone);
  return fresh.timezone;
}

export class TimezoneChangedError extends Error {
  constructor(readonly timezone: string) {
    super(`O fuso da empresa mudou para ${timezone}. Nada foi salvo: confira a data e o horário e salve de novo.`);
  }
}

/** Fuso mudou com o formulário aberto: o que foi digitado fica; data e hora não editadas acompanham o mesmo instante. */
export function reprojectDraft<T extends { date: string; time: string }>(draft: T, before: T, projected: T): T {
  const untouched = draft.date === before.date && draft.time === before.time;
  return untouched ? { ...draft, date: projected.date, time: projected.time } : draft;
}

/** Milissegundos até a próxima meia-noite no fuso da empresa. */
export const untilNextDay = (timezone: string, now = new Date()) =>
  DateTime.fromJSDate(now, { zone: timezone }).plus({ days: 1 }).startOf("day").toMillis() - now.getTime();

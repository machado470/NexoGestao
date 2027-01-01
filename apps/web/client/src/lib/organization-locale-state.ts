export type OrganizationLocaleValue = { timezone?: string; currency?: string; ready: boolean; stale: boolean };

const ROOT = "organization-locale";
/** A chave leva a pessoa e a empresa: resposta atrasada de outro escopo nunca chega a este. */
export const organizationLocaleKey = (scope?: string) => (scope === undefined ? [ROOT] : [ROOT, scope]);

type Read = { data?: { timezone: string; currency: string }; isError: boolean; error: unknown };

/** Falha passageira mantém o último valor confirmado neste escopo; recusa de acesso apaga. */
export function confirmedLocale({ data, isError, error }: Read): OrganizationLocaleValue {
  const status = (error as { data?: { httpStatus?: number } } | null)?.data?.httpStatus;
  if (!data || (isError && (status === 401 || status === 403))) return { ready: false, stale: false };
  return { timezone: data.timezone, currency: data.currency, ready: true, stale: isError };
}

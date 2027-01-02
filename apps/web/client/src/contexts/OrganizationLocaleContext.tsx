import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { confirmedLocale, confirmTimezone, organizationLocaleKey, readLocale, TimezoneChangedError, untilNextDay, type OrganizationLocaleValue } from "@/lib/organization-locale-state";
import { isWaitingToRead, useReadAfterWait, waitUntil } from "@/lib/retry-after";

type Locale = Partial<OrganizationLocaleValue> & {
  ready: boolean;
  waiting?: boolean;
  retry?: () => void;
  loading?: boolean;
  /** Relê o fuso no servidor e recusa se ele não for o do rascunho. Use por `useConfirmedTimezone`. */
  confirm?: (draft: string | undefined, shown: string | undefined) => Promise<string>;
};
const OrganizationLocaleContext = createContext<Locale>({ ready: false });
export function OrganizationLocaleProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { sessionScope, isCurrentSession } = useAuth();
  const { client } = trpc.useUtils();
  const queryClient = useQueryClient();
  const scope = sessionScope ?? "";
  const query = useQuery({
    queryKey: organizationLocaleKey(scope),
    queryFn: () => readLocale(queryClient, scope, () => client.settings.displayPreferences.query()),
    enabled: sessionScope !== undefined,
    retry: false,
    // O fuso pode ter mudado em outra aba. O prazo pedido pelo servidor continua valendo (`readGateLink`).
    refetchOnWindowFocus: true,
  });
  useReadAfterWait(query);
  const locale = sessionScope !== undefined ? confirmedLocale(query) : { ready: false, stale: false };

  // "Hoje" muda à meia-noite da empresa, mesmo com a tela parada.
  const [day, setDay] = useState(0);
  const { timezone } = locale as OrganizationLocaleValue;
  useEffect(() => {
    if (!timezone) return;
    const abort = new AbortController();
    void waitUntil(Date.now() + untilNextDay(timezone), abort.signal).then(() => { if (!abort.signal.aborted) setDay(value => value + 1); });
    return () => abort.abort();
  }, [timezone, day]);

  const confirm = useCallback((draft: string | undefined, shown: string | undefined) => confirmTimezone(queryClient, {
    // Sem rede a leitura ficaria parada até a conexão voltar.
    scope: onlineManager.isOnline() ? sessionScope : undefined,
    isCurrent: () => isCurrentSession(sessionScope),
    fetcher: () => client.settings.displayPreferences.query(),
    draft, shown,
  }), [client, isCurrentSession, queryClient, sessionScope]);

  return (
    <OrganizationLocaleContext.Provider
      value={{
        ...locale,
        loading: query.isLoading,
        waiting: isWaitingToRead(query),
        retry: () => void query.refetch(),
        confirm,
      }}
    >
      {children}
    </OrganizationLocaleContext.Provider>
  );
}
export function useOrganizationLocale() {
  return useContext(OrganizationLocaleContext);
}
/**
 * Para formulários que transformam uma data digitada em instante: chame antes de gravar. Guarda o fuso em que o
 * rascunho foi começado; se a empresa mudou de fuso desde então, recusa uma vez e passa a valer o novo.
 */
export function useConfirmedTimezone(open: boolean) {
  const { timezone, confirm } = useOrganizationLocale();
  const draft = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open) draft.current = undefined;
    else draft.current ??= timezone;
  }, [open, timezone]);
  return async () => {
    if (!confirm) throw new Error("Aguarde a confirmação do fuso da empresa.");
    try {
      await confirm(draft.current, timezone);
    } catch (error) {
      if (error instanceof TimezoneChangedError) draft.current = error.timezone;
      throw error;
    }
  };
}
export function OrganizationLocaleStatus() {
  const locale = useOrganizationLocale();
  if (locale.ready && !locale.stale) return null;
  return (
    <div
      role="status"
      className="mb-3 rounded-lg border border-[var(--border-subtle)] p-3 text-sm"
    >
      {locale.ready
        ? `Atualização do fuso da empresa indisponível. Os horários seguem o último fuso confirmado (${locale.timezone}).`
        : locale.loading
          ? "Carregando o fuso da empresa..."
          : "Não foi possível confirmar o fuso da empresa. Horários ficam indisponíveis, e novos horários ficam bloqueados, até a confirmação."}
      {locale.loading ? null : locale.waiting ? (
        <span> Nova tentativa automática em instantes.</span>
      ) : (
        <Button variant="outline" className="ml-2" onClick={locale.retry}>
          Tentar novamente
        </Button>
      )}
    </div>
  );
}

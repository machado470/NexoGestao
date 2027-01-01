import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { confirmedLocale, organizationLocaleKey, type OrganizationLocaleValue } from "@/lib/organization-locale-state";
import { isWaitingToRead, useReadAfterWait } from "@/lib/retry-after";

type Locale = Partial<OrganizationLocaleValue> & {
  ready: boolean;
  waiting?: boolean;
  retry?: () => void;
  loading?: boolean;
};
const OrganizationLocaleContext = createContext<Locale>({ ready: false });
export function OrganizationLocaleProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { isAuthenticated, user } = useAuth();
  const { client } = trpc.useUtils();
  const query = useQuery({
    queryKey: organizationLocaleKey(`${user?.id ?? ""}:${user?.organizationId ?? ""}`),
    queryFn: () => client.settings.displayPreferences.query(),
    enabled: isAuthenticated,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useReadAfterWait(query);
  return (
    <OrganizationLocaleContext.Provider
      value={{
        ...(isAuthenticated ? confirmedLocale(query) : { ready: false, stale: false }),
        loading: query.isLoading,
        waiting: isWaitingToRead(query),
        retry: () => { if (!isWaitingToRead(query)) void query.refetch(); },
      }}
    >
      {children}
    </OrganizationLocaleContext.Provider>
  );
}
export function useOrganizationLocale() {
  return useContext(OrganizationLocaleContext);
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

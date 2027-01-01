import { presentationLabel } from "@/lib/presentation-labels";
import { AccountSecurity } from "@/components/profile/AccountSecurity";
import { getRoleLabel, normalizeRole } from "@/lib/rbac";
import { AccountNavigation } from "@/components/AccountNavigation";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { RefreshCw, UserRound } from "lucide-react";

import {
  AppAlert,
  AppAlertDescription,
  AppAlertTitle,
  AppField,
  AppFieldGroup,
  AppInput,
  AppStatusBadge,
} from "@/components/app-system";
import {
  AppOperationalHeader,
  AppPageErrorState,
  AppPageLoadingState,
  AppPageShell,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/nexo-ui/UserAvatar";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { useAuth } from "@/contexts/AuthContext";
import {
  normalizeArrayPayload,
  normalizeObjectPayload,
} from "@/lib/query-helpers";
import { trpc } from "@/lib/trpc";
import { useModuleAvailable } from "@/lib/commercial-module-gate";

type SessionProfile = {
  id?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  active?: boolean | null;
  personId?: string | null;
  person?: {
    id?: string | null;
    name?: string | null;
    email?: string | null;
    role?: string | null;
    active?: boolean | null;
  } | null;
  organization?: {
    id?: string | null;
    name?: string | null;
    slug?: string | null;
  } | null;
};

type OperationalProfile = {
  personId: string;
  role?: string | null;
  status: string;
  lastActivityAt?: string | null;
  openServiceOrdersCount: number;
  overdueServiceOrdersCount: number;
  todayAppointmentsCount: number;
  futureAppointmentsCount: number;
  dailyServiceOrderCapacity?: number | null;
  dailyAppointmentCapacity?: number | null;
  serviceOrderCapacityUsagePct?: number | null;
  appointmentCapacityUsagePct?: number | null;
  capacityStatus?: string;
  availabilityStatus?: string;
  loadStatus?: string;
  operationalStatus: string;
  priority: string;
  interventionReason: string | null;
  recommendedActionLabel: string | null;
  recommendedActionTarget: string | null;
  operationalSummaryText?: string | null;
  riskSummaryText?: string | null;
  workloadNotes?: string | null;
};

const operationalLabels: Record<string, string> = {
  ACTIVE: "Ativo",
  INACTIVE: "Inativo",
  NORMAL: "Normal",
  IDLE: "Sem carga ativa",
  BUSY: "Carga elevada",
  OVERLOADED: "Sobrecarga",
  "ATENÇÃO": "Em atenção",
  RISCO: "Em risco",
  "CRÍTICO": "Crítico",
};

function present(value: unknown) {
  if (value === null || value === undefined || value === "")
    return "Não informado";
  return String(value);
}

export default function ProfilePage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { isAuthenticated, logout, isLoggingOut } = useAuth();
  const { timezone } = useOrganizationLocale();
  const meQuery = trpc.auth.me.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  // Lote G: o resumo operacional da pessoa é da Gestão de equipe; sem o módulo, o perfil segue sem ele.
  const teamAvailable = useModuleAvailable("gestao_equipe");
  const operationalQuery = trpc.people.myOperationalSummary.useQuery(undefined, {
    enabled: isAuthenticated && teamAvailable,
    retry: false,
  });

  const profile = normalizeObjectPayload<SessionProfile>(meQuery.data);
  const people = normalizeArrayPayload<OperationalProfile>(
    operationalQuery.data?.people
  );
  const personId = profile?.personId ?? profile?.person?.id ?? null;
  const operationalProfile = personId
    ? (people.find(person => person.personId === personId) ?? null)
    : null;

  const name = profile?.name ?? profile?.person?.name ?? null;
  const email = profile?.email ?? profile?.person?.email ?? null;
  const role = profile?.role ?? profile?.person?.role ?? null;
  const normalizedRole = normalizeRole(role);
  const roleLabel = normalizedRole ? getRoleLabel(normalizedRole) : role;
  const organizationName = profile?.organization?.name ?? null;
  const accountStatus = profile?.active ?? profile?.person?.active;

  const refresh = () => {
    void Promise.all([meQuery.refetch(), ...(teamAvailable ? [operationalQuery.refetch()] : [])]);
  };

  const passwordCleared = new URLSearchParams(window.location.search).get("senha") === "anulada";

  return (
    <AppPageShell className={premiumSkin ? "operational-mobile-page mobile-module-page account-page nexo-dash gap-4" : "operational-mobile-page mobile-module-page account-page gap-4 p-3 md:p-5"}>
      {premiumSkin ? null : <MobileModuleHeader
        title="Meu perfil"
        description="Sua conta e seu vínculo com a organização."
        context={organizationName ?? "Dados da conta"}
        onRefresh={refresh}
      />}
      <div className={premiumSkin ? undefined : "hidden md:block"}>
        <AppOperationalHeader
          title={premiumSkin ? "Meu perfil" : name ?? "Perfil"}
          icon={<UserRound />}
          description="Sua conta e seu vínculo com a empresa."
          secondaryActions={
            <Button
              type="button"
              variant="outline"
              disabled={meQuery.isFetching || operationalQuery.isFetching}
              onClick={refresh}
            >
              <RefreshCw className="mr-2 size-4" aria-hidden="true" />
              Atualizar
            </Button>
          }
          contextChips={
            profile && !premiumSkin ? (
              <>
                {roleLabel ? <AppStatusBadge label={roleLabel} /> : null}
                {accountStatus === undefined ||
                accountStatus === null ? null : (
                  <AppStatusBadge label={accountStatus ? "Ativo" : "Inativo"} tone={accountStatus ? "success" : "neutral"} />
                )}
                {organizationName ? (
                  <AppStatusBadge label={organizationName} />
                ) : null}
              </>
            ) : undefined
          }
        />
      </div>

      {premiumSkin && profile ? (
        <section aria-label="Cartão de identidade" className="relative min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
          <div className="flex min-w-0 items-center gap-4">
            <UserAvatar name={name} size={64} />
            <div className="min-w-0 flex-1">
              <p className="break-words text-xl font-bold leading-tight tracking-tight">{present(name)}</p>
              <p className="mt-0.5 break-all text-sm text-[var(--text-secondary)]">{present(email)}</p>
            </div>
          </div>
          <dl className="mt-5 grid min-w-0 grid-cols-2 gap-4 border-t border-[var(--border-subtle)] pt-4">
            <div className="min-w-0"><dt className="text-xs text-[var(--text-secondary)]">Empresa</dt><dd className="mt-0.5 break-words text-sm font-semibold">{present(organizationName)}</dd></div>
            <div className="min-w-0"><dt className="text-xs text-[var(--text-secondary)]">Papel de acesso</dt><dd className="mt-0.5 break-words text-sm font-semibold">{present(roleLabel)}</dd></div>
          </dl>
        </section>
      ) : null}

      <AccountNavigation current="/profile" />
      {passwordCleared ? (
        <p role="status" className="rounded-md border border-[var(--warning)] p-3 text-sm">
          Seu e-mail foi comprovado pelo Google. Por segurança, a senha criada antes disso deixou de valer e as outras sessões foram encerradas. Para criar uma senha, use "Esqueci minha senha" na tela de entrada.
        </p>
      ) : null}

      {isAuthenticated ? (
        <AppSectionBlock
          title="Sessão atual"
          subtitle="Saia da sua conta ao terminar de usar o NexoGestão neste navegador."
        >
          <Button type="button" variant="outline" disabled={isLoggingOut} onClick={() => void logout()}>
            {isLoggingOut ? "Saindo..." : "Sair da conta"}
          </Button>
        </AppSectionBlock>
      ) : null}

      {isAuthenticated ? (
        <AppSectionBlock
          title="Segurança da conta"
          subtitle="Encerre sessões abertas em outros aparelhos ou troque sua senha."
        >
          <AccountSecurity onSignedOut={() => window.location.assign("/login")} />
        </AppSectionBlock>
      ) : null}

      <AppSectionBlock
        title="Identidade"
        subtitle="Confira os dados da sua conta. Estas informações não podem ser editadas aqui."
      >
        {meQuery.isLoading ? (
          <AppPageLoadingState
            title="Carregando identidade"
            description="Consultando os dados da sessão autenticada."
          />
        ) : meQuery.isError ? (
          <AppPageErrorState
            title="Identidade indisponível"
            description="Não foi possível consultar sua conta. Tente novamente."
            actionLabel="Tentar novamente"
            onAction={() => void meQuery.refetch()}
          />
        ) : !profile ? (
          <AppPageErrorState
            title="Dados da conta indisponíveis"
            description="A consulta terminou sem dados utilizáveis para a pessoa autenticada."
            actionLabel="Consultar novamente"
            onAction={() => void meQuery.refetch()}
          />
        ) : (
          <AppFieldGroup>
            <AppField label="Nome" htmlFor="profile-name">
              <AppInput
                id="profile-name"
                value={present(name)}
                readOnly
                aria-readonly="true"
              />
            </AppField>
            <AppField label="E-mail" htmlFor="profile-email">
              <AppInput
                id="profile-email"
                type="email"
                value={present(email)}
                readOnly
                aria-readonly="true"
              />
            </AppField>
            <AppField label="Papel de acesso" htmlFor="profile-role">
              <AppInput
                id="profile-role"
                value={present(roleLabel)}
                readOnly
                aria-readonly="true"
              />
            </AppField>
            <AppField label="Organização" htmlFor="profile-organization">
              <AppInput
                id="profile-organization"
                value={present(organizationName)}
                readOnly
                aria-readonly="true"
              />
            </AppField>
          </AppFieldGroup>
        )}
      </AppSectionBlock>

      <AppSectionBlock
        title="Contexto operacional"
        subtitle="Resumo da sua atividade e orientação para a próxima ação."
      >
        {!teamAvailable ? (
          <AppAlert>
            <AppAlertTitle>Contexto operacional no módulo Gestão de equipe</AppAlertTitle>
            <AppAlertDescription>
              Sua identidade e seus dados de acesso continuam disponíveis.
            </AppAlertDescription>
          </AppAlert>
        ) : operationalQuery.isLoading ? (
          <AppPageLoadingState
            title="Carregando contexto operacional"
            description="Consultando sua atividade na equipe."
          />
        ) : operationalQuery.isError ? (
          <AppPageErrorState
            title="Contexto operacional indisponível"
            description="Seus dados de conta continuam disponíveis, mas o resumo da equipe não pôde ser consultado para esta conta."
            actionLabel="Tentar novamente"
            onAction={() => void operationalQuery.refetch()}
          />
        ) : !personId ? (
          <AppAlert>
            <AppAlertTitle>Vínculo individual não informado</AppAlertTitle>
            <AppAlertDescription>
              Seu acesso ainda não está ligado a um cadastro da equipe. Peça ao
              administrador para fazer essa ligação.
            </AppAlertDescription>
          </AppAlert>
        ) : !operationalProfile ? (
          <AppAlert>
            <AppAlertTitle>Atividade individual indisponível</AppAlertTitle>
            <AppAlertDescription>
              O resumo da equipe não tem dados para a pessoa vinculada à
              sessão.
            </AppAlertDescription>
          </AppAlert>
        ) : (
          <div className="space-y-4">
            <div
              className="flex flex-wrap gap-2"
              aria-label="Situação operacional"
            >
              {[
                ["Situação", operationalProfile.status],
                ["Operação", operationalProfile.operationalStatus],
                ["Prioridade", operationalProfile.priority],
                ["Disponibilidade", operationalProfile.availabilityStatus],
                ["Carga", operationalProfile.loadStatus],
              ].map(([label, value]) => value ? (
                <AppStatusBadge
                  key={label}
                  label={`${label}: ${label === "Prioridade" ? value : operationalLabels[value] ?? presentationLabel(value)}`}
                />
              ) : null)}
            </div>

            <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ["O.S. abertas", operationalProfile.openServiceOrdersCount],
                ["O.S. vencidas", operationalProfile.overdueServiceOrdersCount],
                ["Agenda hoje", operationalProfile.todayAppointmentsCount],
                ["Agenda futura", operationalProfile.futureAppointmentsCount],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3"
                >
                  <p className="text-xs text-[var(--text-muted)]">{label}</p>
                  <p className="mt-1 break-words text-lg font-semibold text-[var(--text-primary)]">
                    {String(value)}
                  </p>
                </div>
              ))}
            </div>

            <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="font-medium text-[var(--text-primary)]">
                  Resumo
                </dt>
                <dd className="mt-1 break-words text-[var(--text-secondary)]">
                  {present(operationalProfile.operationalSummaryText)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="font-medium text-[var(--text-primary)]">
                  Última atividade
                </dt>
                <dd className="mt-1 break-words text-[var(--text-secondary)]">
                  {formatOrganizationDate(
                    operationalProfile.lastActivityAt,
                    timezone,
                    "Não informada"
                  )}
                </dd>
              </div>
            </dl>

            {operationalProfile.recommendedActionLabel ? (
              <AppAlert>
                <AppAlertTitle>
                  {operationalProfile.recommendedActionLabel}
                </AppAlertTitle>
                <AppAlertDescription>
                  <p>{present(operationalProfile.interventionReason)}</p>
                  <p>
                    Destino:{" "}
                    {present(operationalProfile.recommendedActionTarget)}
                  </p>
                  {operationalProfile.riskSummaryText ? (
                    <p>{operationalProfile.riskSummaryText}</p>
                  ) : null}
                </AppAlertDescription>
              </AppAlert>
            ) : (
              <AppAlert>
                <AppAlertTitle>Recomendação não fornecida</AppAlertTitle>
                <AppAlertDescription>
                  Nenhuma recomendação no momento.
                </AppAlertDescription>
              </AppAlert>
            )}
          </div>
        )}
      </AppSectionBlock>

      {operationalProfile ? (
        <ResponsiveDetails title="Capacidade profissional">
          <AppSectionBlock
            title="Capacidade profissional"
            subtitle="Capacidade, uso e observações da sua rotina."
          >
            <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
              {[
                [
                  "Capacidade diária de O.S.",
                  operationalProfile.dailyServiceOrderCapacity,
                ],
                [
                  "Capacidade diária de agenda",
                  operationalProfile.dailyAppointmentCapacity,
                ],
                [
                  "Uso da capacidade de O.S.",
                  operationalProfile.serviceOrderCapacityUsagePct == null ? null : `${operationalProfile.serviceOrderCapacityUsagePct}%`,
                ],
                [
                  "Uso da capacidade de agenda",
                  operationalProfile.appointmentCapacityUsagePct == null ? null : `${operationalProfile.appointmentCapacityUsagePct}%`,
                ],
                ["Estado de capacidade", presentationLabel(operationalProfile.capacityStatus)],
                ["Observações de carga", operationalProfile.workloadNotes],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="font-medium text-[var(--text-primary)]">
                    {label}
                  </dt>
                  <dd className="mt-1 break-words text-[var(--text-secondary)]">
                    {present(value)}
                  </dd>
                </div>
              ))}
            </dl>

          </AppSectionBlock>
        </ResponsiveDetails>
      ) : null}
    </AppPageShell>
  );
}

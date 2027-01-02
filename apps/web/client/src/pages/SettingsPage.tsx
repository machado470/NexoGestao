import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { BaseModal } from "@/components/app-modal-system";
import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import { AccountNavigation } from "@/components/AccountNavigation";
import { ConnectionsMap } from "@/components/ConnectionsMap";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { FormEvent, useEffect, useMemo, useReducer, useState } from "react";
import { Building2, RefreshCw, Settings2 } from "lucide-react";
import { toast } from "sonner";

import {
  AppField,
  AppFieldGroup,
  AppForm,
  AppFormActions,
  AppInput,
  AppSelect,
  AppStatusBadge,
} from "@/components/app-system";
import {
  AppOperationalHeader,
  AppPageErrorState,
  AppPageLoadingState,
  AppPageShell,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { AutomationModeCard } from "@/components/AutomationModeCard";
import { AccessReviewCard } from "@/components/AccessReviewCard";
import { OrganizationAccessSection } from "@/components/OrganizationAccessSection";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { normalizeObjectPayload } from "@/lib/query-helpers";
import { useQueryClient } from "@tanstack/react-query";
import { applySavedLocale } from "@/lib/organization-locale-state";
import { trpc } from "@/lib/trpc";
import {
  hasSettingsChanges,
  initialSettingsDraft,
  settingsConflicts,
  settingsDraftReducer,
} from "@/lib/settings-draft";
import { isValidSettingsTimezone } from "@/lib/settings-validation";
import { timezoneSuggestions } from "@/lib/settings-directory";
import { AppearanceSettings, SettingsDirectory } from "@/components/settings/SettingsDirectory";

type Currency = "BRL" | "USD" | "EUR";

type OrganizationSettings = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: Currency;
};

const EXAMPLE_VISIT = "2027-01-12T13:00:00Z";
const EXAMPLE_AMOUNT_CENTS = 12345;

const conflictLabels = { name: "Nome", timezone: "Fuso horário", currency: "Moeda" } as const;

const currencyOptions = [
  { value: "BRL", label: "Real brasileiro (BRL)" },
  { value: "USD", label: "Dólar americano (USD)" },
  { value: "EUR", label: "Euro (EUR)" },
];

export default function SettingsPage() {
  const [location] = useLocation();
  const teamSection = location === "/settings/access";
  const premiumSkin = isPremiumSkinEnabled();
  const { isAuthenticated, role, sessionScope, isCurrentSession } = useAuth();
  const showConnections = isPremiumSkinEnabled() && isAuthenticated && role === "ADMIN" && !teamSection;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const settingsQuery = trpc.settings.get.useQuery(undefined, {
    enabled: isAuthenticated && !teamSection,
    retry: false,
  });
  const settings = normalizeObjectPayload<OrganizationSettings>(
    settingsQuery.data
  );
  const [draft, dispatch] = useReducer(
    settingsDraftReducer,
    initialSettingsDraft
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const { name, timezone, currency } = draft.values;

  useEffect(() => {
    if (settings) dispatch({ type: "received", values: settings });
  }, [settings?.id, settings?.currency, settings?.name, settings?.timezone]);

  const updateMutation = trpc.settings.update.useMutation({
    onMutate: async () => { const saved = sessionScope; await utils.settings.get.cancel(); return { saved }; },
    onSuccess: (data, _input, context) => {
      // A pessoa ou a empresa mudou enquanto a resposta vinha: nada desta gravação vale para a sessão atual.
      if (!isCurrentSession(context.saved)) return;
      const confirmed = normalizeObjectPayload<OrganizationSettings>(data);
      if (!confirmed) return;
      utils.settings.get.setData(undefined, data);
      dispatch({ type: "confirmed", values: confirmed });
      // O fuso novo vale na hora; a releitura em seguida confere com o servidor.
      void applySavedLocale(queryClient, { saved: context.saved, current: context.saved }, confirmed);
      setReviewOpen(false);
      toast.success("Configurações da empresa salvas.");
    },
    onError: (error, _input, context) => {
      if (!isCurrentSession(context?.saved)) return;
      // API anterior, ainda sem o campo de conferência: a mensagem dela é técnica. O formulário explica o que fazer.
      toast.error(!error.message || error.message.includes("should not exist") ? "Não foi possível salvar as configurações." : error.message);
      // Conflito: traz os valores atuais; o que foi digitado continua no formulário.
      if (error.data?.code === "CONFLICT") void settingsQuery.refetch();
    },
  });

  const timezones = useMemo(timezoneSuggestions, []);
  const hasChanges = hasSettingsChanges(draft);
  const timezoneValid = isValidSettingsTimezone(timezone);
  const hasRequiredValues = name.trim() !== "" && timezoneValid;

  const saved = draft.baseline;
  const conflicts = settingsConflicts(draft);
  const timezoneChanged = Boolean(saved && timezone.trim() !== saved.timezone);
  const currencyChanged = Boolean(saved && currency !== saved.currency);
  const preferenceChanges = saved ? [
    ...(timezoneChanged ? [
      `Fuso horário de ${saved.timezone} para ${timezone.trim()}. A mesma visita de exemplo aparece como ${formatOrganizationDate(EXAMPLE_VISIT, saved.timezone)} no fuso atual e ${formatOrganizationDate(EXAMPLE_VISIT, timezone.trim())} no novo. Os horários gravados das visitas existentes e o fuso das séries já criadas são preservados.`,
    ] : []),
    ...(currencyChanged ? [
      `Moeda de referência de ${saved.currency} para ${currency}. Exemplo de formato no novo padrão: ${formatRecordedMoney(EXAMPLE_AMOUNT_CENTS, currency)}. As cobranças existentes mantêm a moeda e o valor registrados.`,
    ] : []),
  ] : [];

  const saveSettings = () => {
    if (!hasChanges || !hasRequiredValues || updateMutation.isPending) return;
    setReviewOpen(false);
    if (!saved || !draft.seen || conflicts.length) return;
    updateMutation.mutate({
      ...(name.trim() !== saved.name ? { name: name.trim() } : {}),
      ...(timezoneChanged ? { timezone: timezone.trim() } : {}),
      ...(currencyChanged ? { currency } : {}),
      // O que a pessoa tinha visto ao começar a editar, não o que chegou depois numa atualização da tela.
      expected: draft.seen,
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hasChanges || !hasRequiredValues || conflicts.length || updateMutation.isPending) return;
    if (timezoneChanged || currencyChanged) {
      setReviewOpen(true);
      return;
    }
    saveSettings();
  };

  const resetForm = () => {
    if (!settings) return;
    dispatch({ type: "discard" });
    updateMutation.reset();
  };

  const discardGuard = useFormDiscardGuard({
    open: !teamSection,
    dirty: hasChanges,
    blocked: updateMutation.isPending,
    onDiscard: resetForm,
    guardNavigation: true,
  });

  return (
    <AppPageShell data-settings={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page account-page gap-4", premiumSkin ? "nexo-dash min-w-0" : "p-3 md:p-5")}>
      {discardGuard.confirmation}
      <BaseModal
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        title="Confirmar preferências da empresa?"
        size="lg"
        intent="confirm"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setReviewOpen(false)}>Voltar para edição</Button>
            <Button type="button" onClick={saveSettings}>Salvar preferências</Button>
          </>
        }
      >
        {preferenceChanges.map(change => <p key={change} className="mb-3 text-sm">{change}</p>)}
      </BaseModal>
      {premiumSkin ? (
        <section aria-label="Configurações da empresa" className="nexo-dash-hero rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><Settings2 className="size-5" /></span>
            <div className="min-w-0 flex-1 basis-44"><h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">Configurações da empresa</h1><p className="mt-1 text-[13px] text-[var(--text-secondary)]">{teamSection ? "Equipe e acessos." : "Dados e preferências da sua empresa."}</p></div>
            {!teamSection && <Button type="button" variant="outline" className="min-h-11" disabled={settingsQuery.isFetching || updateMutation.isPending} onClick={() => void settingsQuery.refetch()}><RefreshCw aria-hidden="true" className="size-4" />Atualizar</Button>}
          </div>
          {!teamSection && hasChanges && <p role="status" className="mt-3 text-sm text-[var(--warning)]">Alterações não salvas</p>}
        </section>
      ) : <>
      <MobileModuleHeader
        title="Configurações da empresa"
        description={teamSection ? "Equipe e acessos." : "Dados e preferências."}
        context={hasChanges ? "Alterações não salvas" : settings?.name}
      />
      <div className="hidden md:block">
        <AppOperationalHeader
          title="Configurações da empresa"
          description="Defina os dados que orientam o funcionamento da sua empresa."
          primaryAction={!teamSection ? (
            <Button
              type="submit"
              form="organization-settings-form"
              disabled={
                !hasChanges || !hasRequiredValues || conflicts.length > 0 || updateMutation.isPending
              }
            >
              {updateMutation.isPending ? "Salvando..." : "Salvar alterações"}
            </Button>
          ) : undefined}
          secondaryActions={!teamSection ? (
            <Button
              type="button"
              variant="outline"
              disabled={settingsQuery.isFetching || updateMutation.isPending}
              onClick={() => void settingsQuery.refetch()}
            >
              <RefreshCw className="mr-2 size-4" aria-hidden="true" />
              Atualizar
            </Button>
          ) : undefined}
          contextChips={
            settings ? (
              <>
                <AppStatusBadge label={settings.name} />
                {hasChanges ? (
                  <AppStatusBadge label="Alterações não salvas" tone="warning" />
                ) : null}
              </>
            ) : undefined
          }
        />
      </div>
      </>}

      <AccountNavigation current="/settings" />

      <div className={cn("grid min-w-0 gap-4", premiumSkin ? "lg:grid-cols-[19rem_minmax(0,1fr)]" : "lg:grid-cols-[14rem_minmax(0,1fr)]")}>
        {premiumSkin ? <SettingsDirectory current={teamSection ? "access" : "company"} saved={settings && !settingsQuery.isError ? [settings.name, settings.timezone, settings.currency].join(" · ") : null} /> : <nav aria-label="Configurações da empresa" className="flex flex-wrap gap-1 lg:flex-col">
          {[
            { href: "/settings", label: "Dados e preferências", active: !teamSection },
            { href: "/settings/access", label: "Equipe e acessos", active: teamSection },
            { href: "/audit?action=ORGANIZATION_SETTINGS_UPDATED", label: "Histórico de alterações", active: false },
          ].map(({ href, label, active }) => (
            <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn(
              "inline-flex min-h-11 items-center rounded-md border-l-2 px-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
              active ? "border-primary bg-primary/10 text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}>
              {label}
            </Link>
          ))}
        </nav>}
        <div id="settings-company" tabIndex={-1} className={cn("min-w-0 outline-none", premiumSkin && "scroll-mt-24 space-y-4")}>
          {teamSection ? <><AccessReviewCard /><OrganizationAccessSection /></> : (
            <>
              <AppSectionBlock
                title="Dados e preferências"
                subtitle="Estas preferências se aplicam a toda a empresa."
              >
                {settingsQuery.isError && settings ? (
                  <p role="alert" className="mb-4 text-sm text-destructive">
                    Não foi possível atualizar as configurações. Suas edições foram
                    preservadas.
                  </p>
                ) : null}
                {settingsQuery.isLoading ? (
                  <AppPageLoadingState
                    title="Carregando configurações"
                    description="Consultando os dados da empresa."
                  />
                ) : settingsQuery.isError && !settings ? (
                  <AppPageErrorState
                    title="Configurações indisponíveis"
                    description="Não foi possível consultar as configurações. Tente novamente."
                    actionLabel="Tentar novamente"
                    onAction={() => void settingsQuery.refetch()}
                  />
                ) : !settings ? (
                  <AppPageErrorState
                    title="Configurações indisponíveis"
                    description="Não foi possível carregar os dados da empresa. Tente novamente."
                    actionLabel="Consultar novamente"
                    onAction={() => void settingsQuery.refetch()}
                  />
                ) : (
                  <AppForm id="organization-settings-form" onSubmit={handleSubmit}>
                    <AppFieldGroup>
                      <AppField label="Nome da empresa" htmlFor="settings-name">
                        <AppInput
                          id="settings-name"
                          name="name"
                          autoComplete="organization"
                          value={name}
                          onChange={event => {
                            dispatch({
                              type: "edit",
                              values: { name: event.target.value },
                            });
                            updateMutation.reset();
                          }}
                          aria-invalid={name.trim() === ""}
                          aria-describedby={
                            name.trim() === "" ? "settings-name-error" : undefined
                          }
                          disabled={updateMutation.isPending}
                          required
                        />
                        {name.trim() === "" ? (
                          <p
                            id="settings-name-error"
                            className="text-xs text-destructive"
                          >
                            Informe o nome da organização.
                          </p>
                        ) : null}
                      </AppField>

                      <AppField
                        label="Fuso horário"
                        htmlFor="settings-timezone"
                        hint="Define como datas e horários aparecem e como os filtros por dia são aplicados."
                      >
                        <AppInput
                          id="settings-timezone"
                          name="timezone"
                          value={timezone}
                          onChange={event => {
                            dispatch({
                              type: "edit",
                              values: { timezone: event.target.value },
                            });
                            updateMutation.reset();
                          }}
                          placeholder="America/Sao_Paulo"
                          list="settings-timezone-options"
                          autoComplete="off"
                          aria-invalid={!timezoneValid}
                          aria-describedby={
                            !timezoneValid ? "settings-timezone-error" : undefined
                          }
                          disabled={updateMutation.isPending}
                          required
                        />
                        <datalist id="settings-timezone-options">
                          {timezones.map(zone => <option key={zone} value={zone} />)}
                        </datalist>
                        {!timezoneValid ? (
                          <p
                            id="settings-timezone-error"
                            className="text-xs text-destructive"
                          >
                            Informe um fuso horário válido, como America/Sao_Paulo ou
                            UTC.
                          </p>
                        ) : null}
                      </AppField>

                      <AppField
                        label="Moeda da empresa"
                        htmlFor="settings-currency"
                        hint="Define a moeda de referência para novos registros. Cobranças existentes mantêm a moeda em que foram registradas."
                      >
                        <AppSelect
                          id="settings-currency"
                          value={currency}
                          onValueChange={value => {
                            if (updateMutation.isPending) return;
                            dispatch({
                              type: "edit",
                              values: { currency: value as Currency },
                            });
                            updateMutation.reset();
                          }}
                          options={currencyOptions}
                          ariaLabel="Moeda da empresa"
                        />
                      </AppField>

                      <AppField
                        label="Código da empresa"
                        htmlFor="settings-slug"
                        hint="Este campo não pode ser alterado."
                      >
                        <AppInput
                          id="settings-slug"
                          value={settings.slug}
                          readOnly
                          aria-readonly="true"
                        />
                      </AppField>
                    </AppFieldGroup>

                    {conflicts.length ? (
                      <div role="alert" className="space-y-2 rounded-md border border-destructive p-3 text-sm">
                        <p>Outra pessoa alterou o que você está editando. Nada seu foi salvo nem apagado.</p>
                        <ul className="list-disc space-y-1 pl-5">
                          {conflicts.map(({ field, current, typed }) => (
                            <li key={field} className="break-words">
                              {conflictLabels[field]}: agora está “{current}”; você digitou “{typed}”.
                            </li>
                          ))}
                        </ul>
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" variant="outline" className="min-h-11" onClick={() => dispatch({ type: "edit", values: Object.fromEntries(conflicts.map(({ field, current }) => [field, current])) })}>Usar o valor atual</Button>
                          <Button type="button" variant="outline" className="min-h-11" onClick={() => { dispatch({ type: "acknowledge" }); updateMutation.reset(); }}>Manter o que digitei</Button>
                        </div>
                      </div>
                    ) : updateMutation.isError ? (
                      <p role="alert" className="text-sm text-destructive">
                        {updateMutation.error.data?.code === "CONFLICT"
                          ? updateMutation.error.message
                          : updateMutation.error.data?.code === "BAD_REQUEST"
                          ? "O servidor recusou a alteração e nada foi salvo. Se os dados estão certos, atualize a página em alguns minutos: o sistema pode estar sendo atualizado."
                          : "Não foi possível confirmar a alteração. O que você digitou foi mantido; tente novamente."}
                      </p>
                    ) : null}
                    {updateMutation.isSuccess && !hasChanges ? (
                      <p role="status" className="text-sm text-[var(--success)]">
                        Configurações salvas.
                      </p>
                    ) : null}

                    <AppFormActions className="justify-between border-t border-[var(--border-subtle)] pt-4">
                      <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--text-muted)]">
                        <Building2 className="size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">As alterações valem para toda a empresa.</span>
                      </div>
                      <div className="account-form-buttons flex flex-wrap justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={discardGuard.requestClose}
                          disabled={!hasChanges || updateMutation.isPending}
                        >
                          Descartar alterações
                        </Button>
                        <Button
                          type="submit"
                          className={premiumSkin ? "nexo-brand-action min-h-11 rounded-xl" : undefined}
                          disabled={
                            !hasChanges ||
                            !hasRequiredValues ||
                            updateMutation.isPending
                          }
                        >
                          {updateMutation.isPending
                            ? "Salvando..."
                            : "Salvar alterações"}
                        </Button>
                      </div>
                    </AppFormActions>
                  </AppForm>
                )}
              </AppSectionBlock>
              {premiumSkin ? <AppearanceSettings /> : null}
              <p className="text-sm text-[var(--text-muted)] md:hidden" role="status">
                {hasChanges
                  ? "Suas alterações ainda não foram salvas."
                  : "Tudo pronto. Nenhuma alteração pendente."}
              </p>
            </>
          )}
        </div>
      </div>
      {role === "ADMIN" && !teamSection ? <AutomationModeCard /> : null}
              {showConnections ? <ConnectionsMap /> : null}
    </AppPageShell>
  );
}

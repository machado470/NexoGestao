import { PersonalizedPlan } from "@/components/marketing/PersonalizedPlan";
import { AccountNavigation } from "@/components/AccountNavigation";
import { useAuth } from "@/contexts/AuthContext";
import { useMemo, useState } from "react";
import { Boxes, ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { ConfirmModal } from "@/components/app-modal-system";
import {
  AppAlert,
  AppAlertDescription,
  AppAlertTitle,
  AppField,
  AppSelect,
  AppPageShell,
  AppSectionCard,
  AppStatusBadge,
} from "@/components/app-system";
import {
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { Button } from "@/components/ui/button";
import {
  CONFIGURABLE_AUTOMATION_NOTICE,
  formatPlanPrice,
  formatPlanPeriod,
  formatPlanQuota,
  listEnabledPlanFeatures,
  normalizeBillingPlanCatalog,
  type BillingPlanName,
} from "@/lib/billing-plan-catalog";
import { trpc } from "@/lib/trpc";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { ModuleBanner } from "@/components/nexo-ui";
import { ModuleShelf } from "@/components/billing/ModuleShelf";

type SubscriptionStatus =
  | "ACTIVE"
  | "TRIALING"
  | "CANCELED"
  | "PAST_DUE"
  | "SUSPENDED"
  | "NO_SUBSCRIPTION";

const STATUS_PRESENTATION: Record<
  SubscriptionStatus,
  { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral" }
> = {
  ACTIVE: { label: "Ativa", tone: "success" },
  TRIALING: { label: "Em avaliação", tone: "info" },
  CANCELED: { label: "Cancelada", tone: "danger" },
  PAST_DUE: { label: "Pagamento pendente", tone: "warning" },
  SUSPENDED: { label: "Suspensa", tone: "danger" },
  NO_SUBSCRIPTION: { label: "Sem assinatura", tone: "neutral" },
};

const CHECKOUT_PLANS: BillingPlanName[] = ["STARTER", "PRO", "BUSINESS"];
const USAGE_LABELS: Record<string, string> = {
  customers: "Clientes",
  appointments: "Agendamentos",
  messages: "Mensagens",
  serviceOrders: "Ordens de serviço",
  users: "Usuários",
  storage: "Armazenamento",
};

function parseStatus(value: unknown): SubscriptionStatus | null {
  const status = String(value ?? "").toUpperCase();
  return status in STATUS_PRESENTATION ? (status as SubscriptionStatus) : null;
}

function parsePlanName(value: unknown): BillingPlanName | null {
  const name = String(value ?? "").toUpperCase();
  return ["FREE", "STARTER", "PRO", "BUSINESS"].includes(name)
    ? (name as BillingPlanName)
    : null;
}

function formatDate(value: unknown): string {
  if (!value) return "Não informada";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime())
    ? "Não informada"
    : new Intl.DateTimeFormat("pt-BR").format(date);
}

export default function BillingPage() {
  const { role } = useAuth();
  const canManage = role === "ADMIN";
  const premiumSkin = isPremiumSkinEnabled();
  const showModuleRights = premiumSkin && canManage;
  const [checkoutPlan, setCheckoutPlan] = useState<BillingPlanName | null>(null);
  const [requestedPlan] = useState(() => {
    const name = new URLSearchParams(window.location.search).get("plan");
    return name === "STARTER" || name === "PRO" || name === "BUSINESS" ? name : null;
  });
  // Lote L (I-3): módulo vindo da contratação (`CommercialUpgradeNotice`), só para destacar.
  const [requestedModule] = useState(() => {
    const id = new URLSearchParams(window.location.search).get("modulo");
    return id && /^[a-z][a-z0-9_]{1,63}$/.test(id) ? id : null;
  });
  const entitlementsForModule = trpc.billing.entitlements.useQuery(undefined, { enabled: Boolean(requestedModule) || showModuleRights, retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false });
  const requestedModuleName = requestedModule
    ? entitlementsForModule.data?.modules.find(module => module.id === requestedModule)?.name ?? null
    : null;
  const moduleRights = entitlementsForModule.isSuccess && !entitlementsForModule.isFetching && !entitlementsForModule.isError ? entitlementsForModule.data : undefined;
  const [cancelOpen, setCancelOpen] = useState(false);
  const availabilityQuery = trpc.billing.availability.useQuery(undefined, { retry: false });
  const availability = availabilityQuery.isError ? undefined : availabilityQuery.data;
  const canCheckout = (plan: string) => Boolean(availability?.checkoutPlans.some(available => available === plan));
  const plansQuery = trpc.billing.plans.useQuery(undefined, { retry: false });
  const statusQuery = trpc.billing.status.useQuery(undefined, { retry: false });
  const limitsQuery = trpc.billing.limits.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();

  const catalog = useMemo(
    () => normalizeBillingPlanCatalog(plansQuery.data),
    [plansQuery.data]
  );
  const status = parseStatus(statusQuery.data?.status);
  const currentPlanName = parsePlanName(statusQuery.data?.plan);
  const currentPlan = catalog.find(plan => plan.name === currentPlanName) ?? null;
  const [comparisonName, setComparisonName] = useState("");
  const comparisonOptions = catalog.filter(plan => plan.name !== currentPlanName);
  const currentPlanIndex = catalog.findIndex(plan => plan.name === currentPlanName);
  const comparisonPlan = comparisonOptions.find(plan => plan.name === comparisonName)
    ?? catalog[currentPlanIndex + 1] ?? comparisonOptions[0];
  const comparisonKeys = currentPlan && comparisonPlan
    ? [...new Set([...Object.keys(currentPlan.quotas), ...Object.keys(comparisonPlan.quotas)])]
    : [];
  const checkoutOptions = catalog.filter(plan =>
    CHECKOUT_PLANS.includes(plan.name)
  );
  const usage = Object.entries(limitsQuery.data?.usage ?? {}).filter(
    ([key, value]) =>
      key in USAGE_LABELS && value && typeof value === "object"
  ) as Array<[string, { used?: unknown; limit?: unknown; unlimited?: unknown }]>;

  const refresh = () => {
    void Promise.all([
      availabilityQuery.refetch(),
      statusQuery.refetch(),
      plansQuery.refetch(),
      limitsQuery.refetch(),
      // Lote L (I-3): menu, URL direta e seções releem os direitos com o plano novo.
      utils.billing.entitlements.invalidate(),
    ]);
  };

  const checkoutMutation = trpc.billing.checkout.useMutation({
    onSuccess: payload => {
      const destination = payload?.url ?? payload?.checkoutUrl;
      if (destination) {
        window.location.assign(destination);
        return;
      }
      setCheckoutPlan(null);
      toast.success("Assinatura atualizada pelo serviço de assinatura.");
      void Promise.all([
        utils.billing.availability.invalidate(),
        utils.billing.status.invalidate(),
        utils.billing.limits.invalidate(),
        // Lote L (I-3): troca de plano relê os direitos (menu, URL direta e seções na hora).
        utils.billing.entitlements.invalidate(),
      ]);
    },
    onError: error =>
      toast.error(error.message || "Não foi possível abrir o checkout."),
  });

  const cancelMutation = trpc.billing.cancel.useMutation({
    onSuccess: async () => {
      setCancelOpen(false);
      toast.success("Cancelamento confirmado pelo serviço de assinatura.");
      await Promise.all([
        utils.billing.availability.invalidate(),
        utils.billing.status.invalidate(),
        utils.billing.limits.invalidate(),
        // Lote L (I-3): troca de plano relê os direitos (menu, URL direta e seções na hora).
        utils.billing.entitlements.invalidate(),
      ]);
    },
    onError: error =>
      toast.error(error.message || "Não foi possível cancelar a assinatura."),
  });

  const startCheckout = () => {
    if (!checkoutPlan || checkoutPlan === "FREE" || !canCheckout(checkoutPlan)) return;
    checkoutMutation.mutate({
      planName: checkoutPlan,
      successUrl: `${window.location.origin}/billing`,
      cancelUrl: `${window.location.origin}/billing`,
    });
  };

  return (
    <AppPageShell className={cn("gap-4 p-3 md:p-5", premiumSkin && "nexo-dash min-w-0")}>
      {premiumSkin ? (
        <ModuleBanner
          title="Assinatura e planos"
          description="Nexo Modular: seu plano, os módulos e quanto da operação já cabe nele."
          icon={<Boxes />}
          action={<Button type="button" variant="outline" className="min-h-11" onClick={refresh} disabled={availabilityQuery.isFetching || statusQuery.isFetching || plansQuery.isFetching || limitsQuery.isFetching}><RefreshCw className="size-4" aria-hidden="true" />Atualizar</Button>}
        >
          {currentPlan ? <AppStatusBadge label={currentPlan.displayName} /> : null}
          {status ? <AppStatusBadge label={STATUS_PRESENTATION[status].label} tone={STATUS_PRESENTATION[status].tone} /> : null}
        </ModuleBanner>
      ) : <AppOperationalHeader
        title="Assinatura e planos"
        description="Plano e assinatura da organização para utilizar o NexoGestão."
        secondaryActions={
          <Button
            type="button"
            variant="outline"
            onClick={refresh}
            disabled={
              availabilityQuery.isFetching || statusQuery.isFetching || plansQuery.isFetching || limitsQuery.isFetching || (showModuleRights && entitlementsForModule.isFetching)
            }
          >
            <RefreshCw className="mr-2 size-4" aria-hidden="true" />
            Atualizar
          </Button>
        }
        contextChips={
          <>
            {currentPlan ? <AppStatusBadge label={currentPlan.displayName} /> : null}
            {status ? (
              <AppStatusBadge
                label={STATUS_PRESENTATION[status].label}
                tone={STATUS_PRESENTATION[status].tone}
              />
            ) : null}
          </>
        }
      />}

      <AccountNavigation current="/billing" />
      {showModuleRights ? (
        <nav aria-label="Seções da assinatura" className="flex flex-wrap gap-2">
          {([["nexo-module-rights", "Direitos dos módulos"], ["nexo-available-plans", "Planos disponíveis"], ["nexo-personalized-plan", "Personalizar plano"]] as const).map(([id, label]) => (
            <Button key={id} type="button" variant="outline" size="sm" onClick={() => { const target = document.getElementById(id); target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: "start" }); }}>{label}</Button>
          ))}
        </nav>
      ) : null}

      {requestedModule ? (
        <p role="status" data-testid="billing-requested-module" className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3 text-sm text-[var(--text-secondary)]">
          {requestedModuleName ? `Você chegou aqui para contratar ${requestedModuleName}.` : "Você chegou aqui para contratar um módulo."}{" "}
          Escolha abaixo o plano que inclui o módulo.
        </p>
      ) : null}
      {requestedPlan && <AppAlert><AppAlertTitle>Plano selecionado: {catalog.find(p=>p.name===requestedPlan)?.displayName ?? requestedPlan}</AppAlertTitle><AppAlertDescription>Confira o preço oficial abaixo e confirme a contratação quando o checkout estiver disponível.</AppAlertDescription></AppAlert>}

      {!availability || availability.status !== "available" ? (
        <AppAlert role="status">
          <AppAlertTitle>{availability?.status === "simulation" ? "Contratação em demonstração" : "Contratação online indisponível"}</AppAlertTitle>
          <AppAlertDescription>
            {availabilityQuery.isLoading ? "Verificando disponibilidade..." : availability?.status === "disabled" ? "A contratação online está desativada neste ambiente. Seu plano e os limites continuam disponíveis para consulta." : availability?.status === "simulation" ? "Este ambiente simula alterações de plano e não realiza cobranças reais." : "Não foi possível confirmar a disponibilidade da contratação online. Tente atualizar esta página mais tarde."}
          </AppAlertDescription>
        </AppAlert>
      ) : null}

      <AppSectionBlock
        title="Assinatura atual"
        subtitle="Consulte o status, o preço e o período da sua assinatura."
      >
        {statusQuery.isLoading ? (
          <AppPageLoadingState
            title="Carregando assinatura"
            description="Consultando a assinatura da organização autenticada."
          />
        ) : statusQuery.isError ? (
          <AppPageErrorState
            title="Assinatura indisponível"
            description="A fonte oficial de assinatura não pôde ser consultada. Nenhum plano ou status foi presumido."
            onAction={() => void statusQuery.refetch()}
          />
        ) : !status ? (
          <AppPageErrorState
            title="Status não reconhecido"
            description="O serviço retornou um estado fora do contrato conhecido. Ele não foi convertido em assinatura ativa."
            onAction={() => void statusQuery.refetch()}
          />
        ) : status === "NO_SUBSCRIPTION" ? (
          <AppPageEmptyState
            title="Nenhuma assinatura encontrada"
            description="O serviço informou que esta organização não possui assinatura. Isso não foi convertido em uma assinatura ativa."
          />
        ) : (
          <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4", premiumSkin && "grid-cols-2 md:gap-4")}>
            <AppSectionCard className="min-w-0 p-4">
              <p className="text-xs text-[var(--text-muted)]">Plano</p>
              <p className={cn("mt-1 font-semibold text-[var(--text-primary)]", premiumSkin ? "break-words md:text-xl" : "truncate")}>
                {currentPlan?.displayName ?? "Catálogo indisponível"}
              </p>
            </AppSectionCard>
            <AppSectionCard className="min-w-0 p-4">
              <p className="text-xs text-[var(--text-muted)]">Status oficial</p>
              <div className="mt-1">
                <AppStatusBadge
                  label={STATUS_PRESENTATION[status].label}
                  tone={STATUS_PRESENTATION[status].tone}
                />
              </div>
            </AppSectionCard>
            <AppSectionCard className="min-w-0 p-4">
              <p className="text-xs text-[var(--text-muted)]">Preço no catálogo</p>
              <p className={cn("mt-1 break-words font-semibold text-[var(--text-primary)]", premiumSkin && "md:text-2xl tabular-nums")}>
                {currentPlan ? formatPlanPrice(currentPlan.priceCents) : "Não informado"}
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{formatPlanPeriod(currentPlan?.billingInterval)}</p>
            </AppSectionCard>
            <AppSectionCard className="min-w-0 p-4">
              <p className="text-xs text-[var(--text-muted)]">Fim do período atual</p>
              <p className="mt-1 font-semibold text-[var(--text-primary)]">
                {formatDate(statusQuery.data?.currentPeriodEnd)}
              </p>
            </AppSectionCard>
          </div>
        )}

        {!plansQuery.isLoading && plansQuery.isError ? (
          <AppAlert className="mt-4">
            <AppAlertTitle>Preço do catálogo indisponível</AppAlertTitle>
            <AppAlertDescription>
              A assinatura continua visível, mas nenhum preço local foi usado como fallback.
            </AppAlertDescription>
          </AppAlert>
        ) : null}
      </AppSectionBlock>

      {showModuleRights ? (
        <section id="nexo-module-rights" tabIndex={-1} aria-label="Direitos dos módulos" className="min-w-0 scroll-mt-24">
          <AppSectionBlock title="Direitos dos módulos" subtitle="Consulta comercial da organização. Direitos concedidos não comprovam contratação individual nem disponibilidade operacional.">
            {entitlementsForModule.isFetching || entitlementsForModule.isLoading ? (
              <AppPageLoadingState title="Consultando direitos comerciais" />
            ) : entitlementsForModule.isError || !moduleRights ? (
              <AppPageErrorState title="Direitos comerciais indisponíveis" description="Nenhum direito ou estado de aplicação foi presumido." onAction={() => void entitlementsForModule.refetch()} />
            ) : (
              <div className="space-y-4">
                <AppSectionCard className="min-w-0 space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="break-words font-semibold">{moduleRights.plan.name}</h3>
                    <AppStatusBadge tone="neutral" label={moduleRights.enforcement.active ? "Aplicação comercial ativa" : moduleRights.enforcement.mode === "shadow" ? "Modo sombra · sem aplicação" : "Aplicação comercial inativa"} />
                  </div>
                  <p className="break-words text-xs text-[var(--text-secondary)]">Catálogo: {moduleRights.catalogVersion} · Política: {moduleRights.policy.key}</p>
                  <p className="text-sm text-[var(--text-secondary)]">Esta consulta não altera direitos, permissões nem regras de aplicação.</p>
                </AppSectionCard>
                {premiumSkin && moduleRights.modules.length ? <ModuleShelf modules={moduleRights.modules} highlight={requestedModule} /> : moduleRights.modules.length ? (
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {moduleRights.modules.map(module => (
                      <AppSectionCard key={module.id} className="min-w-0 space-y-2 p-4">
                        <h3 className="break-words font-semibold">{module.name}</h3>
                        <AppStatusBadge tone="neutral" label={module.granted ? "Direito concedido" : "Direito não concedido"} />
                        <p className="text-xs text-[var(--text-secondary)]">{module.roleAllowed ? "Papel autorizado no contrato" : "Papel não autorizado no contrato"}</p>
                      </AppSectionCard>
                    ))}
                  </div>
                ) : <AppPageEmptyState title="Nenhum módulo retornado" description="A fonte consultada não retornou módulos para apresentação." />}
              </div>
            )}
          </AppSectionBlock>
        </section>
      ) : null}

      <AppSectionBlock
        title="Uso e limites"
        subtitle="Veja quanto sua empresa já usou dos limites do plano."
      >
        {limitsQuery.isLoading ? (
          <AppPageLoadingState title="Carregando uso e limites" />
        ) : limitsQuery.isError ? (
          <AppPageErrorState
            title="Uso indisponível"
            description="A consulta de quotas falhou. A página não contou entidades no navegador."
            onAction={() => void limitsQuery.refetch()}
          />
        ) : usage.length ? (
          <dl className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3", premiumSkin ? "md:gap-4 2xl:grid-cols-4" : "xl:grid-cols-5")}>
            {usage.map(([key, item]) => {
              const used = typeof item.used === "number" && Number.isFinite(item.used) && item.used >= 0 ? item.used : null;
              const limit = typeof item.limit === "number" && Number.isFinite(item.limit) && item.limit >= 0 ? item.limit : null;
              const unlimited = item.unlimited === true || (limit !== null && formatPlanQuota(limit) === "Ilimitado");
              const remaining = !unlimited && used !== null && limit !== null ? Math.max(0, limit - used) : null;

              return (
                <AppSectionCard key={key} className="min-w-0 p-4">
                  <dt className="text-xs text-[var(--text-muted)]">{USAGE_LABELS[key]}</dt>
                  <dd className={cn("mt-1 break-words font-semibold text-[var(--text-primary)]", premiumSkin && "md:text-xl tabular-nums")}>
                    {used === null ? "Uso não informado" : used.toLocaleString("pt-BR")} / {unlimited ? "Ilimitado" : limit === null ? "Limite não informado" : formatPlanQuota(limit)}
                    {remaining !== null && limit !== null && used !== null ? (
                      <>
                        {limit > 0 ? (
                          premiumSkin ? <progress aria-label={`Uso do limite de ${USAGE_LABELS[key]}`} max={limit} value={Math.min(used, limit)} data-near={used / limit >= 0.8 || undefined} className="nexo-progress mt-2 data-[near]:accent-[var(--warning)]" /> : <meter
                            aria-label={`Uso do limite de ${USAGE_LABELS[key]}`}
                            min={0}
                            max={limit}
                            value={Math.min(used, limit)}
                            className="mt-2 block w-full"
                          />
                        ) : null}
                        <span className="mt-1 block text-sm font-normal text-[var(--text-secondary)]">
                          {used > limit ? "Limite ultrapassado" : remaining === 0 ? "Limite atingido" : premiumSkin && used / limit >= 0.8 ? `Perto do limite · ${remaining.toLocaleString("pt-BR")} ${remaining === 1 ? "restante" : "restantes"}` : `${remaining.toLocaleString("pt-BR")} ${remaining === 1 ? "restante" : "restantes"}`}
                        </span>
                      </>
                    ) : null}
                  </dd>
                </AppSectionCard>
              );
            })}
          </dl>
        ) : (
          <AppPageEmptyState
            title="Uso não retornado"
            description="O contrato de quotas não retornou métricas para apresentação."
          />
        )}
      </AppSectionBlock>

      {currentPlan && comparisonPlan && !plansQuery.isError && !statusQuery.isError ? (
        <AppSectionBlock title="Comparar planos">
          <div className="mb-4 max-w-xs">
            <AppField label="Comparar com" htmlFor="billing-comparison">
              <AppSelect
                id="billing-comparison"
                value={comparisonPlan.name}
                onValueChange={setComparisonName}
                options={comparisonOptions.map(plan => ({ value: plan.name, label: plan.displayName }))}
              />
            </AppField>
          </div>
          <table aria-label="Comparação de planos" className="w-full table-fixed break-words text-left text-xs sm:text-sm">
            <thead className="border-b text-[var(--text-primary)]">
              <tr>
                <th scope="col" className="w-[30%] px-1 py-2 sm:px-2">Recurso</th>
                <th scope="col" className="px-1 py-2 sm:px-2">Seu uso</th>
                <th scope="col" className="px-1 py-2 sm:px-2">{currentPlan.displayName} (atual)</th>
                <th scope="col" className="px-1 py-2 sm:px-2">
                  {comparisonPlan.displayName}
                  <div className="font-normal">{formatPlanPrice(comparisonPlan.priceCents)} · {formatPlanPeriod(comparisonPlan.billingInterval)}</div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {comparisonKeys.map(key => {
                const used = limitsQuery.isError ? undefined : usage.find(([metric]) => metric === key)?.[1].used;
                return (
                  <tr key={key}>
                    <th scope="row" className="px-1 py-2 font-medium sm:px-2">{USAGE_LABELS[key] ?? key}</th>
                    <td className="px-1 py-2 sm:px-2">{typeof used === "number" ? used.toLocaleString("pt-BR") : "—"}</td>
                    <td className="px-1 py-2 sm:px-2">{formatPlanQuota(currentPlan.quotas[key])}</td>
                    <td className="px-1 py-2 sm:px-2">{formatPlanQuota(comparisonPlan.quotas[key])}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AppSectionBlock>
      ) : null}

      <AppAlert>
        <AppAlertTitle>Disponibilidade de automações</AppAlertTitle>
        <AppAlertDescription>{CONFIGURABLE_AUTOMATION_NOTICE}</AppAlertDescription>
      </AppAlert>

      <section id="nexo-available-plans" tabIndex={-1} className="min-w-0 scroll-mt-24" aria-label="Planos disponíveis">
      <AppSectionBlock
        title="Planos disponíveis"
        subtitle="Compare preços e limites oficiais. Consumo de serviços externos depende das condições comerciais e da disponibilidade da integração."
      >
        {plansQuery.isLoading ? (
          <AppPageLoadingState title="Carregando opções de plano" />
        ) : plansQuery.isError ? (
          <AppPageErrorState
            title="Catálogo indisponível"
            description="Não foi possível consultar os planos autorizados para checkout."
            onAction={() => void plansQuery.refetch()}
          />
        ) : checkoutOptions.length ? (
          <div className={cn("grid gap-3 lg:grid-cols-3", premiumSkin && "lg:grid-cols-2 2xl:grid-cols-3 md:gap-4")}>
            {checkoutOptions.map(plan => (
              <AppSectionCard
                key={plan.name}
                className={cn("flex min-w-0 flex-col justify-between gap-4 p-4", premiumSkin && "md:p-5", requestedPlan === plan.name && "border-[var(--accent-primary)]")}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="font-semibold text-[var(--text-primary)]">
                      {plan.displayName}
                    </h3>
                    {plan.name === currentPlanName && (status === "ACTIVE" || status === "TRIALING") ? (
                      <AppStatusBadge label="Plano atual" tone="success" />
                    ) : null}
                  </div>
                  <p className={cn("mt-2 break-words text-xl font-semibold text-[var(--text-primary)]", premiumSkin && "md:text-3xl tabular-nums")}>
                    {formatPlanPrice(plan.priceCents)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">{formatPlanPeriod(plan.billingInterval)}</p>
                  {listEnabledPlanFeatures(plan.features).length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">{listEnabledPlanFeatures(plan.features).map(feature => <li key={feature}>{feature}</li>)}</ul>}
                  {Object.keys(plan.quotas).length > 0 ? (
                    <dl className="mt-3 divide-y divide-border text-sm">
                      {Object.entries(plan.quotas).map(([key, limit]) => (
                        <div key={key} className="flex justify-between gap-2 py-1.5">
                          <dt className="text-[var(--text-secondary)]">{USAGE_LABELS[key] ?? key}</dt>
                          <dd className="text-right font-medium">{formatPlanQuota(limit)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant={plan.name === currentPlanName ? "outline" : "default"}
                  disabled={!canManage || !canCheckout(plan.name) || checkoutMutation.isPending || (plan.name === currentPlanName && (status === "ACTIVE" || status === "TRIALING"))}
                  onClick={() => setCheckoutPlan(plan.name)}
                >
                  <ExternalLink className="mr-2 size-4" aria-hidden="true" />
                  {plan.name === currentPlanName && (status === "ACTIVE" || status === "TRIALING") ? "Plano atual" : !canCheckout(plan.name) ? "Contratação indisponível" : "Contratar plano"}
                </Button>
              </AppSectionCard>
            ))}
          </div>
        ) : (
          <AppPageEmptyState
            title="Nenhum plano disponível"
            description="O catálogo oficial não retornou planos habilitados para checkout."
          />
        )}

        {canManage && status && !["NO_SUBSCRIPTION", "CANCELED"].includes(status) ? (
          <div className="mt-4 border-t border-[var(--border-subtle)] pt-4">
            <Button type="button" variant="outline" disabled={!availability?.cancellationAvailable}
                  onClick={() => setCancelOpen(true)}>
              Cancelar assinatura
            </Button>
            {!availability?.cancellationAvailable ? <p className="mt-2 text-sm text-[var(--text-muted)]">Não foi possível confirmar a disponibilidade do cancelamento online. Tente atualizar a página ou entre em contato com o atendimento.</p> : null}
          </div>
        ) : null}
      </AppSectionBlock>

      </section>
      {canManage ? <section id="nexo-personalized-plan" tabIndex={-1} aria-label="Plano personalizado" className="min-w-0 scroll-mt-24"><AppSectionBlock title="Plano personalizado" subtitle={premiumSkin ? "Monte uma proposta a partir do catálogo oficial. Não ativa módulos nem gera cobrança." : undefined}><PersonalizedPlan /></AppSectionBlock></section> : null}

      <ConfirmModal
        open={checkoutPlan !== null}
        onOpenChange={open => !open && setCheckoutPlan(null)}
        title="Abrir checkout da assinatura?"
        description="O destino será exclusivamente o retornado pelo serviço de assinatura. A organização é resolvida pela sessão autenticada."
        confirmLabel={checkoutMutation.isPending ? "Abrindo..." : "Continuar para checkout"}
        onConfirm={startCheckout}
        isPending={checkoutMutation.isPending}
      />

      <ConfirmModal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancelar assinatura agora?"
        description="O contrato atual solicita cancelamento imediato. O backend confirmará a alteração antes de a página mostrar sucesso."
        confirmLabel={cancelMutation.isPending ? "Cancelando..." : "Confirmar cancelamento"}
        onConfirm={() => availability?.cancellationAvailable && cancelMutation.mutate()}
        isPending={cancelMutation.isPending}
      />
    </AppPageShell>
  );
}

import { transientReadOptions } from "@/lib/read-query-retry";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { personIdFromRoute } from "@/lib/route-filters";
import { presentationLabel, PRESENTATION_LABELS } from "@/lib/presentation-labels";
import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  ExternalLink,
  Fingerprint,
  History,
  RefreshCw,
  Search,
  UserRound,
} from "lucide-react";
import { useLocation, useSearch } from "wouter";

import { useAuth } from "@/contexts/AuthContext";
import { trpc } from "@/lib/trpc";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { AppPageShell, AppSelect } from "@/components/app-system";
import {
  AppContextChip,
  AppFiltersBar,
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
  AppStatusBadge,
} from "@/components/internal-page-system";

export type OfficialTimelineEvent = {
  id: string;
  eventType: string;
  occurredAt: string;
  actor: { name: string } | null;
  entity: { type: string; id: string; href: string } | null;
  module: string | null;
  severity: string | null;
  title: string | null;
  description: string | null;
  consequence: string | null;
  recommendedAction: string | null;
  origin: string | null;
  metadata: Record<string, string | number | boolean>;
};

const PAGE_SIZE = 50;

const EVENT_LABELS: Record<string, string> = {
  PAYMENT_RECEIVED: "Pagamento recebido",
  CHARGE_CREATED: "Cobrança criada",
  SERVICE_ORDER_STARTED: "Ordem de serviço iniciada",
  SERVICE_ORDER_COMPLETED: "Ordem de serviço concluída",
  APPOINTMENT_CANCELLED: "Agendamento cancelado",
  APPOINTMENT_CONFIRMED: "Agendamento confirmado",
  WHATSAPP_MESSAGE_QUEUED: "Mensagem na fila de envio",
  MESSAGE_SENT: "Mensagem enviada",
  MESSAGE_FAILED: "Mensagem com falha",
  RISK_UPDATED: "Risco atualizado",
  GOVERNANCE_RUN_COMPLETED: "Verificação de governança concluída",
  OPERATIONAL_STATE_CHANGED: "Estado operacional alterado",
};

const ENTITY_LABELS: Record<string, string> = {
  customer: "Cliente",
  service_order: "Ordem de serviço",
  appointment: "Agendamento",
  charge: "Cobrança",
};

const METADATA_LABELS: Record<string, string> = {
  amountCents: "Valor",
  currency: "Moeda",
  previousState: "Estado anterior",
  nextState: "Novo estado",
  riskLevel: "Nível de risco informado",
  score: "Pontuação informada",
  result: "Resultado",
  status: "Status",
  reasonCode: "Código do motivo",
  origin: "Origem",
};

export function officialEventLabel(event: OfficialTimelineEvent) {
  return (
    event.title ?? EVENT_LABELS[event.eventType] ?? PRESENTATION_LABELS[event.eventType] ?? "Evento não classificado"
  );
}

export function formatDateTime(value: string | null | undefined, timeZone?: string) {
  if (!value) return "Data não informada";
  return formatOrganizationDate(value,timeZone,"Data indisponível",{dateStyle:"short",timeStyle:"medium"});
}

export function safeMetadataEntries(event: OfficialTimelineEvent) {
  return Object.entries(event.metadata ?? {}).filter(
    ([, value]) =>
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
  );
}

/** Valores chegam em centavos; na tela aparecem como dinheiro, na moeda do próprio evento. */
export function metadataValueLabel(key: string, value: unknown, currency: unknown) {
  if (/Cents$/.test(key) && typeof value === "number" && Number.isFinite(value)) {
    try {
      return new Intl.NumberFormat("pt-BR", { style: "currency", currency: typeof currency === "string" && currency ? currency : "BRL" }).format(value / 100);
    } catch {
      // Moeda fora do padrão ISO: mostra o número sem inventar o símbolo.
      return (value / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
    }
  }
  return presentationLabel(value);
}

export function hasOfficialCta(event: OfficialTimelineEvent) {
  return Boolean(event.entity?.id && event.entity?.href);
}

function eventMatchesSearch(event: OfficialTimelineEvent, search: string) {
  const term = search.trim().toLocaleLowerCase("pt-BR");
  if (!term) return true;
  return [
    officialEventLabel(event),
    event.eventType,
    event.description,
    event.actor?.name,
    event.entity?.type,
    event.entity?.id,
    event.module,
    event.origin,
    ...safeMetadataEntries(event).flatMap(([key, value]) => [
      key,
      String(value),
    ]),
  ].some(value => value?.toLocaleLowerCase("pt-BR").includes(term));
}

export default function TimelinePage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone } = useOrganizationLocale();
  const { isAuthenticated } = useAuth();
  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const params = new URLSearchParams(routeSearch);
  const customerId = params.get("customerId");
  const serviceOrderId = params.get("serviceOrderId");
  const isScoped = customerId !== null || serviceOrderId !== null;
  const scopeLabel = serviceOrderId !== null ? "Histórico da O.S." : "Histórico do cliente";
  const scopeId = serviceOrderId ?? customerId;
  // Eventos ligados a uma pessoa da equipe: o que ela fez e o que o sistema registrou sobre ela. O nome vem da mesma lista usada em Responsáveis.
  const personId = isScoped ? null : personIdFromRoute(params);
  const peopleQuery = trpc.people.assignees.useQuery(undefined, { enabled: isAuthenticated && personId !== null, ...transientReadOptions });
  const personName = personId ? peopleQuery.data?.find(person => person.id === personId)?.name ?? null : null;
  const invalidScope = isScoped && (
    (customerId !== null && serviceOrderId !== null) ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(scopeId ?? "")
  );
  const [search, setSearch] = useState("");
  const [eventType, setEventType] = useState("all");
  const [module, setModule] = useState("all");
  const [actor, setActor] = useState("all");

  const orgQuery = trpc.timeline.listByOrg.useQuery(
    personId ? { limit: PAGE_SIZE, personId } : { limit: PAGE_SIZE },
    { enabled: isAuthenticated && !isScoped, ...transientReadOptions }
  );
  const customerQuery = trpc.timeline.listByCustomer.useQuery(
    { customerId: customerId ?? "", limit: PAGE_SIZE },
    { enabled: isAuthenticated && !invalidScope && customerId !== null, ...transientReadOptions }
  );
  const orderQuery = trpc.timeline.listByServiceOrder.useQuery(
    { serviceOrderId: serviceOrderId ?? "", limit: PAGE_SIZE },
    { enabled: isAuthenticated && !invalidScope && serviceOrderId !== null, ...transientReadOptions }
  );
  const query = serviceOrderId !== null ? orderQuery : customerId !== null ? customerQuery : orgQuery;
  const events = normalizeArrayPayload<OfficialTimelineEvent>(query.data);

  const eventTypes = useMemo(
    () => Array.from(new Set(events.map(event => event.eventType))).sort(),
    [events]
  );
  const modules = useMemo(
    () =>
      Array.from(
        new Set(events.map(event => event.module).filter(Boolean) as string[])
      ).sort(),
    [events]
  );
  const actors = useMemo(
    () =>
      Array.from(
        new Set(
          events.map(event => event.actor?.name).filter(Boolean) as string[]
        )
      ).sort(),
    [events]
  );
  const filteredEvents = useMemo(
    () =>
      events.filter(
        event =>
          eventMatchesSearch(event, search) &&
          (eventType === "all" || event.eventType === eventType) &&
          (module === "all" || event.module === module) &&
          (actor === "all" || event.actor?.name === actor)
      ),
    [actor, events, eventType, module, search]
  );
  // Governança pede ?module=governance. O filtro só é aplicado quando a fonte trouxe esse módulo; senão a
  // tela diz que o recorte não existe, em vez de fingir que filtrou.
  const requestedModule = isScoped ? null : params.get("module")?.trim().toLocaleLowerCase("pt-BR") || null;
  const matchedModule = requestedModule ? modules.find(value => value.toLocaleLowerCase("pt-BR") === requestedModule) ?? null : null;
  useEffect(() => { if (matchedModule) setModule(matchedModule); }, [matchedModule, routeSearch]);
  const unappliedScope = isScoped || !query.isSuccess ? null
    : params.get("personId") && !personId ? "A pessoa pedida não é válida. A lista abaixo mostra todos os eventos."
    : requestedModule && !matchedModule ? "Os eventos retornados não trazem o módulo pedido. A lista abaixo mostra todos."
    : null;
  const hasActiveFilters = Boolean(
    search.trim() || eventType !== "all" || module !== "all" || actor !== "all"
  );

  const clearFilters = () => {
    setSearch("");
    setEventType("all");
    setModule("all");
    setActor("all");
  };

  const dateLabel = (value: string | null | undefined) =>
    formatOrganizationDate(value, timezone, "Data indisponível", { dateStyle: "long" });

  return (
    <AppPageShell className="operational-mobile-page mobile-module-page evidence-mobile-page">
      {premiumSkin ? null : <MobileModuleHeader title="Timeline" description="Histórico dos acontecimentos da operação." context={query.isSuccess ? `${filteredEvents.length} ${filteredEvents.length === 1 ? "evento" : "eventos"} neste recorte` : undefined} onRefresh={invalidScope ? undefined : () => void query.refetch()} />}
      <div className={premiumSkin ? undefined : "hidden md:block"}>
      <AppOperationalHeader
        title="Timeline"
        icon={<History />}
        description="O que aconteceu na operação, em ordem, com quem fez e quando."
        secondaryActions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => query.refetch()}
            disabled={invalidScope || query.isFetching}
          >
            <RefreshCw
              className={`mr-2 size-3.5 ${query.isFetching ? "animate-spin" : ""}`}
            />
            Atualizar
          </Button>
        }
        contextChips={
          query.isSuccess ? (
            <>
              <AppContextChip tone="accent">
                {events.length}{" "}
                {events.length === 1
                  ? "evento carregado"
                  : "eventos carregados"}
              </AppContextChip>
              {hasActiveFilters ? (
                <AppContextChip>
                  {filteredEvents.length} no filtro atual
                </AppContextChip>
              ) : null}
            </>
          ) : null
        }
      />
      </div>

      {isScoped ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium" role="status">
            {invalidScope ? "Referência inválida para a Timeline" : scopeLabel}
          </p>
          <Button variant="outline" size="sm" onClick={() => { clearFilters(); navigate("/timeline"); }}>
            Ver Timeline geral
          </Button>
        </div>
      ) : null}
      {personId ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium" role="status">Histórico ligado a {personName ?? "uma pessoa da equipe"}</p>
          <Button variant="outline" className="min-h-11" onClick={() => { clearFilters(); navigate("/timeline"); }}>Ver Timeline geral</Button>
        </div>
      ) : null}
      {unappliedScope ? <p role="status" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-sm text-[var(--text-secondary)]">{unappliedScope}</p> : null}
      <AppFiltersBar className="module-filters gap-3 p-3 md:p-4">
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2 xl:col-span-1">
            <Label htmlFor="timeline-search">Buscar nas evidências</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <Input
                id="timeline-search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Tipo, descrição, entidade..."
                className="pl-9"
              />
            </div>
          </div>
          <ResponsiveDetails title="Mais filtros" controls>
          <div className="space-y-1.5">
            <Label>Tipo de evento</Label>
            <AppSelect
              ariaLabel="Tipo de evento"
              value={eventType}
              onValueChange={setEventType}
              options={[
                { value: "all", label: "Todos os tipos" },
                ...eventTypes.map(value => ({
                  value,
                  label: EVENT_LABELS[value] ?? presentationLabel(value),
                })),
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Módulo ou entidade</Label>
            <AppSelect
              ariaLabel="Módulo ou entidade"
              value={module}
              onValueChange={setModule}
              options={[
                { value: "all", label: "Todos os módulos" },
                ...modules.map(value => ({ value, label: value })),
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Responsável ou ator</Label>
            <AppSelect
              ariaLabel="Responsável ou ator"
              value={actor}
              onValueChange={setActor}
              options={[
                { value: "all", label: "Todos os atores" },
                ...actors.map(value => ({ value, label: value })),
              ]}
            />
          </div>          </ResponsiveDetails>

        </div>
        {hasActiveFilters ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Limpar filtros
          </Button>
        ) : null}
      </AppFiltersBar>

      <AppSectionBlock
        className="mobile-flat-section"
        title="Trilha de auditoria"
        subtitle={`Do mais recente ao mais antigo. Os filtros valem para os ${PAGE_SIZE} eventos carregados.`}
      >
        {invalidScope ? (
          <AppPageEmptyState
            title="Recorte indisponível"
            description="Abra o histórico a partir de um cliente ou de uma ordem de serviço."
          />
        ) : query.isLoading || (query.isFetching && query.isError) ? (
          <AppPageLoadingState
            title="Carregando eventos"
            description="Consultando os acontecimentos da empresa."
          />
        ) : query.isError ? (
          <AppPageErrorState
            title="Não foi possível carregar a Timeline"
            description="Não foi possível consultar os eventos. Tente novamente."
            onAction={() => query.refetch()}
          />
        ) : filteredEvents.length === 0 ? (
          <AppPageEmptyState
            title="Nenhum evento correspondente"
            description={
              hasActiveFilters
                ? "Nenhum evento corresponde aos filtros. Limpe um deles para ver mais."
                : "Os acontecimentos aparecem aqui assim que a operação começar a ser usada."
            }
          />
        ) : (
          <ol className="timeline-event-list relative" aria-label="Eventos da Timeline">
            {filteredEvents.map((event, index) => {
              const day = dateLabel(event.occurredAt);
              const beginsDay = index === 0 || day !== dateLabel(filteredEvents[index - 1].occurredAt);
              const metadata = safeMetadataEntries(event);
              return (
                <li
                  key={event.id}
                  className="timeline-event module-list-item min-w-0 pb-2 last:pb-0"
                >
                  {beginsDay ? (
                    <h3 className="mb-2 mt-3 text-xs font-semibold text-[var(--text-secondary)]">
                      {day}
                    </h3>
                  ) : null}
                  <div className="relative min-w-0 md:pl-6">
                  {index < filteredEvents.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-[7px] top-4 hidden md:block w-px bg-[var(--border-subtle)]"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 hidden size-[15px] md:block rounded-full border-[3px] border-[var(--surface-base)] bg-[var(--accent-primary)] outline outline-1 outline-[var(--border-emphasis)]"
                  />

                  <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--nx-brand-text,var(--accent-primary))]">
                        {EVENT_LABELS[event.eventType] ?? PRESENTATION_LABELS[event.eventType] ?? presentationLabel(event.eventType)}
                      </span>
                      {event.severity ? (
                        <AppStatusBadge label={presentationLabel(event.severity)} />
                      ) : null}
                      {event.module ? (
                        <span className="text-xs text-[var(--text-muted)]">
                          {presentationLabel(event.module)}
                        </span>
                      ) : null}
                      <time
                        dateTime={event.occurredAt}
                        className="flex items-center gap-1.5 sm:ml-auto text-xs font-medium text-[var(--text-secondary)]"
                      >
                        <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />
                        {formatDateTime(event.occurredAt, timezone)}
                      </time>
                    </div>
                    <h4 className="mt-2 break-words text-sm font-semibold text-[var(--text-primary)] md:text-[15px]">
                      {officialEventLabel(event)}
                    </h4>
                    {event.description ? (
                      <p className="mt-1 break-words text-sm leading-6 text-[var(--text-secondary)]">
                        {event.description}
                      </p>
                    ) : null}

                    <ResponsiveDetails title="Ator, entidade e origem" controls>
                    <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--text-secondary)]">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <UserRound className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                        <dt className="sr-only">Ator</dt>
                        <dd className="break-words md:truncate">
                          {event.actor?.name ?? "Ator não informado"}
                        </dd>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Fingerprint className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                        <dt className="sr-only">Entidade relacionada</dt>
                        <dd className="break-all">
                          {event.entity
                            ? `${ENTITY_LABELS[event.entity.type] ?? event.entity.type} · ${event.entity.id}`
                            : "Entidade não informada"}
                        </dd>
                      </div>
                      {event.origin ? (
                        <div>
                          <dt className="sr-only">Origem</dt>
                          <dd>Origem: {event.origin}</dd>
                        </div>
                      ) : null}
                    </dl>
                    </ResponsiveDetails>

                    {metadata.length > 0 ? (
                      <details className="mt-3 text-xs text-[var(--text-secondary)]">
                        <summary className="w-fit cursor-pointer rounded-sm font-medium text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]">
                          Ver metadados da evidência
                        </summary>
                        <dl className="mt-2 grid gap-x-6 gap-y-2 rounded-lg bg-[var(--surface-subtle)] p-3 sm:grid-cols-2">
                          {metadata.map(([key, value]) => (
                            <div key={key} className="min-w-0">
                              <dt className="font-medium text-[var(--text-muted)]">
                                {METADATA_LABELS[key] ?? key}
                              </dt>
                              <dd className="break-words text-[var(--text-primary)]">
                                {metadataValueLabel(key, value, event.metadata?.currency)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    ) : null}

                    {hasOfficialCta(event) ? (
                      <Button
                        className="mt-3 h-auto min-h-11 max-w-full whitespace-normal break-words"
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(event.entity!.href)}
                      >
                        Abrir {ENTITY_LABELS[event.entity!.type] ?? "entidade"}
                        <ExternalLink className="ml-2 size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </AppSectionBlock>
    </AppPageShell>
  );
}

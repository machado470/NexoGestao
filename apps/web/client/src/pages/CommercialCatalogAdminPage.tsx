import { useId, useMemo, useState } from "react";
import { History, Lock, RefreshCw, ShieldCheck } from "lucide-react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  AppOperationalHeader,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { AppField, AppPageShell, AppSectionCard, AppStatCard, AppStatusBadge, AppTableViewport } from "@/components/app-system";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  CATALOG_ERROR_TEXT,
  CATALOG_STATUS,
  DECISION_REASON_MAX,
  ITEM_KIND_LABEL,
  catalogErrorKind,
  catalogHistoryItems,
  catalogOverviewStats,
  decisionAvailability,
  decisionConfirmation,
  decisionErrorText,
  defaultEffectiveFromInput,
  formatCents,
  formatDateTime,
  integrityView,
  normalizeReason,
  priceChangeView,
  shortHash,
  validateDecisionForm,
  type CatalogDecisionKind,
  type CatalogHistoryItem,
  type CatalogPriceChange,
  type CatalogVersionSummary,
  type DecisionFormErrors,
} from "./CommercialCatalogAdmin.logic";

type PriceItemRef = { itemKind: "PLAN" | "CORE" | "MODULE" | "ADDON"; itemKey: string; name: string };

function CatalogErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const text = CATALOG_ERROR_TEXT[catalogErrorKind(error)];
  return <AppPageErrorState title={text.title} description={text.description} actionLabel="Tentar novamente" onAction={onRetry} />;
}

export function CatalogStatusBadge({ status, className }: { status: CatalogVersionSummary["status"]; className?: string }) {
  const view = CATALOG_STATUS[status];
  return <AppStatusBadge label={view.label} tone={view.tone} className={className} />;
}

export function PublishingNotice({ publishingEnabled }: { publishingEnabled: boolean }) {
  return (
    <AppSectionCard role="note" aria-label="Situação da publicação" className="flex items-start gap-3">
      <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold text-[var(--text-primary)]">
          {publishingEnabled ? "Publicação liberada neste ambiente" : "Publicação desativada neste ambiente"}
        </p>
        <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">
          {publishingEnabled
            ? "Cada decisão exige o hash da versão revisada e um motivo, registrados na auditoria. Assinaturas, preços dos planos e a Stripe não são alterados."
            : "Somente leitura. Publicar e retirar dependem de COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true na API, com aprovação do proprietário."}
        </p>
      </div>
    </AppSectionCard>
  );
}

export function CatalogVersionsTable({
  versions,
  selected,
  onSelect,
}: {
  versions: readonly CatalogVersionSummary[];
  selected: string | null;
  onSelect: (version: string) => void;
}) {
  if (!versions.length) {
    return <p className="text-sm text-[var(--text-secondary)]">Nenhuma versão persistida. A API usa a semente do código.</p>;
  }
  return (
    <AppTableViewport label="Versões do catálogo" className="relative">
      <table className="nexo-data-table w-full min-w-[760px] text-sm">
        <caption className="sr-only">Versões do catálogo comercial, da mais recente para a mais antiga</caption>
        <thead>
          <tr>
            <th scope="col" className="text-left">Versão</th>
            <th scope="col" className="text-left">Estado</th>
            <th scope="col" className="text-left">Integridade</th>
            <th scope="col" className="text-left">Vigência</th>
            <th scope="col" className="text-left">Hash</th>
            <th scope="col" className="text-right"><span className="sr-only">Ações</span></th>
          </tr>
        </thead>
        <tbody>
          {versions.map((v) => {
            const integrity = integrityView(v.integrity);
            const isSelected = selected === v.version;
            return (
              <tr key={v.version} aria-selected={isSelected} className={cn(isSelected && "bg-[var(--accent-soft)]")}>
                <th scope="row" className="whitespace-nowrap text-left font-medium text-[var(--text-primary)]">{v.version}</th>
                <td><CatalogStatusBadge status={v.status} className="whitespace-nowrap" /></td>
                <td><AppStatusBadge label={integrity.label} tone={integrity.tone} className="whitespace-nowrap" /></td>
                <td className="whitespace-nowrap text-[var(--text-secondary)]">
                  {formatDateTime(v.effectiveFrom)} → {v.effectiveUntil ? formatDateTime(v.effectiveUntil) : "em aberto"}
                </td>
                <td className="font-mono text-xs text-[var(--text-secondary)]" title={v.contentHash}>{shortHash(v.contentHash)}</td>
                <td className="text-right">
                  <Button type="button" size="sm" variant={isSelected ? "primary" : "outline"} onClick={() => onSelect(v.version)} aria-pressed={isSelected} aria-label={`Revisar a versão ${v.version}`}>
                    Revisar
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </AppTableViewport>
  );
}

export function PriceChangesTable({
  changes,
  comparedWith,
  onHistory,
}: {
  changes: readonly CatalogPriceChange[] | null;
  comparedWith: string;
  onHistory: (item: PriceItemRef) => void;
}) {
  if (changes === null) {
    return <p className="text-sm text-[var(--text-secondary)]">Comparação indisponível: a integridade desta versão falhou.</p>;
  }
  if (!changes.length) {
    return <p className="text-sm text-[var(--text-secondary)]">Nenhuma diferença de preço frente ao catálogo vigente ({comparedWith}).</p>;
  }
  return (
    <AppTableViewport label="Comparação de preços" className="relative">
      <table className="nexo-data-table w-full min-w-[640px] text-sm">
        <caption className="sr-only">Preços desta versão comparados ao catálogo vigente {comparedWith}</caption>
        <thead>
          <tr>
            <th scope="col" className="text-left">Item</th>
            <th scope="col" className="text-right">Vigente</th>
            <th scope="col" className="text-right">Nesta versão</th>
            <th scope="col" className="text-left">Mudança</th>
            <th scope="col" className="text-right"><span className="sr-only">Histórico</span></th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change) => {
            const view = priceChangeView(change);
            return (
              <tr key={`${change.itemKind}:${change.itemKey}`}>
                <th scope="row" className="whitespace-nowrap text-left font-medium text-[var(--text-primary)]">
                  {change.name}
                  <span className="block text-xs font-normal text-[var(--text-secondary)]">{ITEM_KIND_LABEL[change.itemKind]} · {change.itemKey}</span>
                </th>
                <td className="whitespace-nowrap text-right">{formatCents(change.currentCents)}</td>
                <td className="whitespace-nowrap text-right">{formatCents(change.proposedCents)}</td>
                <td>
                  <span className="flex flex-wrap items-center gap-2">
                    <AppStatusBadge label={view.label} tone={view.tone} />
                    {view.delta ? <span className="whitespace-nowrap text-[var(--text-secondary)]">{view.delta}</span> : null}
                  </span>
                </td>
                <td className="text-right">
                  <Button type="button" size="sm" variant="ghost" onClick={() => onHistory(change)} aria-label={`Histórico de preço de ${change.name}`}>
                    <History aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </AppTableViewport>
  );
}

export function CatalogItemsTable({ items, onHistory }: { items: readonly CatalogHistoryItem[]; onHistory: (item: PriceItemRef) => void }) {
  if (!items.length) {
    return <p className="text-sm text-[var(--text-secondary)]">Itens indisponíveis: a definição desta versão não pôde ser lida.</p>;
  }
  return (
    <AppTableViewport label="Itens e preços desta versão" className="relative">
      <table className="nexo-data-table w-full min-w-[560px] text-sm">
        <caption className="sr-only">Planos, Core, módulos e adicionais desta versão, com acesso ao histórico de preço de cada item</caption>
        <thead>
          <tr>
            <th scope="col" className="text-left">Item</th>
            <th scope="col" className="text-right">Preço nesta versão</th>
            <th scope="col" className="text-right"><span className="sr-only">Histórico</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.itemKind}:${item.itemKey}`}>
              <th scope="row" className="whitespace-nowrap text-left font-medium text-[var(--text-primary)]">
                {item.name}
                <span className="block text-xs font-normal text-[var(--text-secondary)]">
                  {ITEM_KIND_LABEL[item.itemKind]} · {item.itemKey}{item.detail ? ` · ${item.detail}` : ""}
                </span>
              </th>
              <td className="whitespace-nowrap text-right">{formatCents(item.priceCents)}</td>
              <td className="text-right">
                <Button type="button" size="sm" variant="ghost" onClick={() => onHistory(item)} aria-label={`Histórico de preço de ${item.name}`}>
                  <History aria-hidden="true" className="h-4 w-4" />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </AppTableViewport>
  );
}

function PriceHistoryPanel({ item, onClose }: { item: PriceItemRef; onClose: () => void }) {
  const query = trpc.commercialCatalogAdmin.priceHistory.useQuery(
    { itemKind: item.itemKind, itemKey: item.itemKey },
    { retry: false, refetchOnWindowFocus: false },
  );
  return (
    <AppSectionBlock title={`Histórico de preço: ${item.name}`} subtitle={`${ITEM_KIND_LABEL[item.itemKind]} · ${item.itemKey}. Da gravação mais antiga para a mais recente.`} ctaLabel="Fechar histórico" onCtaClick={onClose}>
      {query.isLoading ? (
        <AppPageLoadingState title="Carregando histórico" description="Consultando as revisões de preço." />
      ) : query.error ? (
        <CatalogErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data?.length ? (
        <ol className="space-y-2" aria-label={`Revisões de preço de ${item.name}`}>
          {query.data.map((revision, index) => (
            <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-medium text-[var(--text-primary)]">{formatCents(revision.amountCents)}</span>
              <span className="text-[var(--text-secondary)]">{formatDateTime(revision.recordedAt)}</span>
              {revision.catalogVersion ? (
                <span className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
                  versão {revision.catalogVersion.version} <CatalogStatusBadge status={revision.catalogVersion.status} />
                </span>
              ) : (
                <span className="text-[var(--text-secondary)]">origem: {revision.source}</span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-[var(--text-secondary)]">Sem revisões registradas para este item.</p>
      )}
    </AppSectionBlock>
  );
}

export function DecisionPanel({
  version,
  publishingEnabled,
  onDone,
}: {
  version: CatalogVersionSummary;
  publishingEnabled: boolean;
  onDone: () => void;
}) {
  const availability = decisionAvailability(version, publishingEnabled);
  const firstAllowed: CatalogDecisionKind = availability.publish.allowed || !availability.retire.allowed ? "publish" : "retire";
  const [kind, setKind] = useState<CatalogDecisionKind>(firstAllowed);
  const [reason, setReason] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(() => defaultEffectiveFromInput(new Date()));
  const [errors, setErrors] = useState<DecisionFormErrors>({});
  const [pending, setPending] = useState<{ effectiveFromIso: string | null } | null>(null);
  const [result, setResult] = useState<{ tone: "success" | "danger"; title: string; description: string } | null>(null);
  const ids = { reason: useId(), effectiveFrom: useId(), kind: useId() };

  const publish = trpc.commercialCatalogAdmin.publish.useMutation();
  const retire = trpc.commercialCatalogAdmin.retire.useMutation();
  const busy = publish.isPending || retire.isPending;
  const current = availability[kind];
  const anyAllowed = availability.publish.allowed || availability.retire.allowed;

  const review = (event: React.FormEvent) => {
    event.preventDefault();
    if (!current.allowed) return;
    const checked = validateDecisionForm({ kind, reason, effectiveFrom }, new Date());
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length) return;
    setResult(null);
    setPending({ effectiveFromIso: checked.effectiveFromIso });
  };

  const confirm = async () => {
    if (!pending) return;
    const base = { version: version.version, contentHash: version.contentHash, reason: normalizeReason(reason) };
    try {
      const done = kind === "publish"
        ? await publish.mutateAsync({ ...base, effectiveFrom: pending.effectiveFromIso! })
        : await retire.mutateAsync(base);
      setResult({ tone: "success", title: kind === "publish" ? "Versão publicada" : "Versão retirada", description: `${done.version}: ${CATALOG_STATUS[done.status].label}. Decisão registrada na auditoria.` });
      setReason("");
      onDone();
    } catch (error) {
      setResult({ tone: "danger", ...decisionErrorText(error) });
    } finally {
      setPending(null);
    }
  };

  const confirmation = pending ? decisionConfirmation(kind, version.version, pending.effectiveFromIso) : null;

  return (
    <AppSectionBlock title="Decisão controlada" subtitle="Publicar ou retirar esta versão. A API confere o hash revisado, o estado, a vigência e a liberação do ambiente.">
      <form className="space-y-4" onSubmit={review} aria-describedby={!anyAllowed ? `${ids.kind}-blocked` : undefined} noValidate>
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-sm font-medium text-[var(--text-primary)]">Ação</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Ação sobre a versão">
            {(["publish", "retire"] as const).map((option) => (
              <label key={option} className={cn("flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 text-sm text-[var(--text-primary)]", !availability[option].allowed && "cursor-not-allowed opacity-60", kind === option && "border-[var(--accent-primary)]")}>
                <input type="radio" name={ids.kind} value={option} checked={kind === option} onChange={() => setKind(option)} disabled={!availability[option].allowed} />
                {option === "publish" ? "Publicar" : "Retirar"}
              </label>
            ))}
          </div>
          {!current.allowed && current.reason ? (
            <p id={`${ids.kind}-blocked`} className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{current.reason}</p>
          ) : null}
        </fieldset>

        <AppField label="Motivo (auditado)" htmlFor={ids.reason} hint={`Entre 10 e ${DECISION_REASON_MAX} caracteres. ${normalizeReason(reason).length}/${DECISION_REASON_MAX}.`}>
          <Textarea
            id={ids.reason}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={DECISION_REASON_MAX + 50}
            rows={3}
            disabled={!current.allowed || busy}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? `${ids.reason}-error` : undefined}
            required
          />
        </AppField>
        {errors.reason ? <p id={`${ids.reason}-error`} role="alert" className="text-sm text-[var(--danger,#b91c1c)]">{errors.reason}</p> : null}

        {kind === "publish" ? (
          <>
            <AppField label="Início da vigência (horário deste navegador)" htmlFor={ids.effectiveFrom} hint="Não pode ser no passado. Precisa ser depois do início da publicação atual.">
              <Input
                id={ids.effectiveFrom}
                type="datetime-local"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
                disabled={!current.allowed || busy}
                aria-invalid={Boolean(errors.effectiveFrom)}
                aria-describedby={errors.effectiveFrom ? `${ids.effectiveFrom}-error` : undefined}
                required
              />
            </AppField>
            {errors.effectiveFrom ? <p id={`${ids.effectiveFrom}-error`} role="alert" className="text-sm text-[var(--danger,#b91c1c)]">{errors.effectiveFrom}</p> : null}
          </>
        ) : null}

        <p className="text-xs text-[var(--text-secondary)]">
          Hash revisado enviado com a decisão: <span className="font-mono [overflow-wrap:anywhere]">{version.contentHash}</span>
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" variant={kind === "retire" ? "destructive" : "primary"} disabled={!current.allowed || busy} className="w-full sm:w-auto">
            {kind === "publish" ? "Revisar publicação" : "Revisar retirada"}
          </Button>
        </div>
      </form>

      {result ? (
        <div role={result.tone === "danger" ? "alert" : "status"} className="mt-4 space-y-1">
          <AppStatusBadge label={result.title} tone={result.tone} />
          <p className="text-sm text-[var(--text-secondary)]">{result.description}</p>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmation?.title ?? ""}
        description={confirmation?.description ?? ""}
        actionLabel={confirmation?.actionLabel}
        isDangerous={kind === "retire"}
        isLoading={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </AppSectionBlock>
  );
}

function VersionDetail({ version, publishingEnabled, onChanged }: { version: string; publishingEnabled: boolean; onChanged: () => void }) {
  const query = trpc.commercialCatalogAdmin.version.useQuery({ version }, { retry: false, refetchOnWindowFocus: false });
  const [historyItem, setHistoryItem] = useState<PriceItemRef | null>(null);

  if (query.isLoading) return <AppPageLoadingState title="Carregando versão" description="Conferindo integridade e comparando preços." />;
  if (query.error || !query.data) return <CatalogErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const detail = query.data;
  const integrity = integrityView(detail.integrity);

  return (
    <div className="space-y-4" aria-label={`Versão ${detail.version}`}>
      <AppSectionBlock title={`Versão ${detail.version}`} subtitle={detail.notes ?? undefined}>
        <div className="flex flex-wrap items-center gap-2">
          <CatalogStatusBadge status={detail.status} />
          <AppStatusBadge label={integrity.label} tone={integrity.tone} />
          {detail.definition ? <AppStatusBadge label={`${detail.definition.modules.length} módulos · ${detail.definition.addons.length} adicionais`} tone="neutral" /> : null}
        </div>
        {integrity.detail ? <p role="alert" className="mt-2 text-sm text-[var(--text-primary)]">{integrity.detail}</p> : null}
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
          <div><dt className="text-[var(--text-secondary)]">Criada</dt><dd>{formatDateTime(detail.createdAt)}</dd></div>
          <div><dt className="text-[var(--text-secondary)]">Publicada</dt><dd>{formatDateTime(detail.publishedAt)}</dd></div>
          <div><dt className="text-[var(--text-secondary)]">Retirada</dt><dd>{formatDateTime(detail.retiredAt)}</dd></div>
          <div><dt className="text-[var(--text-secondary)]">Início da vigência</dt><dd>{formatDateTime(detail.effectiveFrom)}</dd></div>
          <div><dt className="text-[var(--text-secondary)]">Fim da vigência</dt><dd>{detail.effectiveUntil ? formatDateTime(detail.effectiveUntil) : "Em aberto"}</dd></div>
          <div className="sm:col-span-2 xl:col-span-3"><dt className="text-[var(--text-secondary)]">Hash do conteúdo (SHA-256)</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{detail.contentHash}</dd></div>
        </dl>
        {detail.definition ? (
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            Core: {formatCents(detail.definition.core.priceCents)} / mês, {detail.definition.core.includedUsers} usuário(s) incluídos.{" "}
            <Button type="button" size="sm" variant="link" className="h-auto p-0" onClick={() => setHistoryItem({ itemKind: "CORE", itemKey: detail.definition!.core.id, name: detail.definition!.core.name })}>
              Ver histórico do Core
            </Button>
          </p>
        ) : null}
      </AppSectionBlock>

      <AppSectionBlock title="Comparação de preços" subtitle={`Frente ao catálogo vigente: ${detail.comparedWith.version} (${detail.comparedWith.source === "database" ? "banco" : "semente do código"}).`}>
        <PriceChangesTable changes={detail.priceChanges} comparedWith={detail.comparedWith.version} onHistory={setHistoryItem} />
      </AppSectionBlock>

      <AppSectionBlock title="Itens e preços" subtitle="Todos os itens desta versão. O histórico de cada um fica disponível mesmo sem mudança de preço.">
        <CatalogItemsTable items={catalogHistoryItems(detail.definition, detail.priceRevisions)} onHistory={setHistoryItem} />
      </AppSectionBlock>

      {historyItem ? <PriceHistoryPanel item={historyItem} onClose={() => setHistoryItem(null)} /> : null}

      <DecisionPanel key={`${detail.version}:${detail.status}:${detail.contentHash}`} version={detail} publishingEnabled={publishingEnabled} onDone={onChanged} />
    </div>
  );
}

export default function CommercialCatalogAdminPage() {
  const utils = trpc.useUtils();
  const overview = trpc.commercialCatalogAdmin.overview.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [selected, setSelected] = useState<string | null>(null);
  const stats = useMemo(() => catalogOverviewStats(overview.data?.versions ?? []), [overview.data]);
  const refresh = () => {
    void utils.commercialCatalogAdmin.invalidate();
  };

  const publishingEnabled = overview.data?.publishingEnabled ?? false;

  return (
    <AppPageShell className="space-y-4">
      <AppOperationalHeader
        title="Catálogo comercial"
        description="Versões do catálogo modular, integridade, comparação de preços e decisões de publicação. Nada aqui altera assinaturas, preços dos planos ou a Stripe."
        primaryAction={
          <Button type="button" variant="outline" onClick={refresh} disabled={overview.isFetching} aria-busy={overview.isFetching}>
            <RefreshCw aria-hidden="true" className={cn("mr-2 h-4 w-4", overview.isFetching && "motion-safe:animate-spin")} />
            Atualizar
          </Button>
        }
        contextChips={
          <>
            <AppStatusBadge label="Somente plataforma" tone="info" />
            {overview.data ? <AppStatusBadge label={publishingEnabled ? "Publicação liberada" : "Publicação desativada"} tone={publishingEnabled ? "warning" : "neutral"} /> : null}
          </>
        }
      />

      {overview.isLoading ? (
        <AppPageLoadingState title="Carregando catálogo" description="Consultando versões e a autorização na API." />
      ) : overview.error || !overview.data ? (
        <CatalogErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <PublishingNotice publishingEnabled={publishingEnabled} />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <AppStatCard icon={<ShieldCheck className="h-4 w-4" />} label="Catálogo vigente" value={overview.data.current.version} helper={`${overview.data.current.source === "database" ? "Banco" : "Semente do código"} · desde ${formatDateTime(overview.data.current.effectiveFrom)}`} />
            <AppStatCard label="Versões" value={String(stats.total)} helper={`${stats.published} publicada(s), ${stats.proposals} proposta(s)`} />
            <AppStatCard label="Integridade" value={stats.integrityFailures ? `${stats.integrityFailures} falha(s)` : "Todas íntegras"} helper={<AppStatusBadge label={stats.integrityFailures ? "Revisar" : "OK"} tone={stats.integrityFailures ? "danger" : "success"} />} />
            <AppStatCard label="Publicação" value={publishingEnabled ? "Liberada" : "Desativada"} helper="Decidido pela API" />
          </div>

          <AppSectionBlock title="Versões" subtitle="Da mais recente para a mais antiga. Selecione uma para revisar.">
            <CatalogVersionsTable versions={overview.data.versions} selected={selected} onSelect={setSelected} />
          </AppSectionBlock>

          {selected ? <VersionDetail version={selected} publishingEnabled={publishingEnabled} onChanged={refresh} /> : null}
        </>
      )}
    </AppPageShell>
  );
}

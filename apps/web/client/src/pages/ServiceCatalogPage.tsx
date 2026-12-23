import { CatalogSwitch } from "@/components/inventory/CatalogSwitch";
import { prepareEvidencePhoto } from "@/lib/evidence-photo";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, BriefcaseBusiness, CircleCheck, Archive } from "lucide-react";
import { DetailModal, MetricCard } from "@/components/nexo-ui";
import { trpc } from "@/lib/trpc";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { transientReadOptions } from "@/lib/read-query-retry";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import {
  formatRecordedMoney,
  formatOrganizationDate,
} from "@/lib/organization-locale";
import { parseMoneyInputToCents } from "@/lib/money-input";
import { useSearch } from "wouter";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { serviceDuration } from "@/lib/service-duration";
import { ServiceShowcaseCard } from "@/components/services/ServiceShowcaseCard";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { FormModal } from "@/components/app-modal-system";
import {
  AppPageShell,
  AppSelect,
  AppEmptyState,
} from "@/components/app-system";
import {
  AppPageHeader,
  AppPageLoadingState,
  AppPageErrorState,
} from "@/components/internal-page-system";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CatalogItem } from "@shared/service-catalog";
const panel =
  "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4";
const muted = "text-sm text-[var(--text-muted)]";
const price = (item: { priceCents: number | null; currency: string }) =>
  item.priceCents === null
    ? "Sob consulta"
    : formatRecordedMoney(item.priceCents, item.currency, "Indisponível");
function CatalogPhoto({ id, name }: { id: string; name: string }) {
  const photo = trpc.serviceCatalog.photo.useQuery({ id }, { ...transientReadOptions, gcTime: 0 });
  if (photo.isLoading) return <p role="status">Carregando foto...</p>;
  if (photo.isError) return <p role="status">Foto indisponível.</p>;
  if (!photo.data?.photoBase64) return <p>Foto removida.</p>;
  return (
    <img
      alt={`Foto de ${name}`}
      src={`data:image/jpeg;base64,${photo.data.photoBase64}`}
      className="mt-3 max-h-48 w-full rounded-lg object-contain"
    />
  );
}

function History({ id }: { id: string }) {
  const [page, setPage] = useState(1),
    { timezone } = useOrganizationLocale();
  const query = trpc.serviceCatalog.history.useQuery(
    { id, page },
    transientReadOptions
  );
  if (query.isLoading)
    return <AppPageLoadingState description="Consultando histórico..." />;
  if (query.isError)
    return (
      <AppPageErrorState
        description="Não foi possível consultar o histórico."
        onAction={() => void query.refetch()}
      />
    );
  return (
    <div className="mt-3 grid min-w-0 gap-3">
      {query.data?.items.map(rev => (
        <div
          key={rev.id}
          className="min-w-0 border-t border-[var(--border-subtle)] pt-3 text-sm"
        >
          <p className="break-words font-medium">
            {rev.version === 0 ? "Cadastro inicial" : `Revisão ${rev.version}`}{" "}
            · {rev.actorName}
          </p>
          <p className={muted}>
            {formatOrganizationDate(rev.createdAt, timezone)}
          </p>
          <p className="mt-2 whitespace-pre-wrap break-words">{rev.reason}</p>
          <p className="mt-2 break-words">
            {rev.snapshot.code} · {rev.snapshot.name}
          </p>
          <p>
            {price(rev.snapshot)} ·{" "}
            {rev.snapshot.durationMinutes
              ? `${rev.snapshot.durationMinutes} min`
              : "Duração não informada"}{" "}
            · {rev.snapshot.active ? "Ativo" : "Arquivado"}
          </p>
          {rev.snapshot.description && (
            <p className="mt-2 whitespace-pre-wrap break-words">
              {rev.snapshot.description}
            </p>
          )}
        </div>
      ))}
      <Pager
        page={page}
        pages={query.data?.pages ?? 1}
        busy={query.isFetching}
        setPage={setPage}
      />
    </div>
  );
}
function Pager({
  page,
  pages,
  busy,
  setPage,
}: {
  page: number;
  pages: number;
  busy: boolean;
  setPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        disabled={page <= 1 || busy}
        onClick={() => setPage(page - 1)}
      >
        Anterior
      </Button>
      <span className="text-sm">
        {page}/{pages}
      </span>
      <Button
        variant="outline"
        disabled={page >= pages || busy}
        onClick={() => setPage(page + 1)}
      >
        Próxima
      </Button>
    </div>
  );
}
const empty = {
  code: "",
  name: "",
  description: "",
  price: "",
  duration: "",
  active: true,
  reason: "",
};
export default function ServiceCatalogPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { role } = useAuth(),
    { currency } = useOrganizationLocale(),
    utils = trpc.useUtils();
  // A busca universal abre o catálogo já filtrado (?q=).
  const routeTerm = new URLSearchParams(useSearch()).get("q")?.trim().slice(0, 120) ?? "";
  const [q, setQ] = useState(routeTerm),
    [search, setSearch] = useState(routeTerm),
    [state, setState] = useState("active"),
    [page, setPage] = useState(1),
    [historyId, setHistoryId] = useState("");
  const [photoId, setPhotoId] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [metricIndex, setMetricIndex] = useState<number | null>(null);
  const detailOrigin = useRef<HTMLElement | null>(null);
  const metricOrigin = useRef<HTMLElement | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [open, setOpen] = useState(false),
    [editing, setEditing] = useState<CatalogItem | null>(null),
    [form, setForm] = useState(empty),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const baseline = useRef(empty),
    draftCurrency = useRef(""),
    keys = useRef(new Map<string, string>()),
    lock = useRef(false);
  const list = trpc.serviceCatalog.list.useQuery(
      { page, q: search, state: state as "active" | "archived" | "all" },
      transientReadOptions
    ),
    create = trpc.serviceCatalog.create.useMutation(),
    edit = trpc.serviceCatalog.edit.useMutation();
  // Contagens do catálogo inteiro, pelo total oficial de cada situação.
  const activeTotal = trpc.serviceCatalog.list.useQuery({ page: 1, q: "", state: "active" }, { ...transientReadOptions, enabled: premiumSkin });
  const archivedTotal = trpc.serviceCatalog.list.useQuery({ page: 1, q: "", state: "archived" }, { ...transientReadOptions, enabled: premiumSkin });
  useEffect(() => { if (routeTerm) { setQ(routeTerm); setSearch(routeTerm); setPage(1); } }, [routeTerm]);
  // No Premium a busca acompanha a digitação; o botão continua para quem prefere confirmar.
  const typed = useDebouncedValue(q).trim();
  useEffect(() => {
    if (!premiumSkin) return;
    setSearch(typed);
    setPage(1);
  }, [premiumSkin, typed]);
  const manage = role ? can(role, "catalog:manage") : false;
  const close = () => {
    setOpen(false);
    setForm(empty);
    setError("");
  };
  const guard = useFormDiscardGuard({
    open,
    dirty: Boolean(photoFile || removePhoto) || JSON.stringify(form) !== JSON.stringify(baseline.current),
    blocked: busy,
    onDiscard: close,
    guardNavigation: true,
  });
  const [createRequested, setCreateRequested] = useState(false);
  useCreateFromRoute("catalog:manage", setCreateRequested);
  useEffect(() => {
    // O formulário precisa da moeda da empresa para abrir.
    if (!createRequested || !currency) return;
    setCreateRequested(false);
    begin(null);
  });
  const photoPreview = useMemo(() => (photoFile ? URL.createObjectURL(photoFile) : null), [photoFile]);
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview); }, [photoPreview]);
  function begin(item: CatalogItem | null) {
    setEditing(item);
    setPhotoFile(null);
    setRemovePhoto(false);
    const next = item
      ? {
          code: item.code,
          name: item.name,
          description: item.description,
          price:
            item.priceCents === null
              ? ""
              : (item.priceCents / 100).toFixed(2).replace(".", ","),
          duration:
            item.durationMinutes === null ? "" : String(item.durationMinutes),
          active: item.active,
          reason: "",
        }
      : { ...empty };
    baseline.current = next;
    setForm(next);
    draftCurrency.current = item?.currency ?? currency ?? "";
    setError("");
    setOpen(true);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    setError("");
    try {
      if (!draftCurrency.current)
        throw new Error("Aguarde a confirmação da moeda da empresa.");
      const raw = form.price.trim();
      const amount =
        raw === ""
          ? null
          : /^0([,.]0{1,2})?$/.test(raw)
            ? 0
            : parseMoneyInputToCents(raw);
      if (raw !== "" && (amount === null || amount > 2147483647))
        throw new Error(
          "Informe um preço válido, como 150,00, ou deixe vazio para sob consulta."
        );
      const duration =
        form.duration.trim() === ""
          ? null
          : /^\d+$/.test(form.duration)
            ? Number(form.duration)
            : NaN;
      if (
        duration !== null &&
        (!Number.isInteger(duration) || duration < 1 || duration > 10080)
      )
        throw new Error("Informe uma duração inteira de 1 a 10080 minutos.");
      lock.current = true;
      setBusy(true);
      const photoBase64 = photoFile
        ? await prepareEvidencePhoto(photoFile)
        : removePhoto ? null : undefined;
      const values = {
        photoBase64,
        code: form.code.trim(),
        name: form.name.trim(),
        description: form.description.trim(),
        priceCents: amount,
        durationMinutes: duration,
        expectedCurrency: draftCurrency.current,
      };
      if (editing) {
        await edit.mutateAsync({
          ...values,
          id: editing.id,
          active: form.active,
          expectedVersion: editing.version,
          reason: form.reason.trim(),
        });
      } else {
        const key = JSON.stringify(values);
        let entryKey = keys.current.get(key);
        if (!entryKey) {
          entryKey = crypto.randomUUID();
          keys.current.set(key, entryKey);
        }
        await create.mutateAsync({ ...values, entryKey });
        keys.current.delete(key);
      }
      close();
      setPage(1);
      setNotice(
        editing ? "Alteração salva no histórico." : "Serviço cadastrado."
      );
      void utils.serviceCatalog.invalidate();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Não foi possível salvar. Seus dados foram preservados."
      );
      void utils.serviceCatalog.list.invalidate();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const field = (key: keyof typeof empty, value: string | boolean) =>
    setForm(prev => ({ ...prev, [key]: value }));
  const catalogReady = list.isSuccess && !list.isFetching && !list.isError;
  const catalogItems = list.data?.items ?? [];
  const catalogMetrics = [
    { label: "Serviços encontrados", value: list.data?.total, context: "Total filtrado", tone: "orange", icon: <BriefcaseBusiness /> },
    { label: "Ativos", value: activeTotal.data?.total, context: "Catálogo inteiro", tone: "green", icon: <CircleCheck /> },
    { label: "Arquivados", value: archivedTotal.data?.total, context: "Catálogo inteiro", tone: "purple", icon: <Archive /> },
  ] as const;
  const chosenMetric = metricIndex === null ? undefined : catalogMetrics[metricIndex];
  // A janela continua aberta enquanto a lista se atualiza.
  const detailItem = list.isSuccess ? catalogItems.find(item => item.id === detailId) : undefined;
  const metricValue = (metric: typeof catalogMetrics[number]) => list.isError ? "Indisponível" : String(catalogReady && typeof metric.value === "number" ? metric.value : "—");
  const restoreFocus = (event: Event, origin: HTMLElement | null) => {
    event.preventDefault();
    if (origin?.isConnected && origin !== document.body) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("service-catalog-search")?.focus({ preventScroll: true });
  };
  return (
    <AppPageShell data-catalog={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page min-w-0 gap-4", premiumSkin && "nexo-dash")}>
      {premiumSkin ? <section aria-label="Catálogo de serviços" className="nexo-dash-hero rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><BriefcaseBusiness className="size-5" /></span>
          <div className="min-w-0 flex-1"><h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">Catálogo de serviços</h1><p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">Organize seus serviços, preços e duração.</p></div>
          {manage && <Button className="nexo-brand-action min-h-11 w-full rounded-xl sm:w-auto" disabled={!currency} onClick={() => begin(null)}><Plus className="size-4" />Novo serviço</Button>}
        </div>
      </section> : <AppPageHeader
        title="Catálogo de serviços"
        description="Padronize serviços, preços de referência e duração."
        actions={
          manage && (
            <Button
              className="min-h-11"
              disabled={!currency}
              onClick={() => begin(null)}
            >
              <Plus className="mr-2 h-4 w-4" />
              Novo serviço
            </Button>
          )
        }
      />}
      {premiumSkin ? <CatalogSwitch current="services" /> : null}
      <p className={muted}>
        Preços são referências. Este cadastro não altera O.S., estoque ou
        cobranças.
      </p>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {premiumSkin ? (
        <section aria-label="Indicadores do catálogo de serviços" className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3">
          {catalogMetrics.map((metric, index) => <MetricCard key={metric.label} label={metric.label} value={metricValue(metric)} tone={metric.tone} icon={metric.icon} note={metric.context} wide={index === 0} className={index === 0 ? "md:col-span-1" : undefined} onOpen={() => { metricOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setMetricIndex(index); }} />)}
        </section>
      ) : null}
      <form
        aria-label="Buscar serviços"
        className={`${panel} grid gap-2 !p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]`}
        onSubmit={e => {
          e.preventDefault();
          setSearch(q.trim());
          setPage(1);
        }}
      >
        <Input
          id="service-catalog-search"
          aria-label="Buscar por nome ou código"
          placeholder="Buscar nome ou código"
          value={q}
          maxLength={120}
          onChange={e => setQ(e.target.value)}
        />
        <AppSelect
          ariaLabel="Situação dos serviços"
          value={state}
          onValueChange={v => {
            setState(v);
            setPage(1);
          }}
          options={[
            { value: "active", label: "Ativos" },
            { value: "archived", label: "Arquivados" },
            { value: "all", label: "Todos" },
          ]}
        />
        <Button variant="outline" type="submit">
          Buscar
        </Button>
        {premiumSkin && (q || search || state !== "active") ? <Button type="button" variant="ghost" className="sm:col-span-3 sm:justify-self-end" onClick={() => { setQ(""); setSearch(""); setState("active"); setPage(1); }}>Restaurar filtros padrão</Button> : null}
      </form>
      {list.isLoading ? (
        <AppPageLoadingState description="Consultando catálogo..." />
      ) : list.isError ? (
        <AppPageErrorState
          description="Não foi possível consultar o catálogo. Seus dados não foram alterados."
          onAction={() => void list.refetch()}
        />
      ) : (
        <>
          <p className={muted}>
            {list.data?.total ?? 0} serviço(s) no resultado
          </p>
          {!list.data?.items.length ? (
            // F2 · Lote 3: sem busca ativa é primeira utilização (ação de cadastro para quem gerencia o catálogo).
            search.trim() || state !== "active" ? (
              <AppEmptyState
                title="Nenhum serviço encontrado"
                description="Nenhum serviço corresponde à busca ou ao filtro. Ajuste os filtros para consultar arquivados."
              />
            ) : (
              <AppEmptyState
                title="Nenhum serviço cadastrado"
                description={manage ? "Cadastre os serviços que você oferece. Eles aparecem nos orçamentos e nas ordens de serviço." : "Ainda não há serviços no catálogo. O cadastro fica com quem gerencia o catálogo."}
                action={manage ? <Button className="min-h-11" data-empty-cta="service" disabled={!currency} onClick={() => begin(null)}><Plus className="size-4" />Novo serviço</Button> : undefined}
              />
            )
          ) : (
            premiumSkin ? (
            <ul aria-label="Vitrine de serviços" className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {list.data.items.map(item => (
                <li key={item.id} className="min-w-0">
                  <ServiceShowcaseCard item={item} price={price(item)} onOpen={trigger => { detailOrigin.current = trigger; setDetailId(item.id); }} />
                </li>
              ))}
            </ul>
            ) : (
            <div className={cn("grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3", premiumSkin && "items-start md:gap-4")}>
              {list.data.items.map(item => (
                <article key={item.id} aria-label={item.name} className={panel}>
                  <p className="break-words text-xs text-[var(--text-muted)]">
                    {item.code} · {item.active ? "Ativo" : "Arquivado"}
                  </p>
                  <h2 className="mt-2 break-words text-lg font-semibold">
                    {item.name}
                  </h2>
                  <p className={cn("mt-3 text-xl font-semibold", premiumSkin && "break-words tabular-nums md:text-2xl")}>{price(item)}</p>
                  <p className={`${muted} mt-1`}>
                    {item.durationMinutes
                      ? `${item.durationMinutes} min de referência`
                      : "Duração não informada"}
                  </p>
                  {item.description && (
                    <details className="mt-3 text-sm">
                      <summary className="min-h-11 cursor-pointer py-3">
                        Descrição do serviço
                      </summary>
                      <p className="whitespace-pre-wrap break-words">
                        {item.description}
                      </p>
                    </details>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {premiumSkin && <Button variant="outline" className="min-h-11" onClick={event => { detailOrigin.current = event.currentTarget; setDetailId(item.id); }}>Ver detalhes</Button>}
                    {!premiumSkin && item.hasPhoto && (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        aria-expanded={photoId === item.id}
                        onClick={() => setPhotoId(current => current === item.id ? "" : item.id)}
                      >
                        {photoId === item.id ? "Ocultar foto" : "Ver foto"}
                      </Button>
                    )}
                    {manage && (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        onClick={() => begin(item)}
                      >
                        Editar serviço
                      </Button>
                    )}
                    {!premiumSkin && <Button
                      variant="outline"
                      className="min-h-11"
                      aria-expanded={historyId === item.id}
                      onClick={() =>
                        setHistoryId(prev => (prev === item.id ? "" : item.id))
                      }
                    >
                      {historyId === item.id
                        ? "Fechar histórico"
                        : "Ver histórico"}
                    </Button>}
                  </div>
                  {item.hasPhoto && photoId === item.id && (
                    <CatalogPhoto id={item.id} name={item.name} />
                  )}
                  {historyId === item.id && (
                    <History key={item.id} id={item.id} />
                  )}
                </article>
              ))}
            </div>
            )
          )}
          {(page > 1 || (list.data?.pages ?? 1) > 1) && (
            <Pager
              page={page}
              pages={list.data?.pages ?? 1}
              busy={list.isFetching}
              setPage={setPage}
            />
          )}
        </>
      )}
      {premiumSkin && <>
        <DetailModal open={Boolean(chosenMetric)} onOpenChange={next => { if (!next) setMetricIndex(null); }} onCloseAutoFocus={event => restoreFocus(event, metricOrigin.current)} title={chosenMetric?.label ?? "Indicador"} description="Contagem e escopo do catálogo" icon={chosenMetric?.icon}>
          {chosenMetric && <div className="space-y-3"><strong className="block text-3xl font-bold tabular-nums">{metricValue(chosenMetric)}</strong><p className={muted}>{chosenMetric.context === "Total filtrado" ? "Todos os serviços que correspondem à busca e situação atuais." : "Todos os serviços do catálogo nesta situação, sem considerar a busca."}</p>{list.isError && <Button variant="outline" onClick={() => void list.refetch()}>Tentar novamente</Button>}</div>}
        </DetailModal>
        <DetailModal open={Boolean(detailId)} onOpenChange={next => { if (!next) setDetailId(null); }} onCloseAutoFocus={event => restoreFocus(event, detailOrigin.current)} title={detailItem?.name ?? "Detalhes do serviço"} description="Preço de referência, descrição, foto e histórico" icon={<BriefcaseBusiness />} size="lg">
          {detailItem ? <div className="space-y-3"><p className={muted}>{detailItem.code} · {detailItem.active ? "Ativo" : "Arquivado"}</p><strong className="block text-2xl font-semibold">{price(detailItem)}</strong><p className={muted}>{serviceDuration(detailItem.durationMinutes) ? `${serviceDuration(detailItem.durationMinutes)} de referência` : "Duração não informada"}</p>{manage && <Button className="nexo-brand-action min-h-11 rounded-xl" onClick={() => { setDetailId(null); begin(detailItem); }}>Editar serviço</Button>}{detailItem.description && <p className="whitespace-pre-wrap break-words">{detailItem.description}</p>}{detailItem.hasPhoto && <CatalogPhoto id={detailItem.id} name={detailItem.name} />}<h3 className="font-semibold">Histórico de revisões</h3><History key={detailItem.id} id={detailItem.id} /></div> : list.isFetching ? <AppPageLoadingState description="Consultando serviço..." /> : <AppEmptyState title="Serviço indisponível agora" description="Feche a janela e consulte novamente." />}
        </DetailModal>
      </>}
      {guard.confirmation}
      <FormModal
        open={open}
        onOpenChange={next => {
          if (!next) guard.requestClose();
        }}
        closeBlocked={busy}
        title={editing ? "Editar serviço" : "Novo serviço"}
        description={
          editing
            ? "Alterações preservam o histórico. A moeda deste serviço permanece a mesma."
            : "Preço vazio significa sob consulta. Zero é um preço de referência igual a zero."
        }
        footer={
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={guard.requestClose}
            >
              Cancelar
            </Button>
            <Button type="submit" form="catalog-form" disabled={busy}>
              {busy ? "Salvando..." : "Salvar serviço"}
            </Button>
          </>
        }
      >
        <form
          id="catalog-form"
          onSubmit={submit}
          className="grid min-w-0 gap-3"
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-3">
            <label htmlFor="catalog-code">Código</label>
            <Input
              id="catalog-code"
              value={form.code}
              onChange={e => field("code", e.target.value)}
              maxLength={40}
              pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}"
              required
            />
            <label htmlFor="catalog-name">Nome do serviço</label>
            <Input
              id="catalog-name"
              value={form.name}
              onChange={e => field("name", e.target.value)}
              minLength={2}
              maxLength={140}
              required
            />
            <label htmlFor="catalog-description">Descrição</label>
            <textarea
              id="catalog-description"
              value={form.description}
              onChange={e => field("description", e.target.value)}
              maxLength={2000}
              className="min-h-24 min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-base text-[var(--field-text)]"
            />
            <label htmlFor="catalog-price">
              Preço de referência ({draftCurrency.current})
            </label>
            <Input
              id="catalog-price"
              inputMode="decimal"
              placeholder="Sob consulta"
              value={form.price}
              onChange={e => field("price", e.target.value)}
            />
            <label htmlFor="catalog-duration">
              Duração de referência (minutos)
            </label>
            <Input
              id="catalog-duration"
              inputMode="numeric"
              placeholder="Não informada"
              value={form.duration}
              onChange={e => field("duration", e.target.value)}
            />
            <label htmlFor="catalog-photo">
              {editing?.hasPhoto ? "Substituir foto" : "Foto do serviço (opcional)"}
            </label>
            <Input
              id="catalog-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={removePhoto}
              onChange={event => setPhotoFile(event.target.files?.[0] ?? null)}
            />
            {photoPreview ? <img src={photoPreview} alt="Prévia da foto escolhida" className="max-h-40 w-full rounded-xl object-contain" /> : null}
            {editing?.hasPhoto && (
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={removePhoto}
                  disabled={Boolean(photoFile)}
                  onChange={event => setRemovePhoto(event.target.checked)}
                />
                Remover foto atual
              </label>
            )}
            {editing && (
              <>
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={e => field("active", e.target.checked)}
                  />
                  Serviço ativo
                </label>
                <p className={muted}>
                  Desmarque para arquivar. O histórico permanece disponível; o
                  código continua reservado.
                </p>
                <label htmlFor="catalog-reason">Motivo da alteração</label>
                <textarea
                  id="catalog-reason"
                  value={form.reason}
                  onChange={e => field("reason", e.target.value)}
                  required
                  minLength={10}
                  maxLength={1000}
                  className="min-h-24 min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-base text-[var(--field-text)]"
                />
              </>
            )}
          </fieldset>
          {error && (
            <p
              role="alert"
              className="break-words text-sm text-[var(--danger)]"
            >
              {error}
            </p>
          )}
        </form>
      </FormModal>
    </AppPageShell>
  );
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, ScanLine, Minus, PackageOpen, Plus, TriangleAlert } from "lucide-react";
import { useSearch } from "wouter";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppEmptyState } from "@/components/app-system";
import type { PickingQueue } from "@shared/commerce";
import { Field, ReadState, Workspace, muted, panel } from "./CommercePages";
import { formatVolume, formatWeight, mmToCmInput } from "./productPhysical";

type QueueOrder = PickingQueue[number];
/** A API devolve os 50 pedidos abertos mais antigos. */
const QUEUE_LIMIT = 50;

/** Conferência limitada ao saldo atual: a fila pode mudar enquanto a separação está aberta. */
export function pickedUnits(lines: readonly { id: string; pending: number }[], picked: Readonly<Record<string, number>>) {
  return lines.reduce((total, line) => total + Math.min(picked[line.id] ?? 0, line.pending), 0);
}

/** Busca na fila por cliente, produto, SKU ou código de barras: ler um item mostra os pedidos que o levam. */
export function matchesQueue(order: Pick<QueueOrder, "customer" | "lines">, search: string) {
  const term = search.trim().toLocaleLowerCase("pt-BR");
  if (!term) return true;
  return [order.customer?.name, ...order.lines.filter(line => line.pending > 0).flatMap(line => [line.name, line.sku, line.barcode])]
    .some(value => value?.toLocaleLowerCase("pt-BR").includes(term));
}

/** Separação de um pedido: leitura de código de barras/SKU, quantidades parciais e registro do envio. */
function PickOrder({ order, onDone, onDraft }: { order: QueueOrder; onDone: (message: string) => void; onDraft: (id: string, draft: boolean) => void }) {
  const ship = trpc.commerce.shipSalesOrder.useMutation();
  const lines = order.lines.filter(l => l.pending > 0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [scan, setScan] = useState("");
  const [announce, setAnnounceText] = useState("");
  const [scanTone, setScanTone] = useState<"ok" | "warn">("ok");
  const setAnnounce = (message: string, tone: "ok" | "warn" = "warn") => { setScanTone(tone); setAnnounceText(message); };
  const premiumSkin = isPremiumSkinEnabled();
  const done = pickedUnits(lines, picked);
  const total = lines.reduce((n, l) => n + l.pending, 0);
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const draft = done > 0 || Boolean(carrier.trim() || tracking.trim());
  useEffect(() => {
    onDraft(order.id, draft);
    return () => onDraft(order.id, false);
  }, [order.id, draft, onDraft]);
  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const set = (id: string, value: number) => {
    const line = lines.find(l => l.id === id)!;
    setPicked(prev => ({ ...prev, [id]: Math.max(0, Math.min(line.pending, value)) }));
  };
  const onScan = (event: FormEvent) => {
    event.preventDefault();
    const code = scan.trim().toUpperCase();
    setScan("");
    if (!code) return;
    const line = lines.find(l => l.barcode?.toUpperCase() === code || l.sku.toUpperCase() === code);
    if (!line) return setAnnounce(`Código ${code} não pertence a este pedido.`);
    const current = picked[line.id] ?? 0;
    if (current >= line.pending) return setAnnounce(`${line.sku} já está completo (${line.pending}).`);
    set(line.id, current + 1);
    setAnnounce(`${line.sku}: ${current + 1} de ${line.pending}.`, "ok");
  };
  const selected = lines.filter(l => (picked[l.id] ?? 0) > 0).map(l => ({ orderLineId: l.id, quantity: Math.min(picked[l.id], l.pending) }));
  const submit = async () => {
    setConfirming(false);
    setError("");
    const payload = {
      lines: selected,
      carrier: carrier.trim() || undefined,
      trackingCode: tracking.trim() || undefined,
    };
    const fingerprint = JSON.stringify(payload);
    if (keyRef.current?.fingerprint !== fingerprint) keyRef.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const result = await ship.mutateAsync({ id: order.id, entryKey: keyRef.current.key, ...payload });
      keyRef.current = null;
      const units = selected.reduce((n, l) => n + l.quantity, 0);
      onDone(result.status === "FULFILLED" ? `Envio de ${units} un. registrado. Pedido concluído.` : `Envio parcial de ${units} un. registrado.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "O envio não foi confirmado. Confira o pedido antes de tentar novamente.");
    }
  };
  return (
    <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
      <form onSubmit={onScan} className="flex min-w-0 gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
          <span className="inline-flex items-center gap-1.5">
            <ScanLine aria-hidden="true" className="h-4 w-4" /> Ler código de barras ou SKU
          </span>
          <Input value={scan} onChange={e => setScan(e.target.value)} autoComplete="off" inputMode="text" maxLength={64} />
        </label>
        <Button type="submit" variant="outline" className="self-end">Conferir</Button>
      </form>
      <p role="status" aria-live="polite" className={premiumSkin && announce ? cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium", scanTone === "ok" ? "border-[var(--success)] text-[var(--success)]" : "border-[var(--warning)] text-[var(--warning)]") : muted}>
        {premiumSkin && announce ? (scanTone === "ok" ? <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" /> : <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />) : null}
        {announce}
      </p>
      {premiumSkin ? (
        <div className="space-y-1">
          <p className="flex items-baseline justify-between gap-2 text-sm"><span>Conferido</span><strong className="tabular-nums">{done} de {total} un.</strong></p>
          <progress aria-label={`Conferência: ${done} de ${total} unidades`} value={done} max={Math.max(1, total)} className="nexo-progress" />
        </div>
      ) : null}
      {order.pickingRoute.length ? (
        <section aria-labelledby={`route-${order.id}`} className="space-y-1 rounded-xl border border-[var(--border-subtle)] p-3">
          <h3 id={`route-${order.id}`} className="text-sm font-medium">Rota de separação</h3>
          <ol className="space-y-1 text-sm">
            {order.pickingRoute.map((stop, index) => (
              <li key={stop.productId} className="grid min-w-0 grid-cols-[auto_6rem_1fr_auto] items-baseline gap-2">
                <span className={muted}>{index + 1}.</span>
                <strong className="truncate tabular-nums">{stop.binLocation ?? "Sem endereço"}</strong>
                <span className="min-w-0 truncate" title={stop.name}>{stop.sku} · {stop.name}</span>
                <span className="tabular-nums">{stop.quantity} un.</span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-[var(--text-muted)]">Ordem por endereço; kits aparecem pelos componentes a coletar.</p>
        </section>
      ) : null}
      {order.packageEstimate ? <PackageEstimate estimate={order.packageEstimate} /> : null}
      <ul className="space-y-2" aria-label="Itens a separar">
        {lines.map(line => {
          const value = Math.min(picked[line.id] ?? 0, line.pending);
          return (
            <li key={line.id} className={cn("grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 rounded-xl border p-3", premiumSkin && value === line.pending ? "border-[var(--success)]" : "border-[var(--border-subtle)]")}>
              <span className="min-w-0">
                <strong className="block break-words">{line.name}</strong>
                <span className={`${muted} block`}>
                  {line.sku}
                  {line.binLocation ? ` · ${line.binLocation}` : ""}
                  {line.barcode ? ` · ${line.barcode}` : ""} · pendente {line.pending}
                  {line.shippedQuantity ? ` (já enviado ${line.shippedQuantity})` : ""}
                </span>
              </span>
              <span className="flex items-center gap-1" role="group" aria-label={`Quantidade separada de ${line.sku}`}>
                <Button type="button" variant="outline" size="icon" aria-label={`Diminuir ${line.sku}`} disabled={!value} onClick={() => set(line.id, value - 1)}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-12 text-center text-lg font-semibold tabular-nums" aria-live="polite">{value}</span>
                <Button type="button" variant="outline" size="icon" aria-label={`Aumentar ${line.sku}`} disabled={value >= line.pending} onClick={() => set(line.id, value + 1)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Transportadora (opcional)" maxLength={80} value={carrier} onChange={e => setCarrier(e.target.value)} />
        <Field label="Código de rastreio (opcional)" maxLength={100} value={tracking} onChange={e => setTracking(e.target.value)} />
      </div>
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!selected.length || ship.isPending} className={premiumSkin ? "min-h-11" : undefined} onClick={() => premiumSkin ? setConfirming(true) : void submit()}>
          {ship.isPending ? "Registrando…" : `Registrar envio (${done} un.)`}
        </Button>
        <Button
          variant="outline"
          className={premiumSkin ? "min-h-11" : undefined}
          disabled={ship.isPending}
          onClick={() => setPicked(Object.fromEntries(lines.map(l => [l.id, l.pending])))}
        >
          Separar tudo
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={done < total ? "Registrar envio parcial?" : "Registrar o envio do pedido?"}
        description={`${done} de ${total} unidades para ${order.customer?.name ?? "venda sem cliente identificado"}.${done < total ? ` As ${total - done} restantes continuam reservadas.` : ""} O estoque é baixado agora e o envio não pode ser desfeito por aqui.`}
        actionLabel="Registrar envio"
        cancelLabel="Voltar à conferência"
        onConfirm={submit}
        onCancel={() => setConfirming(false)}
      />
      <p className="text-xs text-[var(--text-muted)]">
        O envio baixa somente as unidades reservadas para estes itens. O restante continua reservado para o pedido.
      </p>
    </div>
  );
}

/** ECOM-11 — fila de separação e envio. */
export function PickingPage() {
  const { timezone } = useOrganizationLocale();
  const queue = trpc.commerce.pickingQueue.useQuery(undefined, transientReadOptions);
  const utils = trpc.useUtils();
  const premiumSkin = isPremiumSkinEnabled();
  const [active, setActive] = useState<string | null>(null);
  // Trocar de pedido não apaga a conferência: cada pedido aberto continua montado, só escondido.
  const [opened, setOpened] = useState<readonly string[]>([]);
  const openOrder = (id: string) => {
    setActive(current => (current === id ? null : id));
    setOpened(previous => (previous.includes(id) ? previous : [...previous, id]));
  };
  const closeOrder = (id: string) => {
    setActive(current => (current === id ? null : current));
    setOpened(previous => previous.filter(value => value !== id));
  };
  const orders = queue.data ?? [];
  const pendingUnits = orders.reduce((n, order) => n + order.lines.reduce((sum, line) => sum + line.pending, 0), 0);
  const partial = orders.filter(order => order.partiallyShipped).length;
  const [notice, setNotice] = useState("");
  // F2 · Lote 6: Pedidos de venda abre a separação de um pedido (?order=) e o Estoque abre a fila filtrada pelo SKU (?q=).
  const params = new URLSearchParams(useSearch());
  const routeOrder = params.get("order");
  const [search, setSearch] = useState(() => params.get("q")?.trim().slice(0, 120) ?? "");
  const routed = useRef<string | null>(null);
  useEffect(() => {
    if (!routeOrder || routed.current === routeOrder || !queue.data) return;
    routed.current = routeOrder;
    if (!queue.data.some(order => order.id === routeOrder)) { setNotice("Esse pedido não está mais na fila: já foi enviado ou cancelado."); return; }
    setActive(routeOrder);
    setOpened(previous => (previous.includes(routeOrder) ? previous : [...previous, routeOrder]));
    requestAnimationFrame(() => document.getElementById(`picking-order-${routeOrder}`)?.scrollIntoView({ block: "start" }));
  }, [routeOrder, queue.data]);
  const shown = premiumSkin ? orders.filter(order => opened.includes(order.id) || matchesQueue(order, search)) : orders;
  // Conferência em andamento só existe nesta tela: sair pede confirmação.
  const [drafts, setDrafts] = useState<readonly string[]>([]);
  const reportDraft = useCallback((id: string, draft: boolean) => {
    setDrafts(previous => previous.includes(id) === draft ? previous : draft ? [...previous, id] : previous.filter(value => value !== id));
  }, []);
  const guard = useFormDiscardGuard({
    open: premiumSkin && opened.length > 0,
    dirty: drafts.length > 0,
    blocked: false,
    guardNavigation: true,
    onDiscard: () => { setActive(null); setOpened([]); setDrafts([]); },
  });
  return (
    <Workspace
      title="Separação e envio"
      station={<PackageOpen className="size-5" />}
      description="Pedidos a enviar, do mais antigo ao mais novo. O que não sai agora continua reservado."
    >
      {guard.confirmation}
      {notice ? <p role="status" className={premiumSkin ? "flex items-center gap-2 rounded-xl border border-[var(--success)] px-3 py-2 text-sm font-medium text-[var(--success)]" : muted}>{premiumSkin ? <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" /> : null}{notice}</p> : null}
      <ReadState query={queue}>
        {queue.data?.length === 0 ? (
          <AppEmptyState title="Nada a separar" description="Todos os pedidos abertos já foram enviados ou não há pedidos abertos." />
        ) : (
          <>
          {premiumSkin ? (
            <dl aria-label="Situação da fila" className="mb-3 grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] py-3 text-center">
              {[["Na fila", orders.length >= QUEUE_LIMIT ? `${QUEUE_LIMIT}+` : orders.length], ["Com envio parcial", partial], ["Unidades a enviar", pendingUnits]].map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-col-reverse justify-end px-2"><dt className="text-xs leading-tight text-[var(--text-secondary)]">{label}</dt><dd className="text-2xl font-bold leading-tight tabular-nums">{value}</dd></div>
              ))}
            </dl>
          ) : null}
          {premiumSkin && orders.length >= QUEUE_LIMIT ? <p className={`${muted} mb-3`}>Mostrando os {QUEUE_LIMIT} pedidos mais antigos; os totais acima são desta lista.</p> : null}
          {premiumSkin && orders.length > 1 ? (
            <div className="mb-3">
              <Field label="Buscar na fila" type="search" maxLength={120} autoComplete="off" placeholder="Cliente, produto, SKU ou código de barras" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          ) : null}
          {premiumSkin && !shown.length ? <p role="status" className={muted}>Nenhum pedido da fila corresponde à busca.</p> : null}
          <ol className={cn("grid gap-3 lg:grid-cols-2", premiumSkin && "items-start")}>
            {shown.map(order => {
              const pending = order.lines.reduce((n, l) => n + l.pending, 0);
              return (
                <li key={order.id} id={`picking-order-${order.id}`} className={cn(panel, "space-y-2 scroll-mt-20", premiumSkin && active === order.id && "border-[var(--accent-primary)]")}>
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="break-words font-semibold">{order.customer?.name ?? "Venda sem cliente identificado"}</h2>
                      <p className={muted}>
                        {formatOrganizationDate(order.createdAt, timezone, "Data indisponível", { dateStyle: "short", timeStyle: "short" })}
                        {" · "}
                        {pending} un. pendente(s)
                      </p>
                    </div>
                    {order.partiallyShipped ? (
                      <span className="rounded-lg border border-[var(--accent-primary)] px-2 py-1 text-xs">Envio parcial</span>
                    ) : null}
                  </div>
                  <Button
                    variant="outline"
                    aria-expanded={active === order.id}
                    className={premiumSkin ? "min-h-11" : undefined}
                    onClick={() => openOrder(order.id)}
                  >
                    {premiumSkin ? <PackageOpen aria-hidden="true" className="size-4" /> : null}
                    {active === order.id ? "Fechar separação" : opened.includes(order.id) ? "Continuar separação" : "Separar"}
                  </Button>
                  {opened.includes(order.id) ? (
                    <div hidden={active !== order.id}>
                    <PickOrder
                      order={order}
                      onDraft={reportDraft}
                      onDone={message => {
                        setNotice(message);
                        closeOrder(order.id);
                        void queue.refetch();
                        void utils.commerce.salesOrders.invalidate();
                        void utils.commerce.products.invalidate();
                      }}
                    />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
          </>
        )}
      </ReadState>
    </Workspace>
  );
}

/**
 * ECOM-11 — package estimate for the pending units, from the catalog's packaged weight and dimensions.
 * It prepares freight quotes; no carrier is called. Missing data is listed, never guessed.
 */
export function PackageEstimate({ estimate }: { estimate: NonNullable<QueueOrder["packageEstimate"]> }) {
  const missing = [...new Set([...estimate.missingWeight, ...estimate.missingDimensions])];
  return (
    <section aria-label="Estimativa do pacote" className="space-y-1 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
      <h3 className="font-medium">Estimativa do pacote ({estimate.units} un. pendentes)</h3>
      <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className={muted}>Peso bruto{estimate.missingWeight.length ? " (parcial)" : ""}</dt>
          <dd className="tabular-nums">{formatWeight(estimate.weightGrams)}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Volume dos itens{estimate.missingDimensions.length ? " (parcial)" : ""}</dt>
          <dd className="tabular-nums">{formatVolume(estimate.volumeCm3)}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Maior lado</dt>
          <dd className="tabular-nums">{estimate.maxSideMm === null ? "—" : `${mmToCmInput(estimate.maxSideMm)} cm`}</dd>
        </div>
      </dl>
      {missing.length ? (
        <p role="note" className="break-words text-[var(--text-primary)]">
          Sem peso ou medidas no cadastro: {missing.join(", ")}. Complete o produto em Estoque → Editar para estimar o frete.
        </p>
      ) : (
        <p className={muted}>Todos os itens têm peso e medidas. O volume soma os itens, sem a folga da caixa.</p>
      )}
    </section>
  );
}

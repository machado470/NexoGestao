import { useRef, useState, type FormEvent } from "react";
import { ScanLine, Minus, Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppEmptyState } from "@/components/app-system";
import type { PickingQueue } from "@shared/commerce";
import { Field, ReadState, Workspace, muted, panel } from "./CommercePages";
import { formatVolume, formatWeight, mmToCmInput } from "./productPhysical";

type QueueOrder = PickingQueue[number];

/** Separação de um pedido: leitura de código de barras/SKU, quantidades parciais e registro do envio. */
function PickOrder({ order, onDone }: { order: QueueOrder; onDone: (message: string) => void }) {
  const ship = trpc.commerce.shipSalesOrder.useMutation();
  const lines = order.lines.filter(l => l.pending > 0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [scan, setScan] = useState("");
  const [announce, setAnnounce] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState("");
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
    setAnnounce(`${line.sku}: ${current + 1} de ${line.pending}.`);
  };
  const selected = lines.filter(l => (picked[l.id] ?? 0) > 0).map(l => ({ orderLineId: l.id, quantity: picked[l.id] }));
  const submit = async () => {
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
      <p role="status" aria-live="polite" className={muted}>{announce}</p>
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
          const value = picked[line.id] ?? 0;
          return (
            <li key={line.id} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-[var(--border-subtle)] p-3">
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
        <Button disabled={!selected.length || ship.isPending} onClick={() => void submit()}>
          {ship.isPending ? "Registrando…" : `Registrar envio (${selected.reduce((n, l) => n + l.quantity, 0)} un.)`}
        </Button>
        <Button
          variant="outline"
          disabled={ship.isPending}
          onClick={() => setPicked(Object.fromEntries(lines.map(l => [l.id, l.pending])))}
        >
          Separar tudo
        </Button>
      </div>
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
  const [active, setActive] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  return (
    <Workspace
      title="Separação e envio"
      description="Pedidos com unidades a enviar, dos mais antigos para os mais novos. Envios parciais mantêm o restante reservado."
    >
      {notice ? <p role="status" className={muted}>{notice}</p> : null}
      <ReadState query={queue}>
        {queue.data?.length === 0 ? (
          <AppEmptyState title="Nada a separar" description="Todos os pedidos abertos já foram enviados ou não há pedidos abertos." />
        ) : (
          <ol className="grid gap-3 lg:grid-cols-2">
            {queue.data?.map(order => {
              const pending = order.lines.reduce((n, l) => n + l.pending, 0);
              return (
                <li key={order.id} className={`${panel} space-y-2`}>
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
                    onClick={() => setActive(active === order.id ? null : order.id)}
                  >
                    {active === order.id ? "Fechar separação" : "Separar"}
                  </Button>
                  {active === order.id ? (
                    <PickOrder
                      order={order}
                      onDone={message => {
                        setNotice(message);
                        setActive(null);
                        void queue.refetch();
                        void utils.commerce.salesOrders.invalidate();
                        void utils.commerce.products.invalidate();
                      }}
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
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

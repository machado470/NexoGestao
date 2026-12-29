import { useState } from "react";
import { Search } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { SituationFilter } from "@/components/commerce/SituationFilter";
import { plural } from "@/components/purchases/purchase-rules";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useLastKnown } from "@/hooks/useLastKnown";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Editor, Field, ReadState, muted, useCommerceForm } from "@/pages/CommercePages";
import type { ShipmentDetail as Shipment, ShipmentListItem } from "@shared/commerce";
import { chargeFact } from "./picking-rules";

const ALL = "all";
const NO_CARRIER = "Transportadora não informada";
const NO_TRACKING = "Sem rastreio";
const NO_AUTHOR = "Autor não identificado";
const situations = [
  { key: "WITHOUT", label: "Sem rastreio", color: "var(--warning)" },
  { key: "WITH", label: "Com rastreio", color: "var(--success)" },
] as const;
const when = (value: string, timezone: string | undefined) => formatOrganizationDate(value, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" });
const customerName = (customer: { name: string } | null) => customer?.name ?? "Venda sem cliente identificado";

function ShipmentRow({ shipment, timezone, selected, onOpen }: { shipment: ShipmentListItem; timezone: string | undefined; selected: boolean; onOpen: (origin: HTMLElement) => void }) {
  return (
    <li
      data-shipment-row={shipment.id}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 transition-colors @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8rem] @3xl:gap-x-4 @3xl:py-3",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button" data-shipment-open={shipment.id} aria-haspopup="dialog" aria-current={selected || undefined}
            onClick={event => onOpen(event.currentTarget)} style={{ minHeight: 0 }}
            className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {customerName(shipment.order.customer)}<span className="sr-only">, ver o envio do pedido {orderCode(shipment.order.id)}</span>
          </button>
        </h2>
        <p className="break-words text-[13px] text-[var(--text-secondary)]"><span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(shipment.order.id)}</span>, {when(shipment.shippedAt, timezone)}, {shipment.author ? `por ${shipment.author}` : NO_AUTHOR.toLocaleLowerCase("pt-BR")}</p>
      </div>
      <p className="self-start text-right text-[13px] text-[var(--text-secondary)] @3xl:order-1 @3xl:self-center"><strong className="block text-[15px] font-semibold tabular-nums text-[var(--text-primary)]">{shipment.units.toLocaleString("pt-BR")} un.</strong>{shipment.partial ? "Envio parcial" : "Pedido completo"}</p>
      <p className="col-span-full min-w-0 text-[13px] @3xl:col-span-1">
        <span className="block break-words font-medium">{shipment.carrier ?? NO_CARRIER}</span>
        <span className={cn("block [overflow-wrap:anywhere]", shipment.trackingCode ? "text-[var(--text-secondary)]" : "text-[var(--warning)]")}>{shipment.trackingCode ?? NO_TRACKING}</span>
      </p>
    </li>
  );
}

/** Histórico de envios da empresa. Vendas do PDV são entregues no balcão e não entram. */
export function ShipmentList({ active, timezone, selectedId, onOpen }: { active: boolean; timezone: string | undefined; selectedId: string | undefined; onOpen: (id: string, origin: HTMLElement) => void }) {
  const [search, setSearch] = useState("");
  const [tracking, setTracking] = useState<"" | "WITH" | "WITHOUT">("");
  const [days, setDays] = useState("30");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const list = trpc.commerce.shipments.useQuery(
    { page, q: term, tracking: tracking === "WITH" ? "with" : tracking === "WITHOUT" ? "without" : undefined, days: days === ALL ? undefined : Number(days) },
    { ...transientReadOptions, enabled: active, placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, list);
  const totals = useLastKnown(list.data?.totals);
  const choose = (change: () => void) => { change(); setPage(1); };
  const narrowed = Boolean(search.trim() || tracking || days !== ALL);
  const clear = () => choose(() => { setSearch(""); setTracking(""); setDays(ALL); });
  return (
    <section aria-label="Envios registrados" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <SituationFilter label="Rastreio dos envios" all={{ label: "Todos", count: totals?.ALL }} options={situations} counts={totals} failed={list.isError} value={tracking} onChange={value => choose(() => setTracking(value))} />
      <div role="search" aria-label="Buscar e filtrar envios" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-60 @max-[42rem]:basis-full">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar por cliente, pedido, transportadora, rastreio, produto ou SKU" placeholder="Cliente, pedido, rastreio ou SKU" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar pela data do envio" value={days} onValueChange={value => choose(() => setDays(value))}
            options={[{ value: "7", label: "Últimos 7 dias" }, { value: "30", label: "Últimos 30 dias" }, { value: "90", label: "Últimos 90 dias" }, { value: ALL, label: "Todo período" }]} />
        </div>
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {list.isPlaceholderData ? "Atualizando os envios…" : list.data?.total ? `${plural(list.data.total, "envio", "envios")}, do mais novo ao mais antigo. Vendas do PDV não entram aqui` : null}
      </p>
      <ReadState query={list}>
        {list.data?.total === 0 ? (
          <div className="p-4">
            {narrowed ? (
              <AppEmptyState title="Nenhum envio encontrado" description="Nenhum envio corresponde à busca, ao período e ao filtro escolhidos."
                action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="shipment-filter" onClick={clear}>Ver todos os envios</Button>} />
            ) : <AppEmptyState title="Nenhum envio registrado" description="Os envios feitos na Fila aparecem aqui, com quem enviou, transportadora e rastreio." />}
          </div>
        ) : (
          <ul aria-busy={list.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] transition-opacity", list.isPlaceholderData && "opacity-60")}>
            {list.data?.items.map(shipment => <ShipmentRow key={shipment.id} shipment={shipment} timezone={timezone} selected={selectedId === shipment.id} onOpen={origin => onOpen(shipment.id, origin)} />)}
          </ul>
        )}
        {(list.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de envios" page={page} pages={list.data?.pages ?? 1} busy={list.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
    </section>
  );
}

const orderFact = (order: Shipment["order"]) =>
  order.status === "FULFILLED" ? "Pedido concluído" : order.pendingUnits ? `Pedido com ${plural(order.pendingUnits, "unidade", "unidades")} a enviar` : "Pedido aberto";

/** Envio lido pelo identificador. Só transportadora e rastreio podem mudar: itens, estoque e cobrança não. */
export function ShipmentDetail({ id, timezone, onChanged }: { id: string; timezone: string | undefined; onChanged: () => void }) {
  const detail = trpc.commerce.shipment.useQuery({ id }, transientReadOptions);
  const update = trpc.commerce.updateShipmentTracking.useMutation();
  const shipment = detail.data;
  // O que a pessoa viu ao abrir o formulário vai junto: a correção de outra pessoa não é sobrescrita.
  const form = useCommerceForm(
    { carrier: "", trackingCode: "", seen: "{}" },
    v => {
      const seen = JSON.parse(v.seen) as { carrier: string | null; trackingCode: string | null };
      if (v.carrier.trim() === (seen.carrier ?? "") && v.trackingCode.trim() === (seen.trackingCode ?? "")) throw new Error("Nada mudou. Altere a transportadora ou o rastreio.");
      return { carrier: v.carrier.trim(), trackingCode: v.trackingCode.trim(), expectedCarrier: seen.carrier, expectedTrackingCode: seen.trackingCode };
    },
    payload => update.mutateAsync({ id, ...payload }).catch(error => { if (error?.data?.code === "CONFLICT") onChanged(); throw error; }),
    onChanged
  );
  if (detail.error?.data?.code === "NOT_FOUND" && !/^No procedure/.test(detail.error.message))
    return <AppEmptyState title="Envio não encontrado" description="Este envio não existe ou não pertence a esta empresa." />;
  if (!shipment) return <ReadState query={detail}>{null}</ReadState>;
  const edit = () => form.start({ carrier: shipment.carrier ?? "", trackingCode: shipment.trackingCode ?? "", seen: JSON.stringify({ carrier: shipment.carrier, trackingCode: shipment.trackingCode }) });
  const units = shipment.lines.reduce((sum, line) => sum + line.quantity, 0);
  const charge = chargeFact(shipment.order.charge);
  return (
    <div className="min-w-0 space-y-5 text-sm [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-bold leading-tight">{customerName(shipment.order.customer)}</h2>
        <p className="mt-1 break-words text-[13px] text-[var(--text-secondary)]">Envio do pedido <span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(shipment.order.id)}</span>, {when(shipment.shippedAt, timezone)}, {shipment.author ? `por ${shipment.author}` : NO_AUTHOR.toLocaleLowerCase("pt-BR")}</p>
      </div>
      <div data-shipment-tracking className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--surface-elevated)] p-3.5">
        <p className="min-w-0"><span className="block break-words text-[13px] text-[var(--text-secondary)]">{shipment.carrier ?? NO_CARRIER}</span><strong className={cn("block text-lg leading-snug [overflow-wrap:anywhere]", !shipment.trackingCode && "text-[var(--warning)]")}>{shipment.trackingCode ?? NO_TRACKING}</strong></p>
        <Button type="button" variant="outline" className="min-h-11" onClick={edit}>{shipment.trackingCode ? "Corrigir" : "Informar rastreio"}</Button>
      </div>
      <section aria-label="Itens enviados">
        <h3>{plural(units, "unidade enviada", "unidades enviadas")}</h3>
        <ul className="divide-y divide-[var(--border-subtle)]">
          {shipment.lines.map(line => (
            <li key={line.id} className="flex min-w-0 justify-between gap-3 py-2.5">
              <span className="min-w-0"><Link href={`/inventory?product=${line.productId}`} className="break-words font-medium underline-offset-4 hover:underline">{line.name}<span className="sr-only">, ver no Estoque</span></Link><span className="block break-words text-[13px] text-[var(--text-secondary)]">{line.sku}</span></span>
              <strong className="shrink-0 tabular-nums">{line.quantity.toLocaleString("pt-BR")} un.</strong>
            </li>
          ))}
        </ul>
      </section>
      {shipment.notes ? <section aria-label="Observação do envio"><h3>Observação do envio</h3><p className="mt-1 whitespace-pre-wrap break-words">{shipment.notes}</p></section> : null}
      <section aria-label="Pedido e cobrança">
        <h3>Pedido e cobrança</h3>
        <p className="mt-1">{orderFact(shipment.order)}. <span style={{ color: charge.color }}>{charge.text}.</span></p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button asChild variant="outline" className="min-h-11"><Link href={`/sales-orders?order=${shipment.order.id}`}>Ver pedido e devoluções</Link></Button>
          {shipment.order.status === "OPEN" && shipment.order.pendingUnits ? <Button asChild variant="outline" className="min-h-11"><Link href={`/picking?order=${shipment.order.id}`}>Separar o restante</Link></Button> : null}
        </div>
      </section>
      {shipment.changes.length ? (
        <section aria-label="Correções do rastreio">
          <h3>Correções do rastreio</h3>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {shipment.changes.map(change => (
              <li key={change.id} className="break-words py-2 text-[13px] text-[var(--text-secondary)]">{when(change.createdAt, timezone)}, {change.author ?? NO_AUTHOR.toLocaleLowerCase("pt-BR")}{change.before ? `. Antes: ${change.before.carrier ?? NO_CARRIER.toLocaleLowerCase("pt-BR")}, ${change.before.trackingCode ?? NO_TRACKING.toLocaleLowerCase("pt-BR")}` : ""}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <Editor form={form} title={shipment.trackingCode ? "Corrigir rastreio" : "Informar rastreio"} submitLabel="Salvar rastreio">
        <Field label="Transportadora" maxLength={80} value={form.values.carrier} onChange={event => form.edit("carrier", event.target.value)} />
        <Field label="Código de rastreio" maxLength={100} autoComplete="off" value={form.values.trackingCode} onChange={event => form.edit("trackingCode", event.target.value)} />
        <p className={muted}>A mudança fica registrada na Auditoria. Itens, estoque e cobrança não mudam.</p>
      </Editor>
    </div>
  );
}

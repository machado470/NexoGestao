import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ListChecks, Minus, PackageCheck, Plus, ScanLine, FileText } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState } from "@/components/app-system";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FormModal } from "@/components/app-modal-system";
import { plural } from "@/components/purchases/purchase-rules";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { organizationToday } from "@/lib/local-date-time";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Field, ReadState, muted } from "@/pages/CommercePages";
import { formatVolume, formatWeight, mmToCmInput } from "@/pages/productPhysical";
import type { BenchOrder } from "@shared/commerce";
import {
  benchNeeds, chargeFact, counted, countProduct, hasLooseKitPieces, lineMarks, pickingUnavailable, pieces, readyUnits, restoreDraft, scan, toDraft, waitingDays, waitingText,
  type Need, type ScanResult,
} from "./picking-rules";
import { readPicking, savePicking, type Identity } from "./picking-storage";

export type Shipped = { orderId: string; shipmentId: string | undefined; units: number; complete: boolean; toCharge: boolean };
type Status = Parameters<typeof pickingUnavailable>[0];
type Feedback = { text: string; tone: "ok" | "warn" | "danger" };
const feedbackColor = { ok: "text-[var(--success)]", warn: "text-[var(--warning)]", danger: "text-[var(--danger)]" } as const;

/** Quantidade de uma coleta: botões e campo digitável, sempre dentro do que falta. */
function CountBox({ need, value, onChange }: { need: Need; value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div role="group" aria-label={`Quantidade conferida de ${need.name}${need.kit ? `, para ${need.kit.name}` : ""}`} className="flex shrink-0 items-center overflow-hidden rounded-xl border border-[var(--field-border,var(--border-subtle))]">
      <Button type="button" variant="ghost" size="icon-lg" className="rounded-none" aria-label={`Diminuir ${need.sku}`} disabled={!value} onClick={() => onChange(value - 1)}><Minus aria-hidden="true" className="size-4" /></Button>
      <input
        inputMode="numeric" autoComplete="off" maxLength={7}
        aria-label={`Peças conferidas de ${need.sku}, de ${need.need}`}
        className="h-11 w-14 border-x border-[var(--border-subtle)] bg-transparent text-center text-lg font-bold tabular-nums text-[var(--text-primary)] outline-none focus-visible:bg-[var(--accent-soft)]"
        value={typed ?? value}
        onFocus={event => event.currentTarget.select()}
        onChange={event => { const digits = event.target.value.replace(/\D/g, ""); setTyped(digits); onChange(Number(digits)); }}
        onBlur={() => setTyped(null)}
      />
      <Button type="button" variant="ghost" size="icon-lg" className="rounded-none" aria-label={`Aumentar ${need.sku}`} disabled={value >= need.need} onClick={() => onChange(value + 1)}><Plus aria-hidden="true" className="size-4" /></Button>
    </div>
  );
}

function Bench({ order, beside, identity, today, timezone, onSaved, onDirty, onShipped, onConflict }: {
  order: BenchOrder;
  /** Ao lado da lista ou em janela: o rodapé fixo acompanha o recuo de cada uma. */
  beside: boolean;
  identity: Identity;
  today: string;
  timezone: string | undefined;
  onSaved: () => void;
  onDirty: (dirty: boolean, busy: boolean) => void;
  onShipped: (result: Shipped) => void;
  onConflict: () => void;
}) {
  const ship = trpc.commerce.shipSalesOrder.useMutation();
  const ids = useId();
  const field = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(() => {
    const saved = readPicking(identity, order.id);
    return { marks: lineMarks(order), ...(saved ? restoreDraft(order, saved) : { counts: {}, discarded: false }) };
  });
  // O pedido mudou enquanto a bancada estava aberta: a mesma revalidação de quando a conferência é restaurada.
  const marks = lineMarks(order);
  const changed = JSON.stringify(marks) !== JSON.stringify(draft.marks);
  const current = changed ? restoreDraft(order, { lines: draft.marks, counts: draft.counts }) : draft;
  useEffect(() => {
    if (changed) setDraft(previous => ({ marks, counts: current.counts, discarded: previous.discarded || current.discarded }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changed]);
  const { counts } = current;
  const discarded = draft.discarded || current.discarded;
  const needs = benchNeeds(order);
  const { done, total } = pieces(needs, counts);
  const ready = readyUnits(needs, counts);
  const selected = order.lines.map(line => ({ line, quantity: ready.get(line.id) ?? 0 })).filter(item => item.quantity > 0);
  const units = selected.reduce((sum, item) => sum + item.quantity, 0);
  const pending = order.lines.reduce((sum, line) => sum + line.pending, 0);
  const whole = units === pending;

  const [stored, setStored] = useState(true);
  const countsKey = JSON.stringify(counts);
  useEffect(() => {
    setStored(savePicking(identity, order.id, toDraft(order, counts, Date.now())));
    onSaved();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countsKey, changed]);

  const [code, setCode] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [last, setLast] = useState("");
  const [choice, setChoice] = useState<Extract<ScanResult, { kind: "choose" }> | null>(null);
  const [confirmAll, setConfirmAll] = useState<"fill" | "clear" | null>(null);
  const [step, setStep] = useState<"check" | "send">("check");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const update = (next: Record<string, number>) => setDraft({ marks, counts: next, discarded: false });

  const typed = Boolean(carrier.trim() || tracking.trim() || notes.trim());
  // A conferência já está guardada; só o que ela não cobre pede confirmação para sair.
  const dirty = typed || (!stored && done > 0);
  // Antes de pintar: um Esc logo depois da última tecla já encontra a proteção ligada.
  useLayoutEffect(() => { onDirty(dirty, ship.isPending); return () => onDirty(false, false); }, [dirty, ship.isPending, onDirty]);
  // Com leitor ou teclado, a primeira leitura já cai no campo. No toque, o teclado não abre sozinho.
  useEffect(() => { if (window.matchMedia("(pointer: fine)").matches) field.current?.focus({ preventScroll: true }); }, []);
  // Nada pronto (outra pessoa enviou, ou a quantidade foi zerada): volta para a conferência.
  useEffect(() => { if (step === "send" && !units && !ship.isPending) setStep("check"); }, [step, units, ship.isPending]);

  const apply = (result: ScanResult) => {
    if (result.kind === "choose") { setChoice(result); setFeedback({ text: `Mais de um produto usa o código ${result.code}. Diga qual está na mão.`, tone: "warn" }); return; }
    if (result.kind === "counted") { update(result.counts); setLast(result.key); }
    setFeedback({ text: result.message, tone: result.kind === "counted" ? "ok" : result.kind === "complete" ? "warn" : "danger" });
  };
  const onScan = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    apply(scan(order, needs, counts, code));
    setCode("");
  };
  const identify = (candidate: Extract<ScanResult, { kind: "choose" }>["candidates"][number]) => { setChoice(null); apply(countProduct(order, needs, counts, candidate)); };

  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const submit = async () => {
    if (ship.isPending || !selected.length) return;
    setError("");
    const payload = {
      lines: selected.map(({ line, quantity }) => ({ orderLineId: line.id, quantity })),
      carrier: carrier.trim() || undefined, trackingCode: tracking.trim() || undefined, notes: notes.trim() || undefined,
    };
    // Repetir o mesmo envio usa a mesma chave: uma resposta perdida não vira segunda baixa.
    const fingerprint = JSON.stringify(payload);
    if (keyRef.current?.fingerprint !== fingerprint) keyRef.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const result = await ship.mutateAsync({ id: order.id, entryKey: keyRef.current.key, ...payload });
      keyRef.current = null;
      savePicking(identity, order.id, null);
      onShipped({
        orderId: order.id, shipmentId: result.shipments[0]?.id, units, complete: result.status === "FULFILLED",
        toCharge: result.status === "FULFILLED" && Boolean(result.customer) && !result.charges.some(item => item.status !== "CANCELED"),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "O envio não foi confirmado. Confira o pedido antes de tentar novamente.");
      if ((e as { data?: { code?: string } | null })?.data?.code === "CONFLICT") onConflict();
    }
  };

  const charge = chargeFact(order.charge);
  const estimate = order.packageEstimate;
  const missing = estimate ? [...new Set([...estimate.missingWeight, ...estimate.missingDimensions])] : [];
  return (
    <div className="min-w-0 text-sm [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="space-y-4">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-xl font-bold leading-tight">{order.customer?.name ?? "Venda sem cliente identificado"}</h2>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              <span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(order.id)}</span>, {waitingText(waitingDays(organizationToday(timezone, new Date(order.createdAt)), today)).toLocaleLowerCase("pt-BR")}, <span style={{ color: charge.color }}>{charge.text.toLocaleLowerCase("pt-BR")}</span>
            </p>
          </div>
          <Link href={`/sales-orders?order=${order.id}`} className="inline-flex min-h-11 shrink-0 items-center font-semibold text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">Ver pedido</Link>
        </div>
        {order.notes?.trim() ? (
          <div role="note" data-order-notes className="rounded-xl border border-[var(--warning)] p-3">
            <p className="flex items-center gap-1.5 font-semibold text-[var(--warning)]"><FileText aria-hidden="true" className="size-4" />Observação do pedido</p>
            <p className="mt-1 whitespace-pre-wrap break-words">{order.notes}</p>
          </div>
        ) : null}
        {discarded ? <p role="alert" data-draft-discarded className="rounded-xl border border-[var(--warning)] p-3">O pedido mudou depois da conferência. Os itens alterados voltaram a zero: confira de novo.</p> : null}
        {!stored && done > 0 ? <p role="note" className="rounded-xl border border-[var(--border-subtle)] p-3">Este aparelho não guardou a conferência. Termine antes de sair desta tela.</p> : null}

        {step === "check" ? (
          <>
            <form onSubmit={onScan} className="flex min-w-0 items-end gap-2">
              <label htmlFor={`${ids}-code`} className="grid min-w-0 flex-1 gap-1.5 font-medium">
                <span className="inline-flex items-center gap-1.5"><ScanLine aria-hidden="true" className="size-4" />Código de barras ou SKU</span>
                <Input id={`${ids}-code`} ref={field} value={code} onChange={event => setCode(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={64} className="min-h-11" />
              </label>
              <Button type="submit" variant="outline" className="min-h-11">Conferir</Button>
            </form>
            <p role="status" aria-live="polite" data-scan-feedback={feedback?.tone} className={cn("!mt-2 min-h-5 break-words", feedback ? cn("font-semibold", feedbackColor[feedback.tone]) : muted)}>
              {feedback?.text ?? (done ? "Conferência guardada neste aparelho." : "Leia o código ou informe as quantidades.")}
            </p>
            <section aria-label="Peças a coletar" className="!mt-2 min-w-0">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <h3>Coletar, na ordem dos endereços</h3>
                <Button type="button" variant="ghost" className="min-h-11 shrink-0 px-2 text-[var(--nx-brand-text,var(--accent-primary))]" onClick={() => setConfirmAll(done === total ? "clear" : "fill")}>{done === total ? "Limpar" : "Conferir tudo"}</Button>
              </div>
              <ol className="space-y-2">
                {needs.map(need => {
                  const value = counted(need, counts);
                  const full = value === need.need;
                  return (
                    <li key={need.key} data-need={need.key} data-full={full || undefined} className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border p-3", full ? "border-[var(--success)]" : last === need.key ? "border-[var(--accent-primary)]" : "border-[var(--border-subtle)]")}>
                      <div className="min-w-0">
                        <span className={cn("mb-1 inline-block max-w-full break-words rounded-md px-2 py-0.5 text-[13px] font-bold tabular-nums", need.binLocation ? "bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]")}>{need.binLocation ?? "Sem endereço"}</span>
                        <strong className="block break-words font-semibold leading-snug">{need.name}</strong>
                        <span className="block break-words text-[13px] text-[var(--text-secondary)]">{need.sku}{need.kit ? `, para ${need.kit.name}` : ""}, {full ? "completo" : `faltam ${(need.need - value).toLocaleString("pt-BR")} de ${need.need.toLocaleString("pt-BR")}`}</span>
                      </div>
                      <CountBox need={need} value={value} onChange={next => { setFeedback(null); setLast(need.key); update({ ...counts, [need.key]: Math.min(need.need, Math.max(0, next)) }); }} />
                    </li>
                  );
                })}
              </ol>
            </section>
            {hasLooseKitPieces(needs, counts) ? <p role="note" data-loose-kit className={muted}>Kit só vai completo. As peças de um conjunto incompleto continuam reservadas e não entram neste envio.</p> : null}
            {estimate ? (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Pacote estimado: {formatWeight(estimate.weightGrams)}{missing.length ? " (parcial)" : ""}</summary>
                <p className={cn(muted, "break-words")}>
                  Tudo o que falta enviar: volume de {formatVolume(estimate.volumeCm3)}{estimate.maxSideMm === null ? "" : ` e maior lado de ${mmToCmInput(estimate.maxSideMm)} cm`}, sem a embalagem.
                  {missing.length ? ` Sem peso ou medidas no cadastro: ${missing.join(", ")}.` : ""}
                </p>
              </details>
            ) : null}
          </>
        ) : (
          <>
            <section aria-label="Itens deste envio">
              <h3>Vai neste envio</h3>
              <ul className="divide-y divide-[var(--border-subtle)]">
                {selected.map(({ line, quantity }) => (
                  <li key={line.id} className="flex min-w-0 justify-between gap-3 py-2.5"><span className="min-w-0 break-words">{line.name}</span><strong className="shrink-0 tabular-nums">{quantity.toLocaleString("pt-BR")} un.</strong></li>
                ))}
              </ul>
              <p className={muted}>{whole ? "Com este envio, o pedido fica concluído." : `${plural(pending - units, "unidade continua reservada", "unidades continuam reservadas")} para este pedido.`}</p>
            </section>
            <section aria-label="Entrega">
              <h3>Entregar para</h3>
              <p className="mt-1 break-words">{order.customer ? order.customer.address?.trim() || "Cliente sem endereço no cadastro." : "Venda sem cliente identificado."}</p>
            </section>
            <fieldset disabled={ship.isPending} className="grid min-w-0 gap-4">
              <Field label="Transportadora (opcional)" maxLength={80} value={carrier} onChange={event => setCarrier(event.target.value)} />
              <Field label="Código de rastreio (opcional)" maxLength={100} autoComplete="off" value={tracking} onChange={event => setTracking(event.target.value)} />
              <p className={cn(muted, "-mt-2")}>Se ainda não tiver o rastreio, informe depois em Envios.</p>
              <Field label="Observação do envio (opcional)" maxLength={500} value={notes} onChange={event => setNotes(event.target.value)} />
            </fieldset>
          </>
        )}
      </div>
      {/* Acompanha a rolagem: o que está pronto e a ação da etapa ficam sempre à mão. */}
      <div data-bench-footer className={cn("sticky z-[1] mt-4 space-y-2.5 border-t border-[var(--border-subtle)] bg-[var(--surface-primary)] py-3", beside ? "bottom-0 -mx-4 -mb-4 px-4" : "-bottom-5 -mx-5 -mb-5 px-5")}>
        <p className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <span>{units ? `${plural(units, "unidade pronta", "unidades prontas")} para enviar` : done ? "Nenhum item completo ainda" : "Nada conferido ainda"}</span>
          <strong className="tabular-nums">{done.toLocaleString("pt-BR")} de {plural(total, "peça", "peças")}</strong>
        </p>
        <progress aria-label={`Conferência: ${done} de ${total} peças`} value={done} max={Math.max(1, total)} data-done={done === total || undefined} className="nexo-progress" />
        {error ? <p role="alert" className="break-words text-[var(--danger)]">{error}</p> : null}
        {step === "check" ? (
          <Button type="button" className="min-h-11 w-full" disabled={!units} onClick={() => { setFeedback(null); setStep("send"); }}>{whole ? "Enviar o pedido" : units ? `Enviar ${units.toLocaleString("pt-BR")} un. agora` : "Enviar"}</Button>
        ) : (
          <>
            <p className={muted}>O estoque é baixado agora. O envio não pode ser desfeito; o que voltar entra como devolução.</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button type="button" className="min-h-11 flex-1 basis-44" disabled={ship.isPending} onClick={() => void submit()}><PackageCheck aria-hidden="true" className="mr-2 size-4" />{ship.isPending ? "Registrando…" : whole ? "Registrar envio" : "Registrar envio parcial"}</Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={ship.isPending} onClick={() => { setError(""); setStep("check"); }}>Voltar</Button>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmAll !== null}
        title={confirmAll === "clear" ? "Limpar a conferência?" : "Marcar tudo como conferido?"}
        description={confirmAll === "clear"
          ? `As ${total.toLocaleString("pt-BR")} peças voltam a zero. Nada muda no pedido nem no estoque.`
          : `${plural(total, "peça será marcada", "peças serão marcadas")} como conferidas, sem leitura. Confirme só se elas já estão separadas. O envio não é feito agora: ele continua pedindo a sua confirmação.`}
        actionLabel={confirmAll === "clear" ? "Limpar conferência" : "Marcar tudo"}
        cancelLabel="Voltar"
        onConfirm={() => { update(confirmAll === "clear" ? {} : Object.fromEntries(needs.map(need => [need.key, need.need]))); setFeedback(null); setLast(""); setConfirmAll(null); }}
        onCancel={() => setConfirmAll(null)}
      />
      <FormModal
        open={choice !== null}
        onOpenChange={open => { if (!open) setChoice(null); }}
        title="Qual produto está na mão?"
        footer={<Button type="button" variant="outline" className="min-h-11" onClick={() => setChoice(null)}>Nenhum destes</Button>}
      >
        <div className="space-y-3" data-identify-product>
          <p className={muted}>O código {choice?.code} está em mais de um produto. Confira a etiqueta e escolha. Nada foi contado ainda.</p>
          <ul className="space-y-2">
            {choice?.candidates.map(candidate => (
              <li key={candidate.productId}>
                <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal py-2.5 text-left" onClick={() => identify(candidate)}>
                  <ListChecks aria-hidden="true" className="mr-2 size-4 shrink-0" /><span className="min-w-0"><strong className="block break-words">{candidate.name}</strong><span className="block break-words text-[13px] font-normal text-[var(--text-secondary)]">{candidate.sku}</span></span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </FormModal>
    </div>
  );
}

/** Bancada de um pedido, lido pelo identificador: funciona fora da página, do filtro e da busca atuais. */
export function PickingBench({ id, beside, identity, timezone, onSaved, onDirty, onShipped }: {
  id: string;
  beside: boolean;
  identity: Identity;
  timezone: string | undefined;
  onSaved: () => void;
  onDirty: (dirty: boolean, busy: boolean) => void;
  onShipped: (result: Shipped) => void;
}) {
  const lookup = trpc.commerce.shippingOrder.useQuery({ id }, { ...transientReadOptions, staleTime: 0 });
  const code = lookup.error?.data?.code;
  const missing = code === "NOT_FOUND" && !/^No procedure/.test(lookup.error?.message ?? "");
  // Só uma resposta nova decide: a guardada pode ser de antes de um envio.
  const status: Status | null = lookup.isFetching ? null : missing ? "NOT_FOUND" : lookup.data && !lookup.data.order ? lookup.data.status : null;
  const forget = useCallback(() => { savePicking(identity, id, null); onSaved(); }, [identity, id, onSaved]);
  useEffect(() => { if (status) forget(); }, [status, forget]);
  // A conferência restaurada precisa do pedido como ele está agora, nunca de uma leitura antiga.
  const [fresh, setFresh] = useState(false);
  useEffect(() => { if (!lookup.isFetching && lookup.data) setFresh(true); }, [lookup.isFetching, lookup.data]);
  if (status)
    return (
      <AppEmptyState title="Nada a separar neste pedido" description={pickingUnavailable(status)}
        action={status === "NOT_FOUND" ? undefined : <Button asChild variant="outline" className="min-h-11"><Link href={`/sales-orders?order=${id}`}>Ver o pedido</Link></Button>} />
    );
  if (lookup.data?.order && fresh)
    return <Bench key={id} order={lookup.data.order} beside={beside} identity={identity} today={organizationToday(timezone)} timezone={timezone} onSaved={onSaved} onDirty={onDirty} onShipped={onShipped} onConflict={() => void lookup.refetch()} />;
  return <ReadState query={lookup.isError ? lookup : { ...lookup, isLoading: true }}>{null}</ReadState>;
}

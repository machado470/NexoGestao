import { useState } from "react";
import { AppSelect } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { PosReturnQuote, PosSaleDetail } from "@shared/pos";
import { paymentMethodLabel, returnedLines } from "./pos-rules";
import { Facts, Problem, fieldLabel, go, quiet, useSafeSubmit } from "./pos-ui";

type Money = (cents: number) => string;

/** De onde sai o dinheiro: o próprio caixa quando ele serve; senão, a pessoa escolhe entre os abertos. */
export function pickDrawer(quote: Pick<PosReturnQuote, "parts" | "drawers"> | undefined, chosen: string) {
  const cash = quote?.parts.some(part => part.method === "CASH") ?? false;
  const drawers = quote?.drawers ?? [];
  const drawer = drawers.find(item => item.sessionId === chosen) ?? drawers.find(item => item.own && item.enough) ?? drawers.find(item => item.enough) ?? drawers[0];
  return { cash, drawers, drawer: cash ? drawer : undefined };
}

function useRefund(quote: PosReturnQuote | undefined, money: Money) {
  const [chosen, setChosen] = useState("");
  const { cash, drawers, drawer } = pickDrawer(quote, chosen);
  const wait = quote?.parts.some(part => part.method !== "CASH") ?? false;
  const cashCents = quote?.parts.find(part => part.method === "CASH")?.amountCents ?? 0;
  const problem = !cash ? null : !drawer ? "Abra um caixa para devolver em dinheiro." : !drawer.enough ? `Este caixa não tem ${money(cashCents)} em dinheiro.` : null;
  const own = drawer?.own;
  const view = (locked: boolean) => !quote ? null : (
    <div className="grid gap-2">
      <Facts facts={[...quote.parts.map(part => ({ label: paymentMethodLabel[part.method], value: money(part.amountCents) })), { label: "Reembolso", value: money(quote.totalCents), strong: true }]} />
      {cash && (drawers.length > 1 || (drawer && !own)) ? (
        <div className={fieldLabel}><span>De qual caixa sai o dinheiro</span>
          <fieldset disabled={locked}><AppSelect ariaLabel="De qual caixa sai o dinheiro" value={drawer?.sessionId ?? ""} onValueChange={setChosen} options={drawers.map(item => ({ value: item.sessionId, label: item.own ? "Meu caixa" : `Caixa de ${item.operatorName ?? "operador sem nome"}` }))} /></fieldset>
        </div>
      ) : null}
      <p className={cn("empty:hidden", quiet)}>
        {[cash && own && drawers.length === 1 ? "O dinheiro sai do seu caixa agora." : "", wait ? "Pix, cartão e transferência ficam a confirmar até você fazer o estorno no banco ou na operadora." : ""].filter(Boolean).join(" ")}
      </p>
    </div>
  );
  return { problem, sessionId: drawer?.sessionId, view };
}

/** Devolver: um formulário só. O valor e a divisão vêm do servidor, e tudo é gravado junto ou nada é. */
export function ReturnForm({ sale, money, onCancel, onDone }: { sale: PosSaleDetail; money: Money; onCancel: () => void; onDone: (sale: PosSaleDetail) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState(false);
  const [reason, setReason] = useState("");
  const submit = useSafeSubmit("return");
  const give = trpc.pos.returnAndRefund.useMutation({ networkMode: "always" });
  const { lines, invalid, chosen } = returnedLines(sale, typed);
  const quote = trpc.pos.returnQuote.useQuery({ orderId: sale.id, lines: chosen }, { ...transientReadOptions, enabled: chosen.length > 0 && !submit.locked, staleTime: 0, placeholderData: previous => previous });
  const ready = chosen.length > 0 && Boolean(quote.data) && !quote.isPlaceholderData && !quote.isError;
  const current = chosen.length ? quote.data : undefined;
  const refund = useRefund(current, money);
  const problem = invalid ? "Revise as quantidades." : !chosen.length ? "Informe o que voltou." : reason.trim().length < 3 ? "Escreva o motivo." : refund.problem;
  const send = () => void submit.run(entryKey => give.mutateAsync({
    orderId: sale.id, entryKey, reason: reason.trim(), expectedCents: quote.data!.totalCents, ...(refund.sessionId ? { sessionId: refund.sessionId } : {}),
    lines: chosen.map(line => ({ ...line, condition: damaged ? "DAMAGED" as const : "SELLABLE" as const })),
  }), onDone, "A devolução não foi registrada.");
  return (
    <form className="grid gap-3.5" onSubmit={event => { event.preventDefault(); if (!problem && (ready || submit.doubt)) send(); }}>
      <fieldset disabled={submit.locked} className="grid min-w-0 gap-3.5">
        <div>
          <h3 className="text-sm font-semibold">O que voltou</h3>
          <ul>
            {sale.lines.map((line, index) => (
              <li key={line.id} className="border-b border-[var(--border-subtle)] py-2">
                <label className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0"><span className="block break-words font-medium">{line.name}</span><span className={quiet}>{lines[index].left ? `até ${lines[index].left.toLocaleString("pt-BR")}` : "já devolvido"}</span></span>
                  <Input className="w-20 shrink-0 text-center" inputMode="numeric" placeholder="0" aria-label={`Devolver ${line.name}`} value={typed[line.id] ?? ""} maxLength={7} disabled={!lines[index].left} onChange={event => { submit.clear(); setTyped(current => ({ ...current, [line.id]: event.target.value })); }} /></label>
                <Problem className="mt-1 text-[13px]">{lines[index].problem}</Problem>
              </li>
            ))}
          </ul>
        </div>
        <div role="group" aria-label="Estado do produto" className="flex gap-2">
          {[{ bad: false, label: "Volta ao estoque" }, { bad: true, label: "Com defeito" }].map(option => (
            <button key={option.label} type="button" aria-pressed={damaged === option.bad} onClick={() => setDamaged(option.bad)} className={cn("min-h-11 flex-1 rounded-xl border px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]", damaged === option.bad ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "border-[var(--border-subtle)]")}>{option.label}</button>
          ))}
        </div>
        <label className={fieldLabel}>Motivo<Input value={reason} maxLength={200} onChange={event => setReason(event.target.value)} /></label>
      </fieldset>
      <div aria-busy={quote.isFetching} className={cn(quote.isPlaceholderData && "opacity-60")}>{refund.view(submit.locked)}</div>
      {quote.isError ? <Problem>Não foi possível calcular o reembolso. Confira a internet.</Problem> : null}
      <Problem>{submit.error}</Problem>
      <Button type="submit" className={cn(go, "min-h-13 w-full text-base")} disabled={submit.pending || Boolean(problem) || (!ready && !submit.doubt)}>
        {submit.pending ? "Registrando…" : submit.doubt ? "Tentar de novo" : current ? `Devolver e reembolsar ${money(current.totalCents)}` : "Devolver e reembolsar"}
      </Button>
      <p role="status" className={cn("-mt-1.5 text-center empty:hidden", quiet)}>{submit.locked ? null : problem}</p>
      <Button type="button" variant="outline" className="min-h-11" disabled={submit.locked} onClick={onCancel}>Cancelar</Button>
    </form>
  );
}

/** O que voltou e ficou sem reembolso: um estorno cancelado ou uma devolução antiga. */
export function RefundReturned({ sale, money, onDone }: { sale: PosSaleDetail; money: Money; onDone: (sale: PosSaleDetail) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const submit = useSafeSubmit("refund");
  const again = trpc.pos.refundReturned.useMutation({ networkMode: "always" });
  const quote = trpc.pos.returnQuote.useQuery({ orderId: sale.id, lines: [] }, { ...transientReadOptions, enabled: open && !submit.locked, staleTime: 0 });
  const refund = useRefund(quote.data, money);
  const problem = reason.trim().length < 3 ? "Escreva o motivo." : refund.problem;
  return (
    <section aria-label="Reembolso que falta" className="grid gap-3 rounded-xl border border-[var(--warning)] p-3 text-sm">
      <p className="font-semibold text-[var(--warning)]">Falta reembolsar {money(sale.unrefundedCents)}</p>
      {!open ? <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(true)}>Registrar o reembolso</Button> : (
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit.run(entryKey => again.mutateAsync({ orderId: sale.id, entryKey, reason: reason.trim(), expectedCents: quote.data!.totalCents, ...(refund.sessionId ? { sessionId: refund.sessionId } : {}) }), onDone, "O reembolso não foi registrado."); }}>
          {refund.view(submit.locked)}
          <label className={fieldLabel}>Motivo<Input value={reason} maxLength={200} disabled={submit.locked} onChange={event => setReason(event.target.value)} /></label>
          <Problem>{submit.error || (quote.isError ? "Não foi possível calcular o reembolso." : "")}</Problem>
          <Button type="submit" className={go} disabled={submit.pending || Boolean(problem) || !quote.data}>{submit.pending ? "Registrando…" : submit.doubt ? "Tentar de novo" : "Reembolsar"}</Button>
          <p role="status" className={cn("text-center empty:hidden", quiet)}>{submit.locked ? null : problem}</p>
        </form>
      )}
    </section>
  );
}

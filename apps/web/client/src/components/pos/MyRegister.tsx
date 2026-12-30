import { useState } from "react";
import { plural } from "@/components/purchases/purchase-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { CashSession } from "@shared/pos";
import { CloseRegister } from "./CloseRegister";
import { Movements } from "./Movements";
import { drawerFacts, moneyInput, when } from "./pos-rules";
import { Facts, Problem, card, fieldLabel, go, quiet, useSafeSubmit } from "./pos-ui";

type Money = (cents: number) => string;

export function OpenRegister({ currency, onOpened }: { currency: string | undefined; onOpened: () => void }) {
  const [amount, setAmount] = useState("");
  const open = trpc.pos.openSession.useMutation({ networkMode: "always" });
  const submit = useSafeSubmit("open");
  const cents = moneyInput(amount);
  return (
    <section aria-label="Abrir caixa" className={card}>
      <form className="grid max-w-[26rem] gap-3 p-4" onSubmit={event => { event.preventDefault(); if (cents !== null && currency) void submit.run(entryKey => open.mutateAsync({ entryKey, expectedCurrency: currency, openingCashCents: cents }), onOpened, "Não foi possível abrir o caixa."); }}>
        <div><h2 className="text-[17px] font-bold">Abrir caixa</h2><p className={cn("mt-1", quiet)}>Cada pessoa vende no próprio caixa.</p></div>
        <label className={fieldLabel}>Dinheiro para troco<Input inputMode="decimal" placeholder="0,00" value={amount} maxLength={20} disabled={submit.locked} onChange={event => setAmount(event.target.value)} /></label>
        <Problem>{submit.error}</Problem>
        <Button type="submit" className={go} disabled={submit.pending || cents === null || !currency}>{submit.pending ? "Abrindo…" : submit.doubt ? "Tentar de novo" : "Abrir caixa"}</Button>
      </form>
    </section>
  );
}

/** Meu caixa: o que entrou e saiu, e o fechamento. O esperado na gaveta só aparece depois de contar. */
export function MyRegister({ session, supervisor, timezone, money, onChanged, onClosed }: { session: CashSession; supervisor: boolean; timezone: string | undefined; money: Money; onChanged: () => void; onClosed: (session: CashSession) => void }) {
  const [moving, setMoving] = useState<"SUPPLY" | "WITHDRAWAL" | null>(null);
  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_25rem]">
        <section aria-label="Movimento do caixa" className={cn(card, "grid gap-3 p-4")}>
          <div className="flex min-w-0 items-baseline justify-between gap-3"><div className="min-w-0"><h2 className="text-[17px] font-bold">{plural(session.salesCount, "venda", "vendas")}</h2><p className={quiet}>Aberto {when(session.openedAt, timezone)}</p></div><strong className="shrink-0 text-2xl tabular-nums">{money(session.totalSoldCents)}</strong></div>
          <div className="border-t border-[var(--border-subtle)] pt-1.5"><Facts facts={drawerFacts(session, money)} /></div>
          {moving ? <Move key={moving} kind={moving} onCancel={() => setMoving(null)} onDone={() => { setMoving(null); onChanged(); }} /> : (
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setMoving("SUPPLY")}>Pôr dinheiro</Button>
              <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => setMoving("WITHDRAWAL")}>Tirar dinheiro</Button>
            </div>
          )}
          <Movements session={session} supervisor={supervisor} timezone={timezone} money={money} onChanged={onChanged} />
        </section>
        <section aria-label="Fechar caixa" className={cn(card, "grid gap-3 p-4")}>
          <div><h2 className="text-[17px] font-bold">Fechar caixa</h2><p className="mt-1.5 text-sm text-[var(--text-secondary)]">Conte o dinheiro da gaveta. O valor esperado e a diferença aparecem depois do fechamento.</p></div>
          <CloseRegister sessionId={session.id} another={false} money={money} onClosed={onClosed} />
        </section>
      </div>
    </div>
  );
}

function Move({ kind, onCancel, onDone }: { kind: "SUPPLY" | "WITHDRAWAL"; onCancel: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const record = trpc.pos.recordMovement.useMutation({ networkMode: "always" });
  const submit = useSafeSubmit("movement");
  const cents = moneyInput(amount);
  return (
    <form className="grid gap-2.5 rounded-xl bg-[var(--surface-elevated)] p-3" onSubmit={event => { event.preventDefault(); void submit.run(entryKey => record.mutateAsync({ entryKey, kind, amountCents: cents!, reason: reason.trim() }), onDone, "O lançamento não foi registrado."); }}>
      <h3 className="text-sm font-semibold">{kind === "SUPPLY" ? "Pôr dinheiro na gaveta" : "Tirar dinheiro da gaveta"}</h3>
      <label className={fieldLabel}>Valor<Input autoFocus inputMode="decimal" placeholder="0,00" value={amount} maxLength={20} disabled={submit.locked} onChange={event => setAmount(event.target.value)} /></label>
      <label className={fieldLabel}>Motivo<Input value={reason} maxLength={200} disabled={submit.locked} onChange={event => setReason(event.target.value)} /></label>
      <Problem>{submit.error}</Problem>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={submit.locked} onClick={onCancel}>Cancelar</Button>
        <Button type="submit" className={`${go} flex-1`} disabled={submit.pending || !cents || reason.trim().length < 3}>{submit.pending ? "Registrando…" : submit.doubt ? "Tentar de novo" : "Registrar"}</Button>
      </div>
    </form>
  );
}

export function ClosedRegister({ session, money, onAgain }: { session: CashSession; money: Money; onAgain: () => void }) {
  return (
    <section aria-label="Caixa fechado" role="status" className={card}>
      <div className="grid max-w-[29rem] gap-3 p-4"><h2 className="text-[17px] font-bold">Caixa fechado</h2><Facts facts={drawerFacts(session, money)} /><Button type="button" variant="outline" className="min-h-11" onClick={onAgain}>Abrir outro caixa</Button></div>
    </section>
  );
}

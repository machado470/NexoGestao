import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import type { CashSession } from "@shared/pos";
import { moneyInput } from "./pos-rules";
import { Problem, fieldLabel, go, useSafeSubmit } from "./pos-ui";

/** Fechamento cego: a pessoa conta, confirma, e só então a resposta traz o esperado e a diferença. */
export function CloseRegister({ sessionId, another, money, onClosed }: {
  sessionId: string;
  /** Caixa de outra pessoa: o motivo é obrigatório e fica na Auditoria. */
  another: boolean;
  money: (cents: number) => string;
  onClosed: (session: CashSession) => void;
}) {
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const close = trpc.pos.closeSession.useMutation({ networkMode: "always" });
  const submit = useSafeSubmit("close");
  const hint = useId();
  const cents = moneyInput(counted), reason = notes.trim();
  const ready = cents !== null && (!another || reason.length >= 3);
  const send = () => void submit.run(() => close.mutateAsync({ sessionId, countedCashCents: cents!, ...(reason ? { notes: reason } : {}) }), onClosed, "O caixa não foi fechado.");
  return (
    <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (ready) setConfirming(true); }}>
      <label className={fieldLabel}>Dinheiro contado na gaveta<Input inputMode="decimal" placeholder="0,00" value={counted} maxLength={20} disabled={submit.locked} aria-describedby={hint} onChange={event => { setCounted(event.target.value); setConfirming(false); }} /></label>
      <label className={fieldLabel}>{another ? "Por que você está fechando este caixa?" : "Observação (opcional)"}<Input value={notes} maxLength={500} disabled={submit.locked} onChange={event => setNotes(event.target.value)} /></label>
      <Problem>{submit.error}</Problem>
      {confirming ? (
        <>
          <p id={hint} role="status" className="text-sm">Contado: <strong className="tabular-nums">{money(cents ?? 0)}</strong>. Depois de fechado, o caixa não reabre.</p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={submit.locked} onClick={() => setConfirming(false)}>Voltar</Button>
            <Button type="button" className={`${go} flex-1`} disabled={submit.pending || !ready} onClick={send}>{submit.pending ? "Fechando…" : submit.doubt ? "Tentar de novo" : "Confirmar"}</Button>
          </div>
        </>
      ) : <Button type="submit" className={go} disabled={!ready}>Fechar caixa</Button>}
    </form>
  );
}

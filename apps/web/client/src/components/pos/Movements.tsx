import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { CashSession } from "@shared/pos";
import { minus, when } from "./pos-rules";
import { Problem, fieldLabel, go, quiet, useSafeSubmit } from "./pos-ui";

type Movement = NonNullable<CashSession["movements"]>[number];

/** Entradas e retiradas da gaveta. Um lançamento nunca é editado: o supervisor estorna com outro lançamento. */
export function Movements({ session, supervisor, timezone, money, onChanged }: { session: CashSession; supervisor: boolean; timezone: string | undefined; money: (cents: number) => string; onChanged: () => void }) {
  const [undoing, setUndoing] = useState<string | null>(null);
  const movements = session.movements ?? [];
  if (!movements.length) return null;
  const kindOf = new Map(movements.map(item => [item.id, item.kind]));
  const label = (item: Movement) => (item.kind === "SUPPLY" ? "Entrada" : item.kind === "WITHDRAWAL" ? "Retirada" : kindOf.get(item.reversesMovementId ?? "") === "SUPPLY" ? "Estorno de entrada" : "Estorno de retirada");
  const leaves = (item: Movement) => item.kind === "WITHDRAWAL" || (item.kind === "REVERSAL" && kindOf.get(item.reversesMovementId ?? "") === "SUPPLY");
  return (
    <section aria-label="Entradas e retiradas">
      <h3 className="text-sm font-semibold">Entradas e retiradas</h3>
      <ul>
        {movements.map(item => (
          <li key={item.id} className="border-b border-[var(--border-subtle)] py-2 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0"><span className="block">{label(item)}, {when(item.createdAt, timezone)}</span><span className={cn("block break-words", quiet)}>{item.reason}{item.reversed ? ". Estornada." : ""}</span></span>
              <strong className={cn("shrink-0 tabular-nums", item.reversed && "line-through opacity-60")}>{leaves(item) ? minus(money(item.amountCents)) : money(item.amountCents)}</strong>
            </div>
            {supervisor && session.status === "OPEN" && item.kind !== "REVERSAL" && !item.reversed ? (
              undoing === item.id ? <Reverse movementId={item.id} onCancel={() => setUndoing(null)} onDone={() => { setUndoing(null); onChanged(); }} />
                : <Button type="button" variant="ghost" className="-ml-3 min-h-11 text-[13px]" onClick={() => setUndoing(item.id)}>Estornar</Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Reverse({ movementId, onCancel, onDone }: { movementId: string; onCancel: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const reverse = trpc.pos.reverseMovement.useMutation({ networkMode: "always" });
  const submit = useSafeSubmit("reversal");
  return (
    <form className="mt-2 grid gap-2.5 rounded-xl bg-[var(--surface-elevated)] p-3" onSubmit={event => { event.preventDefault(); void submit.run(entryKey => reverse.mutateAsync({ movementId, entryKey, reason: reason.trim() }), onDone, "O estorno não foi registrado."); }}>
      <label className={fieldLabel}>Motivo do estorno<Input autoFocus value={reason} maxLength={200} disabled={submit.locked} onChange={event => setReason(event.target.value)} /></label>
      <Problem>{submit.error}</Problem>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={submit.locked} onClick={onCancel}>Voltar</Button>
        <Button type="submit" className={`${go} flex-1`} disabled={submit.pending || reason.trim().length < 3}>{submit.pending ? "Registrando…" : submit.doubt ? "Tentar de novo" : "Estornar"}</Button>
      </div>
    </form>
  );
}

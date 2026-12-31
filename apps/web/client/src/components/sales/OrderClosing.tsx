import { useRef, useState } from "react";
import { SearchPicker, withChosen } from "@/components/commerce/SearchPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { type ClosingAction, type ClosingRows, closingEffect, closingLabel, closingLimit, previewLines, readRows, returnLines } from "@/lib/order-closing";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { Editor, Field, money, muted, text, useCommerceForm } from "@/pages/CommercePages";
import type { ClosingPreview, SalesOrder } from "@shared/commerce";
import { OrderFacts } from "./OrderFacts";

type Props = { order: SalesOrder; disabled: boolean; onSaved: () => void };
const copy = {
  CANCEL: { title: "Cancelar o que não foi enviado", hint: "por enviar", units: "Cancelar" },
  RETURN: { title: "Registrar devolução", hint: "podem voltar", units: "Vendável" },
} as const;

/**
 * Comercial · Lote A — cancelar itens ou devolver. A prévia vem da API com a mesma conta do registro: a tela mostra o
 * efeito no estoque, no valor e na cobrança antes de confirmar, e envia o valor que a pessoa viu. Quem confirma escolhe se
 * a cobrança é ajustada junto; sem o ajuste, ela fica suspensa.
 */
export function ClosingButton({ order, action, label, disabled, onSaved }: Props & { action: ClosingAction; label: string }) {
  const cancel = trpc.commerce.cancelSalesOrderItems.useMutation(), giveBack = trpc.commerce.returnSalesOrder.useMutation();
  const adjust = useRef(true);
  const open = order.lines.filter(line => closingLimit(action, line) > 0);
  const blank = { reason: "", rows: JSON.stringify(Object.fromEntries(open.map(line => [line.id, { units: action === "CANCEL" ? String(closingLimit(action, line)) : "", damaged: "" }]))) };
  const form = useCommerceForm(
    blank,
    values => {
      const adjustCharge = adjust.current;
      adjust.current = true;
      if (!choice.valid) throw new Error("Confira as quantidades indicadas.");
      if (!choice.units) throw new Error(action === "CANCEL" ? "Informe quantas unidades cancelar." : "Informe a quantidade devolvida de pelo menos um item.");
      if (!effect) throw new Error("A conta do pedido ainda não terminou. Confirme de novo em instantes.");
      return {
        reason: text(values.reason, 3, "Motivo"), choice,
        charge: suspends ? { adjustCharge, ...(adjustCharge ? { expectedChargeCents: effect.after.charge!.correctCents } : {}) } : { adjustCharge: false },
      };
    },
    ({ reason, choice: chosen, charge }, entryKey) => (action === "CANCEL"
      ? cancel.mutateAsync({ id: order.id, entryKey, reason, lines: previewLines(chosen), ...charge })
      : giveBack.mutateAsync({ id: order.id, entryKey, reason, lines: returnLines(chosen), ...charge })
    // Recusada porque algo mudou: a tela refaz a conta e mostra o valor novo antes de outra confirmação.
    ).catch(error => { void preview.refetch(); onSaved(); throw error; }),
    onSaved
  );
  const rows: ClosingRows = JSON.parse(form.values.rows);
  const choice = readRows(action, open, rows);
  const asked = JSON.stringify(choice.valid ? previewLines(choice) : []), settled = useDebouncedValue(asked, 250);
  const ready: boolean = form.open && settled !== "[]";
  const preview = trpc.commerce.closingPreview.useQuery({ id: order.id, action, lines: JSON.parse(settled) }, { ...transientReadOptions, enabled: ready, staleTime: 0 });
  const effect: ClosingPreview | null = ready && settled === asked && preview.isSuccess && !preview.isFetching ? preview.data : null;
  const suspends: boolean = Boolean(effect?.after.charge?.suspended);
  const set = (id: string, patch: Partial<ClosingRows[string]>) => form.edit("rows", JSON.stringify({ ...rows, [id]: { ...(rows[id] ?? { units: "", damaged: "" }), ...patch } }));
  const words = copy[action], value = (cents: number) => money(cents, order.currency);
  return (
    <>
      <Button variant="outline" className="min-h-11" disabled={disabled} onClick={() => { adjust.current = true; form.start(blank); }}>{label}</Button>
      <Editor form={form} title={words.title} submitLabel={closingLabel(action, choice, effect)} dismissLabel="Voltar">
        <ul className="divide-y divide-[var(--border-subtle)]" aria-label="Itens">
          {open.map(line => {
            const problem = choice.problems[line.id], problemId = `closing-${line.id}`;
            const field = (name: string, key: "units" | "damaged") => (
              <label className="grid gap-1 text-center text-xs text-[var(--text-secondary)]">
                {action === "RETURN" ? <span aria-hidden="true">{name}</span> : null}
                <Input className="w-20 text-center tabular-nums" inputMode="numeric" autoComplete="off" maxLength={7} aria-label={`${name}, ${line.name}`} aria-invalid={Boolean(problem)} aria-describedby={problem ? problemId : undefined} value={rows[line.id]?.[key] ?? ""} placeholder="0" onChange={event => set(line.id, { [key]: event.target.value })} />
              </label>
            );
            return (
              <li key={line.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
                <span className="min-w-0 flex-1 basis-36">
                  <span className="block break-words text-sm font-semibold">{line.name}</span>
                  <span className={muted}>{closingLimit(action, line)} un. {words.hint}</span>
                  {problem ? <span id={problemId} role="alert" className="block text-sm font-semibold text-[var(--danger)]">{problem}</span> : null}
                </span>
                <span className="flex gap-2">{field(words.units, "units")}{action === "RETURN" ? field("Avariado", "damaged") : null}</span>
              </li>
            );
          })}
        </ul>
        <Field label="Motivo" required minLength={3} maxLength={500} value={form.values.reason} onChange={event => form.edit("reason", event.target.value)} />
        <div role="status" className="min-w-0">
          {effect ? <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2"><OrderFacts label="O que vai acontecer" facts={closingEffect(action, choice, effect, value)} /></div>
            : ready && preview.isError ? <p className={muted}>Não foi possível calcular agora. <Button type="button" variant="outline" size="sm" onClick={() => void preview.refetch()}>Tentar novamente</Button></p>
            : choice.valid && choice.units ? <p className={muted}>Calculando…</p> : null}
        </div>
        {suspends ? (
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <Button type="submit" variant="outline" className="min-h-11 w-full" onClick={() => { adjust.current = false; }}>Fazer sem mexer na cobrança</Button>
            <p className={muted}>Sem o ajuste, a cobrança fica suspensa: ninguém recebe nem envia lembrete por ela.</p>
          </div>
        ) : null}
      </Editor>
    </>
  );
}

/** Com a gravação nova desligada, só o cancelamento do pedido inteiro, sem envio e sem cobrança, como antes do Lote A. */
export function CancelWholeOrderButton({ order, disabled, onSaved }: Props) {
  const cancel = trpc.commerce.cancelSalesOrder.useMutation();
  const form = useCommerceForm({ reason: "" }, values => ({ reason: text(values.reason, 3, "Motivo") }), payload => cancel.mutateAsync({ id: order.id, ...payload }), onSaved);
  return (
    <>
      <Button variant="outline" className="min-h-11" disabled={disabled} onClick={() => form.start()}>Cancelar pedido</Button>
      <Editor form={form} title="Cancelar pedido" submitLabel="Cancelar e liberar estoque" dismissLabel="Voltar">
        <p className={muted}>As reservas deste pedido serão liberadas uma única vez.</p>
        <Field label="Motivo do cancelamento" required minLength={3} maxLength={500} value={form.values.reason} onChange={event => form.edit("reason", event.target.value)} />
      </Editor>
    </>
  );
}

/** Pedido enviado sem cliente: informa um, uma única vez, para que a cobrança possa ser gerada. */
export function InformCustomerButton({ order, disabled, onSaved }: Props) {
  const save = trpc.commerce.setSalesOrderCustomer.useMutation();
  const [search, setSearch] = useState("");
  const form = useCommerceForm(
    { customerId: "" },
    values => {
      if (!values.customerId) throw new Error("Escolha o cliente.");
      return { customerId: values.customerId };
    },
    payload => save.mutateAsync({ id: order.id, expectedVersion: order.version, ...payload }),
    onSaved
  );
  const customers = trpc.customers.list.useQuery(undefined, { ...transientReadOptions, enabled: form.open });
  const people = normalizeArrayPayload<{ id: string; name: string }>(customers.data).map(person => ({ value: String(person.id), label: person.name }));
  const term = search.trim().toLocaleLowerCase("pt-BR");
  const found = people.filter(person => person.label.toLocaleLowerCase("pt-BR").includes(term));
  return (
    <>
      <Button className="nexo-brand-action min-h-11" disabled={disabled} onClick={() => { setSearch(""); form.start(); }}>Informar cliente</Button>
      <Editor form={form} title="Informar o cliente" submitLabel="Salvar cliente">
        <SearchPicker label="Cliente" searchLabel="Buscar cliente por nome" placeholder="Escolha o cliente" search={search} onSearch={setSearch} value={form.values.customerId} onChange={value => form.edit("customerId", value)}
          options={withChosen(found.slice(0, 50), [people.find(person => person.value === form.values.customerId)])} loading={customers.isLoading} failed={customers.isError} emptyText="Nenhum cliente com esse nome." more={found.length > 50 ? "Há mais clientes. Refine a busca." : undefined} />
        <p className={muted}>O cliente só pode ser informado uma vez, e antes de gerar a cobrança.</p>
      </Editor>
    </>
  );
}

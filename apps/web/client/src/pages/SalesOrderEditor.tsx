import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchPicker } from "@/components/commerce/SearchPicker";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { FormModal } from "@/components/app-modal-system";
import { parseMoneyInputToCents } from "@/lib/money-input";
import type { SalesOrder, SalesOrderEditPreview } from "@shared/commerce";

const muted = "text-sm text-[var(--text-muted)]";
type Draft = { productId: string; sku: string; name: string; quantity: string; price: string };

const changeLabel: Record<SalesOrderEditPreview["lines"][number]["change"], string> = {
  ADDED: "Incluído",
  REMOVED: "Removido",
  CHANGED: "Alterado",
  UNCHANGED: "Sem alteração",
};

const centsText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Money input that accepts zero ("0", "0,00"); parseMoneyInputToCents alone treats zero as invalid. */
export function moneyOrZero(value: string) {
  const text = value.trim();
  if (/^0([,.]0{1,2})?$/.test(text)) return 0;
  return parseMoneyInputToCents(text);
}

/** Converts the drafts into the API payload; throws a Portuguese message on invalid input. */
export function draftsToLines(drafts: Draft[]) {
  if (!drafts.length) throw new Error("O pedido precisa de pelo menos um item.");
  return drafts.map(d => {
    const quantity = /^\d+$/.test(d.quantity.trim()) ? Number(d.quantity) : NaN;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) throw new Error(`Quantidade inválida para ${d.sku}.`);
    const price = d.price.trim() === "" ? null : moneyOrZero(d.price);
    if (d.price.trim() !== "" && price === null) throw new Error(`Preço inválido para ${d.sku} (use 12,34).`);
    return { productId: d.productId, quantity, ...(price === null ? {} : { unitPriceCents: price }) };
  });
}

/**
 * ECOM-07 — edição de pedido aberto em duas etapas: alterar e revisar o impacto (itens, reservas de estoque e
 * valores) antes de confirmar. A confirmação usa a versão vista e uma chave de idempotência.
 */
export function SalesOrderEditButton({ order, onSaved }: { order: SalesOrder; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [discount, setDiscount] = useState("0,00");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<{ preview: SalesOrderEditPreview; entryKey: string; payload: ReturnType<typeof payloadOf> } | null>(null);
  // A busca é no servidor: sem ela, só os produtos da primeira página podiam entrar no pedido.
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search).trim();
  const products = trpc.commerce.products.useQuery({ page: 1, q: term }, { enabled: open });
  const preview = trpc.commerce.previewSalesOrderEdit.useMutation();
  const edit = trpc.commerce.editSalesOrder.useMutation();
  const busy = preview.isPending || edit.isPending;
  const money = (cents: number | null) =>
    cents === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: order.currency }).format(cents / 100);

  // Fechar, Esc, clique fora ou navegar com alterações não salvas pede confirmação, como nos demais formulários.
  const baseline = useRef("");
  const guard = useFormDiscardGuard({
    open,
    dirty: open && JSON.stringify([drafts, discount, notes]) !== baseline.current,
    blocked: busy,
    guardNavigation: true,
    onDiscard: () => setOpen(false),
  });

  function payloadOf() {
    const discountCents = moneyOrZero(discount.trim() || "0");
    if (discountCents === null) throw new Error("Desconto inválido (use 12,34).");
    return { id: order.id, expectedVersion: order.version, lines: draftsToLines(drafts), discountCents, notes };
  }
  const start = () => {
    const initial: [Draft[], string, string] = [
      order.lines.map(l => ({ productId: l.productId, sku: l.sku, name: l.name, quantity: String(l.quantity), price: centsText(l.unitPriceCents) })),
      centsText(order.discountCents),
      order.notes ?? "",
    ];
    baseline.current = JSON.stringify(initial);
    setDrafts(initial[0]);
    setDiscount(initial[1]);
    setNotes(initial[2]);
    setSearch("");
    setReview(null);
    setError("");
    setOpen(true);
  };
  const candidates = (products.data?.items ?? []).filter(
    p => p.active !== false && ["SIMPLE", "VARIANT", "KIT"].includes(p.kind) && !drafts.some(d => d.productId === p.id)
  );
  const addProduct = (id: string) => {
    const p = candidates.find(c => c.id === id);
    if (!p) return;
    setDrafts(list => [...list, { productId: p.id, sku: p.sku, name: p.name, quantity: "1", price: centsText(p.saleCents) }]);
  };
  const toReview = async () => {
    setError("");
    try {
      const payload = payloadOf();
      const result = await preview.mutateAsync(payload);
      setReview({ preview: result, entryKey: `edit-${crypto.randomUUID()}`, payload });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível revisar as alterações.");
    }
  };
  const confirm = async () => {
    if (!review) return;
    setError("");
    try {
      await edit.mutateAsync({ ...review.payload, entryKey: review.entryKey });
      setOpen(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "As alterações não foram salvas.");
    }
  };

  const p = review?.preview;
  return (
    <>
      <Button variant="outline" onClick={start}>
        Editar pedido
      </Button>
      {guard.confirmation}
      <FormModal
        open={open}
        onOpenChange={next => { if (!next) guard.requestClose(); }}
        title={p ? "Revisar alterações do pedido" : "Editar pedido"}
        closeBlocked={busy}
        footer={
          p ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>
                Voltar e ajustar
              </Button>
              <Button disabled={busy || !p.editable || !p.changed} onClick={() => void confirm()}>
                {edit.isPending ? "Salvando…" : "Confirmar alterações"}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={guard.requestClose}>
                Cancelar
              </Button>
              <Button disabled={busy} onClick={() => void toReview()}>
                {preview.isPending ? "Calculando…" : "Revisar alterações"}
              </Button>
            </>
          )
        }
      >
        <div className="min-w-0 space-y-4 text-sm">
          {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
          {!p ? (
            <>
              <p className={muted}>
                Ajuste itens, quantidades, preços, desconto e observações. Nada é gravado antes da revisão. Itens mantidos
                conservam o custo e a categoria registrados na venda; itens novos usam os valores atuais.
              </p>
              <ul className="space-y-2" aria-label="Itens do pedido">
                {drafts.map((d, index) => (
                  <li key={d.productId} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_7rem_8rem_auto] sm:items-end">
                    <span className="min-w-0 break-words">
                      <span className="font-mono text-xs">{d.sku}</span> · {d.name}
                    </span>
                    <label className="grid gap-1 font-medium">
                      Quantidade
                      <Input inputMode="numeric" value={d.quantity} onChange={e => setDrafts(list => list.map((x, i) => (i === index ? { ...x, quantity: e.target.value } : x)))} />
                    </label>
                    <label className="grid gap-1 font-medium">
                      Preço unitário
                      <Input inputMode="decimal" value={d.price} onChange={e => setDrafts(list => list.map((x, i) => (i === index ? { ...x, price: e.target.value } : x)))} />
                    </label>
                    <Button variant="outline" aria-label={`Remover ${d.sku}`} onClick={() => setDrafts(list => list.filter((_, i) => i !== index))}>
                      Remover
                    </Button>
                  </li>
                ))}
              </ul>
              <SearchPicker
                label="Adicionar produto"
                searchLabel="Buscar por nome, SKU ou código"
                placeholder="Escolha um produto"
                search={search}
                onSearch={setSearch}
                value=""
                onChange={addProduct}
                options={candidates.map(c => ({ value: c.id, label: `${c.sku} · ${c.name}` }))}
                loading={products.isFetching}
                failed={products.isError}
                emptyText="Nenhum produto encontrado fora do pedido."
                more={products.data && products.data.pages > 1 ? "Há mais produtos. Refine a busca." : null}
              />
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="grid gap-1 font-medium">
                  Desconto do pedido
                  <Input inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} />
                </label>
                <label className="grid gap-1 font-medium sm:col-span-2">
                  Observações
                  <textarea
                    value={notes}
                    maxLength={1000}
                    onChange={e => setNotes(e.target.value)}
                    className="min-h-20 w-full min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-2"
                  />
                </label>
              </div>
            </>
          ) : (
            <>
              {p.blockers.length ? (
                <div role="alert" className="rounded-xl border border-[var(--danger)] p-3">
                  <p className="font-medium">Não é possível salvar:</p>
                  <ul className="list-disc pl-5">
                    {p.blockers.map(b => <li key={b}>{b}</li>)}
                  </ul>
                </div>
              ) : !p.changed ? (
                <p role="status">Nenhuma alteração em relação ao pedido atual.</p>
              ) : null}
              {p.notices.length ? (
                <ul role="note" aria-label="Avisos" className="list-disc space-y-1 rounded-xl border border-[var(--border-subtle)] p-3 pl-8">
                  {p.notices.map(n => <li key={n} className="break-words">{n}</li>)}
                </ul>
              ) : null}
              <section aria-label="Itens alterados" className="space-y-2">
                <h3 className="font-medium">Itens</h3>
                <ul className="space-y-2">
                  {p.lines.filter(l => l.change !== "UNCHANGED").map(l => (
                    <li key={l.productId} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                      <div className="flex min-w-0 flex-wrap justify-between gap-2">
                        <span className="min-w-0 break-words"><span className="font-mono text-xs">{l.sku}</span> · {l.name}</span>
                        <span className="rounded-lg border border-[var(--border-subtle)] px-2 text-xs">{changeLabel[l.change]}</span>
                      </div>
                      <p className={`${muted} tabular-nums`}>
                        {l.quantityBefore ?? "—"} → {l.quantityAfter ?? "—"} un. · {money(l.unitPriceBefore)} → {money(l.unitPriceAfter)} · total {money(l.totalBefore)} → {money(l.totalAfter)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
              <section aria-label="Impacto no estoque" className="space-y-2">
                <h3 className="font-medium">Reservas de estoque</h3>
                {p.stock.length === 0 ? (
                  <p className={muted}>As reservas não mudam.</p>
                ) : (
                  <ul className="space-y-1">
                    {p.stock.map(s => (
                      <li key={s.productId} className="flex min-w-0 flex-wrap justify-between gap-2 tabular-nums">
                        <span className="min-w-0 break-words"><span className="font-mono text-xs">{s.sku}</span> · {s.name}</span>
                        <span className={s.sufficient ? "" : "font-medium text-[var(--danger)]"}>
                          {s.delta > 0 ? `reservar +${s.delta}` : `liberar ${-s.delta}`} (disponível {s.available})
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className={muted}>Componentes de kits aparecem individualmente. Estoque só é baixado no envio.</p>
              </section>
              <section aria-label="Valores do pedido" className="space-y-1 tabular-nums">
                <h3 className="font-medium">Valores</h3>
                <p>Subtotal: {money(p.totals.before.subtotalCents)} → {money(p.totals.after.subtotalCents)}</p>
                <p>Desconto: {money(p.totals.before.discountCents)} → {money(p.totals.after.discountCents)}</p>
                <p className="font-medium">Total: {money(p.totals.before.totalCents)} → {money(p.totals.after.totalCents)}</p>
              </section>
              <p className={muted}>{p.policy}</p>
            </>
          )}
        </div>
      </FormModal>
    </>
  );
}

import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppSelect } from "@/components/app-system";
import { FormModal } from "@/components/app-modal-system";
import type { KitCompositionPreview, Product } from "@shared/commerce";

const muted = "text-sm text-[var(--text-muted)]";
const NONE = "none";
export type ComponentDraft = { productId: string; sku: string; name: string; quantity: string };

const changeLabel: Record<KitCompositionPreview["changes"][number]["change"], string> = {
  ADDED: "Incluído",
  REMOVED: "Removido",
  CHANGED: "Quantidade alterada",
  UNCHANGED: "Sem alteração",
};

/** Converts the drafts into the API payload; throws a Portuguese message on invalid input. */
export function compositionPayload(drafts: ComponentDraft[]) {
  if (!drafts.length) throw new Error("O kit precisa de pelo menos um componente.");
  if (drafts.length > 30) throw new Error("Use no máximo 30 componentes.");
  return drafts.map(d => {
    const quantity = /^\d+$/.test(d.quantity.trim()) ? Number(d.quantity) : NaN;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000_000) throw new Error(`Quantidade inválida para ${d.sku}.`);
    return { productId: d.productId, quantity };
  });
}

/** Origin of a revision plus its reason, without repeating the same text (the baseline reason states its origin). */
export function revisionCaption(r: { sourceLabel: string; reason: string | null }) {
  const reason = r.reason?.trim();
  return reason && reason.toLowerCase() !== r.sourceLabel.trim().toLowerCase() ? `${r.sourceLabel} · ${reason}` : r.sourceLabel;
}

/** Only simple, active products of the catalog can become components (no nested kits); the kit itself never. */
export function componentCandidates(products: Product[], kitId: string, drafts: ComponentDraft[]) {
  return products.filter(p => p.kind === "SIMPLE" && p.active !== false && p.id !== kitId && !drafts.some(d => d.productId === p.id));
}

/**
 * ECOM-03 — composição versionada do kit. Mostra a composição vigente e o histórico de revisões; a alteração é
 * revisada (componentes, custo conhecido antes/depois, disponibilidade estimada e avisos de custo desconhecido)
 * e só gravada após confirmação explícita, criando uma nova revisão. Operações anteriores mantêm a composição
 * registrada na venda.
 */
export function KitCompositionButton({ product, onSaved }: { product: Product; onSaved?: () => void }) {
  const { timezone } = useOrganizationLocale();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<ComponentDraft[]>([]);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(NONE);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<{ preview: KitCompositionPreview; entryKey: string; payload: { expectedVersion: number; components: Array<{ productId: string; quantity: number }> } } | null>(null);
  const history = trpc.commerce.kitComposition.useQuery({ kitId: product.id }, { enabled: open && product.kind === "KIT", retry: false });
  const products = trpc.commerce.products.useQuery({ page: 1, q: search.trim() }, { enabled: open && editing });
  const preview = trpc.commerce.previewKitComposition.useMutation();
  const save = trpc.commerce.editKitComposition.useMutation();
  const busy = preview.isPending || save.isPending;
  const money = (cents: number | null) =>
    cents === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: product.currency }).format(cents / 100);
  if (product.kind !== "KIT") return null;

  const current = history.data?.revisions.find(r => r.current);
  const candidates = componentCandidates(products.data?.items ?? [], product.id, drafts);
  const startEdit = () => {
    if (!current) return;
    setDrafts(current.components.map(c => ({ productId: c.productId, sku: c.sku, name: c.name, quantity: String(c.quantity) })));
    setReason("");
    setReview(null);
    setError("");
    setEditing(true);
  };
  const addComponent = (id: string) => {
    const p = candidates.find(c => c.id === id);
    if (!p) return;
    setDrafts(list => [...list, { productId: p.id, sku: p.sku, name: p.name, quantity: "1" }]);
    setAdding(NONE);
  };
  const toReview = async () => {
    if (!current) return;
    setError("");
    try {
      const payload = { expectedVersion: current.version, components: compositionPayload(drafts) };
      const result = await preview.mutateAsync({ kitId: product.id, ...payload });
      setReview({ preview: result, entryKey: `kit-${crypto.randomUUID()}`, payload });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível revisar a composição.");
    }
  };
  const confirm = async () => {
    if (!review) return;
    setError("");
    try {
      await save.mutateAsync({ kitId: product.id, ...review.payload, entryKey: review.entryKey, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setEditing(false);
      setReview(null);
      await history.refetch();
      onSaved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "A composição não foi salva.");
    }
  };
  const close = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) {
      setEditing(false);
      setReview(null);
      setError("");
    }
  };

  const p = review?.preview;
  const title = p ? `Revisar nova composição · ${product.sku}` : editing ? `Alterar composição · ${product.sku}` : `Composição do kit · ${product.sku}`;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Editar composição
      </Button>
      <FormModal
        open={open}
        onOpenChange={close}
        title={title}
        closeBlocked={busy}
        footer={
          p ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>
                Voltar e ajustar
              </Button>
              <Button disabled={busy || !p.editable || !p.changed} onClick={() => void confirm()}>
                {save.isPending ? "Salvando…" : "Confirmar nova composição"}
              </Button>
            </>
          ) : editing ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setEditing(false)}>
                Cancelar
              </Button>
              <Button disabled={busy} onClick={() => void toReview()}>
                {preview.isPending ? "Calculando…" : "Revisar alteração"}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Fechar
              </Button>
              <Button disabled={!current} onClick={startEdit}>
                Alterar composição
              </Button>
            </>
          )
        }
      >
        <div className="min-w-0 space-y-4 text-sm">
          {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
          {history.isLoading ? <p role="status">Carregando…</p> : null}
          {history.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar a composição.</p> : null}
          {history.data && !history.data.tracked ? (
            <p role="note">Este kit não tem histórico de composição registrado; a alteração não está disponível.</p>
          ) : null}
          {!editing && current ? (
            <>
              <section aria-label="Composição vigente" className="space-y-2">
                <h3 className="font-medium">Composição vigente (revisão {current.version})</h3>
                <ul className="space-y-1">
                  {current.components.map(c => (
                    <li key={c.productId} className="flex min-w-0 flex-wrap justify-between gap-2">
                      <span className="min-w-0 break-words"><span className="font-mono text-xs">{c.sku}</span> · {c.name}</span>
                      <span className="tabular-nums">{c.quantity} un.</span>
                    </li>
                  ))}
                </ul>
              </section>
              <section aria-label="Histórico de revisões" className="space-y-2">
                <h3 className="font-medium">Histórico de revisões</h3>
                <ol className="space-y-2">
                  {history.data!.revisions.map(r => (
                    <li key={r.id} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                      <div className="flex min-w-0 flex-wrap justify-between gap-2">
                        <span className="font-medium">Revisão {r.version}{r.current ? " · vigente" : ""}</span>
                        <span className={muted}>{formatOrganizationDate(r.effectiveAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}</span>
                      </div>
                      <p className={muted}>{revisionCaption(r)}</p>
                      <p className="break-words">{r.components.map(c => `${c.sku} × ${c.quantity}`).join(", ")}</p>
                    </li>
                  ))}
                </ol>
              </section>
              <p className={muted}>
                Revisões são imutáveis. Pedidos, envios e devoluções usam sempre a composição registrada na venda.
              </p>
            </>
          ) : null}
          {editing && !p ? (
            <>
              <p className={muted}>
                Ajuste componentes e quantidades. Nada é gravado antes da revisão. Somente produtos simples podem ser
                componentes (kits não podem conter kits).
              </p>
              <ul className="space-y-2" aria-label="Componentes propostos">
                {drafts.map((d, index) => (
                  <li key={d.productId} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_7rem_auto] sm:items-end">
                    <span className="min-w-0 break-words"><span className="font-mono text-xs">{d.sku}</span> · {d.name}</span>
                    <label className="grid gap-1 font-medium">
                      Quantidade
                      <Input inputMode="numeric" value={d.quantity} onChange={e => setDrafts(list => list.map((x, i) => (i === index ? { ...x, quantity: e.target.value } : x)))} />
                    </label>
                    <Button variant="outline" aria-label={`Remover ${d.sku}`} onClick={() => setDrafts(list => list.filter((_, i) => i !== index))}>
                      Remover
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="grid gap-1 font-medium">
                  Buscar produto
                  <Input value={search} maxLength={120} placeholder="SKU ou nome" onChange={e => setSearch(e.target.value)} />
                </label>
                <label className="grid gap-1 font-medium">
                  Adicionar componente
                  <AppSelect
                    ariaLabel="Adicionar componente ao kit"
                    value={adding}
                    onValueChange={addComponent}
                    options={[{ value: NONE, label: products.isLoading ? "Carregando…" : candidates.length ? "Escolha um produto simples" : "Nenhum produto simples encontrado" }, ...candidates.map(c => ({ value: c.id, label: `${c.sku} · ${c.name}` }))]}
                  />
                </label>
                <label className="grid gap-1 font-medium sm:col-span-2">
                  Motivo (opcional)
                  <Input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />
                </label>
              </div>
            </>
          ) : null}
          {p ? (
            <>
              {p.blockers.length ? (
                <div role="alert" className="rounded-xl border border-[var(--danger)] p-3">
                  <p className="font-medium">Não é possível salvar:</p>
                  <ul className="list-disc pl-5">{p.blockers.map(b => <li key={b}>{b}</li>)}</ul>
                </div>
              ) : !p.changed ? (
                <p role="status">Nenhuma alteração em relação à composição vigente.</p>
              ) : null}
              <section aria-label="Comparação de componentes" className="space-y-2">
                <h3 className="font-medium">Componentes: vigente → proposta</h3>
                <ul className="space-y-2">
                  {p.changes.map(c => (
                    <li key={c.productId} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                      <div className="flex min-w-0 flex-wrap justify-between gap-2">
                        <span className="min-w-0 break-words"><span className="font-mono text-xs">{c.sku}</span> · {c.name}</span>
                        <span className="rounded-lg border border-[var(--border-subtle)] px-2 text-xs">{changeLabel[c.change]}</span>
                      </div>
                      <p className={`${muted} tabular-nums`}>{c.quantityBefore ?? "—"} → {c.quantityAfter ?? "—"} un.</p>
                    </li>
                  ))}
                </ul>
              </section>
              <section aria-label="Custo e disponibilidade" className="space-y-1 tabular-nums">
                <h3 className="font-medium">Custo conhecido e disponibilidade</h3>
                <p>
                  Custo do kit: {money(p.before.totalCents)}{p.before.complete ? "" : " (incompleto)"} → {money(p.after.totalCents)}{p.after.complete ? "" : " (incompleto)"}
                </p>
                <p>Kits montáveis com o estoque disponível (estimativa): {p.before.availableKits} → {p.after.availableKits}</p>
                {p.after.complete ? null : (
                  <p role="note" className="break-words">
                    Custo desconhecido: {p.after.unknownComponents.join(", ")}. O total mostra só a parte conhecida e a margem
                    das próximas vendas deste kit não será calculada até o custo ser informado.
                  </p>
                )}
              </section>
              <p className={muted}>{p.policy}</p>
            </>
          ) : null}
        </div>
      </FormModal>
    </>
  );
}

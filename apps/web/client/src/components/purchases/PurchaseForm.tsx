import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { AppSelect } from "@/components/app-system";
import { ProductSearchStatus, SearchPicker, useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { Editor, Field, amount, integer, money, muted, requiredCurrency, useCommerceForm } from "@/pages/CommercePages";
import type { Product, RestockDraft } from "@shared/commerce";
import { centsToInput, paymentTermsHint, plural, purchaseDraftTotal, purchasePaymentTerms, type LineDraft } from "./purchase-rules";

export const isPurchasable = (p: Product) => p.active !== false && (p.kind === "SIMPLE" || p.kind === "VARIANT");
export const productOption = (p: { id: string; sku: string; name: string }) => ({ value: p.id, label: `${p.sku}, ${p.name}` });
type Named = { id: string; name: string };

/** Formulário de compra. Fornecedores (só ativos) e catálogo são consultados apenas com ele aberto. */
export function usePurchaseForm(onCreated: (id: string) => void) {
  const { currency } = useOrganizationLocale();
  const [productSearch, setProductSearch] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const productTerm = useDebouncedValue(productSearch).trim();
  const supplierTerm = useDebouncedValue(supplierSearch).trim();
  const create = trpc.commerce.createPurchaseOrder.useMutation();
  const created = useRef("");
  const emptyLine: LineDraft = { productId: "", quantity: "1", cost: "" };
  const blank = { supplier: "", expected: "", notes: "", lines: JSON.stringify([emptyLine]), condition: "", installments: "1", firstDue: "30", interval: "30" };
  const form = useCommerceForm(
    blank,
    v => {
      if (!v.supplier) throw new Error("Selecione o fornecedor.");
      const rows: LineDraft[] = JSON.parse(v.lines);
      if (rows.some(r => !r.productId)) throw new Error("Selecione o produto de cada item.");
      if (new Set(rows.map(r => r.productId)).size !== rows.length) throw new Error("O mesmo produto aparece em mais de um item. Some as quantidades.");
      if (v.expected && !/^\d{4}-\d{2}-\d{2}$/.test(v.expected)) throw new Error("Previsão inválida.");
      return {
        paymentTerms: purchasePaymentTerms(v),
        expectedCurrency: requiredCurrency(currency),
        supplierId: v.supplier,
        expectedAt: v.expected ? `${v.expected}T12:00:00.000Z` : undefined,
        notes: v.notes.trim() || undefined,
        lines: rows.map(r => ({ productId: r.productId, quantity: integer(r.quantity, 1), unitCostCents: amount(r.cost, true) })),
      };
    },
    async (payload, entryKey) => { created.current = (await create.mutateAsync({ ...payload, entryKey })).id; },
    // Só depois de o formulário fechar: a compra abre no detalhe.
    () => onCreated(created.current)
  );
  const suppliers = trpc.commerce.supplierDirectory.useQuery({ page: 1, q: supplierTerm, active: "active" }, { ...transientReadOptions, enabled: form.open });
  const products = trpc.commerce.products.useQuery({ page: 1, q: productTerm }, { ...transientReadOptions, enabled: form.open });
  const purchasable = (products.data?.items ?? []).filter(isPurchasable);
  const seenSuppliers = useSeenRecords<Named>(suppliers.data?.items ?? []);
  const seenProducts = useSeenRecords<Named & { sku: string; costCents?: number }>(purchasable);
  const start = (context: { supplier?: Named; lines?: LineDraft[] } = {}) => {
    setSupplierSearch("");
    setProductSearch("");
    if (context.supplier) seenSuppliers.set(context.supplier.id, { id: context.supplier.id, name: context.supplier.name });
    form.start({ ...blank, supplier: context.supplier?.id ?? "", ...(context.lines?.length ? { lines: JSON.stringify(context.lines) } : {}) });
  };
  /** Sugestões da reposição. O fornecedor vem pelo identificador; sem prazo cadastrado, a pessoa escolhe. */
  const startFrom = (items: RestockDraft["items"]) => {
    for (const item of items) seenProducts.set(item.productId, { id: item.productId, sku: item.sku, name: item.name, costCents: item.costCents });
    const [{ supplierId, supplierName }] = items;
    start({
      supplier: supplierId && supplierName && items.every(item => item.supplierId === supplierId) ? { id: supplierId, name: supplierName } : undefined,
      lines: items.map(item => ({ productId: item.productId, quantity: String(item.suggestedQuantity), cost: centsToInput(item.costCents) })),
    });
  };
  return { form, start, startFrom, currency, emptyLine, suppliers, products, purchasable, seenSuppliers, seenProducts, supplierSearch, setSupplierSearch, supplierTerm, productSearch, setProductSearch };
}

export function PurchaseForm({ state, onRegisterSupplier }: { state: ReturnType<typeof usePurchaseForm>; onRegisterSupplier: () => void }) {
  const { form, currency, emptyLine, suppliers, products, purchasable, seenSuppliers, seenProducts } = state;
  const lines: LineDraft[] = JSON.parse(form.values.lines);
  const draft = purchaseDraftTotal(lines);
  const setLines = (next: LineDraft[]) => form.edit("lines", JSON.stringify(next));
  const update = (index: number, patch: Partial<LineDraft>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const chosen = seenSuppliers.get(form.values.supplier);
  const noSupplier = suppliers.data?.total === 0 && !state.supplierTerm;
  return (
    <Editor form={form} title="Nova compra" submitLabel="Registrar compra">
      {noSupplier ? (
        <div role="note" data-purchase-no-supplier className="grid gap-2 rounded-xl border border-[var(--warning)] p-3 text-sm">
          <span>Não há fornecedor ativo. Cadastre um fornecedor para registrar a compra.</span>
          <Button type="button" variant="outline" className="min-h-11 justify-self-start" onClick={() => { form.guard.requestClose(); onRegisterSupplier(); }}>Ir para Fornecedores</Button>
        </div>
      ) : (
        <SearchPicker
          label="Fornecedor"
          searchLabel="Buscar fornecedor ativo"
          placeholder="Selecione o fornecedor"
          search={state.supplierSearch}
          onSearch={state.setSupplierSearch}
          value={form.values.supplier}
          onChange={value => form.edit("supplier", value)}
          options={withChosen((suppliers.data?.items ?? []).map(s => ({ value: s.id, label: s.name })), [chosen && { value: chosen.id, label: chosen.name }])}
          loading={suppliers.isFetching}
          failed={suppliers.isError}
          emptyText="Nenhum fornecedor ativo encontrado."
          more={suppliers.data && suppliers.data.pages > 1 ? "Há mais fornecedores. Refine a busca." : null}
        />
      )}
      <Field label="Buscar produto por nome, SKU ou código" type="search" maxLength={120} value={state.productSearch} onChange={event => state.setProductSearch(event.target.value)} />
      <ProductSearchStatus query={products} found={purchasable.length} />
      <fieldset className="grid min-w-0 gap-3">
        <legend className="mb-2 text-sm font-medium">Itens</legend>
        {lines.map((line, index) => (
          <div key={index} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_6rem_8rem]">
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              <span>Produto</span>
              <AppSelect
                ariaLabel={`Produto do item ${index + 1}`}
                placeholder="Selecione o produto"
                value={line.productId}
                onValueChange={value => {
                  const product = seenProducts.get(value);
                  update(index, { productId: value, cost: product?.costCents !== undefined ? centsToInput(product.costCents) : line.cost });
                }}
                options={withChosen(purchasable.map(productOption), [line.productId ? seenProducts.get(line.productId) : undefined].map(p => p && productOption(p)))}
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              <span>Quantidade</span>
              <Input aria-label={`Quantidade do item ${index + 1}`} inputMode="numeric" value={line.quantity} onChange={event => update(index, { quantity: event.target.value })} />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              <span>Custo unitário</span>
              <Input aria-label={`Custo unitário do item ${index + 1}`} inputMode="decimal" value={line.cost} onChange={event => update(index, { cost: event.target.value })} />
            </label>
            {lines.length > 1 ? <Button type="button" variant="outline" className="min-h-11 sm:col-span-3 sm:justify-self-start" onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remover item</Button> : null}
          </div>
        ))}
        {lines.length < 100 ? <Button type="button" variant="outline" className="min-h-11 justify-self-start" onClick={() => setLines([...lines, emptyLine])}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Adicionar item</Button> : null}
      </fieldset>
      <p role="status" className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--surface-elevated)] p-3 text-sm">
        <span>Total da compra{draft.incomplete ? <span className="block text-xs text-[var(--text-muted)]">{plural(draft.incomplete, "item ainda incompleto", "itens ainda incompletos")}</span> : null}</span>
        <strong className="text-lg tabular-nums">{currency ? money(draft.cents, currency) : "…"}</strong>
      </p>
      <fieldset className="grid gap-3 rounded-xl border border-[var(--border-subtle)] p-3" data-purchase-payment-terms>
        <legend className="px-1 text-sm font-medium">Pagamento ao fornecedor</legend>
        <AppSelect
          ariaLabel="Condição de pagamento"
          placeholder="Não informar agora"
          value={form.values.condition || "NONE"}
          onValueChange={value => form.edit("condition", value === "NONE" ? "" : value)}
          options={[{ value: "NONE", label: "Não informar agora" }, { value: "PREPAID", label: "Já paga" }, { value: "ON_RECEIPT", label: "A pagar, a partir do recebimento" }]}
        />
        {form.values.condition === "ON_RECEIPT" ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Parcelas" type="number" min={1} max={60} inputMode="numeric" value={form.values.installments} onChange={event => form.edit("installments", event.target.value)} />
            <Field label="1º vencimento (dias após receber)" type="number" min={0} max={365} inputMode="numeric" value={form.values.firstDue} onChange={event => form.edit("firstDue", event.target.value)} />
            {Number(form.values.installments) > 1 ? <Field label="Intervalo entre parcelas (dias)" type="number" min={1} max={180} inputMode="numeric" value={form.values.interval} onChange={event => form.edit("interval", event.target.value)} /> : null}
          </div>
        ) : null}
        <p className={muted}>{paymentTermsHint(form.values.condition)}</p>
      </fieldset>
      <Field label="Previsão de entrega (opcional)" type="date" value={form.values.expected} onChange={event => form.edit("expected", event.target.value)} />
      <label className="grid gap-2 text-sm">
        Observações (opcional)
        <textarea className="min-h-20 w-full rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-[var(--field-text)]" maxLength={1000} value={form.values.notes} onChange={event => form.edit("notes", event.target.value)} />
      </label>
    </Editor>
  );
}

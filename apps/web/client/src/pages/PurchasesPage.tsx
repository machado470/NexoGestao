import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { CircleCheck, PackageCheck, PackageOpen, Plus, Truck } from "lucide-react";
import { refreshStock } from "@/lib/stock-refresh";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { organizationToday } from "@/lib/local-date-time";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useLastKnown } from "@/hooks/useLastKnown";
import { useRouteView } from "@/hooks/useRouteView";
import { Pager } from "@/components/commerce/Pager";
import { ProductSearchStatus, SearchPicker, useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { DetailModal, SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { AppSelect, AppEmptyState } from "@/components/app-system";
import { AppFiltersBar } from "@/components/internal-page-system";
import type { Product, PurchaseOrderListItem, Restock, Supplier } from "@shared/commerce";
import { RestockSection } from "./RestockSection";
import {
  Editor,
  Field,
  ReadState,
  Workspace,
  amount,
  integer,
  money,
  muted,
  panel,
  requiredCurrency,
  text,
  useCommerceForm,
} from "./CommercePages";

const statusLabel: Record<PurchaseOrderListItem["status"], string> = {
  OPEN: "Aguardando recebimento",
  PARTIALLY_RECEIVED: "Recebida parcialmente",
  RECEIVED: "Recebida",
  CANCELED: "Cancelada",
};
const statusTone: Record<PurchaseOrderListItem["status"], string> = {
  OPEN: "border-[var(--accent-primary)] bg-[var(--accent-soft)]",
  PARTIALLY_RECEIVED: "border-[var(--accent-primary)]",
  RECEIVED: "border-[var(--border-subtle)]",
  CANCELED: "border-[var(--border-subtle)] text-[var(--text-muted)]",
};
type PurchasesView = "orders" | "restock" | "suppliers";
const purchaseViews: readonly { key: PurchasesView; label: string }[] = [
  { key: "orders", label: "Pedidos" },
  { key: "restock", label: "Reposição" },
  { key: "suppliers", label: "Fornecedores" },
];

/** A previsão é um dia civil gravado ao meio-dia UTC: comparar o dia, nunca o horário. */
/** F2 · Lote 7.1: condição de pagamento do formulário de compra; vazio mantém o comportamento anterior. */
export function purchasePaymentTerms(v: { condition: string; installments: string; firstDue: string; interval: string }) {
  if (!v.condition) return undefined;
  if (v.condition === "PREPAID") return { condition: "PREPAID" as const };
  const whole = (raw: string, min: number, max: number, label: string) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label}: de ${min} a ${max}.`);
    return n;
  };
  const installmentCount = whole(v.installments, 1, 60, "Parcelas");
  const firstDueDays = whole(v.firstDue, 0, 365, "Primeiro vencimento");
  return installmentCount === 1
    ? { condition: "ON_RECEIPT" as const, installmentCount, firstDueDays }
    : { condition: "ON_RECEIPT" as const, installmentCount, firstDueDays, intervalDays: whole(v.interval, 1, 180, "Intervalo entre parcelas") };
}

export function paymentTermsHint(condition: string) {
  if (condition === "PREPAID") return "Compra já paga: nenhum recebimento gera conta a pagar.";
  if (condition === "ON_RECEIPT") return "Cada recebimento gera as parcelas pelo valor recebido. Receber em partes não duplica a conta.";
  return "Sem condição informada, nenhuma conta a pagar é gerada.";
}

export function expectedDelivery(order: Pick<PurchaseOrderListItem, "expectedAt" | "status">, today: string) {
  const waiting = order.status === "OPEN" || order.status === "PARTIALLY_RECEIVED";
  if (!order.expectedAt || !waiting) return null;
  const day = order.expectedAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return { label: day.split("-").reverse().join("/"), late: today !== "" && day < today };
}
/** Total da compra enquanto se digita. Item incompleto ou inválido não entra na soma nem vira zero. */
export function purchaseDraftTotal(lines: readonly LineDraft[]) {
  let cents = 0, incomplete = 0;
  for (const line of lines) {
    try {
      if (!line.productId) throw new Error();
      cents += integer(line.quantity, 1) * amount(line.cost, true);
    } catch { incomplete += 1; }
  }
  return { cents, incomplete };
}
const isPurchasable = (p: Product) => p.active !== false && (p.kind === "SIMPLE" || p.kind === "VARIANT");
const productOption = (p: { id: string; sku: string; name: string }) => ({ value: p.id, label: `${p.sku} · ${p.name}` });
export type LineDraft = { productId: string; quantity: string; cost: string };
const centsToInput = (value: number) => (value / 100).toFixed(2).replace(".", ",");
const digits = (value: string) => value.replace(/\D/g, "");

function PurchaseDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { timezone } = useOrganizationLocale();
  const detail = trpc.commerce.purchaseOrder.useQuery({ id }, transientReadOptions);
  const receive = trpc.commerce.receivePurchase.useMutation();
  const cancel = trpc.commerce.cancelPurchase.useMutation();
  const order = detail.data;
  const pending = (order?.lines ?? []).filter(l => l.quantityReceived < l.quantityOrdered);
  const refresh = () => {
    void detail.refetch();
    onChanged();
  };
  const receiptForm = useCommerceForm(
    { invoice: "", notes: "", quantities: "{}" },
    v => {
      const quantities: Record<string, string> = JSON.parse(v.quantities);
      const lines = pending
        .map(line => ({ line, raw: (quantities[line.id] ?? "").trim() }))
        .filter(({ raw }) => raw !== "" && raw !== "0")
        .map(({ line, raw }) => {
          const quantity = integer(raw, 1);
          if (quantity > line.quantityOrdered - line.quantityReceived)
            throw new Error(`${line.sku}: a quantidade excede o saldo a receber.`);
          return { lineId: line.id, quantity };
        });
      if (!lines.length) throw new Error("Informe a quantidade recebida de pelo menos um item.");
      const invoice = digits(v.invoice);
      if (invoice && invoice.length !== 44) throw new Error("A chave da NF-e tem 44 dígitos.");
      return { lines, invoiceKey: invoice || undefined, notes: v.notes.trim() || undefined };
    },
    (payload, entryKey) => receive.mutateAsync({ id, entryKey, ...payload }),
    refresh
  );
  const cancelForm = useCommerceForm(
    { reason: "" },
    v => ({ reason: text(v.reason, 3, "Motivo") }),
    payload => cancel.mutateAsync({ id, ...payload }),
    refresh
  );
  const quantities: Record<string, string> = JSON.parse(receiptForm.values.quantities);
  // Começa em branco: cada quantidade é conferida por quem recebe. "Chegou tudo" preenche de uma vez.
  const fillReceipt = () =>
    receiptForm.edit("quantities", JSON.stringify(Object.fromEntries(pending.map(l => [l.id, String(l.quantityOrdered - l.quantityReceived)]))));
  return (
    <ReadState query={detail}>
      {order ? (
        <div className={cn("space-y-3 text-sm", !isPremiumSkinEnabled() && "mt-3 border-t border-[var(--border-subtle)] pt-3")}>
          {isPremiumSkinEnabled() ? (
            <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
              <span className={`rounded-lg border px-2 py-1 text-xs ${statusTone[order.status]}`}>{statusLabel[order.status]}</span>
              <strong className="text-xl tabular-nums">{money(order.totalCents, order.currency)}</strong>
            </p>
          ) : null}
          <ul className="space-y-2" aria-label="Itens da compra">
            {order.lines.map(line => (
              <li key={line.id} className="grid min-w-0 gap-1">
                <span className="flex min-w-0 flex-wrap justify-between gap-2">
                  <span className="min-w-0 break-words">
                    {line.name} <span className="text-[var(--text-muted)]">({line.sku})</span>
                  </span>
                  <span>{money(line.totalCents, order.currency)}</span>
                </span>
                <span className={muted}>
                  Recebido {line.quantityReceived} de {line.quantityOrdered} · custo unitário{" "}
                  {money(line.unitCostCents, order.currency)}
                </span>
                <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                  <span
                    className="block h-full rounded-full bg-[var(--accent-primary)]"
                    style={{ width: `${(line.quantityReceived / line.quantityOrdered) * 100}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
          {order.receipts.length ? (
            <details>
              <summary className="min-h-11 cursor-pointer py-2">Recebimentos ({order.receipts.length})</summary>
              <ul className="space-y-1">
                {order.receipts.map(r => (
                  <li key={r.id} className={muted}>
                    {formatOrganizationDate(r.createdAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}
                    {" · "}
                    {money(r.valueCents, order.currency)}
                    {r.invoiceKey ? ` · NF-e …${r.invoiceKey.slice(-8)}` : " · sem NF-e informada"}
                    {r.payables?.length ? (
                      <span className="block" data-receipt-payables>
                        A pagar: {r.payables.map(p => `${p.installmentNumber}/${p.installmentCount} ${money(p.amountCents, order.currency)} em ${formatOrganizationDate(p.dueDate, "UTC", "—", { dateStyle: "short" })}`).join(" · ")}
                      </span>
                    ) : order.paymentCondition === "ON_RECEIPT" ? (
                      <span className="block" data-receipt-payables-pending>Conta a pagar ainda não lançada: a tesouraria está em conferência.</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {order.status === "CANCELED" ? (
            <p className={muted}>Cancelada{order.cancelReason ? ` · ${order.cancelReason}` : ""}</p>
          ) : null}
          {order.notes ? <p className="whitespace-pre-wrap break-words">{order.notes}</p> : null}
          <div className="flex flex-wrap gap-2">
            {pending.length && order.status !== "CANCELED" ? (
              <Button className="min-h-11" onClick={() => receiptForm.start()}>
                <PackageCheck className="mr-2 h-4 w-4" />
                Registrar recebimento
              </Button>
            ) : null}
            {order.status === "OPEN" ? (
              <Button variant="outline" className="min-h-11" onClick={() => cancelForm.start()}>
                Cancelar compra
              </Button>
            ) : null}
          </div>
          <Editor form={receiptForm} title="Registrar recebimento" submitLabel="Confirmar entrada no estoque">
            <p className={muted}>
              Somente as quantidades informadas entram no estoque. O custo médio do produto é atualizado; vendas já
              registradas mantêm o custo da época.
            </p>
            <Button type="button" variant="outline" className="min-h-11 justify-self-start" onClick={fillReceipt}>
              <CircleCheck aria-hidden="true" className="mr-2 h-4 w-4" />
              Chegou tudo
            </Button>
            {pending.map(line => (
              <Field
                key={line.id}
                label={`${line.name} (${line.sku}) · faltam ${line.quantityOrdered - line.quantityReceived}`}
                placeholder="0"
                inputMode="numeric"
                value={quantities[line.id] ?? ""}
                onChange={e =>
                  receiptForm.edit("quantities", JSON.stringify({ ...quantities, [line.id]: e.target.value }))
                }
              />
            ))}
            <Field
              label="Chave da NF-e (opcional, 44 dígitos)"
              inputMode="numeric"
              maxLength={60}
              value={receiptForm.values.invoice}
              onChange={e => receiptForm.edit("invoice", e.target.value)}
            />
            <p className={muted}>A mesma NF-e não pode ser registrada em dois recebimentos.</p>
            <Field
              label="Observações do recebimento (opcional)"
              maxLength={1000}
              value={receiptForm.values.notes}
              onChange={e => receiptForm.edit("notes", e.target.value)}
            />
          </Editor>
          <Editor form={cancelForm} title="Cancelar compra" submitLabel="Cancelar compra">
            <Field
              label="Motivo do cancelamento"
              required
              minLength={3}
              maxLength={500}
              value={cancelForm.values.reason}
              onChange={e => cancelForm.edit("reason", e.target.value)}
            />
          </Editor>
        </div>
      ) : null}
    </ReadState>
  );
}

function SupplierProductLink({ supplier, onSaved }: { supplier: Supplier; onSaved: () => void }) {
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search).trim();
  const link = trpc.commerce.linkSupplierProduct.useMutation();
  const form = useCommerceForm(
    { product: "", sku: "", lead: "" },
    v => {
      if (!v.product) throw new Error("Selecione o produto.");
      return { supplierId: supplier.id, productId: v.product, supplierSku: v.sku.trim() || undefined, leadTimeDays: v.lead.trim() ? integer(v.lead.trim(), 0) : undefined };
    },
    payload => link.mutateAsync(payload),
    onSaved
  );
  const products = trpc.commerce.products.useQuery({ page: 1, q: term }, { ...transientReadOptions, enabled: form.open });
  const seen = useSeenRecords<Product>((products.data?.items ?? []).filter(isPurchasable));
  const chosen = seen.get(form.values.product);
  return (
    <>
      <Button variant="outline" className="min-h-11" onClick={() => { setSearch(""); form.start(); }}>Vincular produto</Button>
      <Editor form={form} title={`Produto de ${supplier.name}`} submitLabel="Salvar vínculo">
        <p className={muted}>O prazo informado aqui alimenta a sugestão de reposição. Vincular de novo o mesmo produto atualiza os dados.</p>
        <SearchPicker
          label="Produto"
          searchLabel="Buscar por nome, SKU ou código"
          placeholder="Selecione o produto"
          search={search}
          onSearch={setSearch}
          value={form.values.product}
          onChange={v => form.edit("product", v)}
          options={withChosen((products.data?.items ?? []).filter(isPurchasable).map(productOption), [chosen && productOption(chosen)])}
          loading={products.isFetching}
          failed={products.isError}
          emptyText="Nenhum produto encontrado."
          more={products.data && products.data.pages > 1 ? "Há mais produtos. Refine a busca." : null}
        />
        <Field label="Código do produto no fornecedor (opcional)" maxLength={64} value={form.values.sku} onChange={e => form.edit("sku", e.target.value)} />
        <Field label="Prazo de entrega em dias (opcional)" inputMode="numeric" maxLength={4} value={form.values.lead} onChange={e => form.edit("lead", e.target.value)} />
      </Editor>
    </>
  );
}

function SuppliersSection({ active, currency, onSaved, onBuy }: { active: boolean; currency: string | undefined; onSaved: () => void; onBuy: (supplier: Supplier) => void }) {
  const create = trpc.commerce.createSupplier.useMutation();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const suppliers = trpc.commerce.suppliers.useQuery({ page, q: term }, { ...transientReadOptions, enabled: active });
  const refresh = () => { void suppliers.refetch(); onSaved(); };
  const form = useCommerceForm(
    { name: "", document: "", email: "", phone: "" },
    v => {
      const document = digits(v.document);
      if (document && document.length !== 11 && document.length !== 14)
        throw new Error("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).");
      return {
        name: text(v.name, 2, "Nome"),
        document: document || undefined,
        email: v.email.trim() || undefined,
        phone: v.phone.trim() || undefined,
      };
    },
    payload => create.mutateAsync(payload),
    refresh
  );
  // F2 · Lote 10: editar o fornecedor (antes só era possível cadastrar).
  const update = trpc.commerce.updateSupplier.useMutation();
  const [editing, setEditing] = useState<Supplier | null>(null);
  const editForm = useCommerceForm(
    { name: "", document: "", email: "", phone: "", notes: "", active: "true" },
    v => {
      if (!editing?.updatedAt) throw new Error("Recarregue a lista antes de editar.");
      const document = digits(v.document);
      if (document && document.length !== 11 && document.length !== 14) throw new Error("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).");
      return {
        id: editing.id,
        expectedUpdatedAt: editing.updatedAt,
        name: text(v.name, 2, "Nome"),
        ...(document && !editing.document ? { document } : {}),
        email: v.email.trim() || null,
        phone: v.phone.trim() || null,
        notes: v.notes.trim() || null,
        active: v.active === "true",
      };
    },
    payload => update.mutateAsync(payload),
    () => { setEditing(null); refresh(); }
  );
  const startEdit = (s: Supplier) => {
    setEditing(s);
    editForm.start({ name: s.name, document: s.document ?? "", email: s.email ?? "", phone: s.phone ?? "", notes: s.notes ?? "", active: s.active ? "true" : "false" });
  };
  const list = suppliers.data?.items ?? [];
  return (
    <section aria-labelledby="suppliers-title" className={`${panel} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="suppliers-title" className="text-lg font-semibold">
          Fornecedores{suppliers.data && !term ? ` (${suppliers.data.total})` : ""}
        </h2>
        <Button variant="outline" onClick={() => form.start()}>
          <Plus className="mr-2 h-4 w-4" />
          Novo fornecedor
        </Button>
      </div>
      <Field label="Buscar fornecedor" type="search" maxLength={120} autoComplete="off" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
      <ReadState query={suppliers}>
        {list.length === 0 ? (
          <p className={muted}>{term ? "Nenhum fornecedor encontrado." : "Cadastre um fornecedor para registrar compras."}</p>
        ) : (
          <ul className="grid items-start gap-3 md:grid-cols-2">
            {list.map(s => (
              <li key={s.id} className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
                <strong className="block break-words">{s.name}{s.active ? "" : " · inativo"}</strong>
                <p className={`${muted} break-words`}>
                  {[s.document ? `CPF/CNPJ ${s.document}` : "Documento não informado", s.phone, s.email].filter(Boolean).join(" · ")}
                </p>
                {s.products.length ? (
                  <details className="text-sm">
                    <summary className="min-h-11 cursor-pointer py-2">Produtos vinculados ({s.products.length})</summary>
                    <ul className="space-y-2">
                      {s.products.map(item => (
                        <li key={item.productId} className="min-w-0">
                          <span className="block break-words">{item.product.sku} · {item.product.name}</span>
                          <span className={muted}>
                            {[
                              item.leadTimeDays === null ? "prazo não informado" : `prazo de ${item.leadTimeDays} dia(s)`,
                              item.lastCostCents === null ? null : `último custo ${currency ? money(item.lastCostCents, currency) : "…"}`,
                            ].filter(Boolean).join(" · ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button className="min-h-11" disabled={!s.active} onClick={() => onBuy(s)}>Comprar</Button>
                  <SupplierProductLink supplier={s} onSaved={refresh} />
                  <Button variant="outline" className="min-h-11" data-supplier-edit onClick={() => startEdit(s)}>Editar</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pager label="Páginas de fornecedores" page={page} pages={suppliers.data?.pages ?? 1} onPage={setPage} />
      </ReadState>
      <Editor form={form} title="Novo fornecedor" submitLabel="Salvar fornecedor">
        <Field label="Nome" required value={form.values.name} onChange={e => form.edit("name", e.target.value)} />
        <Field
          label="CPF ou CNPJ (opcional)"
          inputMode="numeric"
          maxLength={18}
          value={form.values.document}
          onChange={e => form.edit("document", e.target.value)}
        />
        <Field label="E-mail (opcional)" type="email" value={form.values.email} onChange={e => form.edit("email", e.target.value)} />
        <Field label="Telefone (opcional)" type="tel" value={form.values.phone} onChange={e => form.edit("phone", e.target.value)} />
      </Editor>
      <Editor form={editForm} title="Editar fornecedor" submitLabel="Salvar alterações">
        <Field label="Nome" required value={editForm.values.name} onChange={e => editForm.edit("name", e.target.value)} />
        <Field
          label={editing?.document ? "CPF ou CNPJ (não pode ser trocado)" : "CPF ou CNPJ (opcional)"}
          inputMode="numeric"
          maxLength={18}
          disabled={Boolean(editing?.document)}
          value={editForm.values.document}
          onChange={e => editForm.edit("document", e.target.value)}
        />
        <Field label="E-mail (opcional)" type="email" value={editForm.values.email} onChange={e => editForm.edit("email", e.target.value)} />
        <Field label="Telefone (opcional)" type="tel" value={editForm.values.phone} onChange={e => editForm.edit("phone", e.target.value)} />
        <Field label="Observações (opcional)" value={editForm.values.notes} onChange={e => editForm.edit("notes", e.target.value)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={editForm.values.active === "true"} onChange={e => editForm.edit("active", e.target.checked ? "true" : "false")} />
          Fornecedor ativo (inativo não recebe novas compras)
        </label>
      </Editor>
    </section>
  );
}

function ExpectedDelivery({ order, today }: { order: PurchaseOrderListItem; today: string }) {
  const expected = expectedDelivery(order, today);
  if (!expected) return null;
  return (
    <p className={cn("flex items-center gap-2 text-sm", expected.late ? "font-medium text-[var(--danger)]" : "text-[var(--text-secondary)]")}>
      <Truck aria-hidden="true" className="size-4 shrink-0" />
      {expected.late ? `Previsão passou: ${expected.label}` : `Previsão: ${expected.label}`}
    </p>
  );
}

export function PurchasesPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { currency, timezone } = useOrganizationLocale();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<"" | PurchaseOrderListItem["status"]>("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const productTerm = useDebouncedValue(productSearch).trim();
  const [supplierSearch, setSupplierSearch] = useState("");
  const supplierTerm = useDebouncedValue(supplierSearch).trim();
  const [view, setView] = useRouteView(purchaseViews.map(item => item.key), "orders");
  const viewIds = useSegmentedTabsIds("purchases");
  const panelProps = (key: PurchasesView) =>
    premiumSkin ? { role: "tabpanel", id: viewIds.panelId(key), "aria-labelledby": viewIds.tabId(key), hidden: view !== key } : {};
  const today = organizationToday(timezone);
  const orders = trpc.commerce.purchaseOrders.useQuery({ page, status: status || undefined }, transientReadOptions);
  // Totais da carteira inteira, na própria resposta da lista.
  const totals = useLastKnown(orders.data?.totals);
  const suppliers = trpc.commerce.suppliers.useQuery({ page: 1, q: supplierTerm }, transientReadOptions);
  const create = trpc.commerce.createPurchaseOrder.useMutation();
  const openOrder = useSeenRecords<PurchaseOrderListItem>(orders.data?.items ?? []).get(expanded ?? "");
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.commerce.purchaseOrders.invalidate();
    void utils.commerce.suppliers.invalidate();
    void refreshStock(utils);
  };
  const supplierList = suppliers.data?.items ?? [];
  const seenSuppliers = useSeenRecords<{ id: string; name: string }>(supplierList);
  const hasSuppliers = supplierList.length > 0 || seenSuppliers.size > 0;
  const emptyLine: LineDraft = { productId: "", quantity: "1", cost: "" };
  const form = useCommerceForm(
    { supplier: "", expected: "", notes: "", lines: JSON.stringify([emptyLine]), condition: "", installments: "1", firstDue: "30", interval: "30" },
    v => {
      if (!v.supplier) throw new Error("Selecione o fornecedor.");
      const rows: LineDraft[] = JSON.parse(v.lines);
      if (rows.some(r => !r.productId)) throw new Error("Selecione o produto de cada item.");
      if (new Set(rows.map(r => r.productId)).size !== rows.length)
        throw new Error("O mesmo produto aparece em mais de um item. Some as quantidades.");
      if (v.expected && !/^\d{4}-\d{2}-\d{2}$/.test(v.expected)) throw new Error("Previsão inválida.");
      const paymentTerms = purchasePaymentTerms(v);
      return {
        paymentTerms,
        expectedCurrency: requiredCurrency(currency),
        supplierId: v.supplier,
        expectedAt: v.expected ? `${v.expected}T12:00:00.000Z` : undefined,
        notes: v.notes.trim() || undefined,
        lines: rows.map(r => ({ productId: r.productId, quantity: integer(r.quantity, 1), unitCostCents: amount(r.cost, true) })),
      };
    },
    (payload, entryKey) => create.mutateAsync({ ...payload, entryKey }),
    () => {
      setNotice("Compra registrada. O estoque entra somente ao registrar o recebimento.");
      setView("orders");
      refresh();
    }
  );
  // O catálogo só é consultado com o formulário aberto.
  const products = trpc.commerce.products.useQuery({ page: 1, q: productTerm }, { ...transientReadOptions, enabled: form.open });
  const purchasable = (products.data?.items ?? []).filter(isPurchasable);
  const seenProducts = useSeenRecords<{ id: string; sku: string; name: string; costCents?: number }>(purchasable);
  const lines: LineDraft[] = JSON.parse(form.values.lines);
  const draft = purchaseDraftTotal(lines);
  const startPurchase = (context: { supplier?: string; line?: LineDraft; lines?: LineDraft[] } = {}) => {
    setSupplierSearch("");
    setProductSearch("");
    form.start({ supplier: context.supplier ?? "", expected: "", notes: "", lines: JSON.stringify(context.lines?.length ? context.lines : [context.line ?? emptyLine]), condition: "", installments: "1", firstDue: "30", interval: "30" });
  };
  // F2 · Lote 7: a reposição traz o identificador do fornecedor (mesma empresa, ativo). Sem ele (API antiga),
  // vale a regra do Lote 6: só preenche quando o nome corresponde a um único cadastro; senão, a pessoa escolhe.
  const supplierFor = (item: Pick<Restock["items"][number], "supplierId" | "supplierName">) => {
    if (item.supplierId) {
      if (item.supplierName && !seenSuppliers.get(item.supplierId)) seenSuppliers.set(item.supplierId, { id: item.supplierId, name: item.supplierName });
      return item.supplierId;
    }
    if (!item.supplierName) return "";
    const matches = supplierList.filter(supplier => supplier.name === item.supplierName);
    return matches.length === 1 ? matches[0].id : "";
  };
  const suggestionLine = (item: Restock["items"][number]): LineDraft => {
    const known = seenProducts.get(item.productId);
    const costCents = item.costCents ?? known?.costCents;
    if (!known) seenProducts.set(item.productId, { id: item.productId, sku: item.sku, name: item.name, costCents });
    return { productId: item.productId, quantity: String(item.suggestedQuantity), cost: costCents === undefined ? "" : centsToInput(costCents) };
  };
  const buySuggestions = (all: Restock["items"]) => {
    // Uma compra aceita até 100 itens: os mais urgentes entram primeiro (a sugestão já vem nessa ordem).
    const items = all.slice(0, 100);
    if (!hasSuppliers) {
      setView("suppliers");
      setNotice("Cadastre um fornecedor para registrar a primeira compra.");
      return;
    }
    const suppliersOf = [...new Set(items.map(item => item.supplierId ?? `nome:${item.supplierName ?? ""}`))];
    if (all.length > items.length) setNotice(`A compra leva os ${items.length} itens mais urgentes. Depois de registrar, monte outra com os ${all.length - items.length} restantes.`);
    startPurchase({ supplier: suppliersOf.length === 1 ? supplierFor(items[0]) : "", lines: items.map(suggestionLine) });
  };
  const buySuggestion = (item: Restock["items"][number]) => buySuggestions([item]);
  // F2 · Lote 6: a Reposição do Estoque abre Compras com a sugestão do produto (?buy=) ou do fornecedor inteiro
  // (?buySupplier=), na mesma janela de consumo. Mesma leitura da seção de reposição.
  const routeParams = new URLSearchParams(useSearch());
  const routeBuy = routeParams.get("buy");
  const routeSupplier = routeParams.get("buySupplier");
  const routeWindow = [14, 30, 60, 90].find(days => String(days) === routeParams.get("window")) ?? 30;
  const restockForRoute = trpc.commerce.restock.useQuery({ windowDays: routeWindow, reviewDays: 7 }, { ...transientReadOptions, enabled: Boolean(routeBuy || routeSupplier) });
  const [, navigateTo] = useLocation();
  useEffect(() => {
    if ((!routeBuy && !routeSupplier) || !restockForRoute.data || !suppliers.isSuccess) return;
    const chosen = restockForRoute.data.items.filter(entry => entry.suggestedQuantity > 0 && (routeBuy ? entry.productId === routeBuy : entry.supplierId === routeSupplier));
    navigateTo("/purchases", { replace: true });
    if (chosen.length) buySuggestions(chosen);
    else setNotice(routeSupplier ? "Esse fornecedor não tem sugestão de compra agora." : "Esse produto não tem sugestão de compra agora. Monte a compra manualmente, se precisar.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeBuy, routeSupplier, restockForRoute.data, suppliers.isSuccess]);
  const chosenSupplier = seenSuppliers.get(form.values.supplier);
  const setLines = (next: LineDraft[]) => form.edit("lines", JSON.stringify(next));
  const update = (index: number, patch: Partial<LineDraft>) => {
    const next = [...lines];
    next[index] = { ...lines[index], ...patch };
    setLines(next);
  };
  // Criar universal: espera os fornecedores, porque sem nenhum não há compra a registrar.
  const [createRequested, setCreateRequested] = useState(false);
  useCreateFromRoute("inventory:manage", setCreateRequested);
  useEffect(() => {
    if (!createRequested || !suppliers.isSuccess) return;
    setCreateRequested(false);
    if (hasSuppliers) startPurchase();
    else {
      setView("suppliers");
      setNotice("Cadastre um fornecedor para registrar a primeira compra.");
    }
  });
  return (
    <Workspace
      title="Compras"
      station={<Truck className="size-5" />}
      description="Pedidos, recebimentos e fornecedores. O estoque só muda quando o recebimento é registrado."
      action={
        <Button className="min-h-11" onClick={() => startPurchase()} disabled={!hasSuppliers}>
          <Plus className="mr-2 h-4 w-4" />
          Nova compra
        </Button>
      }
    >
      {notice ? (
        <p role="status" className={muted}>
          {notice}
        </p>
      ) : null}
      {premiumSkin ? <SegmentedTabs tabs={purchaseViews} value={view} onChange={setView} label="Áreas de Compras" ids={viewIds} /> : null}
      <div className="min-w-0" {...panelProps("restock")}><RestockSection active={!premiumSkin || view === "restock"} onBuy={buySuggestion} onBuyMany={buySuggestions} /></div>
      <div className="min-w-0" {...panelProps("suppliers")}>
        <SuppliersSection
          active={!premiumSkin || view === "suppliers"}
          currency={currency}
          onSaved={refresh}
          onBuy={supplier => { seenSuppliers.set(supplier.id, supplier); startPurchase({ supplier: supplier.id }); }}
        />
      </div>
      <div className={premiumSkin ? "min-w-0 space-y-4" : "contents"} {...panelProps("orders")}>
      {premiumSkin ? (
        <div role="group" aria-label="Compras a receber" className="grid grid-cols-2 gap-3">
          {([
            ["OPEN", "A receber", <Truck key="i" aria-hidden="true" className="size-5" />],
            ["PARTIALLY_RECEIVED", "Recebidas em parte", <PackageOpen key="i" aria-hidden="true" className="size-5" />],
          ] as const).map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => { setStatus(status === key ? "" : key); setPage(1); }}
              className="flex min-h-16 min-w-0 items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] aria-pressed:border-[var(--accent-primary)] aria-pressed:bg-[var(--accent-soft)]"
            >
              <span className="shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]">{icon}</span>
              <span className="min-w-0">
                <strong className="block text-xl leading-tight tabular-nums">{orders.isError ? "—" : totals ? totals[key] : "…"}</strong>
                <span className="block text-xs leading-tight text-[var(--text-secondary)]">{label}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <AppFiltersBar>
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Situação</span>
          <AppSelect
            ariaLabel="Filtrar compras por situação"
            value={status || "ALL"}
            onValueChange={v => {
              setStatus(v === "ALL" ? "" : (v as PurchaseOrderListItem["status"]));
              setPage(1);
            }}
            options={[
              { value: "ALL", label: "Todas" },
              { value: "OPEN", label: "Aguardando recebimento" },
              { value: "PARTIALLY_RECEIVED", label: "Recebidas parcialmente" },
              { value: "RECEIVED", label: "Recebidas" },
              { value: "CANCELED", label: "Canceladas" },
            ]}
          />
        </label>
      </AppFiltersBar>
      <ReadState query={orders}>
        {orders.data?.items.length === 0 ? (
          <AppEmptyState
            title={status ? "Nenhuma compra nesta situação" : "Nenhuma compra registrada"}
            description={status ? "Escolha outra situação para ver as demais compras." : "Registre uma ordem de compra e confirme o recebimento quando a mercadoria chegar."}
          />
        ) : (
          <ul className={cn("grid gap-3 lg:grid-cols-2", premiumSkin && "items-start")}>
            {orders.data?.items.map(order => (
              <li key={order.id} className={`${panel} space-y-2`}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words font-semibold">{order.supplier.name}</h2>
                    <p className={muted}>
                      {formatOrganizationDate(order.createdAt, timezone, "Data indisponível", { dateStyle: "short" })}
                      {" · "}
                      {order.unitsReceived} de {order.unitsOrdered} un. recebidas
                    </p>
                  </div>
                  <span className={`rounded-lg border px-2 py-1 text-xs ${statusTone[order.status]}`}>
                    {statusLabel[order.status]}
                  </span>
                </div>
                <strong className="block break-words text-xl tabular-nums">{money(order.totalCents, order.currency)}</strong>
                {premiumSkin ? <ExpectedDelivery order={order} today={today} /> : null}
                {premiumSkin && order.unitsOrdered > 0 && order.unitsReceived >= 0 && order.unitsReceived <= order.unitsOrdered ? (
                  <div className="space-y-1">
                    <p className={muted}>Recebimento de unidades</p>
                    <progress aria-label={`Recebimento: ${order.unitsReceived} de ${order.unitsOrdered} unidades`} value={order.unitsReceived} max={order.unitsOrdered} className="nexo-progress" />
                  </div>
                ) : null}
                <Button
                  variant="outline"
                  className="min-h-11"
                  aria-expanded={premiumSkin ? undefined : expanded === order.id}
                  aria-haspopup={premiumSkin ? "dialog" : undefined}
                  onClick={() => setExpanded(expanded === order.id ? null : order.id)}
                >
                  {premiumSkin ? "Abrir compra" : expanded === order.id ? "Ocultar detalhes" : "Ver detalhes"}
                </Button>
                {!premiumSkin && expanded === order.id ? <PurchaseDetail id={order.id} onChanged={refresh} /> : null}
              </li>
            ))}
          </ul>
        )}
        <Pager label="Páginas de compras" page={page} pages={orders.data?.pages ?? 1} onPage={setPage} />
      </ReadState>
      </div>
      {premiumSkin ? (
        <DetailModal
          open={expanded !== null}
          onOpenChange={next => { if (!next) setExpanded(null); }}
          title={openOrder?.supplier.name ?? "Compra"}
          description="Itens, recebimentos e ações da compra"
          icon={<PackageCheck />}
          size="lg"
        >
          {expanded ? <PurchaseDetail id={expanded} onChanged={refresh} /> : null}
        </DetailModal>
      ) : null}
      <Editor form={form} title="Nova compra" submitLabel="Registrar compra">
        <SearchPicker
          label="Fornecedor"
          searchLabel="Buscar fornecedor"
          placeholder="Selecione o fornecedor"
          search={supplierSearch}
          onSearch={setSupplierSearch}
          value={form.values.supplier}
          onChange={v => form.edit("supplier", v)}
          options={withChosen(supplierList.map(s => ({ value: s.id, label: s.name })), [chosenSupplier && { value: chosenSupplier.id, label: chosenSupplier.name }])}
          loading={suppliers.isFetching}
          failed={suppliers.isError}
          emptyText="Nenhum fornecedor encontrado."
          more={suppliers.data && suppliers.data.pages > 1 ? "Há mais fornecedores. Refine a busca." : null}
        />
        <Field
          label="Buscar produto por nome, SKU ou código"
          type="search"
          maxLength={120}
          value={productSearch}
          onChange={e => setProductSearch(e.target.value)}
        />
        <ProductSearchStatus query={products} found={purchasable.length} />
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2 text-sm font-medium">Itens</legend>
          {lines.map((line, index) => (
            <div
              key={index}
              className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_6rem_8rem]"
            >
              <label className="grid min-w-0 gap-1 text-xs font-medium">
                <span>Produto</span>
                <AppSelect
                  ariaLabel={`Produto do item ${index + 1}`}
                  placeholder="Selecione o produto"
                  value={line.productId}
                  onValueChange={v => {
                    const product = seenProducts.get(v);
                    update(index, { productId: v, cost: product?.costCents !== undefined ? centsToInput(product.costCents) : line.cost });
                  }}
                  options={withChosen(purchasable.map(productOption), [line.productId ? seenProducts.get(line.productId) : undefined].map(p => p && productOption(p)))}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-medium">
                <span>Quantidade</span>
                <Input
                  aria-label={`Quantidade do item ${index + 1}`}
                  inputMode="numeric"
                  value={line.quantity}
                  onChange={e => update(index, { quantity: e.target.value })}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-medium">
                <span>Custo unitário</span>
                <Input
                  aria-label={`Custo unitário do item ${index + 1}`}
                  inputMode="decimal"
                  value={line.cost}
                  onChange={e => update(index, { cost: e.target.value })}
                />
              </label>
              {lines.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  className="sm:col-span-3 sm:justify-self-start"
                  onClick={() => setLines(lines.filter((_, i) => i !== index))}
                >
                  Remover item
                </Button>
              ) : null}
            </div>
          ))}
          {lines.length < 100 ? (
            <Button type="button" variant="outline" className="justify-self-start" onClick={() => setLines([...lines, emptyLine])}>
              <Plus className="mr-2 h-4 w-4" />
              Adicionar item
            </Button>
          ) : null}
        </fieldset>
        <p role="status" className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--surface-elevated)] p-3 text-sm">
          <span>Total da compra{draft.incomplete ? <span className="block text-xs text-[var(--text-muted)]">{draft.incomplete} {draft.incomplete === 1 ? "item ainda incompleto" : "itens ainda incompletos"}</span> : null}</span>
          <strong className="text-lg tabular-nums">{currency ? money(draft.cents, currency) : "…"}</strong>
        </p>
        <fieldset className="grid gap-3 rounded-xl border border-[var(--border-subtle)] p-3" data-purchase-payment-terms>
          <legend className="px-1 text-sm font-medium">Pagamento ao fornecedor</legend>
          <AppSelect
            ariaLabel="Condição de pagamento"
            placeholder="Não informar agora"
            value={form.values.condition || "NONE"}
            onValueChange={v => form.edit("condition", v === "NONE" ? "" : v)}
            options={[
              { value: "NONE", label: "Não informar agora" },
              { value: "PREPAID", label: "Já paga" },
              { value: "ON_RECEIPT", label: "A pagar, a partir do recebimento" },
            ]}
          />
          {form.values.condition === "ON_RECEIPT" ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Parcelas" type="number" min={1} max={60} inputMode="numeric" value={form.values.installments} onChange={e => form.edit("installments", e.target.value)} />
              <Field label="1º vencimento (dias após receber)" type="number" min={0} max={365} inputMode="numeric" value={form.values.firstDue} onChange={e => form.edit("firstDue", e.target.value)} />
              {Number(form.values.installments) > 1 ? (
                <Field label="Intervalo entre parcelas (dias)" type="number" min={1} max={180} inputMode="numeric" value={form.values.interval} onChange={e => form.edit("interval", e.target.value)} />
              ) : null}
            </div>
          ) : null}
          <p className={muted}>{paymentTermsHint(form.values.condition)}</p>
        </fieldset>
        <Field
          label="Previsão de entrega (opcional)"
          type="date"
          value={form.values.expected}
          onChange={e => form.edit("expected", e.target.value)}
        />
        <label className="grid gap-2 text-sm">
          Observações (opcional)
          <textarea
            className="min-h-20 w-full rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-[var(--field-text)]"
            maxLength={1000}
            value={form.values.notes}
            onChange={e => form.edit("notes", e.target.value)}
          />
        </label>
      </Editor>
    </Workspace>
  );
}

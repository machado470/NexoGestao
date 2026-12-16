import { useEffect, useState } from "react";
import { Plus, PackageCheck, Truck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { organizationToday } from "@/lib/local-date-time";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { AppSelect, AppEmptyState } from "@/components/app-system";
import { AppFiltersBar } from "@/components/internal-page-system";
import type { PurchaseOrderListItem, Supplier } from "@shared/commerce";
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
export function expectedDelivery(order: Pick<PurchaseOrderListItem, "expectedAt" | "status">, today: string) {
  const waiting = order.status === "OPEN" || order.status === "PARTIALLY_RECEIVED";
  if (!order.expectedAt || !waiting) return null;
  const day = order.expectedAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return { label: day.split("-").reverse().join("/"), late: today !== "" && day < today };
}
type LineDraft = { productId: string; quantity: string; cost: string };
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
  const startReceipt = () =>
    receiptForm.start({
      invoice: "",
      notes: "",
      quantities: JSON.stringify(
        Object.fromEntries(pending.map(l => [l.id, String(l.quantityOrdered - l.quantityReceived)]))
      ),
    });
  return (
    <ReadState query={detail}>
      {order ? (
        <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3 text-sm">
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
              <Button onClick={startReceipt}>
                <PackageCheck className="mr-2 h-4 w-4" />
                Registrar recebimento
              </Button>
            ) : null}
            {order.status === "OPEN" ? (
              <Button variant="outline" onClick={() => cancelForm.start()}>
                Cancelar compra
              </Button>
            ) : null}
          </div>
          <Editor form={receiptForm} title="Registrar recebimento" submitLabel="Confirmar entrada no estoque">
            <p className={muted}>
              Somente as quantidades informadas entram no estoque. O custo médio do produto é atualizado; vendas já
              registradas mantêm o custo da época.
            </p>
            {pending.map(line => (
              <Field
                key={line.id}
                label={`${line.sku} · saldo ${line.quantityOrdered - line.quantityReceived}`}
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

function SuppliersSection({ suppliers, onSaved }: { suppliers: Supplier[]; onSaved: () => void }) {
  const create = trpc.commerce.createSupplier.useMutation();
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
    onSaved
  );
  return (
    <section aria-labelledby="suppliers-title" className={`${panel} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="suppliers-title" className="text-lg font-semibold">
          Fornecedores
        </h2>
        <Button variant="outline" onClick={() => form.start()}>
          <Plus className="mr-2 h-4 w-4" />
          Novo fornecedor
        </Button>
      </div>
      {suppliers.length === 0 ? (
        <p className={muted}>Cadastre um fornecedor para registrar compras.</p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {suppliers.map(s => (
            <li key={s.id} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
              <strong className="block break-words">{s.name}</strong>
              <span className={`${muted} block`}>
                {s.document ? `CPF/CNPJ ${s.document}` : "Documento não informado"}
                {s.products.length ? ` · ${s.products.length} produto(s) vinculado(s)` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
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
  const [view, setView] = useState<PurchasesView>("orders");
  const viewIds = useSegmentedTabsIds("purchases");
  const panelProps = (key: PurchasesView) =>
    premiumSkin ? { role: "tabpanel", id: viewIds.panelId(key), "aria-labelledby": viewIds.tabId(key), hidden: view !== key } : {};
  const today = organizationToday(timezone);
  const orders = trpc.commerce.purchaseOrders.useQuery({ page, status: status || undefined }, transientReadOptions);
  const suppliers = trpc.commerce.suppliers.useQuery({ page: 1, q: "" }, transientReadOptions);
  const products = trpc.commerce.products.useQuery({ page: 1, q: productSearch.trim() }, transientReadOptions);
  const create = trpc.commerce.createPurchaseOrder.useMutation();
  const utils = trpc.useUtils();
  const refresh = () => {
    void orders.refetch();
    void suppliers.refetch();
    void utils.commerce.products.invalidate();
  };
  const purchasable = (products.data?.items ?? []).filter(p => p.active !== false && (p.kind === "SIMPLE" || p.kind === "VARIANT"));
  const supplierList = suppliers.data?.items ?? [];
  const emptyLine: LineDraft = { productId: "", quantity: "1", cost: "" };
  const form = useCommerceForm(
    { supplier: "", expected: "", notes: "", lines: JSON.stringify([emptyLine]) },
    v => {
      if (!v.supplier) throw new Error("Selecione o fornecedor.");
      const rows: LineDraft[] = JSON.parse(v.lines);
      if (rows.some(r => !r.productId)) throw new Error("Selecione o produto de cada item.");
      if (new Set(rows.map(r => r.productId)).size !== rows.length)
        throw new Error("O mesmo produto aparece em mais de um item. Some as quantidades.");
      if (v.expected && !/^\d{4}-\d{2}-\d{2}$/.test(v.expected)) throw new Error("Previsão inválida.");
      return {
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
  const lines: LineDraft[] = JSON.parse(form.values.lines);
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
    if (supplierList.length) form.start();
    else {
      setView("suppliers");
      setNotice("Cadastre um fornecedor para registrar a primeira compra.");
    }
  });
  return (
    <Workspace
      title="Compras"
      description="Fornecedores e ordens de compra. O estoque e o custo médio mudam somente quando o recebimento é registrado."
      action={
        <Button onClick={() => form.start()} disabled={!supplierList.length}>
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
      <div className="min-w-0" {...panelProps("restock")}><RestockSection /></div>
      <div className="min-w-0" {...panelProps("suppliers")}>
        <ReadState query={suppliers}>
          <SuppliersSection suppliers={supplierList} onSaved={refresh} />
        </ReadState>
      </div>
      <div className={premiumSkin ? "min-w-0 space-y-4" : "contents"} {...panelProps("orders")}>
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
            title="Nenhuma compra registrada"
            description="Registre uma ordem de compra e confirme o recebimento quando a mercadoria chegar."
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
                  aria-expanded={expanded === order.id}
                  onClick={() => setExpanded(expanded === order.id ? null : order.id)}
                >
                  {expanded === order.id ? "Ocultar detalhes" : "Ver detalhes"}
                </Button>
                {expanded === order.id ? <PurchaseDetail id={order.id} onChanged={refresh} /> : null}
              </li>
            ))}
          </ul>
        )}
        {orders.data && orders.data.pages > 1 ? (
          <nav aria-label="Páginas de compras" className="mt-3 flex items-center gap-2">
            <Button variant="outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
              Anterior
            </Button>
            <span className={muted}>
              Página {orders.data.page} de {orders.data.pages}
            </span>
            <Button variant="outline" disabled={page >= orders.data.pages} onClick={() => setPage(p => p + 1)}>
              Próxima
            </Button>
          </nav>
        ) : null}
      </ReadState>
      </div>
      <Editor form={form} title="Nova compra" submitLabel="Registrar compra">
        <label className="grid gap-2 text-sm">
          Fornecedor
          <AppSelect
            ariaLabel="Fornecedor da compra"
            placeholder="Selecione o fornecedor"
            value={form.values.supplier}
            onValueChange={v => form.edit("supplier", v)}
            options={supplierList.map(s => ({ value: s.id, label: s.name }))}
          />
        </label>
        <Field
          label="Buscar produto por nome, SKU ou código"
          type="search"
          maxLength={120}
          value={productSearch}
          onChange={e => setProductSearch(e.target.value)}
        />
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
                    const product = purchasable.find(p => p.id === v);
                    update(index, { productId: v, cost: product ? centsToInput(product.costCents) : line.cost });
                  }}
                  options={purchasable.map(p => ({ value: p.id, label: `${p.sku} · ${p.name}` }))}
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
            <Button variant="outline" className="justify-self-start" onClick={() => setLines([...lines, emptyLine])}>
              <Plus className="mr-2 h-4 w-4" />
              Adicionar item
            </Button>
          ) : null}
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

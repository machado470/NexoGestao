import { useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { SearchPicker, useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { transientReadOptions } from "@/lib/read-query-retry";
import { isMissingProcedure } from "@/lib/stale-build";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Editor, Field, ReadState, integer, money, muted, text, useCommerceForm } from "@/pages/CommercePages";
import type { Product, Supplier } from "@shared/commerce";
import { digits, plural, purchaseStatus, shortDate } from "./purchase-rules";
import { isPurchasable, productOption } from "./PurchaseForm";

type Registration = "active" | "inactive" | "all";
type Buy = (supplier: { id: string; name: string }) => void;

function supplierDocument(value: string) {
  const document = digits(value);
  if (document && document.length !== 11 && document.length !== 14) throw new Error("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).");
  return document;
}
export function formatDocument(document: string | null) {
  if (!document) return "Documento não informado";
  if (document.length === 14) return `CNPJ ${document.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}`;
  return document.length === 11 ? `CPF ${document.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")}` : `Documento ${document}`;
}

/** Cadastros com contagens. Os produtos de cada fornecedor só são lidos no detalhe, por página. */
export function SupplierList({ active, selectedId, onOpen, onBuy, onChanged }: {
  active: boolean;
  selectedId: string | undefined;
  onOpen: (id: string, origin?: HTMLElement) => void;
  onBuy: Buy;
  onChanged: () => void;
}) {
  const [search, setSearch] = useState("");
  const [registration, setRegistration] = useState<Registration>("active");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const suppliers = trpc.commerce.supplierDirectory.useQuery({ page, q: term, active: registration }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  useExistingPage(page, setPage, suppliers);
  const choose = (change: () => void) => { change(); setPage(1); };
  const narrowed = Boolean(search.trim() || registration !== "active");
  const clear = () => choose(() => { setSearch(""); setRegistration("active"); });
  const create = trpc.commerce.createSupplier.useMutation();
  const created = useRef("");
  const form = useCommerceForm(
    { name: "", document: "", email: "", phone: "" },
    v => ({ name: text(v.name, 2, "Nome"), document: supplierDocument(v.document) || undefined, email: v.email.trim() || undefined, phone: v.phone.trim() || undefined }),
    async payload => { created.current = (await create.mutateAsync(payload)).id; },
    // O cadastro abre em seguida, para vincular produtos ou comprar.
    () => { onOpen(created.current); onChanged(); }
  );
  const newSupplier = <Button type="button" variant="outline" className="min-h-11" onClick={() => form.start()}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Novo fornecedor</Button>;
  return (
    <section aria-label="Fornecedores" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <div role="search" aria-label="Buscar e filtrar fornecedores" className="flex min-w-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar fornecedores" placeholder="Nome, CPF ou CNPJ" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar por cadastro" value={registration} onValueChange={value => choose(() => setRegistration(value as Registration))}
            options={[{ value: "active", label: "Ativos" }, { value: "inactive", label: "Inativos" }, { value: "all", label: "Todos" }]} />
        </div>
        {newSupplier}
        {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>Limpar filtros</Button> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {suppliers.isPlaceholderData ? "Atualizando a lista…" : suppliers.data?.total ? `${plural(suppliers.data.total, "fornecedor", "fornecedores")}${search.trim() ? " na busca" : ""}, em ordem alfabética` : null}
      </p>
      <ReadState query={suppliers}>
        {suppliers.data?.total === 0 ? (
          <div className="p-4">
            {narrowed ? (
              <AppEmptyState title="Nenhum fornecedor encontrado" description="Nenhum cadastro corresponde à busca e ao filtro escolhidos." action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="supplier-filter" onClick={clear}>Limpar filtros</Button>} />
            ) : (
              <AppEmptyState title="Nenhum fornecedor ativo" description="Cadastre um fornecedor para registrar compras. O prazo de entrega de cada produto alimenta a sugestão de reposição." action={newSupplier} />
            )}
          </div>
        ) : (
          <ul aria-busy={suppliers.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] transition-opacity", suppliers.isPlaceholderData && "opacity-60")}>
            {suppliers.data?.items.map(supplier => (
              <li key={supplier.id} data-supplier-row={supplier.id} className={cn("relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 transition-colors @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_6.5rem]", selectedId === supplier.id ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]")}>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold leading-snug">
                    <button type="button" aria-haspopup="dialog" aria-current={selectedId === supplier.id || undefined} onClick={event => onOpen(supplier.id, event.currentTarget)} style={{ minHeight: 0 }}
                      className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]">
                      {supplier.name}<span className="sr-only">, ver fornecedor</span>
                    </button>
                  </h2>
                  <p className="break-words text-[13px] text-[var(--text-secondary)]">{formatDocument(supplier.document)}</p>
                </div>
                <p className="col-span-full min-w-0 text-[13px] text-[var(--text-secondary)] @3xl:col-span-1 @max-3xl:order-last">
                  <strong className={cn("block font-semibold", supplier.active && supplier.openPurchaseOrders ? "text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-primary)]")}>{supplier.active ? (supplier.openPurchaseOrders ? `${plural(supplier.openPurchaseOrders, "compra", "compras")} a receber` : "Nada a receber") : "Inativo"}</strong>
                  {plural(supplier.linkedProducts, "produto vinculado", "produtos vinculados")}
                </p>
                <div className="relative z-[1] flex justify-end empty:hidden @3xl:empty:block">
                  {supplier.active ? <Button type="button" size="sm" variant="outline" className="min-h-11 @3xl:min-h-10" aria-label={`Comprar de ${supplier.name}`} onClick={() => onBuy(supplier)}>Comprar</Button> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(suppliers.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de fornecedores" page={page} pages={suppliers.data?.pages ?? 1} busy={suppliers.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
      <Editor form={form} title="Novo fornecedor" submitLabel="Salvar fornecedor">
        <Field label="Nome" required value={form.values.name} onChange={event => form.edit("name", event.target.value)} />
        <Field label="CPF ou CNPJ (opcional)" inputMode="numeric" maxLength={18} value={form.values.document} onChange={event => form.edit("document", event.target.value)} />
        <Field label="E-mail (opcional)" type="email" value={form.values.email} onChange={event => form.edit("email", event.target.value)} />
        <Field label="Telefone (opcional)" type="tel" value={form.values.phone} onChange={event => form.edit("phone", event.target.value)} />
      </Editor>
    </section>
  );
}

function LinkProduct({ supplier, onSaved }: { supplier: Supplier; onSaved: () => void }) {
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
  const found = (products.data?.items ?? []).filter(isPurchasable);
  const chosen = useSeenRecords<Product>(found).get(form.values.product);
  return (
    <>
      <Button type="button" variant="outline" className="min-h-11" onClick={() => { setSearch(""); form.start(); }}>Vincular produto</Button>
      <Editor form={form} title={`Produto de ${supplier.name}`} submitLabel="Salvar vínculo">
        <p className={muted}>O prazo informado aqui alimenta a sugestão de reposição. Vincular de novo o mesmo produto atualiza os dados.</p>
        <SearchPicker
          label="Produto"
          searchLabel="Buscar por nome, SKU ou código"
          placeholder="Selecione o produto"
          search={search}
          onSearch={setSearch}
          value={form.values.product}
          onChange={value => form.edit("product", value)}
          options={withChosen(found.map(productOption), [chosen && productOption(chosen)])}
          loading={products.isFetching}
          failed={products.isError}
          emptyText="Nenhum produto encontrado."
          more={products.data && products.data.pages > 1 ? "Há mais produtos. Refine a busca." : null}
        />
        <Field label="Código do produto no fornecedor (opcional)" maxLength={64} value={form.values.sku} onChange={event => form.edit("sku", event.target.value)} />
        <Field label="Prazo de entrega em dias (opcional)" inputMode="numeric" maxLength={4} value={form.values.lead} onChange={event => form.edit("lead", event.target.value)} />
      </Editor>
    </>
  );
}

function SupplierProducts({ id, total, currency }: { id: string; total: number; currency: string | undefined }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const products = trpc.commerce.supplierProducts.useQuery({ id, page, q: term }, { ...transientReadOptions, enabled: total > 0, placeholderData: previous => previous });
  useExistingPage(page, setPage, products);
  return (
    <section aria-label="Produtos vinculados" className="min-w-0">
      <h3>{total ? plural(total, "produto vinculado", "produtos vinculados") : "Produtos vinculados"}</h3>
      {total === 0 ? <p className={muted}>Vincule os produtos que este fornecedor vende. O prazo de entrega alimenta a reposição.</p> : (
        <>
          {total > 10 ? <Input type="search" aria-label="Buscar nos produtos vinculados" placeholder="Produto, SKU ou código do fornecedor" maxLength={120} autoComplete="off" className="mt-2 min-h-11" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /> : null}
          <ReadState query={products}>
            {products.data?.total === 0 ? <p role="status" className={cn(muted, "py-3")}>{term ? "Nenhum produto vinculado corresponde à busca." : "Nenhum produto vinculado."}</p> : (
              <ul aria-busy={products.isPlaceholderData} className={cn("divide-y divide-[var(--border-subtle)] transition-opacity", products.isPlaceholderData && "opacity-60")}>
                {products.data?.items.map(item => (
                  <li key={item.productId} className="py-2.5">
                    <Link href={`/inventory?product=${item.productId}`} className="block break-words font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{item.product.name}<span className="sr-only">, ver no Estoque</span></Link>
                    <span className="block break-words text-[13px] text-[var(--text-secondary)]">
                      {[
                        item.product.sku,
                        item.product.active ? null : "produto inativo",
                        item.supplierSku ? `código do fornecedor ${item.supplierSku}` : null,
                        item.leadTimeDays === null ? "prazo não informado" : `prazo de ${plural(item.leadTimeDays, "dia", "dias")}`,
                        item.lastCostCents === null || !currency ? null : `último custo ${money(item.lastCostCents, currency)}`,
                      ].filter(Boolean).join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Pager label="Páginas de produtos vinculados" page={page} pages={products.data?.pages ?? 1} busy={products.isPlaceholderData} onPage={setPage} />
          </ReadState>
        </>
      )}
    </section>
  );
}

/** Fornecedor lido pelo identificador, com contatos, compras recentes e produtos por página. */
export function SupplierDetail({ id, timezone, currency, onBuy, onOpenOrder, onAllOrders, onChanged }: {
  id: string;
  timezone: string | undefined;
  currency: string | undefined;
  onBuy: Buy;
  onOpenOrder: (id: string) => void;
  onAllOrders: (supplier: { id: string; name: string }) => void;
  onChanged: () => void;
}) {
  const detail = trpc.commerce.supplier.useQuery({ id }, transientReadOptions);
  const update = trpc.commerce.updateSupplier.useMutation();
  const supplier = detail.data?.supplier;
  const [failure, setFailure] = useState("");
  const form = useCommerceForm(
    { name: "", document: "", email: "", phone: "", notes: "" },
    v => {
      if (!supplier?.updatedAt) throw new Error("Recarregue o fornecedor antes de editar.");
      const document = supplierDocument(v.document);
      return {
        id,
        expectedUpdatedAt: supplier.updatedAt,
        name: text(v.name, 2, "Nome"),
        ...(document && !supplier.document ? { document } : {}),
        email: v.email.trim() || null,
        phone: v.phone.trim() || null,
        notes: v.notes.trim() || null,
      };
    },
    payload => update.mutateAsync(payload),
    onChanged
  );
  if (detail.error?.data?.code === "NOT_FOUND" && !isMissingProcedure(detail.error))
    return <AppEmptyState title="Fornecedor não encontrado" description="Este fornecedor não existe ou não pertence a esta empresa." />;
  if (!supplier || !detail.data) return <ReadState query={detail}>{null}</ReadState>;
  const { openPurchaseOrders, totalPurchaseOrders, purchaseOrders } = detail.data;
  const toggle = async () => {
    if (!supplier.updatedAt) return;
    setFailure("");
    try {
      await update.mutateAsync({ id, expectedUpdatedAt: supplier.updatedAt, active: !supplier.active });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Não foi possível alterar o cadastro. Tente de novo.");
    }
    onChanged();
  };
  const contacts = [supplier.phone, supplier.email].filter(Boolean);
  return (
    <div className="min-w-0 space-y-5 text-sm [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-bold leading-tight">{supplier.name}</h2>
        <p className="mt-1 break-words text-[13px] text-[var(--text-secondary)]">{formatDocument(supplier.document)}</p>
        <p className="break-words text-[13px] text-[var(--text-secondary)]">{contacts.length ? contacts.join(", ") : "Contato não informado"}</p>
        {supplier.notes ? <p className="mt-2 whitespace-pre-wrap break-words">{supplier.notes}</p> : null}
      </div>
      {supplier.active ? null : <p role="note" data-supplier-inactive className="rounded-xl border border-[var(--warning)] p-3">Fornecedor inativo: não aparece em compras novas nem na reposição. As compras já feitas podem ser recebidas, e o histórico continua aqui.</p>}
      <div className="flex min-w-0 flex-wrap gap-2">
        {supplier.active ? <Button type="button" className="min-h-11 flex-1 basis-32" onClick={() => onBuy(supplier)}>Comprar</Button> : null}
        {supplier.active ? <LinkProduct supplier={supplier} onSaved={onChanged} /> : null}
        <Button type="button" variant="outline" className="min-h-11" data-supplier-edit onClick={() => form.start({ name: supplier.name, document: supplier.document ?? "", email: supplier.email ?? "", phone: supplier.phone ?? "", notes: supplier.notes ?? "" })}>Editar</Button>
        <Button type="button" variant="outline" className="min-h-11" data-supplier-toggle disabled={update.isPending} onClick={() => void toggle()}>{supplier.active ? "Inativar" : "Reativar"}</Button>
      </div>
      {failure ? <p role="alert" className="text-[var(--danger)]">{failure}</p> : null}
      <section aria-label="Compras do fornecedor" className="min-w-0">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h3>{totalPurchaseOrders ? `${plural(totalPurchaseOrders, "compra", "compras")}, ${openPurchaseOrders} a receber` : "Compras"}</h3>
          {totalPurchaseOrders ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => onAllOrders(supplier)}>Ver todas</Button> : null}
        </div>
        {purchaseOrders.length ? (
          <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {purchaseOrders.map(order => (
              <li key={order.id}>
                <button type="button" onClick={() => onOpenOrder(order.id)} className="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 py-2 text-left hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]">
                  <span className="min-w-0"><span className="font-medium tabular-nums">{orderCode(order.id)}</span>, {shortDate(order.createdAt, timezone)}<span className="block text-[13px]" style={{ color: purchaseStatus(order.status).text }}>{purchaseStatus(order.status).one}</span></span>
                  <strong className="shrink-0 tabular-nums">{money(order.totalCents, order.currency)}</strong>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className={muted}>Nenhuma compra registrada com este fornecedor.</p>}
      </section>
      <SupplierProducts id={id} total={supplier.linkedProducts} currency={currency} />
      <Editor form={form} title="Editar fornecedor" submitLabel="Salvar alterações">
        <Field label="Nome" required value={form.values.name} onChange={event => form.edit("name", event.target.value)} />
        <Field label={supplier.document ? "CPF ou CNPJ (não pode ser trocado)" : "CPF ou CNPJ (opcional)"} inputMode="numeric" maxLength={18} disabled={Boolean(supplier.document)} value={form.values.document} onChange={event => form.edit("document", event.target.value)} />
        <Field label="E-mail (opcional)" type="email" value={form.values.email} onChange={event => form.edit("email", event.target.value)} />
        <Field label="Telefone (opcional)" type="tel" value={form.values.phone} onChange={event => form.edit("phone", event.target.value)} />
        <Field label="Observações (opcional)" maxLength={1000} value={form.values.notes} onChange={event => form.edit("notes", event.target.value)} />
      </Editor>
    </div>
  );
}

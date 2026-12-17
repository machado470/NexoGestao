import { useState } from "react";
import { Link } from "wouter";
import { Check, CheckCircle2, CircleAlert, Copy, FileText, Plus } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { SearchPicker, useSeenRecords, withChosen } from "@/components/commerce/SearchPicker";
import { OrderPicker, type PickedOrder } from "@/components/inventory/OrderPicker";
import { Button } from "@/components/ui/button";
import { AppEmptyState } from "@/components/app-system";
import { Editor, Field, ReadState, Workspace, amount, money, muted, panel, requiredCurrency, text, useCommerceForm } from "./CommercePages";

type Draft = {
  customer?: { name: string; cpfCnpj: string | null };
  serviceOrderId: string | null;
  description: string;
  amountCents: number;
  currency: string;
};

/** O que já está pronto para levar ao canal fiscal. Não avalia enquadramento, alíquota nem validade do documento. */
export function fiscalChecklist(draft: Pick<Draft, "customer" | "description" | "amountCents">) {
  return [
    { key: "document", label: "CPF ou CNPJ do cliente", ready: Boolean(draft.customer?.cpfCnpj?.trim()) },
    { key: "description", label: "Descrição do serviço", ready: draft.description.trim().length >= 5 },
    { key: "amount", label: "Valor do serviço", ready: draft.amountCents > 0 },
  ];
}

/** Texto para colar no portal da prefeitura ou enviar à contabilidade. */
export function fiscalClipboardText(draft: Draft) {
  return [
    `Cliente: ${draft.customer?.name ?? "não informado"}`,
    `CPF/CNPJ: ${draft.customer?.cpfCnpj ?? "não informado"}`,
    `Valor: ${money(draft.amountCents, draft.currency)}`,
    `Descrição: ${draft.description}`,
  ].join("\n");
}

const centsToInput = (value: number) => (value / 100).toFixed(2).replace(".", ",");

export function FiscalPage() {
  const { currency, timezone } = useOrganizationLocale();
  const drafts = trpc.commerce.fiscalDrafts.useQuery(undefined, transientReadOptions);
  const create = trpc.commerce.createFiscalDraft.useMutation();
  const [saved, setSaved] = useState(false);
  const [filter, setFilter] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const customerTerm = useDebouncedValue(customerSearch).trim();
  const form = useCommerceForm(
    { customer: "", order: "", description: "", amount: "" },
    v => {
      if (!v.customer) throw new Error("Selecione o cliente.");
      return {
        expectedCurrency: requiredCurrency(currency),
        customerId: v.customer,
        serviceOrderId: v.order.trim() || undefined,
        description: text(v.description, 5, "Descrição do serviço"),
        amountCents: amount(v.amount),
      };
    },
    (payload, entryKey) => create.mutateAsync({ ...payload, entryKey }),
    () => {
      setSaved(true);
      void drafts.refetch();
    }
  );
  const customers = trpc.customers.page.useQuery(
    { page: 1, limit: 50, search: customerTerm || undefined },
    { ...transientReadOptions, enabled: form.open }
  );
  const found = normalizeArrayPayload<{ id: string; name: string }>(customers.data?.items);
  const seen = useSeenRecords<{ id: string; name: string }>(found);
  const chosen = seen.get(form.values.customer);
  // A O.S. preenche só o que ainda está em branco: nada que a pessoa digitou é trocado.
  const pickOrder = (id: string, order?: PickedOrder) => {
    form.edit("order", id);
    if (!order) return;
    if (!form.values.customer && order.customerId && order.customer?.name) {
      seen.set(order.customerId, { id: order.customerId, name: order.customer.name });
      form.edit("customer", order.customerId);
    }
    if (!form.values.description.trim()) form.edit("description", [order.title, order.description].filter(Boolean).join("\n").slice(0, 3000));
    if (!form.values.amount.trim() && order.amountCents) form.edit("amount", centsToInput(order.amountCents));
  };
  const items = drafts.data?.items ?? [];
  const term = filter.trim().toLocaleLowerCase("pt-BR");
  const shown = term ? items.filter(d => [d.customer?.name, d.customer?.cpfCnpj, d.description].some(v => v?.toLocaleLowerCase("pt-BR").includes(term))) : items;
  const incomplete = items.filter(d => fiscalChecklist(d).some(item => !item.ready)).length;
  const copy = async (draft: Draft) => {
    try {
      await navigator.clipboard.writeText(fiscalClipboardText(draft));
      toast.success("Dados copiados para levar ao canal fiscal.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto da preparação.");
    }
  };
  return (
    <Workspace
      title="Notas fiscais"
      station={<FileText className="size-5" />}
      description="Reúna os dados do cliente e do serviço para emitir a NFS-e no seu canal fiscal."
      action={
        <Button className="min-h-11" onClick={() => { setCustomerSearch(""); form.start(); }}>
          <Plus className="mr-2 h-4 w-4" />
          Nova preparação
        </Button>
      }
    >
      <section className="space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <h2 className="text-sm font-semibold">Emissão fiscal indisponível</h2>
        <p className={muted}>
          Esta tela salva somente preparações. A emissão é feita no canal fiscal autorizado que sua empresa usa. As
          faturas comerciais do Financeiro não substituem uma nota fiscal.
        </p>
      </section>
      {saved ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-[var(--success)]" />
          Preparação salva. Nenhuma nota foi emitida.
        </p>
      ) : null}
      <ReadState query={drafts}>
        {items.length === 0 ? (
          <AppEmptyState
            title="Nenhuma preparação de nota"
            description="Separe os dados do cliente, a descrição e o valor do serviço. Revise o enquadramento fiscal com sua contabilidade antes de emitir."
          />
        ) : (
          <>
            <div className="mb-3 grid min-w-0 items-end gap-3 sm:grid-cols-2">
              <Field label="Buscar preparação" type="search" maxLength={120} autoComplete="off" placeholder="Cliente, documento ou serviço" value={filter} onChange={e => setFilter(e.target.value)} />
              <p className={muted}>
                {items.length} {items.length === 1 ? "preparação" : "preparações"}
                {incomplete ? ` · ${incomplete} com dado pendente` : " · todas com os dados básicos"}
              </p>
            </div>
            {!shown.length ? <p role="status" className={muted}>Nenhuma preparação corresponde à busca.</p> : null}
            <ul className="grid items-start gap-3 lg:grid-cols-2">
              {shown.map(d => (
                <li key={d.id} className={`${panel} space-y-3`}>
                  <div className="flex min-w-0 items-start gap-3">
                    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><FileText className="size-5" /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words font-semibold">{d.customer?.name ?? "Cliente"}</h2>
                      <p className={muted}>
                        Preparação · não emitida · {formatOrganizationDate(d.createdAt, timezone, "data indisponível", { dateStyle: "short" })}
                      </p>
                    </div>
                  </div>
                  <strong className="block break-words text-xl tabular-nums">{money(d.amountCents, d.currency)}</strong>
                  <p className="whitespace-pre-wrap break-words text-sm">{d.description}</p>
                  <ul aria-label="Dados da preparação" className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
                    {fiscalChecklist(d).map(item => (
                      <li key={item.key} className="flex min-w-0 items-center gap-2">
                        {item.ready
                          ? <Check aria-hidden="true" className="size-4 shrink-0 text-[var(--success)]" />
                          : <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-[var(--warning)]" />}
                        <span className="min-w-0 break-words">
                          {item.label}: {item.ready ? (item.key === "document" ? d.customer?.cpfCnpj : "informado") : "falta informar"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                    <Button variant="outline" className="min-h-11" onClick={() => void copy(d)}>
                      <Copy aria-hidden="true" className="mr-2 h-4 w-4" />
                      Copiar dados
                    </Button>
                    <Link href={`/customers?customerId=${encodeURIComponent(d.customerId)}`} className="inline-flex min-h-11 items-center text-sm underline">
                      {d.customer?.cpfCnpj ? "Conferir cliente" : "Completar cadastro"}
                    </Link>
                    {d.serviceOrderId ? (
                      <Link href={`/service-orders?id=${encodeURIComponent(d.serviceOrderId)}`} className="inline-flex min-h-11 items-center text-sm underline">
                        Ver O.S.
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {items.length >= 50 ? <p className={`${muted} mt-3`}>Exibindo as 50 preparações mais recentes.</p> : null}
      </ReadState>
      <Editor form={form} title="Nova preparação de NFS-e" submitLabel="Salvar preparação">
        <OrderPicker value={form.values.order} onChange={pickOrder} subject="preparação" />
        <SearchPicker
          label="Cliente"
          searchLabel="Buscar cliente"
          placeholder="Selecione o cliente"
          search={customerSearch}
          onSearch={setCustomerSearch}
          value={form.values.customer}
          onChange={v => form.edit("customer", v)}
          options={withChosen(found.map(c => ({ value: c.id, label: c.name })), [chosen && { value: chosen.id, label: chosen.name }])}
          loading={customers.isFetching}
          failed={customers.isError}
          emptyText="Nenhum cliente encontrado."
          more={(customers.data?.meta?.pages ?? 1) > 1 ? "Há mais clientes. Refine a busca." : null}
        />
        <label className="grid gap-2 text-sm">
          Descrição do serviço
          <textarea
            className="min-h-28 w-full rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-3 text-[var(--field-text)]"
            required
            minLength={5}
            maxLength={3000}
            value={form.values.description}
            onChange={e => form.edit("description", e.target.value)}
          />
        </label>
        <Field
          label={`Valor do serviço (${currency ?? "moeda da empresa"})`}
          required
          inputMode="decimal"
          value={form.values.amount}
          onChange={e => form.edit("amount", e.target.value)}
        />
      </Editor>
    </Workspace>
  );
}

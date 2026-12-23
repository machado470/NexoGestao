import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { isMaskedDocument, sharedPhoneMessage } from "@/lib/customer-identity";
import { transientReadOptions } from "@/lib/read-query-retry";
import { executeCustomerUpdate } from "@/lib/customer-update-flow";
import { customerEditDraftReducer, initialCustomerEditDraft, isCustomerEditDirty } from "@/lib/customer-edit-draft";
import { Button } from "@/components/ui/button";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { customerSchema } from "@/lib/validations";
import { FormModal } from "@/components/app-modal-system";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { normalizeObjectPayload } from "@/lib/query-helpers";
import { useCriticalActionGuard } from "@/hooks/useCriticalActionGuard";
import { invalidateOperationalGraph } from "@/lib/operationalConsistency";
import {
  getConcurrencyErrorMessage,
  isConcurrentConflictError,
} from "@/lib/concurrency";

type Props = {
  open: boolean;
  customerId?: string | number | null;
  onClose: () => void;
  onSaved?: (savedCustomer?: { id?: string | null }) => void | Promise<void>;
};

type CustomerDetails = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  cpfCnpj?: string | null;
  address?: string | null;
  active?: boolean | null;
  updatedAt?: string | null;
};

function normalizeCustomerPayload(payload: unknown): CustomerDetails | null {
  const root = normalizeObjectPayload<any>(payload);
  const raw =
    root && typeof root === "object" && root.data && typeof root.data === "object"
      ? root.data
      : root;
  if (!raw || typeof raw !== "object") return null;
  return raw as CustomerDetails;
}

export default function EditCustomerModal({ open, customerId, onClose, onSaved }: Props) {
  const utils = trpc.useUtils();
  const [draft, dispatch] = useReducer(customerEditDraftReducer, initialCustomerEditDraft);
  const { name, phone, email, notes, cpfCnpj, address, active } = draft.values;
  const setName = (name: string) => dispatch({ type: "edit", values: { name } });
  const setPhone = (phone: string) => dispatch({ type: "edit", values: { phone } });
  const setEmail = (email: string) => dispatch({ type: "edit", values: { email } });
  const setNotes = (notes: string) => dispatch({ type: "edit", values: { notes } });
  const setCpfCnpj = (cpfCnpj: string) => dispatch({ type: "edit", values: { cpfCnpj } });
  const setAddress = (address: string) => dispatch({ type: "edit", values: { address } });
  const setActive = (active: boolean) => dispatch({ type: "edit", values: { active } });
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);

  const idStr = customerId != null ? String(customerId) : undefined;

  const session = useRef({ open, idStr });
  session.current = { open, idStr };

  const customerQuery = trpc.customers.getById.useQuery(
    { id: idStr! },
    {
      enabled: open && !!idStr,
      ...transientReadOptions,
      refetchOnWindowFocus: false,
    }
  );

  const submitting = useRef(false);
  const updateMutation = trpc.customers.update.useMutation();
  useCriticalActionGuard({
    isPending: updateMutation.isPending,
    reason: "Atualizando cliente e sincronizando dependências.",
  });

  const customer = useMemo(() => {
    return normalizeCustomerPayload(customerQuery.data);
  }, [customerQuery.data]);

  const snapshot = (value: CustomerDetails) => ({
    id: idStr!, version: value.updatedAt ?? undefined,
    values: { name: value.name ?? "", phone: value.phone ?? "", email: value.email ?? "", notes: value.notes ?? "", cpfCnpj: value.cpfCnpj ?? "", address: value.address ?? "", active: Boolean(value.active) },
  });

  useEffect(() => {
    if (!open || !idStr) dispatch({ type: "closed" });
    else if (customer) dispatch({ type: "received", ...snapshot(customer) });
  }, [open, idStr, customer]);

  useEffect(() => {
    if (!open || !customerQuery.isLoading || customer) {
      setLoadingTimedOut(false);
      return;
    }

    const timeoutId = window.setTimeout(() => setLoadingTimedOut(true), 9000);
    return () => window.clearTimeout(timeoutId);
  }, [customer, customerQuery.isLoading, open]);

  const isDirty = isCustomerEditDirty(draft);
  const reloadCustomer = async () => {
    if (!session.current.open || session.current.idStr !== idStr || submitting.current || updateMutation.isPending || customerQuery.isFetching) return;
    const result = await customerQuery.refetch();
    if (!session.current.open || session.current.idStr !== idStr) return;
    const latest = normalizeCustomerPayload(result.data);
    if (result.isError || !latest) {
      toast.error("Não foi possível recarregar. Suas alterações foram preservadas.");
      return;
    }
    dispatch({ type: "reload", ...snapshot(latest) });
  };

  const closeGuard = useFormDiscardGuard({
    open,
    dirty: isDirty,
    blocked: submitting.current || updateMutation.isPending,
    guardNavigation: true,
    onDiscard: onClose,
  });
  const reloadGuard = useFormDiscardGuard({
    open,
    dirty: isDirty,
    blocked: submitting.current || updateMutation.isPending || customerQuery.isFetching,
    onDiscard: () => void reloadCustomer(),
  });

  const canSubmit = useMemo(() => {
    return name.trim().length >= 2 && phone.trim().length >= 10 && isDirty;
  }, [isDirty, name, phone]);
  const operationalSummary = useMemo(
    () => ({
      status: active ? "Ativo" : "Inativo",
      contact: phone.trim().length > 0 ? phone : "Sem telefone",
    }),
    [active, phone]
  );

  // F2 · Lote 10: telefone que já está em outro cadastro pede confirmação; documento mascarado fica bloqueado.
  const [sharedPhone, setSharedPhone] = useState<string | null>(null);
  const documentLocked = isMaskedDocument(draft.initial.cpfCnpj);

  const submit = async (allowSharedPhone = false) => {
    if (!idStr || submitting.current || customerQuery.isFetching) return;

    const parsed = customerSchema.safeParse({
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      notes: notes.trim(),
      cpfCnpj: cpfCnpj.trim(),
      address: address.trim(),
    });

    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Dados inválidos.";
      toast.error(firstError);
      return;
    }

    submitting.current = true;
    try {
      const outcome = await executeCustomerUpdate({
        persist: () => updateMutation.mutateAsync({
          id: idStr,
          name: parsed.data.name,
          phone: parsed.data.phone,
          email: parsed.data.email || null,
          notes: parsed.data.notes?.trim() ? parsed.data.notes.trim() : null,
          ...(cpfCnpj.trim() !== draft.initial.cpfCnpj.trim() ? { cpfCnpj: parsed.data.cpfCnpj?.replace(/\D/g, "") || null } : {}),
          ...(address.trim() !== draft.initial.address.trim() ? { address: parsed.data.address?.trim() || null } : {}),
          active,
          expectedUpdatedAt: draft.version,
          ...(allowSharedPhone ? { allowSharedPhone: true } : {}),
        }),
        confirm: saved => {
          utils.customers.list.setData(undefined, old =>
            old?.map(item => item.id === idStr ? saved : item)
          );
          utils.customers.getById.setData({ id: idStr }, saved);
          onClose();
          toast.success(`Cliente atualizado: ${saved.name}`, {
            action: { label: "Ver cliente", onClick: () => window.location.assign(`/customers?customerId=${idStr}`) },
          });
        },
        synchronize: async () => {
          const results = await Promise.allSettled([
            invalidateOperationalGraph(utils, idStr),
            // fetch propagates read failures; invalidate alone normally suppresses them.
            Promise.resolve().then(() => onSaved?.({ id: idStr })),
          ]);
          await utils.customers.list.fetch(undefined, { staleTime: 0 });
          if (results.some(result => result.status === "rejected")) throw new Error("Customer refresh failed");
        },
      });
      if (outcome.status === "saved") {
        if (!outcome.synchronized) toast.warning("Cliente salvo. Não foi possível atualizar todos os dados da tela; atualize a consulta para conferir.");
        return;
      }
      const error = outcome.error;
      const shared = sharedPhoneMessage(error);
      if (shared) {
        setSharedPhone(shared);
        return;
      }
      if (isConcurrentConflictError(error)) {
        toast.error(getConcurrencyErrorMessage("cliente"), {
          action: { label: "Recarregar", onClick: reloadGuard.requestClose },
        });
        return;
      }
      toast.error(error instanceof Error ? error.message : "Erro ao atualizar cliente");
    } finally {
      submitting.current = false;
    }
  };

  const handleClose = closeGuard.requestClose;

  return (
    <>
    {closeGuard.confirmation}
    {reloadGuard.confirmation}
    <ConfirmDialog
      open={Boolean(sharedPhone)}
      title="Telefone já cadastrado"
      description={`${sharedPhone ?? ""} Use o mesmo número só quando o contato for realmente compartilhado (família, sócios, empresa e responsável).`}
      actionLabel="Usar o mesmo telefone"
      onConfirm={() => { setSharedPhone(null); void submit(true); }}
      onCancel={() => setSharedPhone(null)}
    />
    <FormModal
      open={open}
      onOpenChange={(nextOpen) => (!nextOpen ? handleClose() : undefined)}
      title="Editar cliente"
      description={`${name.trim() || "Sem nome definido"} · ${operationalSummary.contact} · ${operationalSummary.status}`}
      closeBlocked={updateMutation.isPending}
      contentClassName="w-full max-w-[760px] border border-[var(--app-overlay-border)] bg-[var(--app-overlay-surface)] shadow-[var(--app-overlay-shadow)]"
      footer={
        <>
          <Button type="button" variant="outline" disabled={updateMutation.isPending} onClick={handleClose}>
            Cancelar
          </Button>

          <Button
            type="button"
            onClick={() => void submit()}
            disabled={updateMutation.isPending || customerQuery.isFetching || !canSubmit}
            className="bg-[var(--accent-primary)] text-[var(--primary-foreground)] hover:bg-[var(--accent-primary-hover)]"
          >
            {updateMutation.isPending ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Salvando...
              </span>
            ) : (
              "Salvar"
            )}
          </Button>
        </>
      }
    >
        <fieldset disabled={updateMutation.isPending} className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--modal-section-muted)]">
            <span>Status: <strong>{operationalSummary.status}</strong></span>
            <Button type="button" variant="outline" disabled={updateMutation.isPending || customerQuery.isFetching} onClick={reloadGuard.requestClose}>
              Recarregar dados
            </Button>
          </div>
          {customerQuery.error && customer ? <p role="alert">Não foi possível atualizar os dados. Suas alterações foram preservadas.</p> : null}
          {customerQuery.isFetching && !customer ? (
            <div className="flex items-center justify-center py-8 text-sm text-[var(--modal-section-muted)]">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-orange-500" />
              Carregando...
              {loadingTimedOut ? (
                <Button type="button" variant="outline" size="sm" onClick={() => void customerQuery.refetch()}>
                  Recarregar
                </Button>
              ) : null}
            </div>
          ) : customerQuery.error && !customer ? (
            <div className="space-y-3 rounded-xl border border-[color-mix(in_srgb,var(--danger)_38%,transparent)] bg-[color-mix(in_srgb,var(--danger)_10%,var(--app-overlay-surface))] p-5 text-sm text-[var(--danger)]">
              <p>Não foi possível carregar os dados do cliente.</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void customerQuery.refetch()}
                className="border-[color-mix(in_srgb,var(--danger)_42%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,var(--app-overlay-surface))]"
              >
                Tentar novamente
              </Button>
            </div>
          ) : (
            <fieldset disabled={customerQuery.isFetching} className="min-w-0"><Accordion type="multiple" defaultValue={["main", "advanced"]} className="space-y-3">
              <AccordionItem value="main" className="rounded-xl nexo-modal-section border border-[var(--modal-section-border)] bg-[var(--modal-section-bg)] px-4">
                <AccordionTrigger className="py-3 text-sm font-semibold text-[var(--modal-section-text)]">
                  Dados principais
                  <span className="ml-2 text-xs font-normal text-[var(--modal-section-muted)]">
                    {name.trim() || "Sem nome"} · {phone.trim() || "Sem telefone"}
                  </span>
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pb-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-name">Nome *</Label>
                    <Input id="edit-customer-name" value={name} onChange={(e) => setName(e.target.value)} className="border-[var(--field-border)] bg-[var(--field-bg)] text-[var(--modal-section-text)] placeholder:text-[var(--modal-section-muted)] hover:border-[var(--accent-primary)]/40 focus-visible:border-orange-500/40 focus-visible:ring-[3px] focus-visible:ring-orange-500/30" placeholder="Ex: Cliente Demo" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-phone">Telefone / WhatsApp *</Label>
                    <Input id="edit-customer-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="border-[var(--field-border)] bg-[var(--field-bg)] text-[var(--modal-section-text)] placeholder:text-[var(--modal-section-muted)] hover:border-[var(--accent-primary)]/40 focus-visible:border-orange-500/40 focus-visible:ring-[3px] focus-visible:ring-orange-500/30" placeholder="Ex: +5547999999999" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-email">E-mail</Label>
                    <Input id="edit-customer-email" value={email} onChange={(e) => setEmail(e.target.value)} className="border-[var(--field-border)] bg-[var(--field-bg)] text-[var(--modal-section-text)] placeholder:text-[var(--modal-section-muted)] hover:border-[var(--accent-primary)]/40 focus-visible:border-orange-500/40 focus-visible:ring-[3px] focus-visible:ring-orange-500/30" placeholder="cliente@demo.com" type="email" />
                  </div>
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="advanced" className="rounded-xl nexo-modal-section border border-[var(--modal-section-border)] bg-[var(--modal-section-bg)] px-4">
                <AccordionTrigger className="py-3 text-sm font-semibold text-[var(--modal-section-text)]">
                  Avançado
                  <span className="ml-2 text-xs font-normal text-[var(--modal-section-muted)]">
                    {active ? "Cliente ativo" : "Cliente inativo"}
                  </span>
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pb-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-cpf-cnpj">CPF/CNPJ</Label>
                    <Input id="edit-customer-cpf-cnpj" data-customer-document-locked={documentLocked || undefined} value={cpfCnpj} onChange={e => setCpfCnpj(e.target.value)} disabled={documentLocked} maxLength={32} inputMode="numeric" placeholder="CPF ou CNPJ" />
                    {documentLocked ? <p className="text-xs text-[var(--modal-section-muted)]">Número completo visível só para administradores e gestores.</p> : null}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-address">Endereço</Label>
                    <Textarea id="edit-customer-address" value={address} onChange={e => setAddress(e.target.value)} maxLength={240} rows={2} placeholder="Rua, número, bairro, cidade" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-customer-notes">Observações</Label>
                    <Textarea id="edit-customer-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="border-[var(--field-border)] bg-[var(--field-bg)] text-[var(--modal-section-text)] placeholder:text-[var(--modal-section-muted)] hover:border-[var(--accent-primary)]/40 focus-visible:border-orange-500/40 focus-visible:ring-[3px] focus-visible:ring-orange-500/30" placeholder="Informações úteis sobre o cliente" rows={4} />
                  </div>
                  <div className="flex items-center justify-between rounded-xl nexo-modal-section border border-[var(--modal-section-border)] bg-[var(--modal-section-bg)] px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-[var(--modal-section-text)]">Cliente ativo</p>
                      <p className="text-xs text-[var(--modal-section-muted)]">Desative para tirar o cliente do fluxo sem apagar histórico.</p>
                    </div>
                    <button type="button" role="switch" aria-checked={active} aria-label="Cliente ativo" onClick={() => setActive(!active)} className={`inline-flex min-w-[88px] items-center justify-center rounded-full px-3 py-2 text-xs font-medium transition-colors ${active ? "bg-emerald-500/15 text-emerald-300" : "bg-[var(--surface-elevated)] text-[var(--modal-section-muted)]"}`}>
                      {active ? "Ativo" : "Inativo"}
                    </button>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion></fieldset>
          )}
        </fieldset>
    </FormModal>
    </>
  );
}

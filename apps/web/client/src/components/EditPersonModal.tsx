import { transientReadOptions } from "@/lib/read-query-retry";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { emptyPersonForm, initialPersonEditSession, personEditSessionReducer, type PersonEditValues } from "@/lib/person-edit-session";
import { WeeklyWorkScheduleEditor } from "@/components/appointments/WeeklyWorkScheduleEditor";
import { readWorkSchedule, parseWorkSchedule, sameWorkSchedule, type WorkScheduleDraft } from "@/lib/weekly-work-schedule";
import { parsePlannedCapacityInput } from "@/lib/planned-capacity-input";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Loader2, Pencil, Save } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FormModal } from "@/components/app-modal-system";
import {
  AppCheckbox,
  AppErrorState,
  AppField,
  AppFieldGroup,
  AppForm,
  AppInput,
  AppLoadingState,
  AppTextarea,
} from "@/components/app-system";
import { Button } from "@/components/ui/button";
import {
  getConcurrencyErrorMessage,
  isConcurrentConflictError,
} from "@/lib/concurrency";
import { trpc } from "@/lib/trpc";

type Props = {
  open: boolean;
  personId?: string | null;
  onClose: () => void;
  onSaved: () => void;
  scheduleOnly?: boolean;
};

type PersonDetails = {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  active: boolean;
  updatedAt: string | null;
  dailyServiceOrderCapacity: number | null;
  dailyAppointmentCapacity: number | null;
  workloadNotes: string | null;
  weeklyWorkSchedule?: unknown;
};

type FormData = PersonEditValues;
const DEFAULT_FORM = emptyPersonForm;

function normalizePersonPayload(payload: unknown): PersonDetails | null {
  const raw = (payload as { data?: unknown } | null | undefined)?.data ?? payload;

  if (!raw || typeof raw !== "object") return null;

  const candidate = raw as Partial<PersonDetails>;

  return {
    id: typeof candidate.id === "string" ? candidate.id : "",
    name: typeof candidate.name === "string" ? candidate.name : "",
    role: typeof candidate.role === "string" ? candidate.role : null,
    email: typeof candidate.email === "string" ? candidate.email : null,
    active: candidate.active === false ? false : true,
    updatedAt:
      typeof candidate.updatedAt === "string" ? candidate.updatedAt : null,
    dailyServiceOrderCapacity:
      typeof candidate.dailyServiceOrderCapacity === "number"
        ? candidate.dailyServiceOrderCapacity
        : null,
    dailyAppointmentCapacity:
      typeof candidate.dailyAppointmentCapacity === "number"
        ? candidate.dailyAppointmentCapacity
        : null,
    weeklyWorkSchedule: candidate.weeklyWorkSchedule,
    workloadNotes:
      typeof candidate.workloadNotes === "string"
        ? candidate.workloadNotes
        : null,
  };
}

function buildForm(person: PersonDetails | null): FormData {
  if (!person) return DEFAULT_FORM;

  return {
    name: person.name || "",
    role: person.role || "",
    email: person.email || "",
    active: person.active !== false,
    dailyServiceOrderCapacity:
      person.dailyServiceOrderCapacity?.toString() ?? "",
    dailyAppointmentCapacity:
      person.dailyAppointmentCapacity?.toString() ?? "",
    workloadNotes: person.workloadNotes ?? "",
    weeklyWorkSchedule: readWorkSchedule(person.weeklyWorkSchedule),
  };
}

function formsAreEqual(a: FormData, b: FormData) {
  return (
    a.name.trim() === b.name.trim() &&
    a.role.trim() === b.role.trim() &&
    a.email.trim() === b.email.trim() &&
    a.active === b.active &&
    a.dailyServiceOrderCapacity === b.dailyServiceOrderCapacity &&
    a.dailyAppointmentCapacity === b.dailyAppointmentCapacity &&
    a.workloadNotes.trim() === b.workloadNotes.trim() &&
    sameWorkSchedule(a.weeklyWorkSchedule, b.weeklyWorkSchedule)
  );
}

export default function EditPersonModal({
  open,
  personId,
  onClose,
  onSaved,
  scheduleOnly = false,
}: Props) {
  const saving = useRef(false);
  const utils = trpc.useUtils();
  const canLoad = open && Boolean(personId);

  const personQuery = trpc.people.getById.useQuery(
    { id: String(personId) },
    {
      enabled: canLoad,
      ...transientReadOptions,
      refetchOnWindowFocus: false,
    }
  );

  const personData = useMemo(
    () => normalizePersonPayload(personQuery.data),
    [personQuery.data]
  );

  const [session, dispatch] = useReducer(personEditSessionReducer, initialPersonEditSession);
  const formData = session.values;
  const initialForm = session.initial;
  const current = useRef({ open, personId });
  if (current.current.open !== open || current.current.personId !== personId) current.current = { open, personId };
  useEffect(() => {
    if (!open || !personId) dispatch({ type: "closed" });
    else if (personData) dispatch({ type: "received", id: personId, version: personData.updatedAt ?? undefined, values: buildForm(personData) });
  }, [open, personId, personData]);

  const scheduleChanged = !sameWorkSchedule(formData.weeklyWorkSchedule, initialForm.weeklyWorkSchedule);
  const hasChanges = useMemo(
    () => scheduleOnly ? scheduleChanged : !formsAreEqual(formData, initialForm),
    [formData, initialForm, scheduleOnly, scheduleChanged]
  );

  const updatePerson = trpc.people.update.useMutation({
    onSuccess: (saved, input) => {
      utils.people.getById.setData({ id: input.id }, saved);
      void Promise.allSettled([utils.people.operationalSummary.invalidate(), utils.people.agendaAvailability.invalidate(), utils.people.list.invalidate()]);
      toast.success(scheduleOnly ? "Jornada atualizada com sucesso." : "Pessoa atualizada com sucesso.");
      onClose();
      onSaved();
    },
    onError: error => {
      if (isConcurrentConflictError(error)) {
        toast.error(getConcurrencyErrorMessage("cadastro da pessoa"), {
          action: {
            label: "Recarregar",
            onClick: () => requestReload(),
          },
        });
        return;
      }

      toast.error(error.message || "Erro ao atualizar pessoa.");
    },
    onSettled: () => { saving.current = false; },
  });

  const closeGuard = useFormDiscardGuard({
    open,
    dirty: hasChanges,
    blocked: saving.current || updatePerson.isPending,
    guardNavigation: true,
    onDiscard: onClose,
  });
  const resetGuard = useFormDiscardGuard({
    open,
    dirty: hasChanges,
    blocked: saving.current || updatePerson.isPending,
    onDiscard: () => dispatch({ type: "discard" }),
  });

  const handleChange = (field: keyof FormData, value: string | boolean) => {
    dispatch({ type: "edit", values: { [field]: value } });
  };

  const [confirmReload, setConfirmReload] = useState(false);
  useEffect(() => { if (!open) setConfirmReload(false); }, [open]);
  const requestReload = () => {
    if (updatePerson.isPending || personQuery.isFetching) return;
    if (hasChanges) setConfirmReload(true);
    else void reloadPerson();
  };
  const reloadPerson = async () => {
    if (updatePerson.isPending || personQuery.isFetching) return;
    const requestSession = current.current;
    const result = await personQuery.refetch();
    if (current.current !== requestSession || !current.current.open || current.current.personId !== personId) return;
    const latest = normalizePersonPayload(result.data);
    if (result.isError || !latest) { toast.error("Não foi possível recarregar. Suas alterações foram preservadas."); return; }
    dispatch({ type: "reload", id: String(personId), version: latest.updatedAt ?? undefined, values: buildForm(latest) });
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (saving.current) return;

    if (!personId) {
      toast.error("Pessoa inválida.");
      return;
    }

    if (session.id !== personId || !session.version) {
      toast.error("Recarregue o cadastro antes de salvar.");
      return;
    }
    const parsed = parseWorkSchedule(formData.weeklyWorkSchedule);
    if ((scheduleChanged || scheduleOnly) && !parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    const schedulePatch = scheduleChanged && parsed.ok ? { weeklyWorkSchedule: parsed.value } : {};
    if (scheduleOnly) {
      if (!scheduleChanged) return;
      saving.current = true;
      updatePerson.mutate({ id: personId, expectedUpdatedAt: session.version, ...schedulePatch });
      return;
    }

    const name = formData.name.trim();
    const role = formData.role.trim();
    const email = formData.email.trim();
    const serviceCapacity = parsePlannedCapacityInput(formData.dailyServiceOrderCapacity, initialForm.dailyServiceOrderCapacity ? Number(initialForm.dailyServiceOrderCapacity) : null);
    const appointmentCapacity = parsePlannedCapacityInput(formData.dailyAppointmentCapacity, initialForm.dailyAppointmentCapacity ? Number(initialForm.dailyAppointmentCapacity) : null);
    if (!serviceCapacity.ok || !appointmentCapacity.ok) {
      toast.error("Informe capacidades inteiras de 1 a 100. Capacidades já definidas não podem ficar vazias.");
      return;
    }
    const dailyServiceOrderCapacity = serviceCapacity.value;
    const dailyAppointmentCapacity = appointmentCapacity.value;

    if (!name) {
      toast.error("Informe o nome da pessoa.");
      return;
    }

    if (!role) {
      toast.error("Informe o cargo ou papel da pessoa.");
      return;
    }

    if (!hasChanges) {
      toast.message("Nenhuma alteração para salvar.");
      return;
    }

    saving.current = true;
    updatePerson.mutate({
      id: String(personId),
      name,
      role,
      email: email || null,
      active: formData.active,
      dailyServiceOrderCapacity,
      dailyAppointmentCapacity,
      workloadNotes: formData.workloadNotes.trim() || null,
      expectedUpdatedAt: session.version,
      ...schedulePatch,
    });
  };

  const unavailable = session.id !== personId || !personData;

  return (
    <>
    <FormModal
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen) closeGuard.requestClose();
      }}
      size="md"
      closeBlocked={updatePerson.isPending}
      title={
        <span className="flex items-center gap-2">
          <Pencil className="h-5 w-5 text-[var(--nx-brand-text,var(--accent-primary))]" />
          {scheduleOnly ? "Configurar jornada" : "Editar pessoa"}
        </span>
      }
      description={scheduleOnly ? personData?.name || "Configure os horários do colaborador." : "Atualize cadastro, jornada e capacidade planejada da pessoa."}
      footer={
        personQuery.isLoading || (personQuery.isFetching && !personData) || unavailable ? (
          <Button type="button" variant="outline" onClick={closeGuard.requestClose}>
            Fechar
          </Button>
        ) : (
          <>
            <span className="mr-auto text-xs text-[var(--text-muted)]">
              {hasChanges ? "Alterações pendentes" : "Nada para salvar"}
            </span>

            <Button
              type="button"
              variant="outline"
              onClick={resetGuard.requestClose}
              disabled={!hasChanges || updatePerson.isPending}
            >
              Descartar
            </Button>

            <Button
              type="submit"
              form="edit-person-form"
              disabled={updatePerson.isPending || !hasChanges || !session.version || ((scheduleChanged || scheduleOnly) && !parseWorkSchedule(formData.weeklyWorkSchedule).ok)}
              className="inline-flex items-center gap-2"
            >
              {updatePerson.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Salvar
            </Button>
          </>
        )
      }
    >
      {personQuery.isLoading || (personQuery.isFetching && !personData) ? (
        <AppLoadingState label="Carregando dados da pessoa..." />
      ) : unavailable ? (
        <div className="space-y-3">
          <AppErrorState message="Não foi possível carregar os dados da pessoa." />
          <Button type="button" variant="outline" disabled={personQuery.isFetching} onClick={() => void personQuery.refetch()}>Tentar novamente</Button>
        </div>
      ) : (
        <AppForm id="edit-person-form" onSubmit={handleSubmit}>
          <fieldset disabled={updatePerson.isPending} className="min-w-0 space-y-4">
          {personQuery.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível atualizar os dados. Suas alterações foram preservadas.</p> : null}
          <Button type="button" variant="outline" className="min-h-11" disabled={updatePerson.isPending || personQuery.isFetching} onClick={requestReload}>Recarregar dados</Button>
          {!scheduleOnly && <>
          <AppField label="Nome" htmlFor="edit-person-name">
            <AppInput
              id="edit-person-name"
              value={formData.name}
              onChange={event => handleChange("name", event.target.value)}
              placeholder="Nome da pessoa"
            />
          </AppField>

          <AppField label="Função na equipe" htmlFor="edit-person-role">
            <AppInput
              id="edit-person-role"
              value={formData.role}
              onChange={event => handleChange("role", event.target.value)}
              placeholder="Cargo ou papel"
            />
          </AppField>

          <AppField label="E-mail" htmlFor="edit-person-email">
            <AppInput
              id="edit-person-email"
              type="email"
              value={formData.email}
              onChange={event => handleChange("email", event.target.value)}
              placeholder="pessoa@empresa.com"
            />
          </AppField>

          <AppFieldGroup>
            <AppField
              label="Capacidade diária de O.S."
              htmlFor="edit-person-service-order-capacity"
              hint="Informe um inteiro de 1 a 100. Uma capacidade definida não pode ficar vazia."
            >
              <AppInput
                id="edit-person-service-order-capacity"
                type="number"
                step="1"
                min="1"
                max="100"
                value={formData.dailyServiceOrderCapacity}
                onChange={event =>
                  handleChange("dailyServiceOrderCapacity", event.target.value)
                }
                placeholder="Não configurada"
              />
            </AppField>

            <AppField
              label="Capacidade diária de agendamentos"
              htmlFor="edit-person-appointment-capacity"
              hint="Informe um inteiro de 1 a 100. Uma capacidade definida não pode ficar vazia."
            >
              <AppInput
                id="edit-person-appointment-capacity"
                type="number"
                step="1"
                min="1"
                max="100"
                value={formData.dailyAppointmentCapacity}
                onChange={event =>
                  handleChange("dailyAppointmentCapacity", event.target.value)
                }
                placeholder="Não configurada"
              />
            </AppField>
          </AppFieldGroup>

          <AppField
            label="Nota operacional"
            htmlFor="edit-person-workload-notes"
          >
            <AppTextarea
              id="edit-person-workload-notes"
              maxLength={500}
              value={formData.workloadNotes}
              onChange={event =>
                handleChange("workloadNotes", event.target.value)
              }
              placeholder="Contexto opcional sobre a capacidade planejada"
            />
          </AppField>

          <AppField label="Situação cadastral">
            <label className="flex items-center gap-2 rounded-lg border border-[var(--modal-section-border)] bg-[var(--modal-section-bg)] p-3 text-sm">
              <AppCheckbox
                checked={formData.active}
                onCheckedChange={checked =>
                  handleChange("active", checked === true)
                }
              />
              Pessoa ativa
            </label>
          </AppField>
          </>}
          <WeeklyWorkScheduleEditor value={formData.weeklyWorkSchedule} onChange={(weeklyWorkSchedule: WorkScheduleDraft | null) => dispatch({ type: "edit", values: { weeklyWorkSchedule } })} />
          </fieldset>
        </AppForm>
      )}
    </FormModal>
    {closeGuard.confirmation}
    {resetGuard.confirmation}
    <ConfirmDialog
      open={open && confirmReload}
      title="Recarregar e descartar alterações?"
      description="Os dados atuais serão buscados de novo e o que você mudou sem salvar será perdido."
      actionLabel="Recarregar"
      cancelLabel="Continuar editando"
      onCancel={() => setConfirmReload(false)}
      onConfirm={() => { setConfirmReload(false); void reloadPerson(); }}
    />
    </>
  );
}

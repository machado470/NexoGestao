import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { useEffect, useRef, useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { FormModal } from "@/components/app-modal-system";
import {
  AppField,
  AppForm,
  AppInput,
} from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { registerActionFlowEvent } from "@/lib/actionFlow";
import { trpc } from "@/lib/trpc";

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
};

type FormData = {
  name: string;
  role: string;
  email: string;
};

const DEFAULT_FORM: FormData = {
  name: "",
  role: "",
  email: "",
};

export default function CreatePersonModal({
  open,
  onClose,
  onSaved,
}: Props) {
  const saving = useRef(false);
  const [formData, setFormData] = useState<FormData>(DEFAULT_FORM);

  useEffect(() => {
    if (!open) setFormData(DEFAULT_FORM);
  }, [open]);

  const createPerson = trpc.people.create.useMutation({
    onSuccess: () => {
      registerActionFlowEvent("person_created", {
        pageContext: "people",
        ctaPath: "/people",
      });
      toast.success("Pessoa criada com sucesso.");
      setFormData(DEFAULT_FORM);
      onClose();
      onSaved();
    },
    onError: error => {
      toast.error(error.message || "Erro ao criar pessoa.");
    },
    onSettled: () => { saving.current = false; },
  });

  const closeGuard = useFormDiscardGuard({
    open,
    dirty: Object.values(formData).some(value => value.trim() !== ""),
    blocked: saving.current || createPerson.isPending,
    onDiscard: () => { setFormData(DEFAULT_FORM); onClose(); },
  });

  const handleChange = (field: keyof FormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (saving.current) return;

    const name = formData.name.trim();
    const role = formData.role.trim();
    const email = formData.email.trim();

    if (!name) {
      toast.error("Informe o nome da pessoa.");
      return;
    }

    if (!role) {
      toast.error("Informe o cargo ou papel da pessoa.");
      return;
    }

    saving.current = true;
    createPerson.mutate({
      name,
      role,
      email: email || undefined,
    });
  };

  return (
    <>
    <FormModal
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen) closeGuard.requestClose();
      }}
      size="md"
      closeBlocked={createPerson.isPending}
      title={
        <span className="flex items-center gap-2">
          <UserPlus className="h-5 w-5 text-[var(--nx-brand-text,var(--accent-primary))]" />
          Nova pessoa
        </span>
      }
      description="A pessoa poderá receber O.S. e agendamentos. Este cadastro não cria login: para dar acesso ao sistema, envie um convite em Equipe e acessos."
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={closeGuard.requestClose}
            disabled={createPerson.isPending}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="create-person-form"
            disabled={createPerson.isPending}
            className="inline-flex items-center gap-2"
          >
            {createPerson.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            Criar pessoa
          </Button>
        </>
      }
    >
      <AppForm id="create-person-form" onSubmit={handleSubmit}>
        <fieldset disabled={createPerson.isPending} className="min-w-0 space-y-4">
        <AppField label="Nome" htmlFor="person-name">
          <AppInput
            id="person-name"
            value={formData.name}
            onChange={event => handleChange("name", event.target.value)}
            placeholder="Ex: João da Silva"
          />
        </AppField>

        <AppField label="Função na equipe" htmlFor="person-role">
          <AppInput
            id="person-role"
            value={formData.role}
            onChange={event => handleChange("role", event.target.value)}
            placeholder="Ex: Técnico, Supervisor, Administrativo"
          />
        </AppField>

        <AppField label="E-mail" htmlFor="person-email">
          <AppInput
            id="person-email"
            type="email"
            value={formData.email}
            onChange={event => handleChange("email", event.target.value)}
            placeholder="Ex: pessoa@empresa.com"
          />
        </AppField>
        </fieldset>
      </AppForm>
    </FormModal>
    {closeGuard.confirmation}
    </>
  );
}

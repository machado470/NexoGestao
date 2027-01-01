import { toast } from "sonner";
import { Link } from "wouter";
import { AppSectionBlock } from "@/components/internal-page-system";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { trpc } from "@/lib/trpc";

const roleLabels = {
  ADMIN: "Administrador",
  MANAGER: "Gestor",
  STAFF: "Operador",
  VIEWER: "Leitura",
  CONTRACTOR: "Prestador terceirizado",
} as const;

const changeNote = (change: { beforeVerification: boolean } | null) =>
  !change ? "" : change.beforeVerification ? " · Alterado antes da confirmação do e-mail" : " · Alterado depois da confirmação do e-mail";

/** CFG-01: acessos e webhooks criados antes de o e-mail da conta ser comprovado. Nada é removido sozinho. */
export function AccessReviewCard() {
  const { isAuthenticated, role } = useAuth();
  const utils = trpc.useUtils();
  const query = trpc.invites.accessReview.useQuery(undefined, {
    enabled: isAuthenticated && role === "ADMIN",
    retry: false,
  });
  const onError = (error: { message: string }) =>
    toast.error(error.message || "Não foi possível concluir a ação.");
  const deactivate = trpc.invites.deactivateWebhook.useMutation({
    onSuccess: async () => {
      await utils.invites.accessReview.invalidate();
      toast.success("Webhook desativado.");
    },
    onError,
  });
  const complete = trpc.invites.completeAccessReview.useMutation({
    onSuccess: async () => {
      await utils.invites.accessReview.invalidate();
      toast.success("Revisão concluída.");
    },
    onError: async error => {
      onError(error);
      // A lista mudou depois de exibida: mostra a atual e pede nova confirmação.
      if (error.data?.code === "CONFLICT") await query.refetch();
    },
  });
  const pending = deactivate.isPending || complete.isPending;

  // API anterior a esta versão não tem a revisão: some em vez de mostrar um erro que tentar de novo não resolve.
  if (query.error?.data?.code === "NOT_FOUND") return null;
  if (query.isError) {
    return (
      <p role="alert" className="mb-4 text-sm text-destructive">
        Não foi possível consultar a revisão de acessos.{" "}
        <button type="button" className="min-h-11 underline" onClick={() => void query.refetch()}>
          Tentar novamente
        </button>
      </p>
    );
  }
  if (!query.data?.required) return null;
  const { accesses, webhooks, snapshot, verifiedBy } = query.data;

  return (
    <AppSectionBlock
      title="Revise os acessos anteriores à confirmação do seu e-mail"
      subtitle="Confira se você reconhece cada item. Nada foi removido."
    >
      <div className="space-y-4 text-sm">
        {verifiedBy === "UNKNOWN" ? (
          <p>
            Seu e-mail foi confirmado antes de o sistema registrar como. Se você não criou esta conta ou não reconhece algum
            item, <Link href="/profile" className="underline">troque sua senha no perfil</Link>: isso encerra todas as sessões.
            Esta lista é parcial: mostra só o que existia antes daquela confirmação. Confira também a equipe completa abaixo
            e os webhooks ativos com quem cuida da integração.
          </p>
        ) : null}
        {accesses.length ? (
          <ul className="space-y-2" aria-label="Acessos para revisar">
            {accesses.map(access => (
              <li key={access.id} className="flex flex-wrap justify-between gap-2 rounded-md border p-3">
                <span className="min-w-0 break-all">{access.name ? `${access.name} (${access.email})` : access.email}</span>
                <span>
                  {roleLabels[access.role]}
                  {access.active ? "" : " · Convite pendente"}
                  {access.grantedByUserId ? "" : " · Autor não registrado"}
                  {changeNote(access.lastChange)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {accesses.length ? <p>Para retirar um acesso ou convite, use a lista de equipe abaixo.</p> : null}
        {webhooks.length ? (
          <ul className="space-y-2" aria-label="Webhooks para revisar">
            {webhooks.map(webhook => (
              <li key={webhook.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                <span className="min-w-0 break-all">
                  {webhook.origin}
                  {webhook.createdByUserId ? "" : " · Autor não registrado"}
                  {changeNote(webhook.lastChange)}
                </span>
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => deactivate.mutate({ id: webhook.id })}>
                  Desativar envio
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <Button type="button" disabled={pending || query.isFetching || !snapshot} onClick={() => snapshot && complete.mutate({ snapshot })}>
          {accesses.length || webhooks.length ? "Reconheço os itens mantidos" : "Entendi"}
        </Button>
      </div>
    </AppSectionBlock>
  );
}

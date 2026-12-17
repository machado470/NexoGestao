import React, { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";

import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput, PasswordChecklist } from "@/components/PasswordInput";
import { AuthMarketingShell } from "@/components/AuthMarketingShell";
import { usePageMeta } from "@/hooks/usePageMeta";

function normalizeErrorMessage(error: unknown): string {
  const message =
    typeof error === "string"
      ? error
      : typeof (error as any)?.message === "string"
        ? (error as any).message
        : "Erro ao redefinir senha.";

  const normalized = message.toLowerCase();

  if (
    normalized.includes("token inválido") ||
    normalized.includes("token invalido") ||
    normalized.includes("expirado")
  ) {
    return "Esse link de redefinição é inválido ou expirou.";
  }

  if (normalized.includes("senha precisa ter ao menos 8")) {
    return "A senha precisa ter ao menos 8 caracteres.";
  }

  return message;
}

export default function ResetPasswordPage() {
  usePageMeta({
    title: "NexoGestão | Redefinir senha",
    description:
      "Defina uma nova senha para voltar ao acesso da sua conta NexoGestão com segurança.",
  });
  const [, navigate] = useLocation();
  const resetPasswordMutation = trpc.auth.resetPassword.useMutation();

  const search =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const token = search?.get("token")?.trim() ?? "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [done, setDone] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorText = useMemo(() => {
    if (localError) return localError;
    return resetPasswordMutation.error
      ? normalizeErrorMessage(resetPasswordMutation.error)
      : null;
  }, [localError, resetPasswordMutation.error]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!token)
      return setLocalError("Este link está incompleto ou expirou. Solicite um novo em Esqueci minha senha.");
    if (!password) return setLocalError("Informe a nova senha.");
    if (password.length < 8)
      return setLocalError("A senha precisa ter ao menos 8 caracteres.");
    if (password !== confirmPassword)
      return setLocalError("As senhas não coincidem.");

    try {
      await resetPasswordMutation.mutateAsync({ token, password });
      setDone(true);
    } catch (err) {
      setLocalError(normalizeErrorMessage(err));
    }
  };

  return (
    <AuthMarketingShell
      badge="Nova senha"
      title="Crie uma nova senha"
      description="Defina sua nova senha para voltar ao acesso normal."
      asideTitle="Segurança e continuidade no mesmo fluxo"
      asideDescription="Escolha uma senha nova e volte direto para a sua operação."
      asideItems={[
        "O link é conferido antes de salvar a nova senha.",
        "Nada muda na conta se o link não for válido.",
        "Retorno rápido para login após concluir.",
      ]}
      bottomPanelTitle="Fluxo de redefinição"
      bottomPanelSteps={[
        {
          label: "01",
          value: "Abrir link",
          description: "Recebido por e-mail.",
        },
        {
          label: "02",
          value: "Nova senha",
          description: "Mínimo de 8 caracteres.",
        },
        { label: "03", value: "Entrar", description: "Volte ao login." },
      ]}
      backTo="/login"
      backLabel="Voltar para login"
    >
      {done ? (
        <div className="space-y-4">
          <div role="status" className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-200">
            Senha redefinida com sucesso.
          </div>
          <Button
            className="w-full bg-orange-700 text-white hover:bg-orange-800"
            onClick={() => navigate("/login")}
          >
            Ir para login
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="password">Nova senha</Label>
            <PasswordInput id="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Mínimo de 8 caracteres" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirmar nova senha</Label>
            <PasswordInput id="confirmPassword"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Repita a nova senha" />
          </div>
          <PasswordChecklist password={password} confirmation={confirmPassword} />
          {errorText ? (
            <div role="alert" className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-200">
              {errorText}
            </div>
          ) : null}
          <Button
            type="submit"
            disabled={resetPasswordMutation.isPending}
            aria-busy={resetPasswordMutation.isPending}
            className="w-full gap-2 bg-orange-700 text-white hover:bg-orange-800"
            size="lg"
          >
            {resetPasswordMutation.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Salvando...
              </>
            ) : (
              "Salvar nova senha"
            )}
          </Button>
        </form>
      )}
    </AuthMarketingShell>
  );
}

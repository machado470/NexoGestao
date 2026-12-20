import React, { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Loader2, Mail } from "lucide-react";

import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthMarketingShell } from "@/components/AuthMarketingShell";
import { usePageMeta } from "@/hooks/usePageMeta";

function normalizeErrorMessage(error: unknown): string {
  const message =
    typeof error === "string"
      ? error
      : typeof (error as any)?.message === "string"
        ? (error as any).message
        : "Erro ao solicitar redefinição de senha.";

  const normalized = message.toLowerCase();

  if (
    normalized.includes("não está disponível no momento") ||
    normalized.includes("recuperação de senha por e-mail")
  ) {
    return "A recuperação por e-mail ainda não está disponível neste ambiente.";
  }

  return message;
}

export default function ForgotPasswordPage() {
  usePageMeta({
    title: "NexoGestão | Recuperar senha",
    description:
      "Solicite a redefinição de senha para recuperar o acesso à sua conta NexoGestão.",
  });
  const [, navigate] = useLocation();
  const forgotPasswordMutation = trpc.auth.forgotPassword.useMutation();

  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorText = useMemo(() => {
    if (localError) return localError;
    return forgotPasswordMutation.error
      ? normalizeErrorMessage(forgotPasswordMutation.error)
      : null;
  }, [localError, forgotPasswordMutation.error]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setLocalError("Informe seu e-mail.");
      return;
    }

    try {
      await forgotPasswordMutation.mutateAsync({ email: normalizedEmail });
      setDone(true);
    } catch (err) {
      const normalized = normalizeErrorMessage(err);
      setLocalError(normalized);
    }
  };

  return (
    <AuthMarketingShell
      badge="Recuperação"
      title="Recupere sua senha"
      description="Informe seu e-mail para receber o link de redefinição."
      asideTitle="Recupere o acesso sem interromper a operação"
      asideDescription="Enviamos um link para o e-mail da sua conta. Seus dados continuam como estavam."
      asideItems={[
        "Solicitação segura via e-mail da conta.",
        "A senha atual vale até você criar a nova.",
        "Confira também a pasta de spam.",
      ]}
      bottomPanelTitle="Fluxo de recuperação"
      bottomPanelSteps={[
        { label: "01", value: "Solicitar", description: "Informe seu e-mail." },
        {
          label: "02",
          value: "Receber link",
          description: "Verifique sua caixa.",
        },
        { label: "03", value: "Redefinir", description: "Defina nova senha." },
      ]}
      backTo="/login"
      backLabel="Voltar para login"
    >
      {done ? (
        <div className="space-y-4">
          <div role="status" className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-200">
            Solicitação recebida. Verifique seu e-mail e a pasta de spam. Se o link não chegar, tente novamente mais tarde.
          </div>
          <Button
            className="w-full bg-orange-700 text-white hover:bg-orange-800"
            onClick={() => navigate("/login")}
          >
            Voltar para login
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
              <Input
                id="email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={e => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="voce@empresa.com"
                className="pl-9"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Enviaremos as instruções para o e-mail informado, se houver conta
              válida.
            </p>
          </div>

          {errorText ? (
            <div role="alert" className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-200">
              {errorText}
            </div>
          ) : null}

          <Button
            type="submit"
            disabled={forgotPasswordMutation.isPending}
            aria-busy={forgotPasswordMutation.isPending}
            className="w-full gap-2 bg-orange-700 text-white hover:bg-orange-800"
            size="lg"
          >
            {forgotPasswordMutation.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Enviando...
              </>
            ) : (
              "Enviar link"
            )}
          </Button>
        </form>
      )}
    </AuthMarketingShell>
  );
}

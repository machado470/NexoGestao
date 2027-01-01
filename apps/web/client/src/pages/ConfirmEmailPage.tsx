import React from "react";
import { useLocation, useSearch } from "wouter";
import { Loader2, Mail } from "lucide-react";

import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthMarketingShell } from "@/components/AuthMarketingShell";
import { usePageMeta } from "@/hooks/usePageMeta";

export default function ConfirmEmailPage() {
  usePageMeta({
    title: "NexoGestão | Confirmar e-mail",
    description:
      "Confirme seu e-mail para ativar e proteger o acesso à sua conta NexoGestão.",
  });
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const token = (search.get("token") ?? "").trim();
  const [email, setEmail] = React.useState((search.get("email") ?? "").trim().toLowerCase());
  const [resendMessage, setResendMessage] = React.useState<string | null>(null);
  const [localError, setLocalError] = React.useState<string | null>(null);

  const [password, setPassword] = React.useState("");

  const verifyMutation = trpc.auth.verifyEmail.useMutation();
  const resendMutation = trpc.auth.resendEmailVerification.useMutation();

  // Uma tentativa por link: outro link aberto na mesma tela também é confirmado.
  const attempted = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!token || attempted.current === token) return;
    attempted.current = token;
    setPassword("");
    verifyMutation.mutate({ token });
  }, [token, verifyMutation]);

  const confirmWithPassword = (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || verifyMutation.isPending) return;
    verifyMutation.mutate({ token, password });
  };

  // A API pede a senha quando não há sessão aberta desta conta (e devolve o mesmo código para senha incorreta).
  const needsPassword = Boolean(token) && verifyMutation.error?.data?.code === "FORBIDDEN";
  const hasError = verifyMutation.isError || !token;
  const transportFailed = verifyMutation.isError && !["UNAUTHORIZED", "BAD_REQUEST"].includes(verifyMutation.error?.data?.code ?? "");

  const resendVerification = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setLocalError("Informe seu e-mail para reenviar a confirmação.");
      return;
    }

    setLocalError(null);
    setResendMessage(null);
    try {
      await resendMutation.mutateAsync({ email: normalizedEmail });
    } catch (error) {
      setLocalError(error instanceof Error && error.message ? error.message : "Não foi possível reenviar agora. Tente novamente.");
      return;
    }
    setResendMessage(
      "Se o e-mail existir, um novo link de confirmação será enviado."
    );
  };

  return (
    <AuthMarketingShell
      badge="Verificação"
      title="Confirme seu e-mail"
      description="Confirme seu endereço para proteger o acesso da sua conta."
      asideTitle="Falta só confirmar o e-mail"
      asideDescription="A confirmação garante que só você recupera o acesso da conta."
      asideItems={[
        "Abra o link e confirme com a sua conta.",
        "Link expirado? Peça outro nesta tela.",
        "Retorno simples ao login após sucesso.",
      ]}
      bottomPanelTitle="Fluxo de verificação"
      bottomPanelSteps={[
        {
          label: "01",
          value: "Abrir e-mail",
          description: "Use o link recebido.",
        },
        {
          label: "02",
          value: "Confirmar",
          description: "Confirmamos seu endereço.",
        },
        { label: "03", value: "Entrar", description: "Acesso liberado." },
      ]}
      backTo="/login"
      backLabel="Voltar para login"
    >
      {verifyMutation.isPending ? (
        <div role="status" className="flex items-center gap-2 text-sm text-slate-600 dark:text-zinc-300">
          <Loader2 className="size-4 animate-spin" /> Confirmando seu e-mail...
        </div>
      ) : needsPassword ? (
        <form className="space-y-4" onSubmit={confirmWithPassword}>
          <p className="text-sm text-slate-600 dark:text-zinc-300">
            Para sua segurança, informe a senha desta conta.
          </p>
          <div className="space-y-2">
            <Label htmlFor="confirm-email-password">Senha</Label>
            <Input
              id="confirm-email-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
            />
          </div>
          {verifyMutation.variables?.password ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-200">
              {verifyMutation.error?.message}
            </p>
          ) : null}
          <Button type="submit" disabled={!password} className="w-full bg-orange-700 text-white hover:bg-orange-800">
            Confirmar e-mail
          </Button>
          <Button type="button" variant="outline" className="w-full" onClick={() => navigate("/forgot-password")}>
            Não criei esta conta ou esqueci a senha
          </Button>
        </form>
      ) : hasError ? (
        <div className="space-y-4">
          <div role="alert" className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            {transportFailed
              ? "Não recebemos a resposta da confirmação, e ela pode ter sido concluída. Tente entrar; se ainda pedir confirmação, tente de novo ou peça outro link."
              : "O link de confirmação é inválido ou expirou. Solicite um novo e-mail de verificação."}
          </div>

          {transportFailed ? (
            <Button variant="outline" className="w-full" onClick={() => verifyMutation.mutate({ token })}>
              Tentar novamente
            </Button>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="confirm-email-resend">E-mail da conta</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
              <Input
                id="confirm-email-resend"
                type="email"
                value={email}
                onChange={event => {
                  setEmail(event.target.value);
                  setResendMessage(null);
                }}
                className="pl-9"
              />
            </div>
          </div>

          {localError ? (
            <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-200">
              {localError}
            </div>
          ) : null}
          {resendMessage ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-200">
              {resendMessage}
            </div>
          ) : null}

          <Button
            variant="outline"
            className="w-full"
            onClick={resendVerification}
            disabled={resendMutation.isPending}
          >
            {resendMutation.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Reenviando confirmação...
              </>
            ) : (
              "Reenviar e-mail de confirmação"
            )}
          </Button>
          <Button
            className="w-full bg-orange-700 text-white hover:bg-orange-800"
            onClick={() => navigate("/login")}
          >
            Ir para login
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-200">
            E-mail confirmado com sucesso. Você já pode entrar na plataforma.
          </div>
          <Button
            className="w-full bg-orange-700 text-white hover:bg-orange-800"
            onClick={() => navigate("/login")}
          >
            Entrar
          </Button>
        </div>
      )}
    </AuthMarketingShell>
  );
}

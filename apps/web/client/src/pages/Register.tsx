import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Building2, Loader2, Mail, UserRound } from "lucide-react";

import { useAuth } from "@/contexts/AuthContext";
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
        : "Erro ao criar conta";

  const normalized = message.toLowerCase();

  if (normalized.includes("email já cadastrado")) {
    return "Este e-mail já está em uso. Entre na sua conta ou recupere a senha.";
  }

  if (normalized.includes("senha precisa ter ao menos 8")) {
    return "A senha precisa ter ao menos 8 caracteres.";
  }

  return message;
}

export default function Register() {
  usePageMeta({
    title: "NexoGestão | Criar conta",
    description:
      "Crie sua conta no NexoGestão e configure sua empresa para começar com operação estruturada.",
  });
  const { isSubmitting, error, register } = useAuth();
  const [, navigate] = useLocation();

  const [formData, setFormData] = useState({
    orgName: "",
    adminName: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [localError, setLocalError] = useState<string | null>(null);

  const errorText = useMemo(() => {
    if (localError) return localError;
    if (!error) return null;
    return normalizeErrorMessage(error);
  }, [localError, error]);

  // O botão fica abaixo dos campos: com o teclado aberto, o aviso poderia nascer fora da tela.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (errorText) errorRef.current?.scrollIntoView({ block: "nearest" }); }, [errorText]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const orgName = formData.orgName.trim();
    const adminName = formData.adminName.trim();
    const email = formData.email.trim().toLowerCase();

    if (!orgName || !adminName || !email || !formData.password) {
      setLocalError("Preencha todos os campos obrigatórios.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setLocalError("Informe um e-mail válido, como voce@empresa.com.");
      return;
    }

    if (formData.password.length < 8) {
      setLocalError("A senha precisa ter ao menos 8 caracteres.");
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setLocalError("As senhas não coincidem.");
      return;
    }

    try {
      const result = await register({
        orgName,
        adminName,
        email,
        password: formData.password,
      });

      const emailVerificationStatus =
        result?.emailVerificationStatus ??
        result?.data?.emailVerificationStatus ??
        "provider_unavailable";

      const params = new URLSearchParams();
      const redirect = new URLSearchParams(window.location.search).get("redirect");
      if (redirect && /^\/billing\?plan=(STARTER|PRO|BUSINESS)$/.test(redirect)) params.set("redirect",redirect);
      params.set("email", email);
      params.set("registered", "1");
      params.set("verification", String(emailVerificationStatus));

      navigate(`/login?${params.toString()}`);
    } catch (err) {
      setLocalError(normalizeErrorMessage(err));
    }
  };

  return (
    <AuthMarketingShell
      badge="Criar conta"
      title="Crie a conta da sua empresa"
      description="Você será o administrador. Depois, convide sua equipe."
      asideTitle="Comece com uma base operacional organizada desde o primeiro acesso"
      asideDescription="Crie sua empresa, defina o administrador inicial e entre direto no fluxo da plataforma."
      asideItems={[
        "Empresa e administrador criados de uma vez.",
        "Validação de e-mail antes do primeiro login.",
        "Equipe convidada depois, cada pessoa com o seu papel.",
      ]}
      bottomPanelTitle="O que acontece ao criar sua conta"
      bottomPanelSteps={[
        {
          label: "Empresa",
          value: "Seu espaço",
          description: "Base pronta para operar.",
        },
        {
          label: "Admin",
          value: "Acesso principal",
          description: "Usuário inicial criado.",
        },
        {
          label: "E-mail",
          value: "Confirmação",
          description: "Abra o link recebido.",
        },
      ]}
      backTo="/"
      backLabel="Voltar para a página inicial"
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="orgName">Nome da empresa</Label>
          <div className="relative">
            <Building2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
            <Input
              id="orgName"
              autoComplete="organization"
              placeholder="Ex.: Nexo Serviços"
              value={formData.orgName}
              onChange={e =>
                setFormData(s => ({ ...s, orgName: e.target.value }))
              }
              className="pl-9"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="adminName">Seu nome</Label>
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
            <Input
              id="adminName"
              autoComplete="name"
              placeholder="Seu nome completo"
              value={formData.adminName}
              onChange={e =>
                setFormData(s => ({ ...s, adminName: e.target.value }))
              }
              className="pl-9"
            />
          </div>
        </div>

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
              placeholder="voce@empresa.com"
              value={formData.email}
              onChange={e =>
                setFormData(s => ({ ...s, email: e.target.value }))
              }
              autoComplete="email"
              className="pl-9"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="password">Senha</Label>
          <PasswordInput id="password"
              placeholder="No mínimo 8 caracteres"
              value={formData.password}
              onChange={e =>
                setFormData(s => ({ ...s, password: e.target.value }))
              }
              autoComplete="new-password" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirmPassword">Confirmar senha</Label>
          <PasswordInput id="confirmPassword"
              placeholder="Repita sua senha"
              value={formData.confirmPassword}
              onChange={e =>
                setFormData(s => ({ ...s, confirmPassword: e.target.value }))
              }
              autoComplete="new-password" />
          <PasswordChecklist password={formData.password} confirmation={formData.confirmPassword} />
          <p className="text-xs text-slate-500 dark:text-zinc-400">Misturar letras, números e símbolos deixa a senha mais forte.</p>
        </div>

        {errorText ? (
          <div ref={errorRef} role="alert" tabIndex={-1} className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            {errorText}
          </div>
        ) : null}

        <Button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting}
          className="w-full gap-2 bg-orange-700 text-white hover:bg-orange-800"
          size="lg"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Criando conta...
            </>
          ) : (
            "Criar conta"
          )}
        </Button>

        <div className="text-center text-sm">
          Já tem conta?{" "}
          <Link
            href={(() => { const redirect = new URLSearchParams(window.location.search).get("redirect"); return redirect && /^\/billing\?plan=(STARTER|PRO|BUSINESS)$/.test(redirect) ? `/login?${new URLSearchParams({redirect})}` : "/login"; })()}
            className="font-semibold text-slate-700 dark:text-zinc-200 hover:text-slate-900 dark:hover:text-zinc-100"
          >
            Entrar
          </Link>
        </div>
      </form>
    </AuthMarketingShell>
  );
}

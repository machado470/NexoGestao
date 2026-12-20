import { Button } from "@/components/ui/button";

import { Chrome, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type GoogleStatus = {
  configured: boolean;
  message?: string;
};

function readSafeRedirect(): string {
  if (typeof window === "undefined") return "";

  const search = new URLSearchParams(window.location.search);
  const redirectParam = (search.get("redirect") ?? "").trim();

  if (!redirectParam.startsWith("/")) return "";
  if (redirectParam.startsWith("//")) return "";
  if (redirectParam.startsWith("/login")) return "";
  if (redirectParam.startsWith("/register")) return "";
  if (redirectParam.startsWith("/forgot-password")) return "";
  if (redirectParam.startsWith("/reset-password")) return "";

  return redirectParam;
}

/**
 * Botão de login com Google OAuth.
 * Redireciona para /api/auth/google.
 */
export function GoogleOAuthButton() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const loadStatus = async () => {
      try {
        const response = await fetch("/api/auth/google/status", { method: "GET" });
        const payload = await response.json().catch(() => null);
        if (cancelled) return;
        setStatus({
          configured: Boolean(payload?.configured),
          message:
            typeof payload?.message === "string"
              ? payload.message
              : payload?.configured
                ? "Google OAuth configurado."
                : "Google OAuth não configurado neste ambiente.",
        });
      } catch {
        if (cancelled) return;
        setStatus({
          configured: false,
          message: "Não foi possível validar Google OAuth agora.",
        });
      }
    };

    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const safeRedirect = useMemo(() => readSafeRedirect(), []);

  const handleGoogleLogin = () => {
    if (status && !status.configured) return;

    try {
      setLocalError(null);
      setIsRedirecting(true);

      const target = new URL("/api/auth/google", window.location.origin);
      if (safeRedirect) {
        target.searchParams.set("redirect", safeRedirect);
      }

      window.location.assign(target.toString());
    } catch {
      setIsRedirecting(false);
      setLocalError("Não foi possível iniciar o login com Google.");
    }
  };

  // Sem provedor configurado não há botão: um controle que nunca funciona só confunde quem entra.
  if (!status?.configured) return null;

  return (
    <div className="space-y-5">
    <div className="space-y-2">
      <Button
        onClick={handleGoogleLogin}
        disabled={isRedirecting}
        variant="outline"
        className="w-full gap-2 border-gray-300 hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-900"
        type="button"
      >
        {isRedirecting ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <Chrome className="h-5 w-5" />
        )}
        {isRedirecting
          ? "Redirecionando para Google..."
          : "Entrar com Google"}
      </Button>

      {localError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{localError}</p>
      ) : null}
    </div>
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-slate-200 dark:border-zinc-700" />
        </div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-white px-2 text-slate-600 dark:bg-zinc-900 dark:text-zinc-400">ou continue com e-mail</span>
        </div>
      </div>
    </div>
  );
}

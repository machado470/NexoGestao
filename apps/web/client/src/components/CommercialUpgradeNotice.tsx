/**
 * Lote L (I-3) — experiência de contratação quando um módulo não está no plano da empresa.
 *
 * Aparece só com a restrição ligada para a organização (estágio `enforce`, política modular e o interruptor
 * `COMMERCIAL_NAVIGATION_HIDES_ITEMS`), na URL direta de uma tela de módulo (`CommercialRouteGate`) ou no
 * estado de erro de uma tela que recebeu a recusa comercial da API. Hoje (estágio `off`, interruptor
 * desligado) nunca é exibido.
 *
 * Só quem acessa a assinatura (`settings:manage`, a mesma permissão da rota `/billing`) recebe o botão de contratação; os demais papéis
 * recebem a orientação de falar com o administrador (o RBAC continua decidindo quem contrata).
 */
import { Sparkles } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { canAny } from "@/lib/rbac";
import { COMMERCIAL_UPGRADE_ROUTE } from "@/lib/commercial-route-access";

/** Destino da contratação, com o módulo para a página de planos destacar. */
export function commercialUpgradeHref(moduleId: string | null | undefined): string {
  const id = typeof moduleId === "string" && /^[a-z][a-z0-9_]{1,63}$/.test(moduleId) ? moduleId : null;
  return id ? `${COMMERCIAL_UPGRADE_ROUTE}?modulo=${id}` : COMMERCIAL_UPGRADE_ROUTE;
}

export function CommercialUpgradeNotice({
  moduleId,
  moduleName,
  variant = "page",
}: {
  moduleId: string | null;
  moduleName: string | null;
  variant?: "page" | "section";
}) {
  const [, navigate] = useLocation();
  const { role } = useAuth();
  const canManage = Boolean(role) && canAny(role!, ["settings:manage"]);
  const name = moduleName?.trim() || "Este módulo";
  return (
    <section
      aria-labelledby="commercial-upgrade-title"
      data-testid="commercial-upgrade-notice"
      data-module={moduleId ?? ""}
      className={
        variant === "page"
          ? "mx-auto flex max-w-xl flex-col items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-6"
          : "flex flex-col items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4"
      }
    >
      <div aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-[var(--accent-soft,transparent)]">
        <Sparkles className="size-4 text-[var(--accent-text)]" />
      </div>
      <h2 id="commercial-upgrade-title" className="text-base font-semibold text-[var(--text-primary)]">
        {name} não está incluído no plano da sua empresa
      </h2>
      <p className="text-sm leading-5 text-[var(--text-secondary)]">
        {canManage
          ? "Contrate o módulo para liberar esta área. Seus dados continuam guardados e voltam a aparecer assim que o módulo estiver ativo."
          : "Fale com o administrador da sua empresa para contratar o módulo. Seus dados continuam guardados."}
      </p>
      <div className="flex flex-wrap gap-2">
        {canManage ? (
          <Button type="button" className="min-h-11" onClick={() => navigate(commercialUpgradeHref(moduleId))}>
            Ver planos e contratar
          </Button>
        ) : null}
        {variant === "page" ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate("/executive-dashboard")}>
            Voltar ao painel
          </Button>
        ) : null}
      </div>
    </section>
  );
}

import { useAuth } from "@/contexts/AuthContext";
import { AppPageShell } from "@/components/app-system";
import { LumaAssistant } from "@/components/luma/LumaAssistant";

/**
 * Luma — segundo destino da barra V9. Monta o MESMO card do Dashboard V5, com os mesmos interruptores,
 * permissões, fontes e limites (§15): esta página não acrescenta capacidade nem muda o funcionamento da
 * Luma. Com o chat desligado, o card continua dizendo que está em preparação.
 */
export default function LumaPage() {
  const { role } = useAuth();
  return (
    <AppPageShell className="operational-mobile-page mobile-module-page nexo-dash min-w-0">
      <h1 className="sr-only">Luma</h1>
      <div className="mx-auto w-full min-w-0 max-w-3xl">{role ? <LumaAssistant role={role} /> : null}</div>
    </AppPageShell>
  );
}

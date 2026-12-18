import { useAuth } from "@/contexts/AuthContext";
import { AppPageShell } from "@/components/app-system";
import { LumaAssistant } from "@/components/luma/LumaAssistant";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";

/** Página dedicada da Luma: mesmo motor e contrato do Dashboard, apresentação de chat em tela cheia. */
export default function LumaPage() {
  const { role, user } = useAuth();
  const premium = isPremiumSkinEnabled();
  return (
    <AppPageShell className={premium ? "luma-page min-h-0 flex-1" : "operational-mobile-page mobile-module-page nexo-dash min-w-0"} data-luma-page={premium ? "workspace" : undefined}>
      {role ? premium ? <LumaAssistant role={role} workspace={{ name: user?.name }} /> : <LumaAssistant role={role} /> : null}
    </AppPageShell>
  );
}

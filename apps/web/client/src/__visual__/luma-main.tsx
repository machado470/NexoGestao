/**
 * Captura visual da Luma L1-B (branch temporária, fora da PR). Monta os componentes REAIS
 * (LumaAssistant → AssistantEntryPanel + LumaChatView) com o cliente tRPC real do app, dentro da
 * mesma moldura do Dashboard V5 (AppPageShell data-dashboard="original", .nexo-dash, grade lg:2
 * colunas). O BFF de demonstração usa a rota real da Luma com modelo e dados simulados.
 */
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import "../index.css";
import "../theme/premium/premium-skin.css";
import "../theme/premium/premium-shell.css";
import "../theme/premium/premium-overlays.css";
import "../theme/premium/premium-responsive.css";
import { getQueryClient, getTrpcClient, TRPCProvider } from "@/lib/trpc";
import { AppPageShell } from "@/components/app-system";
import { LumaAssistant } from "@/components/luma/LumaAssistant";
import type { Role } from "@/lib/rbac";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const role = (params.get("role") ?? "ADMIN") as Role;
document.documentElement.dataset.skin = "premium";
document.documentElement.classList.toggle("dark", theme === "dark");

const queryClient = getQueryClient();

createRoot(document.getElementById("root")!).render(
  <TRPCProvider client={getTrpcClient()} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <div className={`nexo-app-shell nexo-app app-root ${theme === "dark" ? "dark" : ""} min-h-screen text-[var(--text-primary)]`} data-theme={theme} data-skin="premium">
        <div className="mx-auto w-full max-w-[1240px] px-3 py-4 sm:px-6">
          <AppPageShell className="gap-3 sm:gap-4" data-dashboard="original">
            <div className="nexo-dash flex min-w-0 flex-col gap-3 md:gap-4">
              <div className="grid min-w-0 items-start gap-3 md:gap-4 lg:grid-cols-2">
                <div id="luma-shot" className="min-w-0 lg:order-4">
                  <LumaAssistant role={role} />
                </div>
              </div>
            </div>
          </AppPageShell>
        </div>
      </div>
    </QueryClientProvider>
  </TRPCProvider>,
);

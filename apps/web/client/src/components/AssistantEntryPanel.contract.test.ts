import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";

const panel = readFileSync(new URL("./AssistantEntryPanel.tsx", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../pages/ExecutiveDashboard.tsx", import.meta.url), "utf8");
const whatsapp = readFileSync(new URL("../pages/WhatsAppPage.tsx", import.meta.url), "utf8");

describe("Assistant entry presentation boundary", () => {
  it("mounts only on the authenticated Premium dashboard", () => {
    expect(dashboard).toContain("premiumSkin && isAuthenticated && role ? (actions => <AssistantEntryPanel role={role} actions={actions} />) : undefined");
    expect(dashboard).toContain("<MobileHome");
  });
  it("uses existing route authorization and commercial gates", () => {
    expect(panel).toContain('canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow"');
    expect(panel).toContain("consultationTopics.filter(topic => canOpen(topic.route))");
    expect(canVisitMobileRoute("STAFF", "/finances")).toBe(false);
    expect(canVisitMobileRoute("ADMIN", "/finances")).toBe(true);
    expect(canVisitMobileRoute("CONTRACTOR", "/inventory")).toBe(false);
    expect(canVisitMobileRoute(null, "/whatsapp")).toBe(false);
  });
  it("does not imply AI availability or transmit data", () => {
    expect(panel).toContain("Chat em preparação");
    expect(panel).toContain("Comandos em preparação");
    expect(panel).toContain("não envia mensagens, não executa ações e não consulta um provedor de IA");
    expect(panel).not.toMatch(/trpc\.|\.useQuery\(|\.useMutation\(|fetch\(|<input|<textarea|localStorage|sessionStorage/);
  });
  it("points to the existing assisted workspace without replacing execution controls", () => {
    expect(panel).toContain('<Link href="/whatsapp">');
    expect(whatsapp).toContain("Comandos livres do Nexo Agente ainda não disponíveis.");
    for (const marker of ["requestExecutionMutation", "approveExecutionMutation", "executeExecutionMutation", "cancelExecutionMutation", "pendingApprovalsQuery", "executionHistoryQuery", "channelAvailability.canSend"]) expect(whatsapp).toContain(marker);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";

const panel = readFileSync(new URL("./AssistantEntryPanel.tsx", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../pages/ExecutiveDashboard.tsx", import.meta.url), "utf8");
const whatsapp = readFileSync(new URL("../pages/WhatsAppPage.tsx", import.meta.url), "utf8");
const assistant = readFileSync(new URL("./luma/LumaAssistant.tsx", import.meta.url), "utf8");
const chatView = readFileSync(new URL("./luma/LumaChatView.tsx", import.meta.url), "utf8");
const chatState = readFileSync(new URL("./luma/luma-chat-state.ts", import.meta.url), "utf8");

describe("Assistant entry presentation boundary", () => {
  it("mounts only on the authenticated Premium dashboard", () => {
    expect(dashboard).toContain("premiumSkin && isAuthenticated && role ? (actions => <LumaAssistant role={role} actions={actions} />) : undefined");
    expect(assistant).toContain("<AssistantEntryPanel role={role} actions={actions} chat={chat} />");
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
  it("L1-B: the chat appears only when the BFF says it is enabled; the card itself stays presentational", () => {
    expect(assistant).toContain("trpc.luma.status.useQuery(");
    expect(assistant).toContain("const chat = status.data?.enabled ? <LumaChat role={role} /> : undefined;");
    expect(panel).toContain("{chat ?? (");
    // The only BFF calls of the Luma screen: status, the read-only question and (L1-D1) clearing the
    // conversation context on the server.
    expect(assistant.match(/trpc\.[a-zA-Z.]+/g)?.sort()).toEqual(["trpc.luma.ask.useMutation", "trpc.luma.clear.useMutation", "trpc.luma.status.useQuery"]);
    // Nothing is persisted in the browser, and the view has no data access of its own.
    for (const file of [assistant, chatView, chatState]) expect(file).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
    expect(chatView).not.toMatch(/trpc\.|fetch\(/);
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

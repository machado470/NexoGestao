import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 12 — administração, segurança e integrações", () => {
  it("gives every role its own operational summary in the profile, without the team's administrative notes", () => {
    const controller = read("../api/src/people/people.controller.ts");
    expect(controller).toMatch(/@Get\('me\/operational-summary'\)\s*@Roles\('ADMIN', 'MANAGER', 'STAFF', 'VIEWER'\)/);
    expect(controller).toContain("person.personId === personId");
    expect(read("client/src/pages/ProfilePage.tsx")).toContain("trpc.people.myOperationalSummary.useQuery");
  });

  it("lets the person end every session and change the password, both ending the sessions", () => {
    const service = read("../api/src/auth/auth.service.ts");
    expect(service).toContain("async revokeAllSessions(");
    // CFG-01: as duas operações incrementam a versão e encerram as sessões na mesma transação.
    for (const [method, reason] of [["async revokeAllSessions(", "ALL_SESSIONS"], ["async changePassword(", "PASSWORD_CHANGED"]]) {
      const body = service.slice(service.indexOf(method), service.indexOf("return {", service.indexOf(`'${reason}'`)));
      expect(body).toContain("sessionVersion: { increment: 1 }");
      expect(body).toContain(`markSessionsRevoked(tx, `);
    }
    expect(service).toContain("CURRENT_PASSWORD_INVALID");
    const bff = read("server/routers/auth.ts");
    expect(bff).toContain('"/auth/sessions/revoke-all"');
    expect(bff).toContain('"/auth/change-password"');
    // Lote 12.1: o terceiro é encerrar a sessão deste aparelho pela lista de sessões.
    expect(bff.match(/clearSessionCookies\(ctx as any\)/g)?.length).toBe(3);
    const ui = read("client/src/components/profile/AccountSecurity.tsx");
    expect(ui).toContain('autoComplete="current-password"');
    expect(ui).toContain("Encerrar sessões em todos os aparelhos");
    // Lista limitada a 20: a tela avisa que há outras.
    expect(ui).toContain("sessions.data.hasMore ?? sessions.data.sessions.length >= 20");
  });

  it("keeps the menu when a role opens an area it does not have", () => {
    const app = read("client/src/App.tsx");
    expect(app).toContain("data-access-restricted");
    expect(app).toContain("Seu papel não inclui esta área. Se precisar dela, peça a um administrador da empresa.");
  });

  it("shows the real state of each integration with where to fix it", () => {
    const api = read("../api/src/organization-settings/organization-settings.service.ts");
    expect(api).toContain("async integrationStatus(orgId: string");
    expect(api).toContain("target: '/whatsapp/webhooks'");
    expect(api).not.toContain("process.env.RESEND_API_KEY ?");
    expect(read("client/src/components/ConnectionsMap.tsx")).toContain("INTEGRATION_STATE_LABEL[item.state]");
  });

  it("creates the default subscription once under concurrent first access", () => {
    expect(read("../api/src/common/commercial/commercial-policy.service.ts")).toContain("(error as { code?: string })?.code === 'P2002'");
  });
});

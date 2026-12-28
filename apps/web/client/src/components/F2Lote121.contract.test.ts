import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 12.1 — segurança, sessões, desempenho e retenção", () => {
  it("keeps charge deletion for administrators only, with physical deletion still disabled", () => {
    const controller = read("../api/src/finance/finance.controller.ts");
    expect(controller).toMatch(/@Delete\('charges\/:id'\)\s*\/\/[^\n]*\n\s*@Roles\('ADMIN'\)/);
    expect(controller).toContain("Exclusão física de cobrança foi desativada");
  });

  it("tracks one session per device, validates it in one query and ends it on logout", () => {
    const session = read("../api/src/auth/persisted-session.ts");
    expect(session).toContain('LEFT JOIN "UserSession" s ON s.id = ${sid}');
    expect(session).toContain("interval '5 minutes'");
    expect(read("../api/src/auth/auth.service.ts")).toContain('INSERT INTO "UserSession"');
    expect(read("server/routers.ts")).toContain('nexoFetch(ctx, "/auth/logout", { method: "POST", body: "{}" })');
    expect(read("client/src/components/profile/AccountSecurity.tsx")).toContain("data-account-sessions");
    expect(read("../../prisma/migrations/20270106090000_user_sessions/migration.sql")).toContain('CREATE TABLE "UserSession"');
  });

  it("removes redundant reads instead of caching the session", () => {
    expect(read("../api/src/auth/guards/active-user.guard.ts")).toContain("if (user.activeVerified === true) return true");
    const me = read("../api/src/me/me.controller.ts");
    expect(me).toContain('LEFT JOIN "Organization" o ON o.id = ${orgId}');
    expect(me).not.toMatch(/pa(ss)word/);
  });

  it("offers a read-only retention report to administrators", () => {
    const service = read("../api/src/organization-settings/retention-report.service.ts");
    expect(service.replace("this.running.delete(orgId)", "")).not.toMatch(/deleteMany|\.delete\(|updateMany|\$executeRaw|DELETE FROM|UPDATE "|INSERT INTO/);
    expect(service).toContain("set_config('transaction_read_only', 'on', true)");
    expect(service).toContain("readOnly: true as const");
    // TL-09: a Central também só lê, e nenhuma rota HTTP alcança a manutenção.
    const storage = read("../api/src/organization-settings/storage.service.ts");
    expect(storage).not.toMatch(/deleteMany|\.delete\(|updateMany|\$executeRaw|DELETE FROM|UPDATE "|INSERT INTO/);
    expect(storage).toContain("set_config('transaction_read_only', 'on', true)");
    for (const file of ["retention-report.controller.ts", "storage.controller.ts", "storage.service.ts"]) expect(read(`../api/src/organization-settings/${file}`)).not.toMatch(/maintenance\/(retention'|timeline-archive|maintenance\.cli)/);
    expect(read("../api/src/organization-settings/storage.controller.ts")).not.toMatch(/@(Post|Put|Patch|Delete)\(/);
    expect(read("client/src/App.tsx")).toContain('<Route path="/settings/retention" component={RetentionReportRoute} />');
  });
});

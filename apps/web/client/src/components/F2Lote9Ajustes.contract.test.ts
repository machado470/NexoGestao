import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can } from "../lib/rbac";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 9 — ajustes aprovados em 23/12", () => {
  it("lets managers read the team without administering it", () => {
    expect(can("MANAGER", "people:read")).toBe(true);
    expect(can("MANAGER", "people:manage")).toBe(false);
    expect(can("ADMIN", "people:read")).toBe(true);
    expect(can("STAFF", "people:read")).toBe(false);
    expect(can("VIEWER", "people:read")).toBe(false);
    expect(read("client/src/App.tsx")).toContain('permissions: ["people:read"]');
    const page = read("client/src/pages/PeoplePage.tsx");
    expect(page).toContain('canManage ? <Button onClick={() => setCreateOpen(true)}>Nova pessoa</Button> : undefined');
    expect(page).toContain('transfer={role === "ADMIN"');
    const workspace = read("client/src/components/people/PersonWorkspace.tsx");
    expect(workspace).toContain("enabled: canManage });");
    const api = read("../api/src/people/people.controller.ts");
    expect(api).toContain("@Roles('ADMIN', 'MANAGER')");
    expect(api).toContain("presentSummaryForManager(summary)");
    expect(read("../api/src/people/people-operational-summary.service.ts")).toContain("workloadNotes: null");
  });

  it("reopens an assigned O.S. that loses its responsible, never one in progress", () => {
    expect(read("../api/src/service-orders/service-orders.service.ts")).toContain("if (!resultingAssignee && resultingStatus === 'ASSIGNED') data.status = 'OPEN'");
    expect(read("../api/src/people/responsibility-transfer.service.ts")).toContain("const reopen = !target && order.status === 'ASSIGNED'");
    expect(read("../api/src/people/people.service.ts")).toContain("PERSON_HAS_PENDING_RESPONSIBILITIES");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("ExecutiveDashboard WhatsApp integration", () => {
  it("keeps WhatsApp navigation through its metric and queue without loading approvals", () => {
    const source = readFileSync(
      "client/src/pages/ExecutiveDashboard.tsx",
      "utf8"
    );

    expect(source).toContain('path: "/whatsapp"');
    expect(source).toContain('label: "Falhas de comunicação"');
    expect(source).not.toContain("Aprovações WhatsApp");
    expect(source).not.toContain("listPendingApprovals.useQuery");
  });
});

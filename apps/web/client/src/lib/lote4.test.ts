import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { passwordChecks } from "@/components/PasswordInput";
import { moduleScreens } from "@/components/billing/ModuleShelf";
import { ACCESS_AREAS, ACCESS_ROLES, roleAccess } from "./access-matrix";
import { auditChanges, auditRecordRoute, auditValue, groupAuditByDay } from "./audit-evidence";
import { cockpitAttention } from "./cockpit-attention";
import { shiftDay } from "./local-date-time";
import { can } from "./rbac";
import { bestDay, comparableSales } from "./sales-comparison";
import { SETTINGS_GROUPS, filterSettings, timezoneSuggestions } from "./settings-directory";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Governança: papéis e acessos", () => {
  it("repete exatamente o que o RBAC concede, sem permissão própria", () => {
    for (const { role } of ACCESS_ROLES) {
      const access = roleAccess(role);
      ACCESS_AREAS.forEach(({ abilities }, index) => {
        expect(access[index].allowed).toEqual(abilities.filter(item => can(role, item.permission)).map(item => item.label));
        expect(access[index].allowed.length + access[index].denied.length).toBe(abilities.length);
      });
    }
    expect(roleAccess("CONTRACTOR").every(item => !item.allowed.length)).toBe(true);
  });
  it("cobre todas as permissões que existem", () => {
    const declared = [...read("./rbac.ts").split("const rolePermissions")[0].matchAll(/\| '([a-z-]+:[a-z]+)'/g)].map(match => match[1]);
    expect(declared.length).toBeGreaterThan(20);
    const shown = new Set<string>(ACCESS_AREAS.flatMap(area => area.abilities.map(item => item.permission)));
    expect(declared.filter(permission => !shown.has(permission))).toEqual([]);
  });
  it("é somente leitura", () => {
    expect(read("../components/governance/AccessGuide.tsx")).not.toContain("useMutation");
  });
});

describe("Auditoria: evidência", () => {
  it("compara antes e depois em todos os formatos gravados", () => {
    expect(auditChanges({ before: { status: "OPEN", title: "A" }, after: { status: "DONE", title: "A" } })).toEqual([{ field: "status", before: "OPEN", after: "DONE" }]);
    expect(auditChanges({ timezoneBefore: "UTC", timezoneAfter: "America/Sao_Paulo" })).toEqual([{ field: "timezone", before: "UTC", after: "America/Sao_Paulo" }]);
    expect(auditChanges({ previousStatus: "PENDING", status: "PAID" })).toEqual([{ field: "status", before: "PENDING", after: "PAID" }]);
    expect(auditChanges({ from: "STAFF", to: "ADMIN" })).toEqual([{ field: "valor", before: "STAFF", after: "ADMIN" }]);
  });
  it("não reconstrói o que falta nem mostra segredo", () => {
    expect(auditChanges({ after: { name: "Novo" } })).toEqual([{ field: "name", after: "Novo" }]);
    expect(auditValue(undefined)).toBe("Não registrado");
    expect(auditChanges({ before: { passwordHash: "x", apiKey: "a" }, after: { passwordHash: "y", apiKey: "b" } })).toEqual([]);
    expect(auditChanges({ before: { nested: { a: 1 } }, after: { nested: { a: 2 } } })).toEqual([]);
    expect(auditChanges(null)).toEqual([]);
  });
  it("só abre tipos conhecidos e protege o identificador", () => {
    expect(auditRecordRoute("SERVICE_ORDER", "os&x=1")).toBe("/service-orders?id=os%26x%3D1");
    expect(auditRecordRoute("Customer", "c1")).toBe("/customers?customerId=c1");
    expect(auditRecordRoute("constructor", "x")).toBeNull();
    expect(auditRecordRoute("WebhookEndpoint", "x")).toBeNull();
  });
  it("agrupa por dia sem mudar a ordem da API", () => {
    expect(groupAuditByDay([1, 2, 11], value => (value < 10 ? "hoje" : "ontem"))).toEqual([{ day: "hoje", events: [1, 2] }, { day: "ontem", events: [11] }]);
  });
  it("calcula períodos na virada do ano", () => {
    expect(shiftDay("2026-01-03", -6)).toBe("2025-12-28");
    expect(shiftDay("ontem", -1)).toBe("");
  });
});

describe("Indicadores: comparação", () => {
  const day = (n: number, registeredCents: number | null) => ({ date: `2026-12-${String(n).padStart(2, "0")}`, registeredCents, shippedCents: registeredCents, registeredOrders: 1, shippedOrders: 1 });
  it("no mês em andamento compara os mesmos dias", () => {
    const result = comparableSales([day(1, 300), day(2, 300), day(3, null)], [day(1, 100), day(2, 200), day(3, 5000)], "registeredCents");
    expect(result).toEqual({ running: true, days: 2, shortened: false, now: 600, before: 300, changePct: 100 });
  });
  it("mês anterior mais curto limita os dois lados: 30 de março usa 28 dias", () => {
    const march = Array.from({ length: 31 }, (_, index) => day(index + 1, index < 30 ? 100 : null));
    const february = Array.from({ length: 28 }, (_, index) => day(index + 1, 100));
    expect(comparableSales(march, february, "registeredCents")).toEqual({ running: true, days: 28, shortened: true, now: 2800, before: 2800, changePct: 0 });
  });
  it("sem base anterior não inventa percentual", () => {
    expect(comparableSales([day(1, 300)], [day(1, 0)], "registeredCents").changePct).toBeNull();
    expect(bestDay([day(1, 0), day(2, null)])).toBeNull();
    expect(bestDay([day(1, 5), day(2, 9), day(3, 9)])?.date).toBe("2026-12-02");
  });
});

describe("Cockpit: falhas registradas", () => {
  it("lista só contagens positivas e não trata ausência como zero nem como falha", () => {
    expect(cockpitAttention({ failedMessages: null, failedDeliveries: 0, subscriptionStatus: "ACTIVE" }, null)).toEqual([]);
    expect(cockpitAttention({ failedMessages: 2, failedDeliveries: 1, subscriptionStatus: "PAST_DUE" }, { failed: 1, stalled: 0, delayed: 3 }).map(item => item.key))
      .toEqual(["outbox-failed", "outbox-delayed", "webhooks", "whatsapp", "billing"]);
  });
});

describe("Configurações: índice", () => {
  it("acha pelo assunto, sem acento, e leva a destinos que existem", () => {
    expect(filterSettings(SETTINGS_GROUPS, "fuso").flatMap(group => group.entries.map(entry => entry.key))).toEqual(["company"]);
    expect(filterSettings(SETTINGS_GROUPS, "integracao whatsapp").flatMap(group => group.entries.map(entry => entry.key))).toEqual(["connections"]);
    expect(filterSettings(SETTINGS_GROUPS, "nada disso")).toEqual([]);
    const app = read("../App.tsx");
    for (const entry of SETTINGS_GROUPS.flatMap(group => group.entries)) {
      if (entry.href) expect(app).toContain(`<Route path="${entry.href.split("?")[0]}"`);
      else expect(["settings-company", "settings-appearance", "nexo-connections"]).toContain(entry.anchor);
    }
  });
  it("sugere fusos sem repetir", () => {
    const zones = timezoneSuggestions();
    expect(zones[0]).toBe("America/Sao_Paulo");
    expect(new Set(zones).size).toBe(zones.length);
  });
});

describe("Planos e entrada", () => {
  it("mostra do módulo só as telas que existem", () => {
    expect(moduleScreens(["/inventory", "/commerce", "/purchases", "/inventory"])).toEqual(["Estoque", "Compras"]);
  });
  it("a lista da senha repete as regras do cadastro", () => {
    expect(passwordChecks("", "").map(item => item.ok)).toEqual([false, false]);
    expect(passwordChecks("12345678", "12345678").map(item => item.ok)).toEqual([true, true]);
    for (const page of ["Login", "Register", "ResetPasswordPage", "AcceptInvitePage"]) expect(read(`../pages/${page}.tsx`)).toContain("<PasswordInput ");
  });
  it("o onboarding não preenche um cliente fictício em registro real", () => {
    const page = read("../pages/Onboarding.tsx");
    expect(page).not.toContain("Cliente Demo");
    expect(page).not.toContain("11999990000");
    expect(page).toContain("Cada etapa cria um registro de verdade na sua empresa.");
  });
});

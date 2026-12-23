import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can, type Permission, type Role } from "./rbac";

/**
 * F2 · Lote 12 — permissões da tela × papéis da API. Cada permissão da interface aponta para a rota da API que ela
 * libera; os papéis precisam ser os mesmos, para a tela não mostrar ação que a API recusa (nem esconder o que ela
 * permite sem motivo). Diferenças conhecidas ficam listadas com o motivo até serem decididas.
 */
const ROLES: Role[] = ["ADMIN", "MANAGER", "STAFF", "VIEWER"];
const inventory = readFileSync("../api/src/auth/__snapshots__/permissions-inventory.spec.ts.snap", "utf8");
const apiRoles = (route: string): string => {
  const line = inventory.split("\n").find(l => l.includes(`"${route} | `));
  if (!line) throw new Error(`Rota ausente no inventário da API: ${route}`);
  const roles = line.split(" | ")[1].trim();
  // "-" = qualquer sessão autenticada.
  return roles === "-" ? ROLES.join(",") : roles.split(",").filter(r => (ROLES as string[]).includes(r)).join(",");
};

const PAIRS: Array<[Permission, string]> = [
  ["customers:read", "GET /customers"], ["customers:create", "POST /customers"], ["customers:update", "PATCH /customers/:id"],
  ["appointments:read", "GET /appointments"], ["appointments:create", "POST /appointments"], ["appointments:update", "PATCH /appointments/:id"],
  ["orders:read", "GET /service-orders"], ["orders:create", "POST /service-orders"], ["orders:update", "PATCH /service-orders/:id"],
  ["finance:read", "GET /finance/charges"], ["finance:update", "PATCH /finance/charges/:id"], ["finance:delete", "DELETE /finance/charges/:id"],
  ["finance:update", "POST /finance/charges/:id/cancel"],
  ["people:read", "GET /people/operational-summary"], ["people:manage", "GET /people"], ["people:manage", "PATCH /people/:id"],
  ["governance:read", "GET /governance/summary"], ["reports:read", "GET /timeline"], ["reports:export", "GET /customers/export"],
  ["settings:manage", "PATCH /organization-settings"], ["settings:manage", "GET /audit/events"], ["settings:manage", "POST /auth/invite"],
  ["settings:manage", "GET /auth/organization/members"], ["catalog:read", "GET /service-catalog"], ["catalog:manage", "POST /service-catalog"],
  ["inventory:manage", "GET /commerce/products"], ["pos:operate", "POST /commerce/pos/session"], ["pos:supervise", "GET /commerce/pos/sessions"],
  ["fiscal:manage", "GET /commerce/fiscal-drafts"], ["financial-health:read", "GET /commerce/health"],
];

/** Diferenças conhecidas: a tela é mais restrita que a API. Ficam como proposta até decisão. */
const KNOWN: Record<string, string> = {
  // F2 · Lote 12.1: a exclusão de cobrança foi alinhada ao administrador; nenhuma diferença conhecida restante.
};

describe("F2 · Lote 12 — permissões da interface e da API", () => {
  it.each(PAIRS)("%s ↔ %s têm os mesmos papéis", (permission, route) => {
    const web = ROLES.filter(role => can(role, permission)).join(",");
    expect(web).toBe(apiRoles(route));
  });

  it("documents the known differences (none today), which only ever make the interface stricter", () => {
    expect(Object.keys(KNOWN)).toEqual([]);
    for (const key of Object.keys(KNOWN)) {
      const [permission, method, path] = key.split(" ");
      const web = ROLES.filter(role => can(role, permission as Permission));
      const api = apiRoles(`${method} ${path}`).split(",");
      expect(web.every(role => api.includes(role))).toBe(true);
      expect(api.length).toBeGreaterThan(web.length);
    }
  });

  it("covers every self-service account route for any signed-in role", () => {
    for (const route of ["POST /auth/sessions/revoke-all", "POST /auth/change-password", "GET /people/me/operational-summary", "GET /me"]) {
      expect(apiRoles(route)).toBe(ROLES.join(","));
    }
  });
});

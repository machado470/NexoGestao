import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";

/**
 * §37 — regressões de permissões e de contratos entre BFF e API.
 * AUD-39: toda rota da API chamada pelo BFF existe no inventário revisado da API (402 rotas, papéis e guardas).
 * Regra da §34 (FINANCE_READER_ROLES = ADMIN/MANAGER): todo procedimento financeiro do BFF recusa os demais papéis
 * antes de chamar a API.
 */
const serverDir = resolve(__dirname);
const inventory = readFileSync(resolve(__dirname, "../../api/src/auth/__snapshots__/permissions-inventory.spec.ts.snap"), "utf8");
const apiRoutes = [...inventory.matchAll(/"(GET|POST|PUT|PATCH|DELETE) (\/[^ ]*) \| ([^|]*) \|/g)].map(([, method, path]) => ({
  method,
  path,
  pattern: new RegExp(`^${path.replace(/:[A-Za-z]+/g, "[^/]+")}$`),
}));

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });

/** Reads the string literal starting at `i` (quote at `i`), interpolations `${…}` (nested) replaced by "X". */
function readLiteral(src: string, i: number): string {
  const quote = src[i];
  let out = "";
  for (let j = i + 1; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === "\\") { out += src[j + 1]; j += 1; continue; }
    if (ch === quote) return out;
    if (quote === "`" && ch === "$" && src[j + 1] === "{") {
      let depth = 1;
      j += 2;
      while (j < src.length && depth > 0) {
        if (src[j] === "`" || src[j] === '"' || src[j] === "'") { const inner = src[j]; j += 1; while (j < src.length && src[j] !== inner) j += src[j] === "\\" ? 2 : 1; }
        else if (src[j] === "{") depth += 1;
        else if (src[j] === "}") depth -= 1;
        j += 1;
      }
      j -= 1;
      out += "X";
      continue;
    }
    out += ch;
  }
  return out;
}

/** Literal API paths the BFF calls: authedGet/Post/Patch/Put/Delete(ctx, "…") and nexoFetch(ctx[.req], `…`, { method }). */
function bffCalls() {
  const calls: Array<{ file: string; method: string; path: string }> = [];
  // "/expenses/summaryX" (a query string appended by interpolation) → "/expenses/summary"; "/x/X/y" keeps the parameter.
  const clean = (raw: string) => raw.split("?")[0].replace(/(?<=[^/])X$/, "").replace(/\/$/, "") || "/";
  for (const file of sources(serverDir)) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(authed(Get|Post|Patch|Put|Delete)(?:Page)?|nexoFetch)(?:<[^>]*>)?\(\s*ctx(?:\.req)?(?:\s+as\s+\w+)?\s*,\s*(?=[`"'])/g)) {
      const at = m.index! + m[0].length;
      const raw = readLiteral(src, at);
      if (!raw.startsWith("/")) continue;
      const tail = src.slice(at, at + raw.length + 200);
      const method = m[2] ? m[2].toUpperCase() : (/method:\s*"(\w+)"/.exec(tail.slice(0, tail.indexOf(")") + 1 || undefined))?.[1] ?? "GET").toUpperCase();
      calls.push({ file, method, path: clean(raw) });
    }
  }
  return calls;
}

describe("BFF ↔ API permissions (§37)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("AUD-39: every API route called by the BFF exists in the reviewed API inventory", () => {
    const calls = bffCalls();
    expect(calls.length).toBeGreaterThan(100);
    // Helpers like `/commerce/${path}` forward a whole sub-path: the prefix must exist for that method.
    const known = (c: { method: string; path: string }) => apiRoutes.some((r) => r.method === c.method &&
      (r.pattern.test(c.path) || (/\/X$/.test(c.path) && r.path.startsWith(c.path.slice(0, -1)))));
    const unknown = calls.filter((c) => !known(c));
    expect(unknown.map((c) => `${c.method} ${c.path} (${c.file.split("server/")[1]})`)).toEqual([]);
  });

  it("every BFF call to a financial API route goes to a route the API reserves to ADMIN/MANAGER", () => {
    const financial = bffCalls().filter((c) => /^\/(finance|expenses|launches|payments)(\/|$)/.test(c.path));
    expect(financial.length).toBeGreaterThan(20);
    for (const c of financial) {
      const route = apiRoutes.find((r) => r.method === c.method && r.pattern.test(c.path));
      const roles = inventory.split("\n").find((l) => l.includes(`"${c.method} ${route?.path} |`))?.split("|")[1].trim().split(",") ?? [];
      expect(roles.every((role) => ["ADMIN", "MANAGER"].includes(role)), `${c.method} ${c.path}`).toBe(true);
    }
  });

  const financialProcedures = Object.keys((appRouter as any)._def.procedures).filter((path) => /^(finance|expenses|launches|ledger)\./.test(path));

  it.each(["STAFF", "VIEWER", "CONTRACTOR", "OPERADOR", "FINANCEIRO", undefined])("financial procedures refuse %s without calling the API", async (role) => {
    expect(financialProcedures.length).toBeGreaterThan(30);
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const caller: any = appRouter.createCaller({
      req: { headers: { cookie: "nexo_token=trusted" }, cookies: { nexo_token: "trusted" } },
      res: { cookie: vi.fn(), clearCookie: vi.fn() },
      user: { token: "trusted", validated: true, organizationId: "org-trusted", role },
    } as any);
    for (const path of financialProcedures) {
      const fn = path.split(".").reduce((node, key) => node[key], caller);
      await expect(fn({}), path).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

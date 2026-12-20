/**
 * Lote G: a busca global é Core. Uma recusa de acesso às OS (papel sem permissão hoje ou, no
 * MOD-03b, Gestão de serviços não contratada) não pode derrubar a busca de clientes.
 */
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { globalSearchRouter } from "./global-search";

const fetch = vi.mocked(nexoFetch);
const context = { user: { token: "local-audit-token", validated: true, role: "STAFF" }, req: { headers: {}, cookies: {} }, res: {} } as any;
const customers = [{ id: "c1", name: "Ana" }];
beforeEach(() => fetch.mockReset());

describe("busca global sem Gestão de serviços", () => {
  it("OS recusadas (403): clientes continuam e as OS saem vazias", async () => {
    fetch.mockImplementation(async (...args: any[]) => {
      const path = String(args.find(arg => typeof arg === "string") ?? "");
      if (path.startsWith("/service-orders")) throw new TRPCError({ code: "FORBIDDEN", message: "Módulo não contratado" });
      return { ok: true, data: customers };
    });
    const result = await globalSearchRouter.createCaller(context).search({ query: "ana" });
    expect(result.data.customers).toEqual(customers);
    expect(result.data.serviceOrders).toEqual([]);
  });

  it("outros erros das OS continuam propagando (nada é mascarado)", async () => {
    fetch.mockImplementation(async (...args: any[]) => {
      const path = String(args.find(arg => typeof arg === "string") ?? "");
      if (path.startsWith("/service-orders")) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "falha" });
      return { ok: true, data: customers };
    });
    await expect(globalSearchRouter.createCaller(context).search({ query: "ana" })).rejects.toThrow("falha");
  });

  it("recusa na busca de clientes continua propagando", async () => {
    fetch.mockImplementation(async (...args: any[]) => {
      const path = String(args.find(arg => typeof arg === "string") ?? "");
      if (path.startsWith("/customers")) throw new TRPCError({ code: "FORBIDDEN", message: "sem acesso" });
      return { ok: true, data: [] };
    });
    await expect(globalSearchRouter.createCaller(context).search({ query: "ana" })).rejects.toThrow("sem acesso");
  });

  it("com acesso às OS, o resultado é o de hoje", async () => {
    const orders = [{ id: "os1", title: "Troca" }];
    fetch.mockImplementation(async (...args: any[]) => ({ ok: true, data: String(args.find(arg => typeof arg === "string")).startsWith("/service-orders") ? orders : customers }));
    const result = await globalSearchRouter.createCaller(context).search({ query: "" });
    expect(result.data).toMatchObject({ customers, serviceOrders: orders });
  });
});

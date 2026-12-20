import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { nexoFetch, nexoPublicFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";

/**
 * Lote L (I-3): estado comercial da organização (`tenantEnforcementView` na API). Coerência API ⇔ BFF ⇔
 * web: a tela só muda com `mode = enforce`; sombra e `inactive` nunca ligam nada, mesmo que um `active`
 * incoerente chegue. Sem `mode` (API anterior à I-3, rollback da API), vale `inactive`.
 */
export const tenantEnforcementSchema = z
  .object({ active: z.boolean(), mode: z.enum(["inactive", "shadow", "enforce"]).default("inactive") })
  .transform(({ active, mode }) => ({ active: active && mode === "enforce", mode }));

const tenantEntitlementsSchema = z.object({
  enforcement: tenantEnforcementSchema,
  policy: z.object({ key: z.string() }),
  catalogVersion: z.string(),
  plan: z.object({ code: z.string(), name: z.string() }),
  modules: z.array(z.object({
    id: z.string(),
    name: z.string(),
    availability: z.string(),
    routes: z.array(z.string()),
    granted: z.boolean(),
    roleAllowed: z.boolean(),
    allowed: z.boolean(),
  })),
});

export const billingRouter = router({
  plans: publicProcedure.query(async ({ ctx }) => {
    const raw = await nexoPublicFetch<any>(ctx.req, "/billing/plans", {
      method: "GET",
    });

    return unwrapNexoApiResponse(raw) ?? [];
  }),

  // Catálogo modular oficial (Nexo Core, módulos e adicionais). Público.
  catalog: publicProcedure.query(async ({ ctx }) => {
    const raw = await nexoPublicFetch<unknown>(ctx.req, "/billing/catalog", {
      method: "GET",
    });

    return unwrapNexoApiResponse(raw) ?? null;
  }),

  availability: protectedProcedure
    .output(z.object({ status: z.enum(["disabled", "simulation", "available", "unavailable"]), checkoutPlans: z.array(z.enum(["STARTER", "PRO", "BUSINESS"])), cancellationAvailable: z.boolean() }).strict())
    .query(async ({ ctx }) => {
      const raw = await nexoFetch<unknown>(ctx.req, "/billing/availability", { method: "GET" });
      return unwrapNexoApiResponse(raw);
    }),

  // MOD-06a: direitos comerciais efetivos da organização (MOD-03a), para a navegação modular.
  // Só leitura. Papel sem leitura (CONTRACTOR, regra da API) recebe `null`: a navegação segue
  // apenas o RBAC, sem ocultar nada.
  entitlements: protectedProcedure
    .output(tenantEntitlementsSchema.nullable())
    .query(async ({ ctx }) => {
      try {
        const raw = await nexoFetch<unknown>(ctx.req, "/commercial/entitlements", { method: "GET" });
        return tenantEntitlementsSchema.parse(unwrapNexoApiResponse(raw));
      } catch (error) {
        if (error instanceof TRPCError && error.code === "FORBIDDEN") return null;
        throw error;
      }
    }),

  status: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<any>(ctx.req, "/billing/status", {
      method: "GET",
    });

    return unwrapNexoApiResponse(raw) ?? null;
  }),

  limits: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<any>(ctx.req, "/billing/limits", {
      method: "GET",
    });

    return unwrapNexoApiResponse(raw) ?? null;
  }),

  checkout: protectedProcedure
    .input(
      z.object({
        planName: z.enum(["STARTER", "PRO", "BUSINESS"]),
        successUrl: z.string().url().optional(),
        cancelUrl: z.string().url().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const raw = await nexoFetch<any>(ctx.req, "/billing/create-checkout-session", {
        method: "POST",
        body: JSON.stringify(input),
      });

      return unwrapNexoApiResponse(raw);
    }),

  cancel: protectedProcedure.mutation(async ({ ctx }) => {
    const raw = await nexoFetch<any>(ctx.req, "/billing/cancel", {
      method: "POST",
    });

    return unwrapNexoApiResponse(raw);
  }),
});

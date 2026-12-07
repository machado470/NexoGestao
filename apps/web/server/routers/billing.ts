import { z } from "zod";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { nexoFetch, nexoPublicFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";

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

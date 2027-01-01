import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  authedFetch,
  authedGet,
  authedPost,
  authedPatch,
  type NexoContext,
} from "../_core/nexoTransport";

const accessReviewSchema = z
  .object({
    verifiedAt: z.string().datetime().nullable(),
    /** Como o e-mail foi comprovado; `UNKNOWN` = antes de existir este registro. */
    verifiedBy: z.string().nullable(),
    reviewedAt: z.string().datetime().nullable(),
    required: z.boolean(),
    /** Identidade da lista exibida: concluir exige devolver a mesma. */
    snapshot: z.string().nullable(),
    accesses: z.array(
      z
        .object({
          id: z.string(),
          email: z.string(),
          name: z.string().nullable(),
          role: z.enum(["ADMIN", "MANAGER", "STAFF", "VIEWER", "CONTRACTOR"]),
          active: z.boolean(),
          createdAt: z.string().datetime(),
          grantedByUserId: z.string().nullable(),
          lastChange: z
            .object({ at: z.string().datetime(), byUserId: z.string().nullable(), beforeVerification: z.boolean() })
            .strict()
            .nullable(),
        })
        .strict()
    ),
    webhooks: z.array(
      z
        .object({
          id: z.string(),
          origin: z.string(),
          events: z.array(z.string()),
          createdAt: z.string().datetime(),
          createdByUserId: z.string().nullable(),
          lastChange: z
            .object({ at: z.string().datetime(), byUserId: z.string().nullable(), beforeVerification: z.boolean() })
            .strict()
            .nullable(),
        })
        .strict()
    ),
  })
  .strict();

export const invitesRouter = router({
  invite: protectedProcedure
    .input(
      z.object({
        email: z.string().email(),
        role: z.enum(["ADMIN", "MANAGER", "STAFF", "VIEWER", "CONTRACTOR"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return authedPost(ctx as NexoContext, "/auth/invite", input);
    }),

  resend: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) =>
      authedPost(
        ctx as NexoContext,
        `/auth/invites/${encodeURIComponent(input.id)}/resend`
      )
    ),

  revoke: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) =>
      authedPost(
        ctx as NexoContext,
        `/auth/invites/${encodeURIComponent(input.id)}/revoke`
      )
    ),

  updateMember: protectedProcedure
    .input(
      z
        .object({
          id: z.string().uuid(),
          role: z.enum(["ADMIN", "MANAGER", "STAFF", "VIEWER"]).optional(),
          active: z.boolean().optional(),
          expectedUpdatedAt: z.string().datetime(),
        })
        .refine(
          input => input.role !== undefined || input.active !== undefined,
          "Informe um papel ou estado de acesso."
        )
    )
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      authedPatch(
        ctx as NexoContext,
        `/auth/organization/members/${encodeURIComponent(id)}`,
        input
      )
    ),

  /** CFG-01: acessos e webhooks anteriores à verificação do e-mail (ADMIN na API). Só leitura. */
  accessReview: protectedProcedure.query(async ({ ctx }) =>
    accessReviewSchema.parse(await authedGet(ctx as NexoContext, "/auth/organization/access-review"))
  ),

  completeAccessReview: protectedProcedure
    .input(z.object({ snapshot: z.string().regex(/^[a-f0-9]{64}$/) }).strict())
    .mutation(async ({ ctx, input }) => authedPost(ctx as NexoContext, "/auth/organization/access-review/complete", input)),

  /** Desativa sem apagar: o endereço continua registrado e pode ser religado. */
  deactivateWebhook: protectedProcedure
    .input(z.object({ id: z.string().uuid() }).strict())
    .mutation(async ({ ctx, input }) =>
      authedFetch(ctx as NexoContext, `/webhooks/${encodeURIComponent(input.id)}`, {
        method: "PUT",
        body: JSON.stringify({ active: false }),
      })
    ),

  members: protectedProcedure.query(async ({ ctx }) => {
    return authedGet(ctx as NexoContext, "/auth/organization/members");
  }),
});

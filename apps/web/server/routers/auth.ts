import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getSessionCookieOptions } from "../_core/cookies";
import { nexoPublicFetch } from "../_core/nexoClient";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { authedFetch, authedGet, authedPost, type NexoContext } from "../_core/nexoTransport";
import { toBrowserAuthResult, withoutSessionTokens } from "../_core/sessionTokens";

const NEXO_TOKEN_COOKIE = "nexo_token";
const sessionsOutput = z.object({
  sessions: z.array(z.object({
    id: z.string().uuid(),
    deviceLabel: z.string().nullable(),
    createdAt: z.string().datetime(),
    lastSeenAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    current: z.boolean(),
  }).strict()),
  currentTracked: z.boolean(),
  /** Há mais sessões abertas do que a lista mostra. Só vem quando pedido; ausente em API anterior (= não se sabe). */
  hasMore: z.boolean().optional(),
}).strict();
/** Mesmos cookies que `session.logout` apaga. */
const SESSION_COOKIES = ["nexo_token", "token", "auth_token"] as const;

function clearSessionCookies(ctx: { req: any; res: any }) {
  const options = getSessionCookieOptions(ctx.req);
  for (const name of SESSION_COOKIES) {
    ctx.res.clearCookie(name, { ...options });
    ctx.res.clearCookie(name, { ...options, sameSite: "none", secure: true });
  }
}
type AuthContext = NexoContext & { res: any };

function setTokenCookie(ctx: AuthContext, token: string) {
  ctx.res.cookie(NEXO_TOKEN_COOKIE, token, {
    ...getSessionCookieOptions(ctx.req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function extractToken(result: any): string | null {
  return result?.data?.data?.token || result?.data?.token || result?.token ||
    result?.accessToken || result?.data?.accessToken || null;
}

function normalizeMeForProfile(raw: any) {
  const user = raw && typeof raw === "object" && raw.user && typeof raw.user === "object" ? raw.user : null;
  if (!user) return raw;
  const person = user.person && typeof user.person === "object" ? user.person : null;
  return {
    ...raw,
    ...user,
    name: user.name ?? person?.name ?? user.email ?? null,
    personId: user.personId ?? person?.id ?? null,
    person: person ?? null,
    organization: raw.organization ?? null,
    operational: raw.operational ?? null,
    pending: raw.pending ?? null,
    assignments: Array.isArray(raw.assignments) ? raw.assignments : [],
    requiresOnboarding: raw.requiresOnboarding ?? raw.organization?.requiresOnboarding ?? false,
    redirect: raw.redirect ?? null,
  };
}

export const meProcedure = protectedProcedure.query(async ({ ctx }) => {
  const raw = await authedGet(ctx as NexoContext, "/me");
  return normalizeMeForProfile(raw);
});

export const authRouter = router({
  login: publicProcedure
    .input(z.object({ email: z.string().email(), password: z.string().min(6) }))
    .mutation(async ({ input, ctx }) => {
      const result = await nexoPublicFetch<any>(ctx.req, "/auth/login", { method: "POST", body: JSON.stringify(input) });
      const token = extractToken(result);
      if (!token) throw new Error("Login não retornou token.");
      console.info("[auth.login] session established");
      setTokenCookie(ctx as AuthContext, token);
      return toBrowserAuthResult(result, true);
    }),
  register: publicProcedure
    .input(z.object({ orgName: z.string(), adminName: z.string(), email: z.string().email(), password: z.string().min(8) }))
    .mutation(async ({ input, ctx }) => {
      const result = await nexoPublicFetch<any>(ctx.req, "/auth/register", { method: "POST", body: JSON.stringify(input) });
      const token = extractToken(result);
      if (token) setTokenCookie(ctx as AuthContext, token);
      return toBrowserAuthResult(result, Boolean(token));
    }),
  forgotPassword: publicProcedure.input(z.object({ email: z.string().email() })).mutation(({ input, ctx }) =>
    nexoPublicFetch(ctx.req, "/auth/forgot-password", { method: "POST", body: JSON.stringify(input) })),
  resetPassword: publicProcedure.input(z.object({ token: z.string(), password: z.string().min(8) })).mutation(({ input, ctx }) =>
    nexoPublicFetch(ctx.req, "/auth/reset-password", { method: "POST", body: JSON.stringify(input) })),
  acceptInvite: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(1), name: z.string().trim().min(2), password: z.string().min(8) }))
    .mutation(async ({ input, ctx }) => {
      const result = await nexoPublicFetch<any>(ctx.req, "/auth/accept-invite", { method: "POST", body: JSON.stringify(input) });
      const token = extractToken(result);
      if (token) setTokenCookie(ctx as AuthContext, token);
      return toBrowserAuthResult(result, Boolean(token));
    }),
  establishSession: publicProcedure.input(z.object({ token: z.string().min(1) })).mutation(async ({ input, ctx }) => {
    const rawToken = input.token.trim();
    setTokenCookie(ctx as AuthContext, rawToken);
    try {
      const result = await nexoPublicFetch<any>(ctx.req, "/me", { headers: { Authorization: `Bearer ${rawToken}` } });
      return { success: true, validated: true, me: withoutSessionTokens(result) };
    } catch (error) {
      console.warn("[auth.establishSession] sessão não validada por /me", { reason: error instanceof Error ? error.message : String(error) });
      ctx.res.clearCookie(NEXO_TOKEN_COOKIE, getSessionCookieOptions(ctx.req));
      return { success: false, validated: false, validationStatus: "failed" as const, me: null };
    }
  }),
  verifyEmail: publicProcedure.input(z.object({ token: z.string().min(1), password: z.string().min(1).max(1024).optional() })).mutation(({ input, ctx }) =>
    nexoPublicFetch(ctx.req, "/auth/verify-email", { method: "POST", body: JSON.stringify(input) })),
  resendEmailVerification: publicProcedure.input(z.object({ email: z.string().email() })).mutation(({ input, ctx }) =>
    nexoPublicFetch(ctx.req, "/auth/resend-email-verification", { method: "POST", body: JSON.stringify(input) })),
  me: meProcedure,
  /** F2 · Lote 12.1: sessões abertas da própria conta. */
  sessions: protectedProcedure.query(async ({ ctx }) => {
    const raw = await authedGet(ctx as NexoContext, "/auth/sessions", { include: "more" });
    return sessionsOutput.parse(raw);
  }),
  /** F2 · Lote 12.1: encerra uma sessão; se for a deste aparelho, sai também daqui. */
  revokeSession: protectedProcedure
    .input(z.object({ id: z.string().uuid(), current: z.boolean().optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      await authedFetch(ctx as NexoContext, `/auth/sessions/${input.id}`, { method: "DELETE" });
      if (input.current) clearSessionCookies(ctx as any);
      return { success: true } as const;
    }),
  /** F2 · Lote 12: encerra a conta em todos os aparelhos (a API invalida os tokens) e sai deste. */
  revokeAllSessions: protectedProcedure.mutation(async ({ ctx }) => {
    await authedPost(ctx as NexoContext, "/auth/sessions/revoke-all", {});
    clearSessionCookies(ctx as any);
    return { success: true } as const;
  }),
  /** F2 · Lote 12: troca de senha em Meu perfil; todas as sessões terminam e a pessoa entra de novo. */
  changePassword: protectedProcedure
    .input(z.object({ currentPassword: z.string().min(1).max(1024), newPassword: z.string().min(8).max(1024) }).strict())
    .mutation(async ({ ctx, input }) => {
      await authedPost(ctx as NexoContext, "/auth/change-password", input);
      clearSessionCookies(ctx as any);
      return { success: true } as const;
    }),
});

import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import cookie from "cookie";
import type { TrpcContext } from "./context";
import { isAdminRole, normalizeRole } from "./roles";
import { SESSION_VIEW_HEADER } from "@shared/session-view";
import { sessionViewRefusal } from "./sessionView";
import { NexoHttpError, upstreamErrorDetails } from "./nexoClient";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // Only sanitized fields reach the browser: a stable upstream code and the wait in seconds.
  // tRPC adds stack traces whenever NODE_ENV was not "production" at boot (e.g. staging):
  // they are kept for local development only.
  errorFormatter({ shape, error }) {
    const { stack: _stack, ...data } = shape.data;
    const exposeStack = (process.env.NODE_ENV ?? "").toLowerCase() === "development";
    return { ...shape, data: { ...(exposeStack ? shape.data : data), ...upstreamErrorDetails(error) } };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

function readTokenFromCtx(ctx: TrpcContext): string | null {
  if (typeof ctx.user?.token === "string" && ctx.user.token.trim()) {
    return ctx.user.token.trim();
  }

  const authHeader = ctx.req?.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.trim()) {
    const normalized = authHeader.trim();
    if (normalized.toLowerCase().startsWith("bearer ")) {
      const bearerToken = normalized.slice(7).trim();
      if (bearerToken) return bearerToken;
    }
    return normalized;
  }

  const directCookie = ctx.req?.cookies?.nexo_token;
  if (typeof directCookie === "string" && directCookie.trim()) {
    return directCookie.trim();
  }

  const rawCookie = ctx.req?.headers?.cookie;
  if (typeof rawCookie !== "string" || !rawCookie.trim()) return null;

  const parsed = cookie.parse(rawCookie);
  const cookieToken = parsed?.nexo_token;
  return typeof cookieToken === "string" && cookieToken.trim()
    ? cookieToken.trim()
    : null;
}

export function checkSessionAvailability({ sessionCheck: state, sessionRetryAfterSeconds: wait }: Pick<TrpcContext, "sessionCheck" | "sessionRetryAfterSeconds">) {
  const cause = (status: number) => wait ? new NexoHttpError(status, null, wait) : undefined; // leva a espera pedida até o navegador
  if (state === "forbidden") throw new TRPCError({ code: "FORBIDDEN" });
  if (state === "limited") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "TOO_MANY_REQUESTS", cause: cause(429) });
  if (state === "unavailable") {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "SESSION_UPSTREAM_UNAVAILABLE", cause: cause(503) });
  }
}

/**
 * Tela aberta em outra sessão, ou sem dizer em qual, não lê nem grava com o cookie atual. Todo pedido HTTP traz
 * `sessionCheck` (createContext); só uma chamada interna do próprio servidor, que não tem tela, fica sem a exigência.
 */
function checkSessionView(ctx: TrpcContext) {
  if (ctx.sessionCheck === undefined && ctx.req?.headers?.[SESSION_VIEW_HEADER] === undefined) return;
  const message = sessionViewRefusal(ctx.req?.headers, readTokenFromCtx(ctx));
  if (message) throw new TRPCError({ code: "PRECONDITION_FAILED", message });
}

/** Sair por uma tela antiga não encerra a sessão de quem entrou depois. */
export const sameSessionProcedure = t.procedure.use(({ ctx, next }) => { checkSessionView(ctx); return next(); });

const requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  checkSessionView(ctx);
  checkSessionAvailability(ctx);
  const token = readTokenFromCtx(ctx);

  if (!token || ctx.user?.validated !== true) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

/** Só traduz falhas temporárias de /me. A guarda interrompe a execução antes do resolver. */
export function protectedWithSessionFallback<T>(fallback: (ctx: TrpcContext) => T) {
  return t.procedure
    .use(async ({ ctx, next }) => {
      const result = await next();
      if (ctx.sessionCheck === "unavailable" && !result.ok && result.error.code === "SERVICE_UNAVAILABLE") {
        return { marker: result.marker, ok: true as const, data: fallback(ctx) };
      }
      return result;
    })
    .use(requireUser);
}

export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!isAdminRole(ctx.user.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
  }
  return next();
});

/** Procedure limited to the given roles (role from the validated session; ADMIN always allowed). */
export const rolesProcedure = (roles: readonly string[]) =>
  protectedProcedure.use(({ ctx, next }) => {
    const role = normalizeRole(ctx.user.role);
    if (!role || (role !== "ADMIN" && !roles.includes(role))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Sem permissão para esta operação." });
    }
    return next();
  });

/**
 * §37 — financial routes (/finance, /expenses, /launches) are only for finance readers, the same rule as the API
 * (`FINANCE_READER_ROLES` = ADMIN/MANAGER, §34). The API stays the authority; this refuses earlier, without calling it.
 */
export const financeReaderProcedure = rolesProcedure(["MANAGER"]);

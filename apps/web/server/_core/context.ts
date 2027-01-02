import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import cookie from "cookie";
import { createLogger } from "./logger";
import { lumaIngress } from "../luma/native/ingress";
import { readLumaNativeConfig } from "../luma/native/config";
import { resolveNexoApiUrl } from "./nexoApiUrl";
import { internalApiHeaders } from "./internalAuth";
import { parseRetryAfterSeconds } from "./nexoClient";

const ingressLog = createLogger("luma");
const NEXO_TOKEN_COOKIE = "nexo_token";

export type TrpcUser = {
  token: string;
  validated: true;
  id?: string;
  organizationId?: string;
  role?: string;
  email?: string;
  name?: string;
  requiresOnboarding?: boolean;
  redirect?: string;
};

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: TrpcUser | null;
  /** Apenas o resultado da validação desta requisição. Nunca autoriza por si só. */
  lumaWaitMs?: number;
  lumaOverloaded?: boolean;
  sessionCheck?: "resolved" | "unavailable" | "forbidden" | "limited";
  /** Espera pedida pela API quando a validação da sessão foi recusada por limite ou indisponibilidade. */
  sessionRetryAfterSeconds?: number;
};

export type Context = TrpcContext;

class NexoBootstrapError extends Error {
  public readonly kind: "unavailable" | "upstream" | "malformed" | "forbidden" | "limited";

  constructor(message: string, kind: NexoBootstrapError["kind"], public readonly retryAfter?: string) {
    super(message);
    this.name = "NexoBootstrapError";
    this.kind = kind;
  }
}

const LOG_SUPPRESSION_WINDOW_MS = Number(
  process.env.NEXO_ME_LOG_SUPPRESSION_MS || 10_000
);
const UNAVAILABLE_COOLDOWN_MS = Number(
  process.env.NEXO_ME_UNAVAILABLE_COOLDOWN_MS || 4_000
);
const pendingLumaByToken = new Map<string, Promise<TrpcUser | null>>();
const pendingFetchByToken = new Map<string, Promise<TrpcUser | null>>();
const unavailableUntilByToken = new Map<string, number>();
const lastLogByKey = new Map<string, number>();

function logWithSuppression(
  key: string,
  level: "warn" | "error",
  message: string,
  payload: Record<string, unknown>
) {
  const now = Date.now();
  const previous = lastLogByKey.get(key) ?? 0;
  const suppressedCount = payload.suppressedCount;
  const basePayload = {
    ...payload,
    suppressedCount,
  };

  if (now - previous < LOG_SUPPRESSION_WINDOW_MS) {
    return;
  }

  lastLogByKey.set(key, now);
  if (level === "warn") {
    console.warn(message, basePayload);
    return;
  }
  console.error(message, basePayload);
}

function isConnectionUnavailableError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const maybe = error as {
    name?: unknown;
    code?: unknown;
    cause?: { code?: unknown; name?: unknown; message?: unknown };
    message?: unknown;
  };
  const code =
    typeof maybe.code === "string"
      ? maybe.code
      : typeof maybe.cause?.code === "string"
        ? maybe.cause.code
        : "";
  const name =
    typeof maybe.name === "string"
      ? maybe.name
      : typeof maybe.cause?.name === "string"
        ? maybe.cause.name
        : "";
  const message =
    typeof maybe.message === "string"
      ? maybe.message
      : typeof maybe.cause?.message === "string"
        ? maybe.cause.message
        : "";

  return (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ECONNRESET" ||
    name === "AbortError" ||
    message.toLowerCase().includes("fetch failed")
  );
}

export function getNexoTokenFromReq(req: any): string | null {
  const reqCookies = req?.cookies;
  if (reqCookies && typeof reqCookies?.[NEXO_TOKEN_COOKIE] === "string") {
    const token = reqCookies[NEXO_TOKEN_COOKIE].trim();
    if (token) return token;
  }

  const authHeader = req?.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.trim()) {
    const normalized = authHeader.trim();
    if (normalized.toLowerCase().startsWith("bearer ")) {
      const token = normalized.slice(7).trim();
      if (token) return token;
    } else {
      return normalized;
    }
  }

  const raw = req?.headers?.cookie;
  if (!raw || typeof raw !== "string") return null;

  const parsed = cookie.parse(raw);
  const token = parsed?.[NEXO_TOKEN_COOKIE];

  return typeof token === "string" && token.trim().length > 0 ? token : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
}

function unwrapMePayload(payload: unknown): Record<string, unknown> | null {
  if (!isObject(payload)) return null;

  const level1 = payload;
  const level2 = isObject(level1.data) ? level1.data : null;
  const level3 = level2 && isObject(level2.data) ? level2.data : null;

  if (level3 && isObject(level3.user)) {
    return level3;
  }

  if (level2 && isObject(level2.user)) {
    return level2;
  }

  if (isObject(level1.user)) {
    return level1;
  }

  return level3 ?? level2 ?? level1;
}

function normalizeMePayload(payload: unknown): Omit<TrpcUser, "token" | "validated"> | null {
  const root = unwrapMePayload(payload);
  if (!root) {
    return null;
  }

  const rawUser = isObject(root.user) ? root.user : root;
  const rawPerson = isObject(rawUser.person) ? rawUser.person : null;
  const rawOrganization = isObject(root.organization)
    ? root.organization
    : null;

  const id = toOptionalString(rawUser.id);
  const organizationId =
    toOptionalString(rawUser.organizationId) ||
    toOptionalString(rawUser.orgId) ||
    toOptionalString(rawOrganization?.id);

  const role =
    toOptionalString(rawUser.role) || toOptionalString(rawPerson?.role);

  const email =
    toOptionalString(rawUser.email) || toOptionalString(rawPerson?.email);

  const name =
    toOptionalString(rawUser.name) || toOptionalString(rawPerson?.name);

  if (!id && !organizationId && !role && !email && !name) {
    return null;
  }

  return {
    id,
    organizationId,
    role,
    email,
    name,
    ...(typeof root.requiresOnboarding === "boolean" ? {
      requiresOnboarding: root.requiresOnboarding,
      redirect: root.requiresOnboarding ? "/onboarding" : "/executive-dashboard",
    } : {}),
  };
}

export { NexoBootstrapError };

function isSingleAsk(req: TrpcContext["req"]) {
  return req.method === "POST" && req.originalUrl?.split("?", 1)[0] === "/api/trpc/luma.ask";
}

export async function fetchNexoMe(req: any) {
  const token = getNexoTokenFromReq(req);
  if (!token) return null;

  const now = Date.now();
  const unavailableUntil = unavailableUntilByToken.get(token) ?? 0;
  if (now < unavailableUntil) {
    logWithSuppression(
      "cooldown",
      "warn",
      "[trpc/context] fetchNexoMe temporarily skipped after upstream connection failure",
      {
        remainingMs: unavailableUntil - now,
      }
    );
    throw new NexoBootstrapError(
      "Skipped /me during cooldown window",
      "unavailable"
    );
  }

  // Só a mutação isolada. Lotes e demais procedimentos continuam com o perfil completo.
  const minimal = isSingleAsk(req);
  const inflight = minimal ? pendingLumaByToken : pendingFetchByToken;
  const pending = inflight.get(token);
  if (pending) return pending;

  const runner = (async () => {
    const NEXO_API_URL = resolveNexoApiUrl();
    const timeoutMs = Number(process.env.NEXO_ME_TIMEOUT_MS || 3500);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const meUrl = `${NEXO_API_URL}/me${minimal ? "?view=luma" : ""}`;
      const response = await fetch(meUrl, {
        method: "GET",
        signal: controller.signal,
        headers: internalApiHeaders({ Authorization: `Bearer ${token}` }, { method: "GET", url: meUrl }),
      });

      const text = await response.text();

      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }

      if (!response.ok) {
        if (response.status === 401) {
          return null;
        }

        if (response.status === 403) throw new NexoBootstrapError("Forbidden", "forbidden");
        if (response.status === 429) throw new NexoBootstrapError("Rate limited", "limited", response.headers?.get?.("retry-after") ?? undefined);
        const errorKind = response.status >= 500 ? "upstream" : "malformed";
        logWithSuppression(
          `status:${response.status}`,
          "error",
          "[trpc/context] fetchNexoMe failed",
          {
            url: `${NEXO_API_URL}/me`,
            status: response.status,
            errorKind,
          }
        );
        throw new NexoBootstrapError(
          `Unexpected /me response status: ${response.status}`,
          errorKind,
          response.status === 503 ? response.headers?.get?.("retry-after") ?? undefined : undefined
        );
      }

      const normalized = normalizeMePayload(body);
      if (!normalized || (minimal && (!normalized.id || !normalized.organizationId || !normalized.role))) {
        logWithSuppression(
          "normalize",
          "error",
          "[trpc/context] fetchNexoMe normalize failed",
          {}
        );
        throw new NexoBootstrapError("Malformed /me payload", "malformed");
      }

      return {
        token,
        ...normalized,
        validated: true,
      } satisfies TrpcUser;
    } catch (error) {
      if (error instanceof NexoBootstrapError) {
        throw error;
      }

      if (isConnectionUnavailableError(error)) {
        const until = Date.now() + UNAVAILABLE_COOLDOWN_MS;
        unavailableUntilByToken.set(token, until);
        setTimeout(() => {
          if (unavailableUntilByToken.get(token) === until) unavailableUntilByToken.delete(token);
        }, UNAVAILABLE_COOLDOWN_MS).unref();
        logWithSuppression(
          "connection",
          "warn",
          "[trpc/context] fetchNexoMe upstream unavailable; refusing token-only auth context",
          {
            url: `${NEXO_API_URL}/me`,
            error:
              error instanceof Error
                ? {
                    name: error.name,
                    message: error.message,
                    cause: (error as Error & { cause?: unknown }).cause,
                  }
                : String(error),
            cooldownMs: UNAVAILABLE_COOLDOWN_MS,
          }
        );
        throw new NexoBootstrapError(
          "Unable to reach /me upstream",
          "unavailable"
        );
      }

      logWithSuppression(
        "unexpected_exception",
        "error",
        "[trpc/context] fetchNexoMe unexpected exception",
        {
          url: `${NEXO_API_URL}/me`,
          error:
            error instanceof Error
              ? {
                  name: error.name,
                  message: error.message,
                  cause: (error as Error & { cause?: unknown }).cause,
                }
              : String(error),
        }
      );
      throw new NexoBootstrapError(
        "Unable to bootstrap session from /me",
        "upstream"
      );
    } finally {
      clearTimeout(timeout);
    }
  })();

  inflight.set(token, runner);
  try {
    return await runner;
  } finally {
    inflight.delete(token);
  }
}

export async function resolveSession(req: TrpcContext["req"]): Promise<Pick<TrpcContext, "user" | "sessionCheck" | "sessionRetryAfterSeconds">> {
  try {
    return { user: await fetchNexoMe(req), sessionCheck: "resolved" };
  } catch (error) {
    logWithSuppression(
      "context_validation_failed",
      error instanceof NexoBootstrapError && error.kind === "unavailable"
        ? "warn"
        : "error",
      "[trpc/context] createContext refused token-only auth context",
      {
        reason:
          error instanceof NexoBootstrapError ? error.kind : "unexpected_error",
      }
    );

    return {
      user: null,
      sessionCheck: error instanceof NexoBootstrapError && (error.kind === "forbidden" || error.kind === "limited")
        ? error.kind : "unavailable",
      sessionRetryAfterSeconds: error instanceof NexoBootstrapError ? parseRetryAfterSeconds(error.retryAfter ?? null) : undefined,
    };
  }
}

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  const { req, res } = opts;
  if (process.env.LUMA_INGRESS_ENABLED === "true" && isSingleAsk(req)) {
    const token = getNexoTokenFromReq(req);
    const config = readLumaNativeConfig();
    if (token && config.enabled) {
      // Não reter corpos grandes, compactados ou sem tamanho conhecido na fila.
      const size = Number(req.headers["content-length"]);
      const small = size > 0 && size <= 4096 && !req.headers["content-encoding"];
      const maxWait = small ? Math.min(3000, Math.floor(config.timeoutMs / 2)) : 0;
      const { release, ...result } = await lumaIngress.enter(res, token, maxWait, req.socket?.remoteAddress ?? "");
      if (result.waitMs || result.decision !== "accepted") ingressLog.info("luma.ingress", { stage: "A", ...result });
      if (result.decision !== "accepted" || res.destroyed) {
        release?.();
        return { req, res, user: null, sessionCheck: "unavailable", lumaOverloaded: true };
      }
      // P2.4: a etapa A protege só a validação da sessão; o motor tem a etapa B e os próprios limites.
      let session: Awaited<ReturnType<typeof resolveSession>>;
      try {
        session = await resolveSession(req);
      } finally {
        release?.();
      }
      if (session.sessionCheck !== "resolved" || !session.user) {
        ingressLog.info("luma.ingress", { stage: "A", decision: "invalid_credential", sessionCheck: session.sessionCheck });
      }
      if (res.destroyed) return { req, res, user: null, sessionCheck: "unavailable" };
      return { req, res, lumaWaitMs: result.waitMs, ...session };
    }
  }
  return { req, res, ...(await resolveSession(req)) };
}

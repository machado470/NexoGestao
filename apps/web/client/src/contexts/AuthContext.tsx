import React, {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { normalizeRole, type Role } from "@/lib/rbac";
import {
  extractPathname,
  shouldBootstrapSessionForPath,
} from "@/lib/routeAccess";
import { pushAuditEvent, setAuditField } from "@/lib/renderAudit";
import { discardOtherLocales } from "@/lib/organization-locale-state";
import { clearReadGates } from "@/lib/read-gate";
import { createLogoutCheck } from "@/lib/logout-announcement";
import { waitToConfirmSession } from "@/lib/retry-after";
import { currentSessionView, dropPreviousPerson, holdSessionView, onSessionChanged, pinSessionView } from "@/lib/session-view";
import { isSessionChangedError } from "@shared/session-view";
import { toast } from "sonner";

type AuthUser = {
  id?: string;
  organizationId?: string;
  role?: string;
  email?: string;
  name?: string;
  normalizedRole: Role | null;
} | null;

export type AuthBootstrapState =
  | "validating"
  | "unauthenticated"
  | "authenticated"
  | "degraded"
  | "error";

export function resolveAuthBootstrapState(params: {
  isInitializing: boolean;
  bootstrapError: unknown | null;
  user: AuthUser;
  isUnavailable?: boolean;
}): AuthBootstrapState {
  if (params.isInitializing) return "validating";
  if (params.isUnavailable) return "degraded";
  if (params.bootstrapError) return "error";
  if (params.user) return "authenticated";
  return "unauthenticated";
}

interface AuthContextType {
  user: AuthUser;
  loading: boolean;
  isInitializing: boolean;
  isSubmitting: boolean;
  isAuthenticating: boolean;
  isLoggingOut: boolean;
  error: unknown | null;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    orgName: string;
    adminName: string;
    email: string;
    password: string;
  }) => Promise<any>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  refresh: () => Promise<void>;
  /** Pessoa, empresa e sessão confirmadas neste navegador. Ausente enquanto a identidade está em dúvida. */
  sessionScope: string | undefined;
  /** A sessão capturada antes de uma chamada ainda é a atual? Vale também depois de a tela desmontar. */
  isCurrentSession: (scope: string | undefined) => boolean;
  payload: unknown;
  redirectTo: string;
  role: Role | null;
  authState: AuthBootstrapState;
  bootstrapError: unknown | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const APP_STORAGE_PREFIXES = ["nexo:", "nexo.", "nexogestao_", "pilot-onboarding:"];
/* =========================
   HELPERS
========================= */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getEnvelope(payload: unknown): Record<string, unknown> | null {
  if (!isObject(payload)) return null;

  if (isObject(payload.data) && isObject(payload.data.data)) {
    return payload.data.data;
  }

  return payload;
}

function getUser(payload: unknown) {
  const env = getEnvelope(payload);
  if (!env) return null;

  const raw = (env.user ?? env) as Record<string, unknown>;

  if (!isObject(raw)) return null;

  const normalizeIdentifier = (value: unknown): string | undefined => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed || undefined;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
    return undefined;
  };

  return {
    id: normalizeIdentifier(raw.id),
    organizationId: normalizeIdentifier(raw.organizationId ?? raw.orgId),
    role: raw.role as string | undefined,
    email: raw.email as string | undefined,
    name: raw.name as string | undefined,
  };
}

const identityOf = (user: { id?: string; organizationId?: string } | null) =>
  user?.id && user.organizationId ? `${user.id}:${user.organizationId}` : undefined;

/** O papel também conta: a tela de um administrador não serve à mesma pessoa depois de perder o acesso. */
const personOf = (user: { id?: string; organizationId?: string; role?: string } | null) =>
  user?.id ? `${user.id}:${user.organizationId ?? ""}:${user.role ?? ""}` : undefined;
const sessionViewOfPayload = (payload: unknown) => {
  const view = (payload as { sessionView?: unknown } | null | undefined)?.sessionView;
  return typeof view === "string" ? view : undefined;
};
const SESSION_VIEW_STORAGE = "nexo:session-view";
const SESSION_CHECK_INTERVAL_MS = 5_000;
/** Gravar avisa as outras abas pelo evento de armazenamento, qualquer que tenha sido a forma de entrar. */
function rememberSessionView(view: string | undefined) {
  try { if (view) window.localStorage.setItem(SESSION_VIEW_STORAGE, view); } catch { /* sem armazenamento, resta a conferência ao voltar à aba */ }
}

function getRedirect(payload: unknown): string {
  const env = getEnvelope(payload);
  return (env?.redirect as string) || "/executive-dashboard";
}

function redirectToLogin() {
  try {
    if (typeof window === "undefined") return;
    window.location.replace(`/login?logoutAt=${Date.now()}`);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("[AUTH] redirect failed", error);
  }
}

function clearAppStorage() {
  try {
    if (typeof window === "undefined") return;

    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (APP_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))) {
        window.localStorage.removeItem(key);
      }
    }

    for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = window.sessionStorage.key(i);
      if (!key) continue;
      if (APP_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("[AUTH] clear storage failed", error);
  }
}

function createSafeBroadcastChannel(name: string) {
  try {
    if (typeof window === "undefined") return null;
    if (!("BroadcastChannel" in window)) return null;
    return new BroadcastChannel(name);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[AUTH] BroadcastChannel unavailable", err);
    return null;
  }
}

export function isExpectedUnauthenticatedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const maybeError = error as {
    data?: { code?: unknown; httpStatus?: unknown };
    shape?: { data?: { code?: unknown; httpStatus?: unknown } };
    message?: unknown;
  };

  const code =
    maybeError.data?.code ??
    maybeError.shape?.data?.code ??
    (typeof maybeError.message === "string" ? maybeError.message : null);
  const httpStatus =
    maybeError.data?.httpStatus ?? maybeError.shape?.data?.httpStatus;

  if (httpStatus === 401) return true;
  if (code === "UNAUTHORIZED") return true;
  if (typeof code === "string" && code.toLowerCase().includes("unauthorized")) {
    return true;
  }

  return false;
}

function isSessionUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const maybeError = error as {
    data?: { code?: unknown; httpStatus?: unknown };
    shape?: { data?: { code?: unknown; httpStatus?: unknown } };
    message?: unknown;
    cause?: { message?: unknown };
  };

  const code = maybeError.data?.code ?? maybeError.shape?.data?.code;
  const httpStatus =
    maybeError.data?.httpStatus ?? maybeError.shape?.data?.httpStatus;
  const message =
    typeof maybeError.message === "string" ? maybeError.message : "";
  const causeMessage =
    typeof maybeError.cause?.message === "string"
      ? maybeError.cause.message
      : "";

  if (code === "SERVICE_UNAVAILABLE") return true;
  if (httpStatus === 503) return true;
  if (message.includes("SESSION_UPSTREAM_UNAVAILABLE")) return true;
  if (causeMessage.includes("SESSION_UPSTREAM_UNAVAILABLE")) return true;

  return false;
}

const isSessionQuery = (key: readonly unknown[]) =>
  Array.isArray(key[0]) && key[0][0] === "session" && key[0][1] === "me";

/* ========================= */

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const [location, navigate] = useLocation();

  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<unknown | null>(null);
  const [forcedLoggedOut, setForcedLoggedOut] = useState(false);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const pathname = useMemo(() => extractPathname(location), [location]);
  const previousAuthStateRef = useRef<AuthBootstrapState | null>(null);
  // Cada entrada ou saída abre uma sessão nova neste navegador, mesmo que a pessoa seja a mesma.
  const [session, setSession] = useState({ number: 0, confirmed: true });
  const sessionNumberRef = useRef(0);
  const scopeRef = useRef<string | undefined>(undefined);
  /** O que esta aba já confirmou. Nulo até a primeira confirmação. */
  const appliedRef = useRef<{ person: string | undefined; view: string | undefined } | null>(null);
  const adoptingRef = useRef(false);
  const lastCheckRef = useRef(0);
  const [adopting, setAdopting] = useState<false | "changed" | "unanswered">(false);
  const [person, setPerson] = useState({ number: 0, label: "", redirect: "/" });
  const beginSession = useCallback(() => {
    scopeRef.current = undefined;
    holdSessionView();
    clearReadGates();
    discardOtherLocales(queryClient, undefined);
    const number = ++sessionNumberRef.current;
    setSession({ number, confirmed: false });
    return number;
  }, [queryClient]);
  const confirmSession = useCallback((number: number) => {
    if (number === sessionNumberRef.current) setSession({ number, confirmed: true });
  }, []);
  const meBootstrapStartedAtRef = useRef<number | null>(null);
  const lastUnavailableLogAtRef = useRef<number>(0);

  const shouldBootstrapSession = shouldBootstrapSessionForPath(pathname);
  const syncEventRef = useRef<(payload: unknown) => Promise<void>>(
    async () => {}
  );

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    setAuditField("pathname", pathname);
    pushAuditEvent("auth", "provider:mount", { pathname });
    // eslint-disable-next-line no-console
    console.info("[AUTH] AuthProvider mounted", { pathname });
    return () => {
      // eslint-disable-next-line no-console
      console.info("[AUTH] AuthProvider unmounted", { pathname });
    };
  }, [pathname]);

  const meQuery = trpc.session.me.useQuery(undefined, {
    enabled: shouldBootstrapSession && !forcedLoggedOut,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!shouldBootstrapSession || forcedLoggedOut) return;
    if (
      meQuery.fetchStatus === "fetching" &&
      meBootstrapStartedAtRef.current === null
    ) {
      meBootstrapStartedAtRef.current = Date.now();
      return;
    }

    if (meQuery.fetchStatus !== "idle" && meQuery.fetchStatus !== "paused")
      return;
    if (meBootstrapStartedAtRef.current === null) return;

    const durationMs = Date.now() - meBootstrapStartedAtRef.current;
    meBootstrapStartedAtRef.current = null;

    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.info("[PERF] session_me_bootstrap_ms", {
        durationMs,
        hasUser: Boolean(meQuery.data),
        hasError: Boolean(meQuery.error),
        pathname,
      });
    }
  }, [
    forcedLoggedOut,
    meQuery.data,
    meQuery.error,
    meQuery.fetchStatus,
    pathname,
    shouldBootstrapSession,
  ]);

  const loginMutation = trpc.auth.login.useMutation();
  const registerMutation = trpc.auth.register.useMutation();
  const logoutMutation = trpc.session.logout.useMutation();
  const isLoggingOut = logoutMutation.isPending;

  useEffect(() => {
    if (typeof window === "undefined") return;

    const onStorage = (evt: StorageEvent) => {
      try {
        if (evt.key !== "nexo:auth:logout-at" || !evt.newValue) return;
        void syncEventRef.current({ type: "logout" });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[AUTH] storage logout sync failed", err);
      }
    };

    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    channelRef.current = createSafeBroadcastChannel("nexo-auth");

    if (!channelRef.current) return;

    const handler = (event: MessageEvent) => {
      void syncEventRef.current(event?.data);
    };

    channelRef.current.addEventListener("message", handler);

    return () => {
      try {
        channelRef.current?.removeEventListener("message", handler);
        channelRef.current?.close();
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error("[AUTH] failed to close BroadcastChannel", error);
      }
      channelRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (channelRef.current) return;

    const handler = (event: StorageEvent) => {
      if (event.key !== "nexo-auth-sync" || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue);
        void syncEventRef.current(parsed);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[AUTH] storage sync parse failed", err);
      }
    };

    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener("storage", handler);
    };
  }, []);

  const emitAuthSync = useCallback((type: "login" | "logout") => {
    if (typeof window === "undefined") return;
    try {
      const payload = { type, at: Date.now() };
      if (channelRef.current) {
        channelRef.current.postMessage(payload);
        return;
      }
      window.localStorage.setItem("nexo-auth-sync", JSON.stringify(payload));
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[AUTH] sync emit failed", err);
    }
  }, []);

  /** Passa a valer o que o servidor confirmou. Pessoa, empresa ou papel diferente desmonta tudo o que estava aberto. */
  const applySession = useCallback((next: unknown, number: number) => {
    const user = getUser(next), identity = personOf(user), before = appliedRef.current;
    const view = sessionViewOfPayload(next);
    const samePerson = before === null || before.person === identity;
    appliedRef.current = { person: identity, view };
    if (!samePerson) {
      // Nada pedido, guardado ou digitado para a pessoa anterior continua nesta aba.
      dropPreviousPerson();
      queryClient.clear();
    }
    utils.session.me.setData(undefined, next as never);
    pinSessionView(view);
    rememberSessionView(view);
    confirmSession(number);
    if (!samePerson) setPerson(current => ({ number: current.number + 1, label: user?.name || user?.email || "outra conta", redirect: user ? getRedirect(next) : "/login" }));
    // Na primeira confirmação, só o que saiu antes dela e foi recusado precisa ser pedido de novo.
    else void queryClient.invalidateQueries({ predicate: query => !isSessionQuery(query.queryKey) && (before !== null || isSessionChangedError(query.state.error)) });
  }, [confirmSession, queryClient, utils]);

  /**
   * O cookie pode ser de outra sessão. Até o servidor dizer quem está conectado, esta aba não lê nem grava.
   * `unanswered`: falha da pergunta que já foi feita; a espera dela vale antes de perguntar de novo.
   */
  const adoptSession = useCallback(async (unanswered?: { error: unknown }) => {
    if (adoptingRef.current) return;
    adoptingRef.current = true;
    setAdopting(unanswered ? "unanswered" : "changed");
    const number = beginSession();
    try {
      await utils.session.me.cancel();
      if (unanswered) await waitToConfirmSession(unanswered.error, 0, new AbortController().signal);
      for (let attempt = 0; number === sessionNumberRef.current; attempt++) {
        try {
          const next = await utils.client.session.me.query();
          if (number === sessionNumberRef.current) applySession(next, number);
          return;
        } catch (error) {
          if (isExpectedUnauthenticatedError(error)) {
            if (number === sessionNumberRef.current) applySession(null, number);
            return;
          }
          setAdopting("unanswered");
          await waitToConfirmSession(error, attempt, new AbortController().signal);
        }
      }
    } finally {
      adoptingRef.current = false;
      setAdopting(false);
    }
  }, [applySession, beginSession, utils]);

  // Ao voltar para a aba, confere se ela ainda é da mesma sessão. Cobre entradas que nenhuma aba anuncia, como a do Google.
  const checkSession = useCallback(async () => {
    if (adoptingRef.current || appliedRef.current === null || forcedLoggedOut || Date.now() - lastCheckRef.current < SESSION_CHECK_INTERVAL_MS) return;
    lastCheckRef.current = Date.now();
    try {
      const next = await utils.client.session.me.query();
      if (sessionViewOfPayload(next) !== currentSessionView()) await adoptSession();
    } catch (error) {
      if (isExpectedUnauthenticatedError(error)) await adoptSession();
    }
  }, [adoptSession, forcedLoggedOut, utils]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") void checkSession(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_VIEW_STORAGE && event.newValue && appliedRef.current && event.newValue !== currentSessionView()) void adoptSession();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("storage", onStorage);
    const stop = onSessionChanged(() => void adoptSession());
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("storage", onStorage);
      stop();
    };
  }, [adoptSession, checkSession]);

  // Primeira confirmação da página, ou `/me` relido por outra tela com um cookie que já é de outra sessão.
  useLayoutEffect(() => {
    if (adoptingRef.current || forcedLoggedOut || !meQuery.data || !session.confirmed) return;
    if (appliedRef.current === null || appliedRef.current.view !== sessionViewOfPayload(meQuery.data)) applySession(meQuery.data, sessionNumberRef.current);
  }, [applySession, forcedLoggedOut, meQuery.data, session.confirmed]);

  // A árvore nova já está montada: nenhum formulário antigo segura a navegação.
  useEffect(() => {
    if (person.number === 0) return;
    navigate(person.redirect, { replace: true });
    toast.info(person.redirect === "/login" ? "Sua sessão terminou." : `Esta aba agora é de ${person.label}.`, { description: "O que estava aberto na sessão anterior foi fechado, sem salvar." });
  }, [navigate, person]);

  const endSession = useCallback(async () => {
    setForcedLoggedOut(true);
    beginSession();
    await utils.session.me.cancel();
    utils.session.me.setData(undefined, null);
    queryClient.clear();
    redirectToLogin();
  }, [beginSession, queryClient, utils]);

  const confirmLogout = useMemo(() => createLogoutCheck({
    read: () => utils.client.session.me.query(),
    isSignedOut: isExpectedUnauthenticatedError,
    epoch: () => sessionNumberRef.current,
    ended: endSession,
    alive: async current => { if (sessionViewOfPayload(current) !== currentSessionView()) await adoptSession(); },
    uncertain: error => adoptSession({ error }),
  }), [adoptSession, endSession, utils]);

  useEffect(() => {
    syncEventRef.current = async payload => {
      try {
        const type = String((payload as { type?: unknown })?.type ?? "");
        if (type === "logout") return await confirmLogout();

        if (type === "login") {
          setForcedLoggedOut(false);
          await adoptSession();
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[AUTH] sync event failed", err);
      }
    };
  }, [adoptSession, confirmLogout]);

  const refresh = useCallback(async () => {
    setLocalError(null);
    try {
      await utils.session.me.invalidate();
      await meQuery.refetch();
    } catch (error) {
      setLocalError(error);
      // eslint-disable-next-line no-console
      console.error("[AUTH] refresh failed", error);
      throw error;
    }
  }, [meQuery, utils]);

  /** Entrada feita nesta aba. */
  const establishSession = useCallback(async () => {
    const number = beginSession();
    // Nesta aba também pode haver resposta pendente de quem estava antes.
    dropPreviousPerson();
    queryClient.removeQueries();
    const { data } = await meQuery.refetch();
    appliedRef.current = null;
    if (number === sessionNumberRef.current) applySession(data ?? null, number);
  }, [applySession, beginSession, meQuery, queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      setLocalLoading(true);
      setLocalError(null);

      try {
        await loginMutation.mutateAsync({
          email: email.trim().toLowerCase(),
          password,
        });

        setForcedLoggedOut(false);
        await establishSession();
        emitAuthSync("login");
      } catch (err) {
        setLocalError(err);
        throw err;
      } finally {
        setLocalLoading(false);
      }
    },
    [emitAuthSync, establishSession, loginMutation]
  );

  const register = useCallback(
    async (payload: {
      orgName: string;
      adminName: string;
      email: string;
      password: string;
    }) => {
      setLocalLoading(true);
      setLocalError(null);

      try {
        const result = await registerMutation.mutateAsync({
          orgName: payload.orgName.trim(),
          adminName: payload.adminName.trim(),
          email: payload.email.trim().toLowerCase(),
          password: payload.password,
        });

        // The BFF keeps the JWT in an httpOnly cookie and only reports whether a session exists.
        if (result?.sessionEstablished === true) {
          setForcedLoggedOut(false);
          await establishSession();
          emitAuthSync("login");
        }

        return result;
      } catch (err) {
        setLocalError(err);
        throw err;
      } finally {
        setLocalLoading(false);
      }
    },
    [emitAuthSync, establishSession, registerMutation]
  );

  const logout = useCallback(async () => {
    setLocalLoading(true);
    setLocalError(null);

    try {
      // Antes de avisar as outras abas: a sessão atual pode ser de quem entrou depois, e ela não termina por aqui.
      await logoutMutation.mutateAsync().catch(error => {
        if (isSessionChangedError(error)) throw error;
        // eslint-disable-next-line no-console
        console.error("[AUTH] logout failed; forcing login redirect", error);
        setLocalError(error);
      });
      setForcedLoggedOut(true);
      beginSession();
      if (typeof window !== "undefined") {
        clearAppStorage();
        window.localStorage.setItem("nexo:auth:logout-at", String(Date.now()));
      }
      emitAuthSync("logout");
      await utils.session.me.cancel();
      utils.session.me.setData(undefined, null);
      queryClient.clear();
      redirectToLogin();
    } catch (err) {
      // A recusa já pôs esta aba para conferir quem está conectado.
      if (isSessionChangedError(err)) return;
      setLocalError(err);
      redirectToLogin();
    } finally {
      setLocalLoading(false);
    }
  }, [beginSession, emitAuthSync, logoutMutation, queryClient, utils]);

  const payload =
    forcedLoggedOut || !shouldBootstrapSession ? null : (meQuery.data ?? null);

  const user: AuthUser = useMemo(() => {
    const raw = getUser(payload);
    if (!raw) return null;

    return {
      ...raw,
      normalizedRole: normalizeRole(raw.role),
    };
  }, [payload]);

  const identity = identityOf(user);
  const sessionScope = identity && session.confirmed ? `${identity}:${session.number}` : undefined;
  // Uma saída ou entrada em andamento invalida o escopo antes do próximo desenho da tela.
  scopeRef.current = session.number === sessionNumberRef.current ? sessionScope : undefined;
  const isCurrentSession = useCallback((scope: string | undefined) => scope !== undefined && scope === scopeRef.current, []);
  useEffect(() => discardOtherLocales(queryClient, sessionScope), [queryClient, sessionScope]);

  const role = user?.normalizedRole ?? null;
  const redirectTo = useMemo(() => getRedirect(payload), [payload]);

  const isAuthenticating =
    localLoading || loginMutation.isPending || registerMutation.isPending;

  const isSubmitting = isAuthenticating;
  const meBootstrapError =
    shouldBootstrapSession &&
    !isExpectedUnauthenticatedError(meQuery.error) &&
    !isSessionUnavailableError(meQuery.error)
      ? meQuery.error
      : null;
  const meBootstrapUnavailable =
    shouldBootstrapSession && isSessionUnavailableError(meQuery.error);

  const isInitializing =
    shouldBootstrapSession &&
    !forcedLoggedOut &&
    meQuery.isLoading &&
    meQuery.data === undefined &&
    !isLoggingOut;

  const loading = isInitializing || isSubmitting;
  const userSafe = user ?? null;
  const isReady = !loading;
  const authState = resolveAuthBootstrapState({
    isInitializing,
    bootstrapError: meBootstrapError,
    user: userSafe,
    isUnavailable: meBootstrapUnavailable,
  });

  useEffect(() => {
    if (!meBootstrapUnavailable) return;
    const now = Date.now();
    if (now - lastUnavailableLogAtRef.current < 10_000) return;
    lastUnavailableLogAtRef.current = now;
    // eslint-disable-next-line no-console
    console.warn(
      "[AUTH] session bootstrap degraded due to /me unavailability",
      {
        pathname,
        fetchStatus: meQuery.fetchStatus,
        fallbackAuthState: "degraded",
      }
    );
  }, [meBootstrapUnavailable, meQuery.fetchStatus, pathname, userSafe]);

  useEffect(() => {
    setAuditField("bootstrapBranch", `auth:${authState}`);
    pushAuditEvent("auth", "state", {
      pathname,
      authState,
      shouldBootstrapSession,
      isInitializing,
      hasUser: Boolean(userSafe),
    });
  }, [authState, isInitializing, pathname, shouldBootstrapSession, userSafe]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const prevState = previousAuthStateRef.current;
    if (prevState === authState) return;
    // eslint-disable-next-line no-console
    console.info("[AUTH] state_transition", {
      at: new Date().toISOString(),
      from: prevState,
      to: authState,
      pathname,
      readyState:
        typeof document !== "undefined" ? document.readyState : "unknown",
      shouldBootstrapSession,
      forcedLoggedOut,
      meFetchStatus: meQuery.fetchStatus,
      meHasData: meQuery.data !== undefined,
    });
    previousAuthStateRef.current = authState;
  }, [
    authState,
    forcedLoggedOut,
    meQuery.data,
    meQuery.fetchStatus,
    pathname,
    shouldBootstrapSession,
  ]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    // eslint-disable-next-line no-console
    console.info("[AUTH] snapshot", {
      at: new Date().toISOString(),
      pathname,
      authState,
      isInitializing,
      isAuthenticated: Boolean(userSafe),
      shouldBootstrapSession,
      forcedLoggedOut,
      meFetchStatus: meQuery.fetchStatus,
    });
  }, [
    authState,
    forcedLoggedOut,
    isInitializing,
    meQuery.fetchStatus,
    pathname,
    shouldBootstrapSession,
    userSafe,
  ]);

  useEffect(() => {
    if (!shouldBootstrapSession || forcedLoggedOut || !import.meta.env.DEV)
      return;
    // eslint-disable-next-line no-console
    console.info("[AUTH] init", { pathname });
  }, [forcedLoggedOut, pathname, shouldBootstrapSession]);

  if (import.meta.env.DEV && isInitializing) {
    // eslint-disable-next-line no-console
    console.log("[AUTH] loading", {
      pathname,
      meFetchStatus: meQuery.fetchStatus,
    });
  }

  useEffect(() => {
    if (!import.meta.env.DEV || !isReady) return;
    if (authState === "authenticated") {
      // eslint-disable-next-line no-console
      console.info("[AUTH] resolved", {
        state: "authenticated",
        userId: userSafe?.id ?? null,
      });
      return;
    }
    if (authState === "unauthenticated") {
      // eslint-disable-next-line no-console
      console.info("[AUTH] resolved", {
        state: "unauthenticated",
        pathname,
        degradedBySessionUnavailable: meBootstrapUnavailable,
      });
      return;
    }

    if (authState === "degraded") {
      // eslint-disable-next-line no-console
      console.warn("[AUTH] resolved", {
        state: "degraded",
        pathname,
      });
      return;
    }

    // eslint-disable-next-line no-console
    console.error("[BOOT ERROR] auth bootstrap", meBootstrapError);
  }, [
    authState,
    isReady,
    meBootstrapError,
    meBootstrapUnavailable,
    pathname,
    userSafe?.id,
  ]);

  const value: AuthContextType = {
    user: userSafe,
    payload,
    redirectTo,
    role,
    authState,
    bootstrapError: meBootstrapError,
    loading,
    isInitializing,
    isSubmitting,
    isAuthenticating,
    isLoggingOut,
    error:
      localError ||
      meBootstrapError ||
      loginMutation.error ||
      registerMutation.error ||
      logoutMutation.error ||
      null,
    login,
    register,
    logout,
    isAuthenticated: Boolean(userSafe),
    refresh,
    sessionScope,
    isCurrentSession,
  };

  return (
    <AuthContext.Provider value={value}>
      {/* Outra pessoa começa com a tela montada do zero: nenhum rascunho nem estado passa de uma para a outra. */}
      <React.Fragment key={person.number}>{children}</React.Fragment>
      {adopting ? <SessionCheckOverlay unanswered={adopting === "unanswered"} /> : null}
    </AuthContext.Provider>
  );
}

/** Por cima de tudo, inclusive de janelas abertas, enquanto não se sabe de quem é a sessão. O rascunho continua embaixo. */
function SessionCheckOverlay({ unanswered }: { unanswered: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal?.(); }, []);
  // As janelas de baixo ouvem Esc e clique no documento inteiro: sem isto, o aviso fecharia o rascunho que promete guardar.
  useEffect(() => {
    const events = ["keydown", "pointerdown", "mousedown", "touchstart", "click"] as const;
    const hold = (event: Event) => { event.stopImmediatePropagation(); if ((event as KeyboardEvent).key === "Escape") event.preventDefault(); };
    events.forEach(type => window.addEventListener(type, hold, true));
    return () => events.forEach(type => window.removeEventListener(type, hold, true));
  }, []);
  return (
    <dialog ref={ref} aria-label="Conferindo a sessão" onCancel={event => event.preventDefault()}
      className="m-auto max-w-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 text-center text-sm text-[var(--text-primary)] backdrop:bg-black/50">
      <p role="status">{unanswered
        ? "Não foi possível confirmar sua sessão agora. Tentaremos de novo sozinhos, e o que você digitou continua aqui."
        : "A sessão deste navegador mudou. Conferindo quem está conectado…"}</p>
    </dialog>
  );
}

export function useAuth(): AuthContextType {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth deve ser usado dentro de AuthProvider");
  }
  return context;
}

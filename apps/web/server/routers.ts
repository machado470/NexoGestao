import {serviceQuotesRouter} from "./routers/service-quotes";
import {serviceCatalogRouter} from "./routers/service-catalog";
import { commerceRouter } from "./routers/commerce";
import { posRouter } from "./routers/pos";
import { ledgerRouter } from "./routers/ledger";
import { treasuryRouter } from "./routers/treasury";
import { serviceAcceptanceRouter } from './routers/service-acceptance';
import { getSessionCookieOptions } from "./_core/cookies";
import { sessionViewOf } from "./_core/sessionView";
import { withoutSessionTokens } from "./_core/sessionTokens";
import { systemRouter } from "./_core/systemRouter";
import { checkSessionAvailability, publicProcedure, router, sameSessionProcedure } from "./_core/trpc";
import { resolveSession } from "./_core/context";
import { nexoFetch } from "./_core/nexoClient";
import { nexoProxyRouter } from "./routers/nexo-proxy";
import { financeRouter } from "./routers/finance";
import { peopleRouter } from "./routers/people";
import { governanceRouter } from "./routers/governance";
import { dashboardRouter } from "./routers/dashboard";
import { expensesRouter } from "./routers/expenses";
import { launchesRouter } from "./routers/launches";
import { referralsRouter } from "./routers/referrals";
import { aiRouter } from "./routers/ai";
import { lumaClearSession, lumaRouter } from "./routers/luma";
import { readLumaNativeConfig } from "./luma/native/config";
import { billingRouter } from "./routers/billing";
import { commercialCatalogAdminRouter } from "./routers/commercial-catalog-admin";
import { analyticsRouter } from "./routers/analytics";
import { integrationsRouter } from "./routers/integrations";
import { appointmentsRouter } from "./routers/appointments";
import { auditRouter } from "./routers/audit-router";
import { authRouter } from "./routers/auth";
import { customersRouter } from "./routers/customers";
import { demoRouter } from "./routers/demo";
import { executionsRouter } from "./routers/executions";
import { globalSearchRouter } from "./routers/global-search";
import { invitesRouter } from "./routers/invites";
import { onboardingRouter } from "./routers/onboarding";
import { operationsRouter } from "./routers/operational";
import { riskRouter } from "./routers/risk";
import { serviceOrdersRouter } from "./routers/service-orders";
import { settingsRouter } from "./routers/settings";
import { timelineRouter } from "./routers/timeline";
import { whatsappRouter } from "./routers/whatsapp";

const SESSION_COOKIES = ["nexo_token", "token", "auth_token"] as const;

export const appRouter = router({
  serviceAcceptance: serviceAcceptanceRouter,
  system: systemRouter,

  nexo: nexoProxyRouter,

  commerce: commerceRouter,
  pos: posRouter,
  ledger: ledgerRouter,
  treasury: treasuryRouter,
  serviceCatalog: serviceCatalogRouter,
  serviceQuotes: serviceQuotesRouter,
  finance: financeRouter,
  people: peopleRouter,
  governance: governanceRouter,
  dashboard: dashboardRouter,
  expenses: expensesRouter,
  launches: launchesRouter,
  referrals: referralsRouter,
  ai: aiRouter,
  luma: lumaRouter,
  billing: billingRouter,
  commercialCatalogAdmin: commercialCatalogAdminRouter,
  analytics: analyticsRouter,
  integrations: integrationsRouter,
  auth: authRouter,
  customers: customersRouter,
  appointments: appointmentsRouter,
  serviceOrders: serviceOrdersRouter,
  timeline: timelineRouter,
  executions: executionsRouter,
  whatsapp: whatsappRouter,
  operations: operationsRouter,
  demo: demoRouter,
  settings: settingsRouter,
  onboarding: onboardingRouter,
  invites: invitesRouter,
  globalSearch: globalSearchRouter,
  audit: auditRouter,
  risk: riskRouter,

  session: router({
    me: publicProcedure.query(async ({ ctx }) => {
      // Chamadas HTTP já validaram /me neste contexto. Chamadores diretos podem não ter feito isso.
      const session = ctx.sessionCheck ? ctx : await resolveSession(ctx.req);
      checkSessionAvailability(session.sessionCheck);
      return session.user ? { ...withoutSessionTokens(session.user), sessionView: sessionViewOf(session.user.token) } : null;
    }),

    logout: sameSessionProcedure.mutation(async ({ ctx }) => {
      // L1-D1: apaga as conversas da Luma desta sessão antes de sair. Melhor esforço, com prazo curto:
      // falha (chat desligado, API fora) não impede a saída; o contexto expira sozinho em 15 minutos.
      if (readLumaNativeConfig().enabled) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          lumaClearSession(ctx).catch(() => undefined),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 1_500);
          }),
        ]);
        if (timer) clearTimeout(timer);
      }
      // F2 · Lote 12.1: encerra a sessão também na API (o token deixa de valer em qualquer lugar). Melhor esforço com
      // prazo curto: API fora do ar não impede a saída deste navegador.
      {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          nexoFetch(ctx, "/auth/logout", { method: "POST", body: "{}" }).catch(() => undefined),
          new Promise((resolve) => { timer = setTimeout(resolve, 1_500); }),
        ]);
        if (timer) clearTimeout(timer);
      }
      const cookieOptions = getSessionCookieOptions(ctx.req);

      for (const cookieName of SESSION_COOKIES) {
        ctx.res.clearCookie(cookieName, {
          ...cookieOptions,
        });
        ctx.res.clearCookie(cookieName, {
          ...cookieOptions,
          sameSite: "none",
          secure: true,
        });
      }

      return {
        success: true,
      } as const;
    }),
  }),
});

export type AppRouter = typeof appRouter;

import { Check } from "lucide-react";
import { Link } from "wouter";

import { MarketingLayout } from "@/components/MarketingLayout";
import { usePageMeta } from "@/hooks/usePageMeta";
import { trpc } from "@/lib/trpc";
import {
  CONFIGURABLE_AUTOMATION_NOTICE,
  formatPlanPrice,
  formatPlanQuota,
  listEnabledPlanFeatures,
  normalizeBillingPlanCatalog,
  type BillingPlanName,
} from "@/lib/billing-plan-catalog";

import "./landing.css";

const PLAN_MARKETING: Record<
  BillingPlanName,
  {
    subtitle: string;
    cta: string;
    href: string;
    featured?: boolean;
  }
> = {
  FREE: {
    subtitle: "Para testar o fluxo inicial",
    cta: "Criar conta grátis",
    href: "/register",
  },
  STARTER: {
    subtitle: "Para operação em crescimento",
    cta: "Começar",
    href: "/register",
  },
  PRO: {
    subtitle: "Mais controle e governança",
    cta: "Escolher plano",
    href: "/register",
    featured: true,
  },
  BUSINESS: {
    subtitle: "Escala operacional avançada",
    cta: "Falar com time comercial",
    href: "/contato",
  },
};

const faqs = [
  [
    "Posso trocar de plano depois?",
    "Sim. Você pode fazer upgrade conforme o volume operacional crescer, sem migrar dados.",
  ],
  [
    "Existe fidelidade?",
    "Não há fidelidade para planos mensais. Você evolui no ritmo da sua operação.",
  ],
  [
    "O que muda no plano mais avançado?",
    "Os limites e recursos habilitados são exibidos diretamente a partir do catálogo comercial vigente.",
  ],
];

const billingNotes = [
  "Todos os planos incluem atualizações de produto e melhorias contínuas.",
  "Preços, limites e recursos exibidos nesta página vêm do catálogo comercial vigente.",
  "Ambientes com necessidades específicas podem exigir avaliação comercial.",
];

export default function PricingPage() {
  usePageMeta({
    title: "NexoGestão | Preços",
    description:
      "Compare os planos do NexoGestão e escolha a melhor opção para o estágio operacional da sua empresa.",
  });

  const plansQuery = trpc.billing.plans.useQuery(undefined, {
    retry: false,
  });

  const plans = normalizeBillingPlanCatalog(plansQuery.data);

  return (
    <MarketingLayout>
      <section className="container py-14 md:py-20">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold tracking-[0.14em] text-orange-600 dark:text-orange-400">
            PREÇOS
          </p>
          <h1 className="mt-4 text-4xl font-semibold text-slate-900 dark:text-zinc-100 md:text-5xl">
            Planos para cada estágio da sua operação
          </h1>
          <p className="mt-5 text-lg text-slate-600 dark:text-zinc-300">
            Escolha um plano simples para começar e faça upgrade quando precisar
            de mais volume e governança.
          </p>
        </div>
      </section>

      <section className="container pb-16 md:pb-20">
        <p className="mb-6 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 p-4 text-sm text-slate-700 dark:text-zinc-200">
          {CONFIGURABLE_AUTOMATION_NOTICE}
        </p>
        {plansQuery.isLoading ? (
          <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 text-center">
            <p className="text-slate-600 dark:text-zinc-300">Carregando catálogo comercial...</p>
          </article>
        ) : plans.length ? (
          <div className="grid gap-5 lg:grid-cols-4">
            {plans.map(plan => {
              const marketing = PLAN_MARKETING[plan.name];
              const features = listEnabledPlanFeatures(plan.features);
              const limits = [
                `Clientes: ${formatPlanQuota(plan.quotas.customers)}`,
                `Agendamentos: ${formatPlanQuota(plan.quotas.appointments)}`,
                `Mensagens: ${formatPlanQuota(plan.quotas.messages)}`,
                `Usuários: ${formatPlanQuota(plan.quotas.users)}`,
              ];

              return (
                <article
                  key={plan.name}
                  className={`rounded-3xl border p-6 ${
                    marketing.featured
                      ? "border-orange-300 dark:border-orange-800 bg-orange-50/50 dark:bg-orange-950/50 shadow-[0_20px_40px_rgba(249,115,22,0.2)]"
                      : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-[0_12px_30px_rgba(15,23,42,0.05)]"
                  }`}
                >
                  {marketing.featured ? (
                    <p className="mb-3 inline-flex rounded-full bg-orange-500 px-3 py-1 text-xs font-semibold text-white">
                      Recomendado
                    </p>
                  ) : null}

                  <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
                    {plan.displayName}
                  </h2>

                  <p className="mt-2 text-3xl font-semibold text-slate-900 dark:text-zinc-100">
                    {formatPlanPrice(plan.priceCents)}
                  </p>

                  <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
                    {marketing.subtitle}
                  </p>

                  <ul className="mt-6 space-y-3 text-sm text-slate-700 dark:text-zinc-200">
                    {[...limits, ...features].map(item => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 text-emerald-500" />
                        {item}
                      </li>
                    ))}
                  </ul>

                  <Link
                    href={marketing.href}
                    className={`mt-6 inline-flex w-full justify-center rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                      marketing.featured
                        ? "bg-orange-500 text-white hover:bg-orange-600"
                        : "border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-[var(--surface-base)]"
                    }`}
                  >
                    {marketing.cta}
                  </Link>
                </article>
              );
            })}
          </div>
        ) : (
          <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 text-center">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
              Catálogo comercial indisponível
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
              Não exibimos preços ou limites locais como fallback. Tente
              novamente mais tarde.
            </p>
          </article>
        )}
      </section>

      <section className="container pb-16 md:pb-20">
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 shadow-[0_20px_45px_rgba(15,23,42,0.08)] md:p-10">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            Perguntas frequentes
          </h2>
          <div className="mt-6 space-y-5">
            {faqs.map(([question, answer]) => (
              <div
                key={question}
                className="border-b border-slate-100 dark:border-zinc-800 pb-4 last:border-none last:pb-0"
              >
                <h3 className="font-semibold text-slate-900 dark:text-zinc-100">{question}</h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-zinc-300">{answer}</p>
              </div>
            ))}
          </div>
        </article>
      </section>

      <section className="container pb-16 md:pb-20">
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] p-8 md:p-10">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            Transparência comercial
          </h2>
          <ul className="mt-4 space-y-3 text-sm text-slate-600 dark:text-zinc-300">
            {billingNotes.map(note => (
              <li key={note}>• {note}</li>
            ))}
          </ul>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/contato"
              className="inline-flex items-center justify-center rounded-xl bg-slate-900 dark:bg-zinc-100 px-6 py-3 font-semibold text-white dark:text-zinc-900 transition hover:bg-black dark:hover:bg-white"
            >
              Falar com comercial
            </Link>
            <Link
              href="/termos"
              className="inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 px-6 py-3 font-semibold text-slate-700 dark:text-zinc-200 transition hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Ver termos de uso
            </Link>
          </div>
        </article>
      </section>
    </MarketingLayout>
  );
}

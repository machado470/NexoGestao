import { Check, ChevronDown, Info } from "lucide-react";
import { Link } from "wouter";
import { PersonalizedPlan } from "@/components/marketing/PersonalizedPlan";

import { MarketingLayout } from "@/components/MarketingLayout";
import { CtaBanner, PageHero } from "@/components/marketing/MarketingUI";
import { usePageMeta } from "@/hooks/usePageMeta";
import { trpc } from "@/lib/trpc";
import {
  CONFIGURABLE_AUTOMATION_NOTICE,
  formatPlanPrice,
  formatPlanPeriod,
  formatPlanQuota,
  listEnabledPlanFeatures,
  normalizeBillingPlanCatalog,
  type BillingPlanName,
} from "@/lib/billing-plan-catalog";

import "./landing.css";

const quotaRows = [
  { key: "customers", label: "Clientes" },
  { key: "appointments", label: "Agendamentos" },
  { key: "serviceOrders", label: "Ordens de serviço" },
  { key: "messages", label: "Mensagens (limite operacional)" },
  { key: "users", label: "Usuários" },
] as const;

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
    cta: "Consultar este plano",
    href: "/contato",
  },
  PRO: {
    subtitle: "Mais controle e governança",
    cta: "Consultar este plano",
    href: "/contato",
    featured: true,
  },
  BUSINESS: {
    subtitle: "Escala operacional avançada",
    cta: "Falar com o comercial",
    href: "/contato",
  },
};

const faqs = [
  [
    "Posso trocar de plano depois?",
    "Fale com a equipe para confirmar as opções de troca e as condições do plano desejado.",
  ],
  [
    "Existe fidelidade?",
    "Confirme as condições de contratação e cancelamento com a equipe antes de escolher um plano.",
  ],
  [
    "O que muda no plano mais avançado?",
    "Cada plano mostra acima os limites e recursos incluídos. Compare os cards para ver o que muda de um para o outro.",
  ],
  ["Posso montar meu próprio plano?", "Sim, você pode simular uma configuração e consultar o comercial. A ativação individual de módulos ainda está em preparação."],
  ["O que está incluído no Nexo Core?", "A proposta modular prevê uma base com acesso à plataforma, segurança e dois usuários. Os módulos selecionados compõem a estimativa."],
  ["WhatsApp e serviços fiscais estão incluídos?", "Limites operacionais não equivalem a créditos de APIs. Tarifas de mensagens, documentos fiscais e integrações dependem do fornecedor e das condições da contratação."],
  ["O que acontece quando atinjo um limite?", "A criação de novos registros ou ações sujeitas a quotas pode ser bloqueada. Consulte a equipe para avaliar uma ampliação."],
  ["Os limites são mensais?", "Clientes, agenda, ordens, usuários e mensagens da quota operacional são contabilizados sobre registros existentes. Os medidores comerciais mensais são identificados separadamente."],
  ["Posso testar antes de contratar?", "O plano Free permite conhecer o fluxo inicial sem cobrança recorrente. Consulte as condições vigentes de avaliação e acesso."],
  ["Como funciona a contratação online?", "A disponibilidade depende da configuração e homologação do meio de pagamento. Você também pode consultar o comercial."],
  ["As automações personalizadas já estão disponíveis?", CONFIGURABLE_AUTOMATION_NOTICE],
  ["O que acontece com meus dados ao cancelar?", "Consulte os Termos de Uso e a Política de Privacidade para conhecer as condições aplicáveis e solicite orientação sobre exportação antes do cancelamento."],
  ["Posso adicionar usuários?", "Os limites de usuários variam por plano. Na simulação personalizada é possível estimar usuários adicionais, sujeitos à contratação comercial."],
];

const commercialRows = [
  { key: "message_sends", label: "Envios WhatsApp (medidor mensal)" },
  { key: "finance_critical_actions", label: "Ações financeiras (medidor mensal)" },
] as const;
const featureRows = [
  { key: "high_limits", label: "Limites avançados" },
  { key: "premium_integrations", label: "Direito a integrações premium (quando disponíveis)" },
  { key: "priority_support", label: "Suporte prioritário" },
] as const;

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
      <PageHero
        eyebrow="PREÇOS"
        title="Planos para cada fase"
        highlight="da sua operação."
        description="Comece simples e mude de plano quando precisar de mais volume e governança."
      />

      <section className="container webv2-pricing pb-16 md:pb-20">
        {plansQuery.isLoading ? (
          <div className="grid gap-5 lg:grid-cols-4" role="status" aria-label="Carregando planos">
            {[0, 1, 2, 3].map(item => (
              <div
                key={item}
                className="h-96 animate-pulse rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
            ))}
          </div>
        ) : plans.length ? (
          <div className="grid gap-5 lg:grid-cols-4">
            {plans.map(plan => {
              const marketing = PLAN_MARKETING[plan.name];
              const features = listEnabledPlanFeatures(plan.features);
              const limits = quotaRows.map(
                ({ key, label }) => `${label}: ${formatPlanQuota(plan.quotas[key])}`
              );
              const href = marketing.href === "/contato"
                ? `/contato?${new URLSearchParams({ plano: plan.displayName })}#solicitar-demonstracao`
                : marketing.href;

              return (
                <article
                  key={plan.name}
                  className={`rounded-3xl border p-6 ${
                    marketing.featured
                      ? "border-orange-300 dark:border-orange-700 bg-orange-50/60 dark:bg-orange-950/40 shadow-[0_20px_40px_rgba(236,110,47,0.22)] ring-1 ring-orange-300/60 dark:ring-orange-700/60"
                      : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-[0_12px_30px_rgba(15,23,42,0.05)]"
                  }`}
                >
                  {marketing.featured ? (
                    <p className="mb-3 inline-flex rounded-full bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] px-3 py-1 text-xs font-semibold text-white">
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
                    {formatPlanPeriod(plan.billingInterval)} · {marketing.subtitle}
                  </p>

                  <ul className="mt-6 space-y-3 text-sm text-slate-700 dark:text-zinc-200">
                    {[...limits, ...features].map(item => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-orange-500" aria-hidden="true" />
                        {item}
                      </li>
                    ))}
                  </ul>

                  <Link
                    href={href}
                    className={`mt-6 inline-flex w-full justify-center rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                      marketing.featured
                        ? "bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] text-white shadow-[0_10px_24px_rgba(236,110,47,0.3)] hover:brightness-110"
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
              Não conseguimos carregar os planos oficiais neste momento. Tente novamente ou fale com nossa equipe.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button type="button" disabled={plansQuery.isFetching} onClick={() => void plansQuery.refetch()} className="rounded-xl border border-orange-500/50 px-5 py-3 font-semibold text-orange-300 disabled:opacity-50">{plansQuery.isFetching ? "Carregando..." : "Tentar novamente"}</button>
              <Link href="/contato" className="rounded-xl border border-zinc-700 px-5 py-3 font-semibold">Falar com o comercial</Link>
            </div>
          </article>
        )}
      </section>

      <section className="container pb-16 md:pb-20"><PersonalizedPlan /></section>
      {plans.length > 1 && (
        <section className="container pb-16 md:pb-20" aria-labelledby="comparar-limites">
          <h2 id="comparar-limites" className="text-2xl font-semibold">Compare os limites e recursos dos planos</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">Os limites exibidos são os retornados pelo catálogo oficial. Não representam uma franquia mensal de serviços externos. Consulte as condições de integrações e consumo antes da contratação.</p>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 dark:border-zinc-700">
            <table className="w-full min-w-max text-left text-sm" aria-labelledby="comparar-limites">
              <thead className="bg-slate-50 dark:bg-zinc-900">
                <tr>
                  <th scope="col" className="p-4">Limite</th>
                  {plans.map(plan => <th scope="col" className="p-4" key={plan.name}>{plan.displayName}</th>)}
                </tr>
              </thead>
              <tbody>
                {quotaRows.map(({ key, label }) => (
                  <tr className="border-t border-slate-200 dark:border-zinc-700" key={key}>
                    <th scope="row" className="p-4 font-medium">{label}</th>
                    {plans.map(plan => <td className="p-4" key={plan.name}>{formatPlanQuota(plan.quotas[key])}</td>)}
                  </tr>
                ))}
                <tr className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">Mensalidade</th>{plans.map(plan=><td className="p-4" key={plan.name}>{formatPlanPrice(plan.priceCents)}</td>)}</tr>
                <tr className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">Medidores comerciais mensais</th><td colSpan={plans.length}/></tr>
                {commercialRows.map(({key,label})=><tr key={key} className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">{label}</th>{plans.map(plan=><td className="p-4" key={plan.name}>{formatPlanQuota(plan.commercialLimits[key])}</td>)}</tr>)}
                <tr className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">Recursos comerciais</th><td colSpan={plans.length}/></tr>
                {featureRows.map(({key,label})=><tr key={key} className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">{label}</th>{plans.map(plan=><td className="p-4" key={plan.name}>{plan.features[key]===true?"Incluído":plan.features[key]===false?"Não incluído":"Não informado"}</td>)}</tr>)}
                <tr className="border-t border-zinc-700"><th scope="row" className="p-4 font-medium">Automações personalizadas</th>{plans.map(plan=><td key={plan.name} className="p-4">Em desenvolvimento</td>)}</tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="container pb-16 md:pb-20">
        <p className="mb-6 flex items-start gap-2.5 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/70 p-4 text-sm text-slate-600 dark:text-zinc-300">
          <Info className="mt-0.5 size-4 shrink-0 text-orange-500" aria-hidden="true" />
          <span>{CONFIGURABLE_AUTOMATION_NOTICE}</span>
        </p>
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 shadow-[0_20px_45px_rgba(15,23,42,0.08)] md:p-10">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            Perguntas frequentes
          </h2>
          <div className="mt-6 divide-y divide-slate-100 dark:divide-zinc-800">
            {faqs.map(([question, answer]) => (
              <details key={question} className="group py-4 first:pt-0 last:pb-0">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-slate-900 dark:text-zinc-100 [&::-webkit-details-marker]:hidden">
                  <h3>{question}</h3>
                  <ChevronDown
                    className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{answer}</p>
              </details>
            ))}
          </div>
        </article>
      </section>

      <section className="container pb-16 md:pb-20">
        <ul className="mx-auto max-w-3xl space-y-2 text-center text-xs text-slate-500 dark:text-zinc-400">
          {billingNotes.map(note => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </section>

      <CtaBanner
        title="Ficou alguma dúvida"
        highlight="sobre os planos?"
        description="Fale com o comercial para entender qual plano combina com o tamanho da sua operação."
        primary={{ label: "Falar com o comercial", href: "/contato" }}
        secondary={{ label: "Ver termos de uso", href: "/termos" }}
      />
    </MarketingLayout>
  );
}

import { useLocation } from "wouter";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FileSpreadsheet,
  HandCoins,
  MessageCircle,
  Target,
  TrendingUp,
  Wrench,
} from "lucide-react";

import { usePageMeta } from "@/hooks/usePageMeta";
import { useRevealOnce } from "@/hooks/useRevealOnce";
import { MarketingLayout } from "@/components/MarketingLayout";
import { HowItWorksDemo } from "@/components/marketing/HowItWorksDemo";
import {
  CtaBanner,
  FeatureIcon,
  brandGradientText,
  marketingPrimaryButton,
  marketingSecondaryButton,
} from "@/components/marketing/MarketingUI";

import "./landing.css";

const howSteps: ReadonlyArray<readonly [string, string]> = [
  ["Recebe cliente", "Centraliza contato e histórico do atendimento."],
  ["Agenda serviço", "Organiza técnico, data e janela de execução."],
  ["Executa O.S.", "Acompanha status, prioridade e progresso."],
  ["Gera cobrança", "Vincula a cobrança ao serviço executado."],
  ["Recebe pagamento", "Registra o recebimento e acompanha o saldo."],
];

const problems = [
  {
    icon: MessageCircle,
    title: "Mensagens no WhatsApp",
    text: "Atendimento e decisão ficam em conversas perdidas e sem histórico operacional.",
  },
  {
    icon: FileSpreadsheet,
    title: "Planilhas desorganizadas",
    text: "Dados críticos ficam espalhados, duplicados e difíceis de confiar.",
  },
  {
    icon: Wrench,
    title: "Operação no improviso",
    text: "Sem fluxo claro, prazos estouram e a execução perde consistência.",
  },
  {
    icon: HandCoins,
    title: "Cobrança esquecida",
    text: "Serviço executado sem cobrança no tempo certo vira perda de caixa.",
  },
];

const benefits = [
  [
    "Pare de perder informação",
    "Cliente, atendimento e execução ficam no mesmo fluxo.",
  ],
  [
    "Saiba o que está acontecendo",
    "Confira o status do serviço e os eventos registrados na timeline.",
  ],
  [
    "Nunca esqueça de cobrar",
    "Cobrança nasce do serviço executado com rastreio.",
  ],
  [
    "Escale com controle",
    "Governança e indicadores sustentam crescimento sem caos.",
  ],
];

/** Card grafite sobre a base contínua (cores finais em landing.css). */
const landingCard =
  "landing-card rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900";

export default function Landing() {
  const [, navigate] = useLocation();
  const problemsRef = useRevealOnce<HTMLDivElement>();
  const benefitsRef = useRevealOnce<HTMLDivElement>();
  usePageMeta({
    title: "NexoGestão | Plataforma operacional para empresas de serviço",
    description:
      "Organize atendimento, execução, cobrança e governança em um fluxo único com o NexoGestão.",
  });

  return (
    <MarketingLayout variant="home">
      <div>
        <section className="landing-hero">
          <div className="container grid items-center gap-10 py-14 md:py-20 lg:grid-cols-2">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-orange-200 dark:border-orange-800 bg-white/80 dark:bg-zinc-900/80 px-3 py-1 text-xs font-semibold tracking-[0.12em] text-slate-700 dark:text-zinc-200">
                <span className="h-2 w-2 rounded-full bg-orange-500" />{" "}
                GESTÃO PARA EMPRESAS DE SERVIÇO
              </div>
              <h1 className="mt-5 text-4xl font-semibold leading-[1.05] tracking-tight text-slate-900 dark:text-zinc-100 sm:text-5xl lg:text-6xl">
                Tudo conectado.
                <span className={`block ${brandGradientText}`}>
                  Tudo sob controle.
                </span>
              </h1>
              <p className="mt-5 max-w-xl text-lg text-slate-600 dark:text-zinc-300">
                Cliente, agenda, ordem de serviço, cobrança e pagamento no mesmo
                fluxo. Sem planilha solta, sem conversa perdida, sem improviso.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => navigate("/register")}
                  className={marketingPrimaryButton}
                >
                  Começar avaliação <ArrowRight className="cta-arrow size-4" aria-hidden="true" />
                </button>
                <a
                  href="#fluxo"
                  className={marketingSecondaryButton}
                >
                  Ver como funciona
                </a>
              </div>

              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-slate-600 dark:text-zinc-300">
                {["Avaliação sem cartão", "Configuração em minutos", "Seus dados protegidos"].map(item => (
                  <li key={item} className="flex items-center gap-2">
                    <CheckCircle2 className="size-4 text-orange-500" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <figure className="hero-workflow rounded-3xl border p-4 sm:p-6">
              <figcaption className="text-sm font-medium text-slate-600 dark:text-zinc-300">
                Exemplo de atendimento
              </figcaption>
              <ol className="hero-handoff mt-5 grid grid-cols-3 gap-1 text-center sm:gap-3">
                {[
                  { initials: "MR", role: "Cliente", action: "Solicita o serviço" },
                  { initials: "JP", role: "Atendimento", action: "Agenda a visita" },
                  { initials: "RL", role: "Técnico", action: "Conclui a O.S." },
                ].map(({ initials, role, action }) => (
                  <li key={role} className="relative min-w-0">
                    <span aria-hidden="true" className="hero-avatar mx-auto grid size-11 place-items-center rounded-full border text-sm font-semibold">
                      {initials}
                    </span>
                    <p className="mt-2 break-words text-sm font-semibold">{role}</p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-zinc-300">{action}</p>
                  </li>
                ))}
              </ol>
              <article className="hero-work-order mt-6 rounded-2xl border p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">Ordem de Serviço #1847</h2>
                  <span className="chip chip-orange">Concluída</span>
                </div>
                <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
                  Marina Rodrigues · Manutenção · Técnico Rafael Lima
                </p>
                <div aria-hidden="true" className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-700">
                  <div className="hero-progress-fill h-full rounded-full bg-orange-500" />
                </div>
                <div className="hero-receipt mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--landing-border)] pt-4 text-sm">
                  <span className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                    Recebimento registrado
                  </span>
                  <span className="font-semibold">R$ 2.450,00</span>
                </div>
              </article>
            </figure>
          </div>
        </section>

        <section className="container">
          <div aria-hidden="true" className="landing-rule" />
          <div className="grid gap-6 py-10 text-center md:grid-cols-3">
            {[
              ["UM SÓ LUGAR", "Do contato ao pagamento"],
              ["HISTÓRICO COMPLETO", "Cada etapa registrada"],
              ["COBRANÇA EM DIA", "Nasce do serviço feito"],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-xs font-semibold tracking-[0.14em] text-orange-600 dark:text-orange-400">
                  {label}
                </p>
                <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-zinc-100">
                  {value}
                </p>
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="landing-rule" />
        </section>

        <section className="container py-16 md:py-20">
          <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 md:text-4xl">
            Sua operação está espalhada — e você sabe disso.
          </h2>
          <p className="mt-3 max-w-3xl text-slate-600 dark:text-zinc-300">
            Enquanto tenta manter tudo junto, informações críticas se perdem.
          </p>
          <div ref={problemsRef} className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {problems.map(problem => {
              const Icon = problem.icon;
              return (
                <article
                  key={problem.title}
                  className={`${landingCard} p-5 shadow-[0_10px_30px_rgba(15,23,42,0.04)]`}
                >
                  <div className="mb-4">
                    <FeatureIcon>
                      <Icon className="size-5" />
                    </FeatureIcon>
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
                    {problem.title}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{problem.text}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section id="fluxo" className="container scroll-mt-20 lg:scroll-mt-24">
          <div aria-hidden="true" className="landing-rule" />
          <div className="py-16 md:py-20">
            <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 md:text-4xl">
              Como funciona
            </h2>
            <p className="mt-3 text-slate-600 dark:text-zinc-300">
              Escolha uma etapa para acompanhar uma ordem de serviço fictícia, do atendimento ao recebimento.
            </p>
            <HowItWorksDemo steps={howSteps} />
          </div>
        </section>

        <section className="container pb-16 md:pb-20">
          <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 md:text-4xl">
            Benefícios reais. Visíveis todos os dias.
          </h2>
          <div ref={benefitsRef} className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {benefits.map(([title, text], i) => {
              const icons = [Target, BarChart3, HandCoins, TrendingUp];
              const Icon = icons[i];
              return (
                <article key={title} className={`${landingCard} p-5`}>
                  <FeatureIcon>
                    <Icon className="size-5" />
                  </FeatureIcon>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-zinc-100">
                    {title}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{text}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="container pb-16 md:pb-20">
          <article className="landing-highlight rounded-3xl p-8 text-white md:p-10">
            <div className="grid gap-8 lg:grid-cols-2">
              <div>
                <h2 className="text-3xl font-semibold md:text-4xl">
                  Não é só gestão. É operação estruturada.
                </h2>
                <p className="mt-4 text-zinc-300">
                  O NexoGestão não só guarda dados: ele organiza o fluxo real da
                  operação, do primeiro atendimento até os indicadores da gestão.
                </p>
                <div className="mt-6 space-y-3">
                  {[
                    "Cliente → agendamento → execução → cobrança → pagamento",
                    "Controle com timeline, status, SLA e governança",
                    "Tudo num sistema só, sem gambiarra entre ferramentas",
                  ].map(line => (
                    <div
                      key={line}
                      className="flex items-start gap-2 text-sm text-zinc-200"
                    >
                      <CheckCircle2 className="mt-0.5 size-4 text-emerald-400" />
                      {line}
                    </div>
                  ))}
                </div>
              </div>
              <div className="grid gap-3">
                {[
                  ["Operação e dados juntos", "Os painéis mostram o que está acontecendo, não o que alguém lembrou de anotar."],
                  ["Mais velocidade", "Menos tempo procurando informação, mais tempo atendendo."],
                  ["Crescer sem improviso", "Processos claros que continuam funcionando com mais clientes e equipe."],
                ].map(([card, text]) => (
                  <div
                    key={card}
                    className="rounded-2xl border border-white/10 bg-white/[0.04] p-4"
                  >
                    <p className="font-semibold">{card}</p>
                    <p className="mt-1 text-sm text-zinc-300">{text}</p>
                  </div>
                ))}
              </div>
            </div>
          </article>
        </section>

        <section className="container pb-16 md:pb-20">
          <article className="landing-card mx-auto max-w-4xl rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 text-center shadow-[0_15px_40px_rgba(15,23,42,0.06)]">
            <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100">
              Escolha um plano para sua operação
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-slate-600 dark:text-zinc-300">
              Compare recursos e limites de clientes, agendamentos, mensagens e usuários.
            </p>
            <div className="mt-6 grid gap-3 text-left md:grid-cols-3">
              {[
                "ATENDIMENTO|Organize clientes e agenda",
                "OPERAÇÃO|Acompanhe as ordens de serviço",
                "FINANCEIRO|Acompanhe cobranças e recebimentos",
              ].map(item => {
                const [month, title] = item.split("|");
                return (
                  <div
                    key={item}
                    className="landing-card-inset rounded-2xl border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] p-4"
                  >
                    <p className="text-xs font-semibold tracking-[0.12em] text-orange-600 dark:text-orange-400">
                      {month}
                    </p>
                    <p className="mt-2 font-semibold text-slate-900 dark:text-zinc-100">{title}</p>
                  </div>
                );
              })}
            </div>
          </article>
        </section>

        <CtaBanner
          title="Organize sua equipe"
          highlight="do atendimento à cobrança."
          description="Com o NexoGestão, atendimento, execução, cobrança e controle trabalham na mesma direção."
          primary={{ label: "Começar avaliação", href: "/register" }}
          secondary={{ label: "Comparar planos", href: "/precos" }}
        />
      </div>
    </MarketingLayout>
  );
}

import { useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  CreditCard,
  FileSpreadsheet,
  HandCoins,
  MessageCircle,
  Shield,
  Target,
  TrendingUp,
  Users,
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

const flowItems = [
  { icon: Users, title: "Cliente", subtitle: "Cadastro centralizado" },
  { icon: Calendar, title: "Agendamento", subtitle: "Agenda com prioridade" },
  { icon: Wrench, title: "Ordem de serviço", subtitle: "Execução monitorada" },
  {
    icon: CircleDollarSign,
    title: "Cobrança",
    subtitle: "Fatura sem esquecimento",
  },
  { icon: CreditCard, title: "Pagamento", subtitle: "Baixa em tempo real" },
  { icon: Clock3, title: "Timeline", subtitle: "Rastro operacional" },
  { icon: Shield, title: "Governança", subtitle: "SLA, NPS e controle" },
];

const howSteps: ReadonlyArray<readonly [string, string]> = [
  ["Recebe cliente", "Centraliza contato e histórico do atendimento."],
  ["Agenda serviço", "Organiza técnico, data e janela de execução."],
  ["Executa O.S.", "Acompanha status, prioridade e progresso."],
  ["Gera cobrança", "Cria fatura conectada ao serviço executado."],
  ["Recebe pagamento", "Confirma recebimento com rastreabilidade."],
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
    "Timeline e status mostram cada etapa em tempo real.",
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
  const [selectedFlow, setSelectedFlow] = useState<string | null>(null);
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

            <div className="hero-stage">
              <article data-journey="1" className="hero-card top-0 left-0 w-60">
                <p className="label">Cliente</p>
                <p className="title">Marina Rodrigues</p>
                <div className="mt-3 flex items-center justify-between">
                  <span className="chip chip-green">cliente ativo</span>
                  <span className="chip">12 serviços</span>
                </div>
              </article>

              <article data-journey="2" className="hero-card top-8 right-0 w-64">
                <div className="mb-3 flex items-center justify-between">
                  <p className="title text-base">Agendamento</p>
                  <span className="chip chip-blue">Hoje</span>
                </div>
                <ul className="space-y-2 text-sm text-slate-600 dark:text-zinc-300">
                  <li>09:00 • Vistoria inicial</li>
                  <li>11:30 • Execução técnica</li>
                  <li>15:00 • Fechamento e validação</li>
                </ul>
              </article>

              <article data-journey="3" className="hero-card top-40 left-10 w-80">
                <p className="title">Ordem de Serviço #1847</p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm text-slate-600 dark:text-zinc-300">
                  <p>
                    Status:{" "}
                    <span className="font-medium text-orange-600 dark:text-orange-400">
                      Em execução
                    </span>
                  </p>
                  <p>Tipo: Manutenção</p>
                  <p>Técnico: Rafael Lima</p>
                  <p>Prioridade: Alta</p>
                </div>
                <div className="mt-4">
                  <div className="mb-1 flex justify-between text-xs text-slate-500 dark:text-zinc-400">
                    <span>Progresso</span>
                    <span>65%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200 dark:bg-zinc-700">
                    <div className="hero-progress-fill h-2 w-[65%] rounded-full bg-orange-500" />
                  </div>
                </div>
              </article>

              <article data-journey="4" className="hero-card top-64 right-10 w-56">
                <p className="title">Cobrança</p>
                <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-zinc-100">
                  R$ 2.450
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">Vencimento: 14/04</p>
                <span className="chip chip-orange mt-3">Fatura enviada</span>
              </article>

              <article data-journey="5" className="hero-card hero-card-paid top-96 left-0 w-56">
                <p className="title">Pagamento confirmado</p>
                <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">PIX • há 2 min</p>
                <p className="hero-paid-amount mt-3 font-semibold text-emerald-600 dark:text-emerald-400">
                  + R$ 2.450,00
                </p>
              </article>

              <article data-journey="6" className="hero-card top-[22rem] right-0 w-60">
                <p className="title">Timeline</p>
                <ul className="mt-2 space-y-2 text-sm text-slate-600 dark:text-zinc-300">
                  <li>• OS criada</li>
                  <li>• Técnico alocado</li>
                  <li>• Pagamento recebido</li>
                </ul>
              </article>

              <article data-journey="7" className="hero-card bottom-0 left-24 w-64">
                <p className="title">Governança / SLA</p>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                  <div className="rounded-lg bg-orange-50 dark:bg-orange-950 p-2">
                    <p className="font-semibold text-orange-600 dark:text-orange-400">97%</p>
                    <p className="text-slate-500 dark:text-zinc-400">SLA</p>
                  </div>
                  <div className="rounded-lg bg-orange-50 dark:bg-orange-950 p-2">
                    <p className="font-semibold text-orange-600 dark:text-orange-400">74</p>
                    <p className="text-slate-500 dark:text-zinc-400">NPS</p>
                  </div>
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950 p-2">
                    <p className="font-semibold text-emerald-600 dark:text-emerald-400">2h12</p>
                    <p className="text-slate-500 dark:text-zinc-400">Tempo médio</p>
                  </div>
                </div>
              </article>
            </div>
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
              O fluxo completo em um único lugar
            </h2>
            <div className="landing-snap-row -mx-4 mt-8 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 xl:mx-0 xl:overflow-visible xl:px-0 xl:pb-0">
              <ol className="flex w-max items-stretch gap-3 xl:grid xl:w-auto xl:grid-cols-7">
                {flowItems.map((item, index) => {
                  const Icon = item.icon;
                  const selected = selectedFlow === item.title;
                  return (
                    <li key={item.title} className="flex w-52 shrink-0 xl:w-auto">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedFlow(selected ? null : item.title)}
                        className={`flex w-full flex-col items-start rounded-2xl border p-4 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                          selected
                            ? "border-orange-400 bg-orange-50/70 dark:border-orange-500/60 dark:bg-[#1d1712]"
                            : "border-slate-200 bg-white hover:border-orange-200 dark:border-[#26262a] dark:bg-[#18181b] dark:hover:border-zinc-600"
                        }`}
                      >
                        <FeatureIcon>
                          <Icon className="size-4" />
                        </FeatureIcon>
                        <span className="mt-3 block text-sm font-semibold text-slate-900 dark:text-zinc-100">
                          {item.title}
                        </span>
                        <span className="mt-1 block text-xs text-slate-600 dark:text-zinc-300">
                          {item.subtitle}
                        </span>
                        {index < flowItems.length - 1 ? (
                          <span aria-hidden="true" className="mt-auto pt-3">
                            <ArrowRight
                              className={`size-3 transition-colors ${selected ? "text-orange-500" : "text-slate-400 dark:text-zinc-500"}`}
                            />
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </section>

        <section className="container">
          <div aria-hidden="true" className="landing-rule" />
          <div className="py-16 md:py-20">
            <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 md:text-4xl">
              Como funciona
            </h2>
            <p className="mt-3 text-slate-600 dark:text-zinc-300">
              Cinco passos. Sem complicação. Sua operação flui.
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
              Comece simples. Evolua rápido.
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-slate-600 dark:text-zinc-300">
              Começa com o básico e evolui para governança, análises e
              integrações.
            </p>
            <div className="mt-6 grid gap-3 text-left md:grid-cols-3">
              {[
                "MÊS 1|Início rápido",
                "MÊS 3|Operação estável",
                "MÊS 6|Evolução contínua",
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
          title="Ou você organiza sua operação…"
          highlight="ou continua no improviso."
          description="Com o NexoGestão, atendimento, execução, cobrança e controle trabalham na mesma direção."
          primary={{ label: "Começar avaliação", href: "/register" }}
          secondary={{ label: "Ver como funciona", href: "#fluxo" }}
        />
      </div>
    </MarketingLayout>
  );
}

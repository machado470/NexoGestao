import {
  Bot,
  Calendar,
  Clock3,
  FileBarChart2,
  HandCoins,
  MessageCircle,
  Shield,
  Users,
  Wrench,
} from "lucide-react";

import { MarketingLayout } from "@/components/MarketingLayout";
import { CheckList, CtaBanner, PageHero } from "@/components/marketing/MarketingUI";
import { usePageMeta } from "@/hooks/usePageMeta";

import "./landing.css";
import { FeatureCatalog } from "./WebsiteV2";

const features = [
  {
    icon: Users,
    title: "Clientes",
    text: "Cadastro único com histórico, contatos, recorrência e contexto de cada atendimento.",
  },
  {
    icon: Calendar,
    title: "Agenda",
    text: "Planejamento por horário, prioridade e responsável para evitar conflito na execução.",
  },
  {
    icon: FileBarChart2,
    title: "Orçamentos e catálogo de serviços",
    text: "Organize os serviços e envie orçamentos por link para aprovação do cliente.",
  },
  {
    icon: Wrench,
    title: "Ordens de serviço",
    text: "Abertura, execução e conclusão com status e responsáveis claros.",
  },
  {
    icon: HandCoins,
    title: "Financeiro",
    text: "Acompanhe cobranças de serviços, registre recebimentos e consulte saldos.",
  },
  {
    icon: Clock3,
    title: "Timeline",
    text: "Histórico dos eventos importantes para auditoria e melhoria contínua.",
  },
  {
    icon: Shield,
    title: "Governança",
    text: "Indicadores de operação, qualidade, SLA e visão para a gestão.",
  },
  {
    icon: MessageCircle,
    title: "WhatsApp",
    text: "Quando o canal está configurado, acompanhe conversas e o histórico de atendimento.",
  },
  {
    icon: FileBarChart2,
    title: "Relatórios",
    text: "Desempenho consolidado para decidir sobre capacidade, margem e eficiência.",
  },
  {
    icon: Bot,
    title: "Automações",
    soon: true,
    text: "Regras e gatilhos personalizados estão em desenvolvimento e ainda não estão disponíveis. Rotinas específicas de cobrança e WhatsApp são recursos separados.",
  },
];

const operatingOutcomes = [
  "Menos retrabalho na abertura e na execução das ordens.",
  "Agenda e alocação de técnicos mais previsíveis.",
  "Cobrança feita logo depois do serviço concluído.",
  "Visão gerencial com dados confiáveis para priorizar.",
];

export default function FunctionalitiesPage() {
  usePageMeta({
    title: "NexoGestão | Funcionalidades",
    description:
      "Explore as funcionalidades do NexoGestão: clientes, agenda, ordens de serviço, financeiro, timeline, governança, WhatsApp e relatórios.",
  });

  return (
    <MarketingLayout>
      <PageHero
        eyebrow="FUNCIONALIDADES"
        title="Tudo que a sua operação precisa,"
        highlight="no mesmo lugar."
        description="Cada recurso resolve uma dor específica, sem quebrar o fluxo do atendimento ao pagamento."
      />

      <FeatureCatalog items={features} />

      <section className="container pb-16 md:pb-20">
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] p-8 md:p-10">
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100 md:text-3xl">
            O que muda quando a equipe usa tudo junto
          </h2>
          <p className="mt-3 max-w-3xl text-slate-600 dark:text-zinc-300">
            Os recursos rendem mais quando trabalham em conjunto, dentro do fluxo da empresa.
          </p>
          <CheckList items={operatingOutcomes} className="mt-6 grid gap-3 space-y-0 md:grid-cols-2" />
        </article>
      </section>

      <CtaBanner
        title="Quer ver esses recursos"
        highlight="no seu dia a dia?"
        description="Agende uma demonstração: mapeamos o fluxo atual da sua empresa e montamos um plano de implantação."
        primary={{ label: "Começar avaliação", href: "/register" }}
        secondary={{ label: "Agendar demonstração", href: "/contato" }}
      />
    </MarketingLayout>
  );
}

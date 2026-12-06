import { Building2, Compass, ShieldCheck } from "lucide-react";

import { MarketingLayout } from "@/components/MarketingLayout";
import { CheckList, CtaBanner, FeatureIcon, PageHero } from "@/components/marketing/MarketingUI";
import { usePageMeta } from "@/hooks/usePageMeta";

import "./landing.css";

const pillars = [
  {
    icon: Compass,
    title: "Visão",
    text: "Transformar a rotina de empresas de serviço em um fluxo claro, com responsáveis, prazos e padrão de execução.",
  },
  {
    icon: Building2,
    title: "Para quem",
    text: "Empresas de serviço que querem sair das planilhas e das mensagens soltas para crescer com controle.",
  },
  {
    icon: ShieldCheck,
    title: "Compromisso",
    text: "Unir operação e financeiro com histórico completo, para decisões mais seguras no dia a dia.",
  },
];

const principles = [
  "Clareza antes de complexidade: o sistema precisa ser fácil de usar no corre do dia a dia.",
  "Dados confiáveis do primeiro contato até o pagamento.",
  "Orçamentos, agenda, ordens de serviço e cobranças conectados ao histórico da empresa.",
  "Evolução contínua guiada pelo uso real de empresas de serviço.",
];

export default function About() {
  usePageMeta({
    title: "NexoGestão | Sobre",
    description:
      "Conheça a visão do NexoGestão para transformar operações de serviços em fluxos estruturados e rastreáveis.",
  });

  return (
    <MarketingLayout>
      <PageHero
        eyebrow="SOBRE"
        title="Operação organizada para"
        highlight="empresas de serviço."
        description="Criamos o NexoGestão para tirar a operação do improviso: menos retrabalho, mais previsibilidade e o serviço feito ligado ao dinheiro que entra."
      />

      <section className="container pb-16 md:pb-20">
        <div className="grid gap-4 md:grid-cols-3">
          {pillars.map(item => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-6 shadow-[0_10px_30px_rgba(15,23,42,0.04)]"
              >
                <FeatureIcon>
                  <Icon className="size-5" />
                </FeatureIcon>
                <h2 className="mt-4 text-xl font-semibold text-slate-900 dark:text-zinc-100">{item.title}</h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{item.text}</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="container pb-16 md:pb-20">
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 shadow-[0_20px_45px_rgba(15,23,42,0.08)] md:p-10">
          <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100">
            Como pensamos produto e relacionamento
          </h2>
          <CheckList items={principles} className="mt-6 text-base" />
        </article>
      </section>

      <CtaBanner
        title="Quer ver como isso funciona"
        highlight="na sua empresa?"
        description="Conte como sua operação funciona hoje e mostramos o melhor caminho para organizar."
        primary={{ label: "Falar com a equipe", href: "/contato" }}
        secondary={{ label: "Conhecer o produto", href: "/produto" }}
      />
    </MarketingLayout>
  );
}

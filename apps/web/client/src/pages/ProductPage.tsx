import {
  Calendar,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Shield,
  Users,
  Wrench,
} from "lucide-react";
import { MarketingLayout } from "@/components/MarketingLayout";
import {
  CheckList,
  CtaBanner,
} from "@/components/marketing/MarketingUI";
import { usePageMeta } from "@/hooks/usePageMeta";

import "./landing.css";
import { ProductHero, ProductShowcase, ProductFlow } from "./WebsiteV2";

const modules = [
  {
    icon: Users,
    title: "Clientes",
    text: "Histórico completo de atendimento, contatos e recorrência em um único cadastro.",
  },
  {
    icon: Calendar,
    title: "Agendamentos",
    text: "Agenda organizada por prioridade, disponibilidade técnica e janela operacional.",
  },
  {
    icon: Wrench,
    title: "Ordens de serviço",
    text: "Execução monitorada por status, responsável, SLA e evolução da atividade.",
  },
  {
    icon: CircleDollarSign,
    title: "Cobrança",
    text: "Geração de cobrança vinculada ao serviço para reduzir esquecimentos e retrabalho.",
  },
  {
    icon: CreditCard,
    title: "Pagamento",
    text: "Baixa financeira conectada à operação, com registro e rastreabilidade.",
  },
  {
    icon: Clock3,
    title: "Timeline",
    text: "Linha do tempo com eventos-chave do primeiro contato até o pós-serviço.",
  },
  {
    icon: Shield,
    title: "Governança",
    text: "Visão executiva com indicadores operacionais, qualidade e consistência da execução.",
  },
];

const flow = [
  [
    "Cliente",
    "Recebe a solicitação e centraliza dados e histórico no cadastro.",
  ],
  [
    "Orçamento",
    "Monte uma proposta e envie o link de aprovação ao cliente.",
  ],
  [
    "Agendamento",
    "Define responsável, data e janela com contexto operacional.",
  ],
  [
    "Ordem de serviço",
    "Acompanha progresso, prioridade e validação de execução.",
  ],
  ["Cobrança", "Gera a cobrança sem desconectar do serviço executado."],
  ["Pagamento", "Registra a baixa manual e acompanha o saldo da cobrança."],
  [
    "Timeline e governança",
    "Consolida rastros para auditoria, melhoria e escala.",
  ],
];

const benefits = [
  "Menos improviso no dia a dia e mais previsibilidade para a equipe.",
  "Redução de perdas financeiras por cobrança fora do tempo.",
  "Decisão mais rápida com operação, financeiro e histórico no mesmo fluxo.",
  "Escalabilidade sem perder controle operacional e padrão de execução.",
];

const trustPillars = [
  {
    title: "Fluxo único com responsabilidade clara",
    text: "Cada etapa operacional possui dono, status e histórico. Isso reduz ruído entre comercial, operação e financeiro.",
  },
  {
    title: "Rastreabilidade para decisão executiva",
    text: "Eventos críticos ficam documentados para auditoria interna, indicadores e revisões de processo.",
  },
  {
    title: "Cresce sem virar bagunça",
    text: "Implantação por etapas, por equipe ou unidade, mantendo o mesmo padrão de operação.",
  },
];

export default function ProductPage() {
  usePageMeta({
    title: "NexoGestão | Produto",
    description:
      "Conheça os módulos do NexoGestão para organizar clientes, agenda, ordens de serviço, cobrança e governança.",
  });
  return (
    <MarketingLayout>
      <ProductHero />
      <ProductShowcase items={modules} />
      <ProductFlow steps={flow} />

      <section className="container webv2-section">
        <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 shadow-[0_20px_45px_rgba(15,23,42,0.08)] md:p-10">
          <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100">
            Benefícios operacionais no dia a dia
          </h2>
          <CheckList items={benefits} className="mt-6 grid gap-3 space-y-0 text-base md:grid-cols-2" />
        </article>
      </section>

      <section className="webv2-trust py-16 md:py-20">
        <div className="container">
          <h2 className="text-3xl font-semibold text-slate-900 dark:text-zinc-100 md:text-4xl">
            Feito para passar confiança
          </h2>
          <p className="mt-3 max-w-3xl text-slate-600 dark:text-zinc-300">
            Para a equipe, para a liderança e para o cliente final: cada etapa
            com dono, status e histórico.
          </p>
          <div className="webv2-editorial-grid mt-8 grid gap-6 md:grid-cols-3">
            {trustPillars.map(item => (
              <article
                key={item.title}
                className="webv2-editorial-item"
              >
                <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <CtaBanner
        className="pt-16 md:pt-20"
        title="Pronto para sair"
        highlight="do improviso?"
        description="Comece a avaliação ou fale com a equipe para uma demonstração guiada."
        primary={{ label: "Começar avaliação", href: "/register" }}
        secondary={{ label: "Solicitar demonstração", href: "/contato" }}
      />
    </MarketingLayout>
  );
}

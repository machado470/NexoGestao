import { useCallback, useState, type FormEvent } from "react";
import { useSearch } from "wouter";
import { Mail, MessageCircleMore, PhoneCall } from "lucide-react";

import { MarketingLayout } from "@/components/MarketingLayout";
import {
  CheckList,
  FeatureIcon,
  PageHero,
  marketingPrimaryButton,
  marketingSecondaryButton,
} from "@/components/marketing/MarketingUI";
import { usePageMeta } from "@/hooks/usePageMeta";
import { cn } from "@/lib/utils";

import "./landing.css";

const CONTACT_EMAIL = "contato@nexogestao.com.br";

/**
 * Link do WhatsApp comercial (ex.: https://wa.me/5511999999999).
 * Sem a variável configurada, o card mostra "em breve" em vez de um número de exemplo.
 */
const WHATSAPP_URL: string | undefined = import.meta.env.VITE_CONTACT_WHATSAPP_URL || undefined;

const inputClass =
  "mt-1 w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2.5 text-slate-900 dark:text-zinc-100 outline-none ring-orange-500/20 transition focus:border-orange-400 focus:ring-4";

const firstContactSteps = [
  "Use o formulário para preparar um e-mail de solicitação de demonstração.",
  "Entendemos o seu fluxo antes de qualquer proposta.",
  "Assuntos de privacidade e jurídico seguem para os canais certos.",
];

export default function ContactPage() {
  const search = useSearch();
  const plan = new URLSearchParams(search).get("plano")?.replace(/\s+/g, " ").trim().slice(0, 80);
  const query = new URLSearchParams(search);
  const modularSummary = plan === "Personalizado" ? [
    "Áreas de interesse: " + (query.get("modulos") || "A definir").replace(/\s+/g," ").slice(0,500),
    "Usuários pretendidos: " + (query.get("usuarios") || "A definir").replace(/\s+/g," ").slice(0,10),
    "Estimativa informada pelo visitante (não vinculante): " + (query.get("estimativa") || "A consultar").replace(/\s+/g," ").slice(0,40),
  ].join("\n") : "";
  const [status, setStatus] = useState<{ tone: "error" | "ok"; text: string } | null>(null);

  const handleRequestDemo = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    const name = String(form.get("name") ?? "").trim();
    const company = String(form.get("company") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const phone = String(form.get("phone") ?? "").trim();
    const goals = String(form.get("goals") ?? "").trim();

    if (!name || !company || !email || !goals) {
      setStatus({ tone: "error", text: "Preencha nome, empresa, e-mail e o que você quer organizar para enviar." });
      return;
    }

    const subject = encodeURIComponent(plan
      ? `Consulta comercial sobre ${plan} - ${company}`
      : `Solicitação de demonstração - ${company}`);
    const body = encodeURIComponent(
      [
        `Nome: ${name}`,
        `Empresa: ${company}`,
        `E-mail: ${email}`,
        ...(plan ? [`Plano de interesse: ${plan}`] : []),
        ...(modularSummary ? [modularSummary] : []),
        `WhatsApp: ${phone || "Não informado"}`,
        "",
        "O que quer organizar primeiro:",
        goals,
      ].join("\n")
    );

    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`;
    setStatus({ tone: "ok", text: "Abrimos o seu aplicativo de e-mail com a mensagem pronta. É só enviar." });
  }, [plan, modularSummary]);

  usePageMeta({
    title: "NexoGestão | Contato",
    description:
      "Entre em contato com o time NexoGestão para agendar demonstração e estruturar sua operação.",
  });

  return (
    <MarketingLayout>
      <PageHero
        eyebrow="CONTATO"
        title="Vamos organizar"
        highlight="a sua operação?"
        description="Conte como a sua empresa funciona hoje e mostramos o melhor próximo passo."
      />

      <section className="container pb-16 md:pb-20">
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <article id="solicitar-demonstracao" className="scroll-mt-24 rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-8 shadow-[0_20px_45px_rgba(15,23,42,0.08)] md:p-10">
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">{plan ? "Consultar plano" : "Solicitar demonstração"}</h2>
            {plan && <p className="mt-2 break-words text-sm font-medium">Plano de interesse · {plan}</p>}
            {modularSummary && <p className="mt-2 whitespace-pre-line break-words text-sm">{modularSummary}</p>}
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
              Preencha os dados para preparar a mensagem no seu aplicativo de e-mail. Revise e envie por lá.
            </p>

            <form className="mt-6 grid gap-4 md:grid-cols-2" onSubmit={handleRequestDemo}>
              <label className="text-sm font-medium text-slate-700 dark:text-zinc-200">
                Nome
                <input type="text" name="name" required autoComplete="name" className={inputClass} placeholder="Seu nome" />
              </label>
              <label className="text-sm font-medium text-slate-700 dark:text-zinc-200">
                Empresa
                <input
                  type="text"
                  name="company"
                  required
                  autoComplete="organization"
                  className={inputClass}
                  placeholder="Nome da empresa"
                />
              </label>
              <label className="text-sm font-medium text-slate-700 dark:text-zinc-200">
                E-mail
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  className={inputClass}
                  placeholder="voce@empresa.com"
                />
              </label>
              <label className="text-sm font-medium text-slate-700 dark:text-zinc-200">
                WhatsApp <span className="font-normal text-slate-400 dark:text-zinc-500">(opcional)</span>
                <input type="tel" name="phone" autoComplete="tel" className={inputClass} placeholder="(11) 99999-9999" />
              </label>
              <label className="text-sm font-medium text-slate-700 dark:text-zinc-200 md:col-span-2">
                O que você quer organizar primeiro?
                <textarea
                  rows={4}
                  name="goals"
                  required
                  className={inputClass}
                  placeholder="Ex.: atendimento, ordens de serviço e cobrança"
                />
              </label>
              <div className="md:col-span-2">
                <button type="submit" className={marketingPrimaryButton}>
                  {plan ? "Preparar e-mail de consulta" : "Preparar e-mail de demonstração"}
                </button>
                <p
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "mt-3 text-sm",
                    status?.tone === "error"
                      ? "text-red-600 dark:text-red-400"
                      : "text-slate-600 dark:text-zinc-300"
                  )}
                >
                  {status?.text}
                </p>
              </div>
            </form>
          </article>

          <article className="rounded-3xl border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] p-8 md:p-10">
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">Como é o primeiro contato</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-zinc-300">
              O NexoGestão atende empresas de serviço em fase de organização e crescimento. A conversa começa pelo
              diagnóstico do seu fluxo, para a implantação fazer sentido para o seu momento.
            </p>
            <CheckList items={firstContactSteps} className="mt-6" />
          </article>
        </div>
      </section>
      <section className="container webv2-contact-channels pb-16 md:pb-20">
        <div className="grid gap-6 lg:grid-cols-3">
          <article className="flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5">
            <FeatureIcon>
              <MessageCircleMore className="size-5" />
            </FeatureIcon>
            <h2 className="mt-4 text-xl font-semibold text-slate-900 dark:text-zinc-100">WhatsApp</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
              Canal rápido para dúvidas comerciais e para agendar uma demonstração.
            </p>
            {WHATSAPP_URL ? (
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noreferrer"
                className={cn(marketingSecondaryButton, "mt-auto self-start px-4 py-2.5 text-sm")}
              >
                Abrir WhatsApp
              </a>
            ) : (
              <p className="mt-auto pt-5 text-sm font-semibold text-slate-500 dark:text-zinc-400">
                Número comercial em breve. Use o e-mail ou o formulário.
              </p>
            )}
          </article>

          <article className="flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5">
            <FeatureIcon>
              <Mail className="size-5" />
            </FeatureIcon>
            <h2 className="mt-4 text-xl font-semibold text-slate-900 dark:text-zinc-100">E-mail</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
              Para propostas, parcerias e assuntos institucionais.
            </p>
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className={cn(marketingSecondaryButton, "mt-5 self-start px-4 py-2.5 text-sm")}
            >
              {CONTACT_EMAIL}
            </a>
          </article>

          <article className="flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5">
            <FeatureIcon>
              <PhoneCall className="size-5" />
            </FeatureIcon>
            <h2 className="mt-4 text-xl font-semibold text-slate-900 dark:text-zinc-100">Atendimento comercial</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">Segunda a sexta, das 9h às 18h (horário de Brasília).</p>
            <p className="mt-5 text-sm font-semibold text-slate-700 dark:text-zinc-200">Resposta em até 1 dia útil.</p>
          </article>
        </div>
      </section>

    </MarketingLayout>
  );
}

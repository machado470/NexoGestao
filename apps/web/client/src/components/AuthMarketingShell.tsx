import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft } from "lucide-react";
import { BrandSignature } from "@/components/BrandSignature";

import "@/pages/landing.css";
import { AuthCard, PublicCard } from "@/components/ui/context-cards";

type AuthMarketingShellProps = {
  badge: string;
  title: string;
  description: string;
  asideTitle: string;
  asideDescription: string;
  asideItems: string[];
  bottomPanelTitle: string;
  bottomPanelSteps: Array<{ label: string; value: string; description: string }>;
  backTo?: string;
  backLabel?: string;
  children: ReactNode;
};

export function AuthMarketingShell({
  badge,
  title,
  description,
  asideTitle,
  asideDescription,
  asideItems,
  bottomPanelTitle,
  bottomPanelSteps,
  backTo = "/",
  backLabel = "Voltar para home",
  children,
}: AuthMarketingShellProps) {
  const [, navigate] = useLocation();

  return (
    <div className="nexo-auth landing-root auth-marketing-shell min-h-screen text-slate-900 dark:text-zinc-100 dark:[color-scheme:dark] dark:[--field-bg:#27272a]">
      <main className="container py-4 sm:py-8 lg:py-10">
        <div className="grid lg:min-h-[calc(100svh-5rem)] overflow-hidden rounded-[2rem] border border-[var(--border-subtle)] dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/80 shadow-[0_25px_60px_rgba(15,23,42,0.08)] backdrop-blur-sm lg:grid-cols-[1.05fr_0.95fr]">
          <section className="relative hidden border-r border-[var(--border-subtle)] dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/70 lg:block">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(249,115,22,0.16),transparent_35%),radial-gradient(circle_at_bottom_right,rgba(59,130,246,0.12),transparent_30%)] dark:bg-[radial-gradient(circle_at_top_left,rgba(249,115,22,0.12),transparent_35%)]" />
            <div className="relative flex h-full flex-col justify-between p-10 xl:p-14">
              <div>
                <button type="button" onClick={() => navigate("/")} className="flex items-center gap-3">
                  <BrandSignature
                    animated
                    subtitle="operação centralizada de verdade"
                    className="[&>div:nth-child(2)>p:first-child]:text-slate-900 [&>div:nth-child(2)>p:last-child]:text-slate-500 dark:[&>div:nth-child(2)>p:first-child]:text-zinc-100 dark:[&>div:nth-child(2)>p:last-child]:text-zinc-400"
                  />
                </button>

                <div className="mt-14 max-w-xl">
                  <span className="inline-flex items-center rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold tracking-[0.12em] text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200">
                    {badge}
                  </span>
                  <h2 className="mt-5 text-4xl font-semibold leading-tight text-slate-900 dark:text-zinc-100 xl:text-5xl">{asideTitle}</h2>
                  <p className="mt-6 text-base leading-7 text-slate-600 dark:text-zinc-300 xl:text-lg">{asideDescription}</p>

                  <div className="mt-8 space-y-3">
                    {asideItems.map((item) => (
                      <div key={item} className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-4 text-sm text-slate-600 dark:text-zinc-300 shadow-sm">
                        {item}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <PublicCard className="mt-8 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5 shadow-[0_14px_30px_rgba(15,23,42,0.06)]">
                <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{bottomPanelTitle}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {bottomPanelSteps.map((step) => (
                    <div key={step.label} className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] dark:bg-zinc-800 p-3">
                      <p className="text-xs text-slate-600 dark:text-zinc-300">{step.label}</p>
                      <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-zinc-100">{step.value}</p>
                      <p className="mt-1 text-xs text-slate-600 dark:text-zinc-300">{step.description}</p>
                    </div>
                  ))}
                </div>
              </PublicCard>
            </div>
          </section>

          <section className="flex min-w-0 items-center justify-center px-4 py-6 sm:p-8 lg:p-10">
            <div className="w-full max-w-md">
              <div className="mb-3 lg:hidden">
                <BrandSignature subtitle="Gestão da sua operação" className="[&>div:nth-child(2)>p:first-child]:text-slate-900 dark:[&>div:nth-child(2)>p:first-child]:text-zinc-100" />
              </div>
              <button
                type="button"
                onClick={() => navigate(backTo)}
                className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-md text-sm text-slate-600 dark:text-zinc-300 transition-colors hover:text-slate-900 dark:hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700"
              >
                <ArrowLeft className="size-4" />
                {backLabel}
              </button>

              <AuthCard className="rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-4 shadow-[0_20px_45px_rgba(15,23,42,0.08)] sm:p-7">
                <span className="inline-flex rounded-full border border-slate-200 dark:border-zinc-700 bg-[var(--surface-base)] dark:bg-zinc-800 px-3 py-1 text-xs font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-zinc-200">
                  {badge}
                </span>
                <h1 className="mt-4 text-2xl font-semibold text-slate-900 dark:text-zinc-100">{title}</h1>
                <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-zinc-300">{description}</p>

                <div className="mt-6">{children}</div>
              </AuthCard>

              <div className="mt-5 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-zinc-400">
                <Link href="/" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Início</Link>
                <Link href="/produto" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Produto</Link>
                <Link href="/precos" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Preços</Link>
                <Link href="/contato" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Contato</Link>
                <Link href="/privacidade" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Privacidade</Link>
                <Link href="/termos" className="inline-flex min-h-8 items-center hover:text-slate-800 dark:hover:text-zinc-100">Termos</Link>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

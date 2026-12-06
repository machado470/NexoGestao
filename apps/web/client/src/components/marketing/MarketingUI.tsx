import type { ReactNode } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Link } from "wouter";

import { NexoSymbol } from "@/components/NexoSymbol";
import { cn } from "@/lib/utils";

/** Botão principal das páginas públicas (degradê laranja da marca). */
export const marketingPrimaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] px-6 py-3 font-semibold text-white shadow-[0_12px_28px_rgba(236,110,47,0.35)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600";

/** Botão secundário das páginas públicas (contorno neutro). */
export const marketingSecondaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-6 py-3 font-semibold text-slate-700 dark:text-zinc-200 transition hover:bg-[var(--surface-base)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600";

/** Texto com o degradê laranja da marca. */
export const brandGradientText =
  "bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] bg-clip-text text-transparent";

type CtaLink = { label: string; href: string };

function CtaAnchor({ link, className, children }: { link: CtaLink; className: string; children: ReactNode }) {
  if (link.href.startsWith("#") || link.href.startsWith("mailto:") || link.href.startsWith("http")) {
    return (
      <a href={link.href} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={link.href} className={className}>
      {children}
    </Link>
  );
}

export function MarketingButton({
  link,
  variant = "primary",
  arrow = false,
  className,
}: {
  link: CtaLink;
  variant?: "primary" | "secondary";
  arrow?: boolean;
  className?: string;
}) {
  return (
    <CtaAnchor
      link={link}
      className={cn(variant === "primary" ? marketingPrimaryButton : marketingSecondaryButton, className)}
    >
      {link.label}
      {arrow ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
    </CtaAnchor>
  );
}

/** Abertura padrão das páginas públicas. */
export function PageHero({
  eyebrow,
  title,
  highlight,
  description,
  align = "center",
  children,
}: {
  eyebrow: string;
  title: string;
  highlight?: string;
  description?: ReactNode;
  align?: "center" | "left";
  children?: ReactNode;
}) {
  return (
    <section className="container py-14 md:py-20">
      <div className={cn("max-w-3xl", align === "center" ? "mx-auto text-center" : "mx-auto max-w-4xl")}>
        <p className="text-xs font-semibold tracking-[0.14em] text-orange-600 dark:text-orange-400">{eyebrow}</p>
        <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-tight text-slate-900 dark:text-zinc-100 md:text-5xl">
          {title}
          {highlight ? <span className={cn("block", brandGradientText)}>{highlight}</span> : null}
        </h1>
        {description ? (
          <p className="mt-5 text-lg text-slate-600 dark:text-zinc-300">{description}</p>
        ) : null}
        {children ? (
          <div
            className={cn(
              "mt-8 flex flex-col gap-3 sm:flex-row",
              align === "center" ? "justify-center" : undefined
            )}
          >
            {children}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Lista com marcador de check da marca. */
export function CheckList({ items, className }: { items: string[]; className?: string }) {
  return (
    <ul className={cn("space-y-3 text-sm text-slate-700 dark:text-zinc-200", className)}>
      {items.map(item => (
        <li key={item} className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-orange-500" aria-hidden="true" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Chamada final escura com o símbolo animado, no estilo do vídeo da marca. */
export function CtaBanner({
  title,
  highlight,
  description,
  primary,
  secondary,
  className,
}: {
  className?: string;
  title: string;
  highlight?: string;
  description?: string;
  primary: CtaLink;
  secondary?: CtaLink;
}) {
  return (
    <section className={cn("container pb-16 md:pb-24", className)}>
      <div className="relative overflow-hidden rounded-[2rem] bg-[#0b0603] px-6 py-16 text-center ring-1 ring-white/5 md:py-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(192,85,20,0.55),transparent_60%)]"
        />
        <div className="relative">
          <NexoSymbol animated className="mx-auto h-16 w-20 md:h-20 md:w-24" />
          <h2 className="mx-auto mt-8 max-w-3xl text-3xl font-semibold leading-tight text-white md:text-5xl">
            {title}
            {highlight ? <span className={cn("block", brandGradientText)}>{highlight}</span> : null}
          </h2>
          {description ? <p className="mx-auto mt-5 max-w-2xl text-zinc-300">{description}</p> : null}
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <CtaAnchor
              link={primary}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] px-7 py-3 font-semibold text-white shadow-[0_12px_32px_rgba(236,110,47,0.45)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400"
            >
              {primary.label} <ArrowRight className="cta-arrow size-4" aria-hidden="true" />
            </CtaAnchor>
            {secondary ? (
              <CtaAnchor
                link={secondary}
                className="inline-flex items-center justify-center rounded-full border border-orange-400/50 px-7 py-3 font-semibold text-white transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400"
              >
                {secondary.label}
              </CtaAnchor>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Ícone de recurso em quadradinho com tom laranja suave. */
export function FeatureIcon({ children }: { children: ReactNode }) {
  return (
    <div className="inline-flex rounded-xl bg-orange-50 dark:bg-orange-950/60 p-2.5 text-orange-600 dark:text-orange-400">
      {children}
    </div>
  );
}

/** Número de passo com o degradê da marca. */
export function StepNumber({ value }: { value: number }) {
  return (
    <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#F3A043] to-[#EA6A2C] font-semibold text-white">
      {value}
    </div>
  );
}

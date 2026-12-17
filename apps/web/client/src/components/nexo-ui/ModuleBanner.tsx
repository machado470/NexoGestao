import type { ReactNode } from "react";

/** Cabeçalho Premium das páginas de controle: função da página, estado curto e uma ação. */
export function ModuleBanner({ title, description, icon, action, children }: { title: string; description: string; icon: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label={title} className="nexo-dash-hero min-w-0 rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))] [&_svg]:size-5">{icon}</span>
        <div className="min-w-0 flex-1 basis-44">
          <h1 className="break-words text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">{title}</h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{description}</p>
        </div>
        {action}
      </div>
      {children ? <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">{children}</div> : null}
    </section>
  );
}

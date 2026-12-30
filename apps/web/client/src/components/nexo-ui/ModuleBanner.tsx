import type { ReactNode } from "react";

/** Cabeçalho Premium das páginas: função da página, estado curto, ações e controles próprios. */
export function ModuleBanner({ title, description, icon, action, children, footer }: { title: ReactNode; description?: ReactNode; icon: ReactNode; action?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <div className="nexo-dash min-w-0">
      <section aria-label={typeof title === "string" ? title : undefined} className="nexo-dash-hero relative min-w-0 rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))] [&_svg]:size-5">{icon}</span>
          <div className="min-w-0 flex-1 basis-44 lg:min-w-72">
            <h1 className="break-words text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">{title}</h1>
            {description ? <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{description}</p> : null}
          </div>
          {action ? <div className="nexo-hero-actions flex min-w-0 flex-wrap items-center gap-2 max-sm:has-[[role=tablist]]:basis-full">{action}</div> : null}
        </div>
        {children ? <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">{children}</div> : null}
        {footer ? <div className="mt-3 min-w-0 border-t border-[var(--border-subtle)] pt-3">{footer}</div> : null}
      </section>
    </div>
  );
}

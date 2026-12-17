import type { ReactNode } from "react";
import { ArrowRight, CalendarDays, CreditCard, History, ReceiptText, ShieldCheck, SlidersHorizontal, TriangleAlert, Users, Wrench } from "lucide-react";
import { Link } from "wouter";
import type { CockpitAttention } from "@/lib/cockpit-attention";

/** Torre de controle: primeiro o que falhou, depois o volume registrado e o caminho para agir. */
export function CockpitBoard({ attention, consulted, missing, volumes }: {
  attention: CockpitAttention[];
  /** Horário da leitura, já formatado. */
  consulted: string;
  /** Fontes que não responderam: evitam que a lista curta pareça completa. */
  missing: string[];
  volumes: { key: string; label: string; value: string; route: string | null }[];
}) {
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] xl:items-start">
      <section aria-labelledby="cockpit-attention" className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
          <h2 id="cockpit-attention" className="text-lg font-semibold">Falhas e atrasos registrados</h2>
          <p className="text-xs text-[var(--text-muted)]">Leitura de {consulted}</p>
        </div>
        {attention.length ? (
          <ul className="mt-3 space-y-2">
            {attention.map(item => (
              <li key={item.key} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-[color-mix(in_srgb,var(--warning)_40%,var(--border-subtle))] p-3">
                <TriangleAlert aria-hidden="true" className="size-5 shrink-0 text-[var(--warning)]" />
                <span className="min-w-0 flex-1 basis-48">
                  <strong className="block break-words text-sm">{item.title}</strong>
                  <span className="block break-words text-xs text-[var(--text-secondary)]">{item.detail}</span>
                </span>
                {item.route ? <Go href={item.route}>{item.action}</Go> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">As fontes consultadas não trouxeram falha nem atraso. Isso não confirma o funcionamento dos provedores externos.</p>
        )}
        {missing.length ? <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">Sem informação nesta leitura: {missing.join(", ")}.</p> : null}
      </section>
      <section aria-labelledby="cockpit-volumes" className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
        <h2 id="cockpit-volumes" className="text-lg font-semibold">Registros da empresa</h2>
        <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
          {volumes.map(item => {
            const Icon = icons[item.key] ?? ReceiptText;
            const body = (
              <>
                <Icon aria-hidden="true" className="size-[18px] shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
                <span className="min-w-0 flex-1 break-words text-sm">{item.label}</span>
                <strong className="shrink-0 text-sm tabular-nums">{item.value}</strong>
              </>
            );
            return (
              <li key={item.key}>
                {item.route
                  ? <Link href={item.route} className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-1 hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{body}<ArrowRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" /></Link>
                  : <span className="flex min-h-11 min-w-0 items-center gap-3 px-1">{body}</span>}
              </li>
            );
          })}
        </ul>
      </section>
      <nav aria-label="Onde investigar" className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3 xl:col-span-2">
        {investigate.map(({ href, label, hint, Icon }) => (
          <Link key={href} href={href} className="flex min-h-16 min-w-0 items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
            <Icon aria-hidden="true" className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
            <span className="min-w-0"><span className="block text-sm font-semibold">{label}</span><span className="block text-xs text-[var(--text-secondary)]">{hint}</span></span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

const icons: Record<string, typeof Users> = { customers: Users, appointments: CalendarDays, orders: Wrench, charges: ReceiptText, payments: CreditCard };
const investigate = [
  { href: "/governance", label: "Governança", hint: "Riscos e decisões da operação", Icon: ShieldCheck },
  { href: "/audit", label: "Auditoria", hint: "Quem mudou o quê, e quando", Icon: History },
  { href: "/settings", label: "Configurações", hint: "Preferências, acessos e conexões", Icon: SlidersHorizontal },
] as const;

function Go({ href, children }: { href: string; children: ReactNode }) {
  const className = "inline-flex min-h-11 shrink-0 items-center rounded-xl border border-[var(--border-subtle)] px-3 text-sm font-medium hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
  return href.startsWith("#") ? <a href={href} className={className}>{children}</a> : <Link href={href} className={className}>{children}</Link>;
}

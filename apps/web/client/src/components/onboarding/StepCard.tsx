import type { ReactNode } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";

/**
 * Uma etapa por vez: a concluída e a bloqueada viram uma linha; só a atual mostra o formulário.
 * O conteúdo continua montado, então nada digitado se perde.
 */
export function StepCard({ number, title, done, enabled, waiting, compact, children }: {
  number: number; title: string; done: boolean; enabled: boolean;
  /** O que falta para liberar a etapa. */
  waiting: string;
  /** Falso no tema legado, que mostra todas as etapas abertas. */
  compact: boolean;
  children: ReactNode;
}) {
  const closed = compact && (done || !enabled);
  return (
    <>
      {closed ? (
        <div className="flex min-h-14 min-w-0 items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-base)] px-4 py-3">
          {done ? <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-[var(--success)]" /> : <LockKeyhole aria-hidden="true" className="size-5 shrink-0 text-[var(--text-muted)]" />}
          <p className="min-w-0 break-words text-sm"><strong>{number}. {title}</strong><span className="block text-xs text-[var(--text-secondary)]">{done ? "Concluída" : waiting}</span></p>
        </div>
      ) : null}
      <div hidden={closed}>{children}</div>
    </>
  );
}

export function StepTrack({ steps, current }: { steps: readonly { key: string; title: string; done: boolean }[]; current: string | undefined }) {
  return (
    <ol aria-label="Etapas" className="grid grid-cols-4 gap-2">
      {steps.map(step => (
        <li key={step.key} aria-current={step.key === current ? "step" : undefined} className="min-w-0">
          <span aria-hidden="true" className={`block h-1.5 rounded-full ${step.done ? "bg-[var(--success)]" : step.key === current ? "bg-[var(--accent-primary)]" : "bg-[var(--border-subtle)]"}`} />
          <span className={`mt-1.5 block break-words text-xs leading-tight ${step.key === current ? "font-semibold text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>{step.title}<span className="sr-only">{step.done ? ": concluída" : step.key === current ? ": etapa atual" : ": a fazer"}</span></span>
        </li>
      ))}
    </ol>
  );
}

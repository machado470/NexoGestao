import { Check, TriangleAlert } from "lucide-react";
import { buildOrderTrail, type OrderTrailInput } from "@/lib/service-order-trail";
import { cn } from "@/lib/utils";

const spoken = { done: "concluída", current: "etapa atual", todo: "pendente", alert: "exige atenção" } as const;

/** Etapas reais da O.S. `compact` é a versão da fila; a outra, a da bancada. */
export function OrderTrail({ status, charge, compact = false, className }: OrderTrailInput & { compact?: boolean; className?: string }) {
  const steps = buildOrderTrail({ status, charge });
  if (!steps) return null;
  return (
    <ol aria-label="Etapas da O.S." className={cn("flex min-w-0 items-start", className)}>
      {steps.map((step, index) => (
        <li key={step.key} className="relative flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
          {index > 0 ? (
            <span aria-hidden="true" className={cn("absolute right-1/2 h-0.5 w-full", compact ? "top-[7px]" : "top-[13px]", step.state === "todo" ? "bg-[var(--border-subtle)]" : "bg-[var(--accent-primary)]")} />
          ) : null}
          <span
            aria-hidden="true"
            className={cn(
              "relative z-[1] grid place-items-center rounded-full border-2",
              compact ? "size-4" : "size-7",
              step.state === "done" && "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--nx-on-brand,#fff)]",
              step.state === "current" && "border-[var(--accent-primary)] bg-[var(--surface-primary)]",
              step.state === "todo" && "border-[var(--border-subtle)] bg-[var(--surface-primary)]",
              step.state === "alert" && "border-[var(--danger)] bg-[var(--surface-primary)] text-[var(--danger)]"
            )}
          >
            {step.state === "done" ? <Check className={compact ? "size-2.5" : "size-4"} strokeWidth={3} />
              : step.state === "alert" ? <TriangleAlert className={compact ? "size-2" : "size-3.5"} />
              : step.state === "current" ? <span className={cn("rounded-full bg-[var(--accent-primary)]", compact ? "size-1.5" : "size-2.5")} />
              : null}
          </span>
          <span className={cn("w-full break-words leading-tight", compact ? "text-[11px]" : "text-xs", step.state === "current" ? "font-semibold text-[var(--text-primary)]" : step.state === "alert" ? "font-semibold text-[var(--danger)]" : "text-[var(--text-secondary)]")}>
            {step.label}<span className="sr-only">, {spoken[step.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

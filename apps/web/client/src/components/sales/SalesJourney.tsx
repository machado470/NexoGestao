import { Check, TriangleAlert } from "lucide-react";
import type { JourneyStep } from "@/lib/sales-journey";
import { cn } from "@/lib/utils";

const spoken = { done: "concluído", current: "etapa atual", todo: "pendente", alert: "exige atenção" } as const;

export function SalesJourney({ steps }: { steps: JourneyStep[] }) {
  return (
    <ol aria-label="Jornada do pedido" className="flex min-w-0 items-start">
      {steps.map((step, index) => (
        <li key={step.label} className="relative flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
          {index > 0 ? <span aria-hidden="true" className={cn("absolute right-1/2 top-[13px] h-0.5 w-full", step.state === "todo" ? "bg-[var(--border-subtle)]" : "bg-[var(--accent-primary)]")} /> : null}
          <span aria-hidden="true" className={cn("relative z-[1] grid size-7 place-items-center rounded-full border-2 bg-[var(--surface-primary)]",
            step.state === "done" && "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--nx-on-brand,#fff)]",
            step.state === "current" && "border-[var(--accent-primary)]",
            step.state === "todo" && "border-[var(--border-subtle)]",
            step.state === "alert" && "border-[var(--danger)] text-[var(--danger)]")}>
            {step.state === "done" ? <Check className="size-4" strokeWidth={3} /> : step.state === "alert" ? <TriangleAlert className="size-3.5" /> : step.state === "current" ? <span className="size-2.5 rounded-full bg-[var(--accent-primary)]" /> : null}
          </span>
          <span className="w-full break-words text-xs font-semibold leading-tight">{step.label}<span className="sr-only">, {spoken[step.state]}</span></span>
          <span className="w-full break-words text-[11px] leading-tight text-[var(--text-secondary)]">{step.detail}</span>
        </li>
      ))}
    </ol>
  );
}

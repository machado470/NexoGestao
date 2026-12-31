import type { ClosingFact } from "@/lib/order-closing";
import { cn } from "@/lib/utils";

/** Lista de valores com nome: o que importa fica em destaque, e o aviso nunca depende só da cor. */
export function OrderFacts({ facts, label }: { facts: readonly ClosingFact[]; label?: string }) {
  return (
    <dl aria-label={label} className="min-w-0 text-sm tabular-nums">
      {facts.map(fact => (
        <div key={fact.label} className={cn("flex min-w-0 justify-between gap-3 py-1", fact.strong ? "mt-1 border-t border-[var(--border-subtle)] pt-2 text-base font-semibold" : "text-[var(--text-secondary)]", fact.tone === "warning" && "text-[var(--warning)]")}>
          <dt className="min-w-0">{fact.label}</dt>
          <dd className="min-w-0 text-right">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

import { Check, LockKeyhole } from "lucide-react";
import { pageLabel } from "@/lib/search-destinations";
import { cn } from "@/lib/utils";

type ModuleRight = { id: string; name: string; availability: string; routes: string[]; granted: boolean; roleAllowed: boolean };

/** O que a pessoa encontra ao abrir o módulo: só telas que existem no menu. */
export function moduleScreens(routes: readonly string[]): string[] {
  return [...new Set(routes.map(pageLabel).filter((label): label is string => Boolean(label)))];
}

/** Módulos pelo direito informado pela API. Não vende, não muda plano e não promete disponibilidade. */
export function ModuleShelf({ modules, highlight }: { modules: readonly ModuleRight[]; highlight: string | null }) {
  const groups = [
    { key: "granted", title: "Direito concedido", items: modules.filter(module => module.granted) },
    { key: "missing", title: "Direito não concedido", items: modules.filter(module => !module.granted) },
  ].filter(group => group.items.length);
  return (
    <div className="space-y-5">
      {groups.map(group => (
        <section key={group.key} aria-label={group.title} className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold">{group.title} <span className="font-normal tabular-nums text-[var(--text-muted)]">({group.items.length})</span></h3>
          <ul className="grid min-w-0 items-start gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {group.items.map(module => {
              const screens = moduleScreens(module.routes);
              return (
                <li key={module.id} className={cn("flex min-w-0 items-start gap-3 rounded-xl border p-3", module.id === highlight ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]")}>
                  {module.granted
                    ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
                    : <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--text-muted)]" />}
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-semibold">{module.name}</span>
                    <span className="block break-words text-xs text-[var(--text-secondary)]">{screens.length ? screens.join(", ") : "Sem tela própria no menu"}</span>
                    {module.roleAllowed ? null : <span className="mt-1 block text-xs text-[var(--text-muted)]">Seu papel não usa este módulo</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

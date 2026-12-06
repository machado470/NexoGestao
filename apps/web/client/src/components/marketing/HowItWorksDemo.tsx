import { useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, CheckCircle2, ClipboardList, FileText, Wallet } from "lucide-react";

import { cn } from "@/lib/utils";

const steps = [
  {
    label: "Orçamento", icon: FileText, title: "Orçamento #263", status: "Aprovado",
    description: "Marina aprova a proposta pelo link recebido.",
    rows: [["Serviço", "Manutenção preventiva"], ["Cliente", "Marina Rodrigues"], ["Valor aprovado", "R$ 2.450,00"]],
  },
  {
    label: "Agenda", icon: CalendarDays, title: "Visita agendada", status: "Confirmada",
    description: "O atendimento define a data da visita e o técnico responsável.",
    rows: [["Data", "8 de abril de 2026"], ["Horário", "09:00"], ["Técnico", "Rafael Lima"]],
  },
  {
    label: "Execução", icon: ClipboardList, title: "Ordem de Serviço #1847", status: "Em execução",
    description: "A equipe acompanha a ordem de serviço vinculada à visita.",
    rows: [["Serviço", "Manutenção preventiva"], ["Responsável", "Rafael Lima"], ["Prioridade", "Alta"]],
  },
  {
    label: "Cobrança", icon: Wallet, title: "Recebimento da O.S. #1847", status: "Recebido",
    description: "Com o serviço concluído, o financeiro registra a baixa e confere o saldo.",
    rows: [["Valor da cobrança", "R$ 2.450,00"], ["Recebimento", "Baixa manual"], ["Saldo em aberto", "R$ 0,00"]],
  },
] as const;

const PANEL_ID = "como-funciona-painel";
const tabId = (index: number) => `como-funciona-passo-${index + 1}`;

export function HowItWorksDemo() {
  const [active, setActive] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const step = steps[active];

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = steps.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = index === last ? 0 : index + 1; break;
      case "ArrowLeft": next = index === 0 ? last : index - 1; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    setActive(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="landing-card mt-8 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex justify-between gap-3 border-b border-slate-200 px-4 py-3 text-sm dark:border-zinc-700 sm:px-6">
        <span className="font-semibold">NexoGestão</span>
        <span className="text-slate-600 dark:text-zinc-300">Demonstração com dados fictícios</span>
      </div>

      <div role="tablist" aria-label="Etapas da demonstração" className="grid grid-cols-2 gap-2 border-b border-slate-200 p-3 dark:border-zinc-700 sm:grid-cols-4 sm:px-6">
        {steps.map(({ label, icon: Icon }, index) => {
          const selected = index === active;
          return (
            <button
              key={label}
              ref={node => { tabRefs.current[index] = node; }}
              type="button"
              role="tab"
              id={tabId(index)}
              aria-selected={selected}
              aria-controls={PANEL_ID}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(index)}
              onKeyDown={event => onKeyDown(event, index)}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-xl border px-2 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500",
                selected
                  ? "border-orange-400 bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
                  : "border-transparent text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      <section id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(active)} tabIndex={0} className="p-4 sm:p-6 lg:p-8">
        <div key={active} className="demo-swap grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="min-w-0 self-center">
            <h3 className="text-2xl font-semibold">{step.title}</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{step.description}</p>
          </div>
          <div className="landing-card-inset min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-[var(--surface-base)] dark:border-zinc-700">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-zinc-700">
              <span className="text-sm font-semibold">Detalhes</span>
              <span className={cn("chip", active === 0 || active === 3 ? "chip-green" : "chip-orange")}>{step.status}</span>
            </div>
            <dl className="divide-y divide-slate-200 px-4 text-sm dark:divide-zinc-700">
              {step.rows.map(([label, value]) => (
                <div key={label} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                  <dt className="text-slate-600 dark:text-zinc-300">{label}</dt>
                  <dd className="font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            {active === 2 && (
              <div className="border-t border-slate-200 p-4 dark:border-zinc-700">
                <div className="mb-2 flex justify-between text-sm"><span>Progresso da execução</span><span>65%</span></div>
                <div aria-hidden="true" className="h-2 rounded-full bg-slate-200 dark:bg-zinc-700">
                  <div className="h-full w-[65%] rounded-full bg-orange-500" />
                </div>
              </div>
            )}
            {active === 3 && (
              <p className="flex items-center gap-2 border-t border-slate-200 p-4 text-sm font-semibold text-emerald-700 dark:border-zinc-700 dark:text-emerald-400">
                <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                Recebimento registrado
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

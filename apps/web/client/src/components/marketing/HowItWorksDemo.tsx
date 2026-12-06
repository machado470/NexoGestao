import { useRef, useState, type KeyboardEvent } from "react";
import { CheckCircle2 } from "lucide-react";

import { StepNumber } from "@/components/marketing/MarketingUI";
import { cn } from "@/lib/utils";

export type HowItWorksStep = readonly [title: string, text: string];

type Tone = "default" | "brand" | "success" | "muted";

type DemoState = {
  label: string;
  status: { value: string; tone: Tone };
  charge: { value: string; tone: Tone };
  payment: { value: string; tone: Tone };
};

/**
 * Estados da O.S. fictícia da Marina, um por passo. Só dados de exemplo —
 * os mesmos já exibidos na abertura da landing.
 */
const demoStates: DemoState[] = [
  {
    label: "Cliente",
    status: { value: "Atendimento aberto", tone: "default" },
    charge: { value: "Aguardando execução", tone: "muted" },
    payment: { value: "Pendente", tone: "muted" },
  },
  {
    label: "Agenda",
    status: { value: "Agendada", tone: "default" },
    charge: { value: "Aguardando execução", tone: "muted" },
    payment: { value: "Pendente", tone: "muted" },
  },
  {
    label: "Execução",
    status: { value: "Em execução", tone: "brand" },
    charge: { value: "Aguardando execução", tone: "muted" },
    payment: { value: "Pendente", tone: "muted" },
  },
  {
    label: "Cobrança",
    status: { value: "Concluída", tone: "default" },
    charge: { value: "R$ 2.450 • registrada", tone: "default" },
    payment: { value: "Aguardando recebimento", tone: "muted" },
  },
  {
    label: "Pagamento",
    status: { value: "Concluída", tone: "default" },
    charge: { value: "R$ 2.450 • registrada", tone: "default" },
    payment: { value: "Recebimento registrado", tone: "success" },
  },
];

const timelineItems = [
  "Ordem criada",
  "Técnico alocado",
  "Chegada no local",
  "Execução completa",
  "Pagamento recebido",
];

const toneClass: Record<Tone, string> = {
  default: "text-slate-900 dark:text-zinc-100",
  brand: "text-orange-600 dark:text-orange-400",
  success: "text-emerald-600 dark:text-emerald-400",
  muted: "text-slate-400 dark:text-zinc-500",
};

const PANEL_ID = "como-funciona-painel";
const tabId = (index: number) => `como-funciona-passo-${index + 1}`;

function StepDetail({ step }: { step: number }) {
  switch (step) {
    case 0:
      return (
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-zinc-400">Cliente</p>
          <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-zinc-100">Marina Rodrigues</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="chip chip-green">cliente ativo</span>
            <span className="chip">12 serviços</span>
          </div>
        </div>
      );
    case 1:
      return (
        <div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-lg font-semibold text-slate-900 dark:text-zinc-100">Agendamento</p>
            <span className="chip chip-orange">08/04</span>
          </div>
          <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-zinc-300">
            <li>09:00 • Vistoria inicial</li>
            <li>11:30 • Execução técnica</li>
            <li>15:00 • Fechamento e validação</li>
          </ul>
        </div>
      );
    case 2:
      return (
        <div>
          <div className="grid grid-cols-2 gap-2 text-sm text-slate-600 dark:text-zinc-300">
            <p>Tipo: Manutenção</p>
            <p>Técnico: Rafael Lima</p>
            <p>Prioridade: Alta</p>
          </div>
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>Progresso</span>
              <span>65%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-zinc-700">
              <div className="h-2 w-[65%] rounded-full bg-orange-500" />
            </div>
          </div>
        </div>
      );
    case 3:
      return (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-zinc-400">Cobrança</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-zinc-100">R$ 2.450</p>
            <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">Vencimento: 14/04</p>
          </div>
          <span className="chip chip-orange">Fatura enviada</span>
        </div>
      );
    default:
      return (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-zinc-400">
              Pagamento confirmado
            </p>
            <p className="mt-1 text-2xl font-semibold text-emerald-600 dark:text-emerald-400">+ R$ 2.450,00</p>
            <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">Baixa manual • há 2 min</p>
          </div>
          <span className="chip chip-green">pago</span>
        </div>
      );
  }
}

/**
 * "Como funciona" como demonstração: cada passo é uma aba que atualiza o
 * mesmo painel da O.S. #1847. Sem rotação automática; seleção por toque,
 * clique ou teclado (setas, Home e End), no padrão de abas do WAI-ARIA.
 */
export function HowItWorksDemo({ steps, initialStep = 2 }: { steps: readonly HowItWorksStep[]; initialStep?: number }) {
  const [active, setActive] = useState(initialStep);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const state = demoStates[active] ?? demoStates[0];

  const select = (index: number, focus: boolean) => {
    setActive(index);
    const tab = tabRefs.current[index];
    if (!tab) return;
    if (focus) tab.focus();
    const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    tab.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = steps.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index === last ? 0 : index + 1;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index === 0 ? last : index - 1;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    select(next, true);
  };

  return (
    <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div
        role="tablist"
        aria-label="Passos do fluxo"
        className="landing-snap-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0"
      >
        {steps.map(([title, text], index) => {
          const selected = index === active;
          return (
            <button
              key={title}
              ref={node => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={tabId(index)}
              aria-selected={selected}
              aria-controls={PANEL_ID}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(index, false)}
              onKeyDown={event => onKeyDown(event, index)}
              className={cn(
                "group w-[15.5rem] shrink-0 rounded-2xl border p-4 text-left transition-colors duration-200 lg:w-auto",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500",
                selected
                  ? "border-orange-400 bg-orange-50/70 dark:border-orange-500/60 dark:bg-[#1d1712]"
                  : "border-slate-200 bg-white hover:border-orange-200 dark:border-[#26262a] dark:bg-[#18181b] dark:hover:border-zinc-600"
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <StepNumber value={index + 1} />
                {selected ? (
                  <span className="text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-orange-600 dark:text-orange-400">
                    Em exibição
                  </span>
                ) : null}
              </div>
              <span className="mt-3 block text-base font-semibold text-slate-900 dark:text-zinc-100">{title}</span>
              <span className="mt-1.5 block text-sm text-slate-600 dark:text-zinc-300">{text}</span>
            </button>
          );
        })}
      </div>

      <article
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabId(active)}
        className="landing-card rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_20px_45px_rgba(15,23,42,0.08)] dark:border-zinc-700 dark:bg-zinc-900 md:p-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-5 dark:border-zinc-700/70">
          <div>
            <h3 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">Marina Rodrigues — OS #1847</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-zinc-300">
              Manutenção preventiva • 08/04/2026 • 09:00
            </p>
          </div>
          <div className="sm:text-right">
            <p className="text-xs font-semibold tracking-[0.12em] text-orange-600 dark:text-orange-400">
              PASSO {active + 1} DE {steps.length}
            </p>
            <p className="mt-0.5 text-sm font-medium text-slate-700 dark:text-zinc-200">{state.label}</p>
          </div>
        </div>

        <div key={active} className="demo-swap">
          <div className="mt-5 grid gap-3 sm:grid-cols-3 sm:gap-4">
            {(
              [
                ["STATUS", state.status],
                ["COBRANÇA", state.charge],
                ["PAGAMENTO", state.payment],
              ] as const
            ).map(([label, item]) => (
              <div
                key={label}
                className="landing-card-inset rounded-xl border border-slate-200 bg-[var(--surface-base)] p-4 dark:border-zinc-700"
              >
                <p className="text-xs text-slate-500 dark:text-zinc-400">{label}</p>
                <p className={cn("mt-1 text-lg font-semibold", toneClass[item.tone])}>{item.value}</p>
              </div>
            ))}
          </div>

          <div className="landing-card-inset mt-4 rounded-2xl border border-slate-200 bg-[var(--surface-base)] p-4 dark:border-zinc-700 md:p-5">
            <StepDetail step={active} />
          </div>
        </div>

        <div className="landing-card-inset mt-4 rounded-2xl border border-orange-100 bg-orange-50/50 p-5 dark:border-zinc-700">
          <p className="mb-4 text-sm font-semibold text-orange-700 dark:text-orange-300">Timeline operacional</p>
          <ol className="space-y-3 text-sm">
            {timelineItems.map((item, index) => {
              const done = index <= active;
              const isPayment = index === timelineItems.length - 1;
              return (
                <li
                  key={item}
                  className={cn(
                    "flex items-center gap-2.5 transition-colors duration-200",
                    done ? "text-slate-700 dark:text-zinc-200" : "text-slate-400 dark:text-zinc-500"
                  )}
                >
                  {done ? (
                    <CheckCircle2
                      aria-hidden="true"
                      className={cn(
                        "size-4 shrink-0",
                        isPayment ? "text-emerald-500 dark:text-emerald-400" : "text-orange-500"
                      )}
                    />
                  ) : (
                    <span aria-hidden="true" className="ml-1 mr-0.5 size-2 shrink-0 rounded-full border border-current" />
                  )}
                  <span>{item}</span>
                  <span className="sr-only">{done ? "(concluído)" : "(pendente)"}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </article>
    </div>
  );
}

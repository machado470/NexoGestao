import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { newKey } from "./pos-draft";
import { type Fact, refusalText, wasRefused } from "./pos-rules";

export const card = "min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]";
export const quiet = "text-[13px] text-[var(--text-secondary)]";
export const go = "nexo-brand-action min-h-11 rounded-xl";
export const fieldLabel = "grid min-w-0 gap-1.5 text-sm font-medium";

/** Resposta que não chega em 30 s é tratada como perdida: a pessoa confere, em vez de esperar sem saber. */
export function answered<T>(request: Promise<T>, ms = 30_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([request, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Sem resposta.")), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * Um registro por vez, com chave própria. Se a resposta se perder, `doubt` pede para repetir a MESMA operação (os campos
 * ficam travados): a chave é a mesma e o servidor não grava duas vezes. Recusa clara libera os campos.
 */
export function useSafeSubmit(prefix: string) {
  const key = useRef("");
  const busy = useRef(false);
  const [state, setState] = useState({ pending: false, doubt: false, error: "" });
  const run = async <T,>(send: (entryKey: string) => Promise<T>, done: (result: T) => void, fallback: string) => {
    if (busy.current) return;
    busy.current = true;
    key.current ||= newKey(prefix);
    setState(current => ({ ...current, pending: true, error: "" }));
    try {
      const result = await answered(send(key.current));
      key.current = "";
      setState({ pending: false, doubt: false, error: "" });
      done(result);
    } catch (error) {
      const refused = wasRefused(error);
      setState({ pending: false, doubt: !refused, error: refused ? refusalText(error, fallback) : "Não deu para confirmar. Tente de novo: o registro não se repete." });
    } finally {
      busy.current = false;
    }
  };
  return { ...state, locked: state.pending || state.doubt, run, clear: () => setState({ pending: false, doubt: false, error: "" }) };
}

export function Problem({ children, className }: { children: ReactNode; className?: string }) {
  return children ? <p role="alert" className={cn("text-sm font-medium text-[var(--danger)]", className)}>{children}</p> : null;
}

export function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className="text-sm">
      {facts.map(fact => (
        <div key={fact.label} className={cn("flex justify-between gap-3 py-[7px]", fact.strong ? "border-t border-[var(--border-subtle)] text-[15px] font-bold" : "text-[var(--text-secondary)]")} style={{ color: fact.tone }}>
          <dt className="min-w-0 break-words">{fact.label}</dt><dd className="shrink-0 tabular-nums">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Linha de lista que abre o detalhe: nome e contexto, situação e valor. */
export function RecordRow({ id, title, meta, note, tone, value, selected, onOpen }: {
  id: string; title: string; meta: string; note: string; tone?: string; value: string; selected: boolean; onOpen: (origin: HTMLElement) => void;
}) {
  return (
    <li
      data-record={id}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 transition-colors @xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_7.5rem]",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h3 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button" data-record-open={id} aria-haspopup="dialog" aria-current={selected || undefined} onClick={event => onOpen(event.currentTarget)} style={{ minHeight: 0 }}
            className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {title}<span className="sr-only">, ver detalhes</span>
          </button>
        </h3>
        <p className={cn("break-words tabular-nums", quiet)}>{meta}</p>
      </div>
      <strong className="whitespace-nowrap text-right font-semibold tabular-nums @xl:order-1">{value}</strong>
      <p className={cn("col-span-full min-w-0 text-sm empty:hidden @xl:col-span-1 @xl:empty:block", tone && "font-semibold")} style={{ color: tone ?? "var(--text-secondary)" }}>{note}</p>
    </li>
  );
}

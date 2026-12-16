import { useEffect, useRef, type FormEvent } from "react";
import { Link } from "wouter";
import { ArrowUp, Eraser, LoaderCircle, RotateCcw } from "lucide-react";
import {
  LUMA_QUESTION_MAX_LENGTH,
  LUMA_STATUS_LABEL,
  normalizeQuestion,
  type LumaChatMessage,
  type LumaSource,
} from "./luma-chat-state";

export type LumaChatViewProps = {
  messages: LumaChatMessage[];
  pending: boolean;
  draft: string;
  suggestions: string[];
  onDraftChange: (value: string) => void;
  onAsk: (question: string) => void;
  onRetry: (question: string) => void;
  onClear: () => void;
  /** Mesma regra de rota e de módulo contratado do painel: fonte sem acesso aparece sem link. */
  canOpenRoute: (route: string) => boolean;
};

const statusTone: Record<string, string> = {
  facts_only: "bg-[color-mix(in_srgb,var(--accent-primary)_14%,transparent)] text-[var(--nx-brand-text,var(--accent-primary))]",
  no_data: "bg-[var(--surface-elevated)] text-[var(--text-secondary)]",
  limit: "bg-[color-mix(in_srgb,var(--warning)_18%,transparent)] text-[var(--text-primary)]",
  disabled: "bg-[color-mix(in_srgb,var(--warning)_18%,transparent)] text-[var(--text-primary)]",
  unavailable: "bg-[color-mix(in_srgb,var(--warning)_18%,transparent)] text-[var(--text-primary)]",
  error: "bg-[color-mix(in_srgb,var(--danger,var(--warning))_16%,transparent)] text-[var(--text-primary)]",
};

function Sources({ sources, canOpenRoute }: { sources: LumaSource[]; canOpenRoute: (route: string) => boolean }) {
  if (!sources.length) return null;
  return (
    <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Fontes</p>
      <ul className="mt-1 space-y-1.5">
        {sources.map((source) => (
          <li key={`${source.tool}|${source.period}`} className="text-xs text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--text-primary)]">
              {canOpenRoute(source.route) ? (
                <Link href={source.route} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                  {sourceTitle(source.tool)}
                </Link>
              ) : (
                sourceTitle(source.tool)
              )}
            </span>
            <span> · {source.period}</span>
            <ul className="mt-0.5">
              {source.facts.map((fact) => (
                <li key={fact.id} className="tabular-nums">
                  <span className="text-[var(--text-muted)]">[{fact.id}]</span> {fact.label}: <span className="font-medium text-[var(--text-primary)]">{fact.value}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function sourceTitle(tool: LumaSource["tool"]): string {
  switch (tool) {
    case "resumo_painel":
      return "Painel";
    case "recebimentos":
      return "Financeiro";
    case "ordens_servico":
      return "Ordens de serviço";
    case "agenda":
      return "Agenda";
    case "estoque":
      return "Estoque";
  }
}

/**
 * Luma L1-B — conversa no card do Dashboard V5. Componente só de apresentação: recebe as mensagens e
 * devolve as ações. A conversa fica em memória; a Luma só consulta dados e não executa ações.
 */
export function LumaChatView({ messages, pending, draft, suggestions, onDraftChange, onAsk, onRetry, onClear, canOpenRoute }: LumaChatViewProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const question = normalizeQuestion(draft);
  const remaining = LUMA_QUESTION_MAX_LENGTH - draft.length;

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, pending]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (question && !pending) onAsk(question);
  };

  return (
    <div className="mt-2 min-w-0" data-luma-chat="">
      {messages.length ? (
        <ol
          ref={listRef}
          aria-label="Conversa com a Luma"
          aria-live="polite"
          aria-busy={pending}
          className="max-h-80 min-w-0 space-y-2 overflow-y-auto overscroll-contain pr-1 pt-4 [mask-image:linear-gradient(to_bottom,transparent,black_16px)]"
        >
          {messages.map((message) =>
            message.from === "user" ? (
              <li key={message.id} className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[color-mix(in_srgb,var(--accent-primary)_16%,var(--surface-elevated))] px-3 py-2 text-sm text-[var(--text-primary)]">
                  <span className="sr-only">Você: </span>
                  {message.text}
                </p>
              </li>
            ) : (
              <li key={message.id} className="flex">
                <div className="max-w-[92%] min-w-0 rounded-2xl rounded-bl-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2">
                  <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">
                    Luma
                    {LUMA_STATUS_LABEL[message.status] ? (
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusTone[message.status] ?? ""}`}>{LUMA_STATUS_LABEL[message.status]}</span>
                    ) : null}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{message.text}</p>
                  <Sources sources={message.sources} canOpenRoute={canOpenRoute} />
                  {message.status === "error" && message.question ? (
                    <button
                      type="button"
                      onClick={() => onRetry(message.question!)}
                      disabled={pending}
                      className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                    >
                      <RotateCcw aria-hidden="true" className="size-3.5" />
                      Tentar novamente
                    </button>
                  ) : null}
                </div>
              </li>
            ),
          )}
          {pending ? (
            <li className="flex" role="status">
              <p className="inline-flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-sm text-[var(--text-secondary)]">
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                Luma está consultando os dados…
              </p>
            </li>
          ) : null}
        </ol>
      ) : suggestions.length ? (
        <ul aria-label="Sugestões de perguntas" className="-mx-4 flex min-w-0 snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-5 sm:px-5 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
          {suggestions.map((suggestion) => (
            <li key={suggestion} className="shrink-0 snap-start">
              <button
                type="button"
                onClick={() => onAsk(suggestion)}
                disabled={pending}
                className="inline-flex min-h-11 max-w-full items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-left text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              >
                {suggestion}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <form onSubmit={submit} className="mt-3 flex min-w-0 items-center gap-2" aria-label="Pergunta para a Luma">
        <label htmlFor="luma-question" className="sr-only">Pergunte à Luma</label>
        <input
          id="luma-question"
          type="text"
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          maxLength={LUMA_QUESTION_MAX_LENGTH}
          placeholder="Pergunte à Luma"
          autoComplete="off"
          enterKeyHint="send"
          aria-describedby="luma-question-hint"
          className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        />
        <button
          type="submit"
          disabled={!question || pending}
          aria-label="Enviar pergunta"
          className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-primary)] text-[var(--accent-foreground,white)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          {pending ? <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" /> : <ArrowUp aria-hidden="true" className="size-5" />}
        </button>
      </form>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
        <p id="luma-question-hint">A Luma só consulta dados e mostra a fonte de cada número. A conversa não fica salva.</p>
        <div className="flex items-center gap-3">
          {remaining <= 100 ? <span aria-live="polite">{remaining} caracteres restantes</span> : null}
          {messages.length ? (
            <button
              type="button"
              onClick={onClear}
              disabled={pending}
              className="inline-flex min-h-11 items-center gap-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <Eraser aria-hidden="true" className="size-3.5" />
              Limpar conversa
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

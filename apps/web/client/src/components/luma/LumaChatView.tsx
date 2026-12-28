import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { ArrowUp, ArrowUpRight, CalendarDays, ClipboardList, Eraser, LoaderCircle, Package, RotateCcw, Wallet, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import {
  LUMA_QUESTION_MAX_LENGTH,
  LUMA_STATUS_LABEL,
  normalizeQuestion,
  type LumaChatMessage,
  type LumaSource,
} from "./luma-chat-state";
import { LumaLogo } from "./LumaLogo";
import { LumaModeSelector } from "./LumaModeSelector";
import { LumaWelcome, LumaWorkspace } from "./LumaWorkspace";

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
  /** Presente somente na página dedicada; o Dashboard conserva a apresentação compacta. */
  workspace?: { name?: string | null };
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
export function LumaChatView({ messages, pending, draft, suggestions, onDraftChange, onAsk, onRetry, onClear, canOpenRoute, workspace }: LumaChatViewProps) {
  const listRef = useRef<HTMLOListElement>(null);
  // Gaveta (< 1280 px) e coluna lateral (≥ 1280 px) são estados separados: abrir a gaveta no tablet
  // não muda a preferência do desktop, e vice-versa.
  const [contextOpen, setContextOpen] = useState(false);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerOpenerRef = useRef<HTMLElement | null>(null);
  const openDrawer = (event: { currentTarget: HTMLElement }) => { drawerOpenerRef.current = event.currentTarget; setContextOpen(true); };
  // Vale só durante a visita: a Luma não grava nada no navegador (contrato do painel de entrada).
  const [contextDocked, setContextDocked] = useState(true);
  const toggleDocked = () => setContextDocked((value) => !value);
  // Mostrar somente fatos que vieram da resposta atual e passaram pelo controle de acesso do motor.
  const latestLuma = [...messages].reverse().find((message) => message.from === "luma");
  const latestSources = latestLuma?.sources ?? [];
  const question = normalizeQuestion(draft);
  const remaining = LUMA_QUESTION_MAX_LENGTH - draft.length;

  // Gaveta acessível: foco entra no botão Fechar ao abrir, Esc fecha, e o foco volta a quem abriu.
  useEffect(() => {
    if (!contextOpen) return;
    drawerCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setContextOpen(false); };
    globalThis.addEventListener?.("keydown", onKey);
    return () => {
      globalThis.removeEventListener?.("keydown", onKey);
      drawerOpenerRef.current?.focus();
    };
  }, [contextOpen]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, pending]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (question && !pending) onAsk(question);
  };

  const content = (
    <div className={workspace ? "luma-chat-full flex min-h-0 min-w-0 flex-1 flex-col" : "mt-2 min-w-0"} data-luma-chat="">
      {messages.length ? (
        <ol
          ref={listRef}
          aria-label="Conversa com a Luma"
          aria-live="polite"
          aria-busy={pending}
          className={workspace ? "luma-thread min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-3" : "max-h-80 min-w-0 space-y-2 overflow-y-auto overscroll-contain pr-1 pt-4 [mask-image:linear-gradient(to_bottom,transparent,black_16px)]"}
        >
          {messages.map((message) =>
            message.from === "user" ? (
              <li key={message.id} className="flex justify-end">
                <p className="max-w-[85%] md:max-w-[min(75%,40rem)] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[color-mix(in_srgb,var(--accent-primary)_16%,var(--surface-elevated))] px-3 py-2 text-sm text-[var(--text-primary)]">
                  <span className="sr-only">Você: </span>
                  {message.text}
                </p>
              </li>
            ) : (
              <li key={message.id} className="flex">
                <div className={workspace ? "luma-answer max-w-[92%] md:max-w-[min(88%,46rem)] min-w-0 rounded-2xl rounded-bl-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 md:px-4 md:py-3" : "max-w-[92%] min-w-0 rounded-2xl rounded-bl-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2"}>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">
                    {workspace ? <LumaLogo className="size-5 shrink-0" /> : null}Luma{workspace ? "." : ""}
                    {LUMA_STATUS_LABEL[message.status] ? (
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusTone[message.status] ?? ""}`}>{LUMA_STATUS_LABEL[message.status]}</span>
                    ) : null}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{message.text}</p>
                  {(() => {
                    const isLatestWithContext = Boolean(workspace) && message === latestLuma && message.sources.length > 0;
                    // Com a coluna de contexto aberta (≥ 1280 px), as fontes da última resposta ficam só nela:
                    // a mesma lista não aparece duas vezes na tela.
                    return (
                      <>
                        <div className={isLatestWithContext && contextDocked ? "xl:hidden" : undefined} data-luma-inline-sources="">
                          <Sources sources={message.sources} canOpenRoute={canOpenRoute} />
                        </div>
                        {isLatestWithContext && contextDocked ? (
                          <p className="mt-2 hidden items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--text-muted)] xl:flex">
                            <PanelRightOpen aria-hidden="true" className="size-3.5" /> Fontes desta resposta no painel ao lado.
                          </p>
                        ) : null}
                        {isLatestWithContext ? (
                          <button type="button" onClick={openDrawer} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 text-xs text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] xl:hidden" aria-label="Abrir contexto da conversa" aria-controls="luma-context" aria-expanded={contextOpen}>
                            <PanelRightOpen aria-hidden="true" className="size-4" /> Contexto da conversa
                          </button>
                        ) : null}
                      </>
                    );
                  })()}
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
                {!workspace ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                Luma está consultando os dados…
              </p>
            </li>
          ) : null}
        </ol>
      ) : workspace ? (
        <div className="luma-empty-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="luma-empty-content mx-auto flex min-h-full w-full min-w-0 max-w-[46rem] flex-col justify-center gap-4">
            <LumaWelcome name={workspace.name} />
            {suggestions.length ? <ul aria-label="Sugestões de perguntas" className="grid min-w-0 gap-2 md:grid-cols-2">
              {suggestions.map((suggestion, index) => {
                const Icon = /recebi/i.test(suggestion) ? Wallet : /estoque/i.test(suggestion) ? Package : /agenda/i.test(suggestion) ? CalendarDays : ClipboardList;
                return <li key={suggestion}><button type="button" disabled={pending} onClick={() => onDraftChange(suggestion)} className={`luma-suggestion flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl border px-3 py-3 text-left text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${index === 0 ? "luma-suggestion-featured" : ""}`}>
                  <Icon aria-hidden="true" className="luma-brand size-5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">{suggestion}</span>
                  <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-secondary)]" />
                </button></li>;
              })}
            </ul> : null}
          </div>
        </div>
      ) : null}

      {workspace ? (
        <form onSubmit={submit} className="luma-composer shrink-0 rounded-2xl border p-3" aria-label="Pergunta para a Luma">
          <label htmlFor="luma-question" className="sr-only">Pergunte à Luma</label>
          <textarea
            id="luma-question"
            rows={1}
            value={draft}
            onChange={event => onDraftChange(event.target.value)}
            maxLength={LUMA_QUESTION_MAX_LENGTH}
            placeholder="Pergunte à Luma..."
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby="luma-question-hint"
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (question && !pending) onAsk(question);
              }
            }}
            className="luma-question min-h-11 w-full min-w-0 resize-none bg-transparent text-base outline-none"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <LumaModeSelector disabled={pending} />
            <button type="submit" disabled={!question || pending} aria-label="Enviar pergunta" className="luma-send grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
              {pending ? <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" /> : <ArrowUp aria-hidden="true" className="size-5" />}
            </button>
          </div>
        </form>
      ) : <form onSubmit={submit} className="mt-3 flex min-w-0 items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--accent-primary)_40%,var(--border-subtle))] bg-[var(--surface-base)] p-1.5 focus-within:ring-1 focus-within:ring-[var(--ring)]" aria-label="Pergunta para a Luma">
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
          className="min-h-11 min-w-0 flex-1 rounded-lg bg-transparent px-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        />
        <button
          type="submit"
          disabled={!question || pending}
          aria-label="Enviar pergunta"
          className="grid size-11 shrink-0 place-items-center rounded-lg bg-[var(--accent-primary)] text-[var(--nx-on-brand,#fff)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          {pending ? <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" /> : <ArrowUp aria-hidden="true" className="size-5" />}
        </button>
      </form>}
      {!workspace && !messages.length && suggestions.length ? (
        <ul aria-label="Sugestões de perguntas" className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {suggestions.map((suggestion) => (
            <li key={suggestion} className="min-w-0">
              <button
                type="button"
                onClick={() => onAsk(suggestion)}
                disabled={pending}
                className="inline-flex min-h-11 max-w-full items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 text-left text-xs font-medium text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              >
                {suggestion}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={workspace ? "luma-privacy-note shrink-0 py-2 text-center text-[11px] text-[var(--text-muted)]" : "mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]"}>
        <p id="luma-question-hint">A Luma só consulta dados e mostra a fonte de cada número. A conversa não fica salva.</p>
        <div className="flex items-center gap-3">
          {remaining <= 100 ? <span aria-live="polite">{remaining} caracteres restantes</span> : null}
          {messages.length && !workspace ? (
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
  if (!workspace) return content;
  const hasContext = latestSources.length > 0;
  const aside = hasContext ? (
    <>
      {contextOpen ? <button type="button" tabIndex={-1} className="fixed inset-0 z-40 bg-black/70 xl:hidden" onClick={() => setContextOpen(false)} aria-label="Fechar contexto da conversa" /> : null}
      <aside
        id="luma-context"
        aria-label="Contexto da conversa"
        role={contextOpen ? "dialog" : undefined}
        aria-modal={contextOpen || undefined}
        data-luma-context-panel=""
        className={`luma-context ${contextOpen ? "flex" : "hidden"} ${contextDocked ? "xl:flex" : "xl:hidden"} fixed inset-y-0 right-0 z-50 w-[min(90vw,22rem)] flex-col overflow-y-auto overscroll-contain border-l border-[var(--border-subtle)] bg-[var(--surface-base)] p-4 shadow-2xl xl:static xl:z-auto xl:my-3 xl:w-80 xl:shrink-0 xl:rounded-2xl xl:border xl:shadow-none`}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Contexto da conversa</h2>
          <button ref={drawerCloseRef} type="button" onClick={() => setContextOpen(false)} aria-label="Fechar contexto da conversa" className="grid size-11 place-items-center rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--ring)] xl:hidden"><X aria-hidden="true" className="size-5" /></button>
          <button type="button" onClick={toggleDocked} aria-label="Recolher contexto da conversa" className="hidden size-9 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] xl:grid"><PanelRightClose aria-hidden="true" className="size-4" /></button>
        </div>
        <p className="mb-3 text-xs text-[var(--text-muted)]">Dados citados na resposta mais recente.</p>
        <Sources sources={latestSources} canOpenRoute={canOpenRoute} />
      </aside>
    </>
  ) : null;
  const headerActions = hasContext && !contextDocked ? (
    <button type="button" onClick={toggleDocked} aria-label="Mostrar contexto da conversa" aria-controls="luma-context" aria-expanded={false} className="hidden size-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] xl:grid">
      <PanelRightOpen aria-hidden="true" className="size-5" />
    </button>
  ) : null;
  return (
    <LumaWorkspace canClear={Boolean(messages.length || draft)} hasMessages={messages.length > 0} pending={pending} onClear={onClear} aside={aside} headerActions={headerActions} contextDocked={contextDocked}>
      {content}
    </LumaWorkspace>
  );
}

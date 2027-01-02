import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ConfirmationPhase } from "@/lib/session-confirmation";

const MESSAGE: Record<ConfirmationPhase, string> = {
  changed: "A sessão deste navegador mudou. Conferindo quem está conectado…",
  unanswered: "Não foi possível confirmar sua sessão agora. Tentaremos de novo sozinhos, e o que você digitou continua aqui.",
  stalled: "O servidor ainda não respondeu. Continuamos tentando sozinhos, e o que você digitou continua aqui.",
  denied: "O servidor não confirmou seu acesso. Até isso se resolver, esta aba não lê nem salva nada. O que você digitou continua aqui.",
};

/**
 * Por cima de tudo, inclusive de janelas abertas, enquanto não se sabe de quem é a sessão. O rascunho continua embaixo.
 * `pointer-events-auto`: uma janela aberta desliga o ponteiro no `body`, e o aviso herdaria isso.
 */
export function SessionCheckOverlay({ phase, onRetry, onLeave }: { phase: ConfirmationPhase; onRetry: () => void; onLeave: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false);
  const stuck = phase === "denied" || phase === "stalled";
  const actions = useRef<Record<string, () => void>>({});
  actions.current = { retry: onRetry, ask: () => setLeaving(true), back: () => setLeaving(false), leave: onLeave };
  useEffect(() => { ref.current?.showModal?.(); }, []);
  // As janelas de baixo ouvem Esc e clique no documento inteiro: sem isto, o aviso fecharia o rascunho que promete guardar.
  // Nenhum evento passa daqui, então os botões do próprio aviso são acionados por este ouvinte.
  useEffect(() => {
    const events = ["keydown", "pointerdown", "mousedown", "touchstart", "click"] as const;
    const hold = (event: Event) => {
      event.stopImmediatePropagation();
      if ((event as KeyboardEvent).key === "Escape") event.preventDefault();
      if (event.type !== "click" || !ref.current?.contains(event.target as Node)) return;
      const name = (event.target as Element).closest?.("[data-session-action]")?.getAttribute("data-session-action");
      if (name) actions.current[name]?.();
    };
    events.forEach(type => window.addEventListener(type, hold, true));
    return () => events.forEach(type => window.removeEventListener(type, hold, true));
  }, []);
  return (
    <dialog ref={ref} aria-label="Conferindo a sessão" onCancel={event => event.preventDefault()}
      className="pointer-events-auto m-auto max-w-sm rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 text-center text-sm text-[var(--text-primary)] backdrop:bg-black/50">
      <p role="status">{stuck && leaving ? "Para entrar de novo, esta aba será fechada e o que você digitou nela será perdido." : MESSAGE[phase]}</p>
      {stuck ? (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {leaving ? (
            <>
              <Button type="button" variant="outline" data-session-action="back">Voltar</Button>
              <Button type="button" variant="destructive" data-session-action="leave">Perder e entrar de novo</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" data-session-action="ask">Entrar de novo</Button>
              <Button type="button" data-session-action="retry">Tentar agora</Button>
            </>
          )}
        </div>
      ) : null}
    </dialog>
  );
}

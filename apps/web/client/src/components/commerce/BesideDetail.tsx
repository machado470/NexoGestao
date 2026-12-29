import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { DetailModal } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";

export const fitsBeside = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches;

/**
 * Registro aberto ao lado da lista (a partir de 1280 px) ou em janela. A posição é decidida ao abrir: girar ou
 * redimensionar a janela não desmonta um formulário em uso. Ao fechar, o foco volta para quem abriu.
 */
export function useBesideDetail<T extends { id: string }>(initial: T | null, fallbackFocusId: string) {
  const [detail, setDetail] = useState<(T & { beside: boolean }) | null>(() => (initial ? { ...initial, beside: fitsBeside() } : null));
  const origin = useRef<HTMLElement | null>(null);
  const open = useCallback((target: T, from?: HTMLElement) => {
    if (from) origin.current = from;
    setDetail({ ...target, beside: fitsBeside() });
  }, []);
  const dismiss = useCallback(() => setDetail(null), []);
  const focusOrigin = () => {
    const from = origin.current;
    if (from?.isConnected && from !== document.body) {
      from.focus({ preventScroll: true });
      if (document.activeElement === from) return;
    }
    document.getElementById(fallbackFocusId)?.focus({ preventScroll: true });
  };
  return { detail, open, dismiss, focusOrigin };
}

export const besideGrid = "xl:grid-cols-[minmax(0,1fr)_26rem]";

/** `data-detail-beside` também libera a rolagem do conteúdo principal, para a coluna acompanhar a lista (index.css). */
export function BesideDetail({ record: { detail, dismiss, focusOrigin }, title, description, icon, children }: {
  record: Pick<ReturnType<typeof useBesideDetail>, "dismiss" | "focusOrigin"> & { detail: { id: string; beside: boolean } | null };
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const column = useRef<HTMLElement | null>(null);
  const besideId = detail?.beside ? detail.id : null;
  useEffect(() => { if (besideId) column.current?.focus({ preventScroll: true }); }, [besideId]);
  const close = () => { dismiss(); focusOrigin(); };
  if (detail?.beside)
    return (
      <aside
        ref={column}
        tabIndex={-1}
        aria-label={title}
        data-detail-beside
        // Só a própria coluna fecha com Esc: as janelas abertas a partir dela têm o seu.
        onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) close(); }}
        className="order-first min-w-0 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] outline-none xl:sticky xl:top-4 xl:order-none xl:max-h-[calc(100dvh-2rem)]"
      >
        <div className="sticky top-0 z-[2] flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-primary)] py-1.5 pl-4 pr-1.5">
          <span className="text-sm font-semibold">{title}</span>
          <Button type="button" variant="ghost" size="icon-lg" aria-label="Fechar detalhes" onClick={close}><X className="size-5" /></Button>
        </div>
        <div className="p-4">{children}</div>
      </aside>
    );
  return (
    <DetailModal open={Boolean(detail)} onOpenChange={next => { if (!next) dismiss(); }} onCloseAutoFocus={event => { event.preventDefault(); focusOrigin(); }} title={title} description={description} icon={icon} size="lg">
      {detail ? children : null}
    </DetailModal>
  );
}

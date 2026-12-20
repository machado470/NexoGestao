import type { ReactNode } from "react";
import { ArrowLeft, SquarePen } from "lucide-react";
import { Link } from "wouter";
import { LumaLogo } from "./LumaLogo";

/** Estrutura de página dedicada; o componente de chat continua sendo a única fonte de mensagens. */
export function LumaWorkspace({ children, canClear = false, onClear, pending = false, hasMessages = false }: { children: ReactNode; canClear?: boolean; onClear?: () => void; pending?: boolean; hasMessages?: boolean }) {
  return (
    <div className="luma-workspace flex min-h-0 min-w-0 flex-1 flex-col" data-luma-workspace="" data-luma-state={pending ? "pending" : hasMessages ? "conversation" : "welcome"}>
      <header className="luma-workspace-header flex shrink-0 items-center justify-between gap-2">
        <h1 className="text-[31px] font-bold leading-none tracking-tight">Luma<span className="luma-brand">.</span></h1>
        <div className="flex shrink-0 items-center gap-2">
          {onClear ? (
          <button type="button" onClick={onClear} disabled={pending || !canClear} aria-label="Nova conversa" className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><SquarePen aria-hidden="true" className="size-5" /></button>
          ) : null}
          <Link href="/executive-dashboard" aria-label="Voltar ao NexoGestão" className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><ArrowLeft aria-hidden="true" className="size-5" /></Link>
        </div>
      </header>
      {/* Fora da região rolável e dos estados de boas-vindas/conversa: não desmonta ao enviar. */}
      <div className="luma-orbital-anchor flex shrink-0 justify-center" data-luma-orbital-anchor="">
        <LumaLogo animated className="luma-hero-logo" />
      </div>
      {children}
    </div>
  );
}

export function LumaWelcome({ name, children }: { name?: string | null; children?: ReactNode }) {
  const firstName = name?.trim().split(/\s+/)[0];
  return (
    <div className="luma-welcome flex min-w-0 flex-col items-center justify-center gap-2 text-center">
      <h2 className="text-[25px] font-semibold leading-tight tracking-tight">Olá{firstName ? `, ${firstName}` : ""}.</h2>
      <p className="text-sm text-[var(--text-secondary)]">O que vamos resolver hoje?</p>
      {children}
    </div>
  );
}

import { Check, ChevronDown, Lock, MessageCircle, ChartNoAxesCombined, Sparkles, Terminal, Zap } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * O contrato L1 atual só atende Consultora. A base da Engenharia não possui rota de
 * chat nem autorização de plataforma no contrato de status. Os modos futuros nunca
 * enviam perguntas da Consultora como se fossem outro produto.
 */
export function LumaModeSelector({ disabled = false }: { disabled?: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} aria-label="Modo da Luma: Consultora" className="luma-mode-trigger inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full px-3 text-xs font-medium disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
          <Sparkles aria-hidden="true" className="size-4 shrink-0" />
          Consultora
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-1 p-2" aria-label="Modos da Luma">
        <p className="px-2 py-1 text-xs font-medium text-[var(--text-secondary)]">Modo atual</p>
        <div className="flex min-h-12 items-center gap-2 rounded-xl bg-[var(--accent-soft)] p-2 text-sm">
          <Sparkles aria-hidden="true" className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
          <span className="min-w-0 flex-1"><strong className="block font-medium">Consultora</strong><span className="block text-xs text-[var(--text-secondary)]">Gestão e dados da empresa</span></span>
          <Check aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
        </div>
        <div className="flex min-h-12 items-center gap-2 rounded-xl p-2 text-sm text-[var(--text-secondary)]">
          <Terminal aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1"><span className="block font-medium">Engenharia</span><span className="block text-xs">Integração em preparação</span></span>
          <Lock aria-hidden="true" className="size-4 shrink-0" />
        </div>
        <p className="border-t border-[var(--border-subtle)] px-2 pt-2 text-xs font-medium text-[var(--text-secondary)]">Expansões planejadas</p>
        {[{ name: "WhatsApp", Icon: MessageCircle }, { name: "Analista", Icon: ChartNoAxesCombined }, { name: "Executa", Icon: Zap }].map(({ name, Icon }) => (
          <div key={name} className="flex min-h-9 items-center gap-2 px-2 text-sm text-[var(--text-secondary)]">
            <Icon aria-hidden="true" className="size-4 shrink-0" /><span className="flex-1">{name}</span><Lock aria-label="Indisponível" className="size-3.5 shrink-0" />
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

import { cn } from "@/lib/utils";
import { NexoSymbol } from "@/components/NexoSymbol";

type BrandSignatureProps = {
  compact?: boolean;
  className?: string;
  subtitle?: string;
  /** Anima o símbolo ao aparecer (use em páginas públicas, não no menu do app). */
  animated?: boolean;
};

export function BrandSignature({
  compact = false,
  className,
  subtitle = "Workspace Operacional",
  animated = false,
}: BrandSignatureProps) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="grid h-10 w-10 shrink-0 place-content-center rounded-xl bg-[#120A04] shadow-sm ring-1 ring-black/10">
        <NexoSymbol animated={animated} className="h-[22px] w-[26px]" />
      </div>
      {!compact ? (
        <div className="min-w-0 text-left">
          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
            Nexo<span className="bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] bg-clip-text text-transparent">Gestão</span>
          </p>
          <p className="truncate text-xs text-[var(--text-muted)]">{subtitle}</p>
        </div>
      ) : null}
    </div>
  );
}

import { Banknote, CreditCard, Landmark, QrCode, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PosPaymentMethod } from "@shared/pos";
import { cn } from "@/lib/utils";

const methods: readonly { key: PosPaymentMethod; label: string; Icon: typeof Wallet }[] = [
  { key: "CASH", label: "Dinheiro", Icon: Banknote },
  { key: "PIX", label: "Pix", Icon: QrCode },
  { key: "CARD", label: "Cartão", Icon: CreditCard },
  { key: "TRANSFER", label: "Transferência", Icon: Landmark },
  { key: "OTHER", label: "Outro", Icon: Wallet },
];
const notes = [1000, 2000, 5000, 10000, 20000];

/**
 * Visor e teclas de pagamento do PDV. É uma representação: registra a forma informada pelo operador e
 * não se comunica com maquininha, banco ou Pix.
 */
export function PosTerminal({ total, status, tone, units, method, onMethod, cashReceived, onCashReceived, totalCents, money, formatInput }: {
  total: string;
  status: string;
  tone: "idle" | "pending" | "ready";
  units: number;
  /** Forma única que cobre o total; null quando o pagamento está dividido ou não foi escolhido. */
  method: PosPaymentMethod | null;
  onMethod: (method: PosPaymentMethod) => void;
  cashReceived: string;
  onCashReceived: (value: string) => void;
  totalCents: number;
  money: (cents: number) => string;
  formatInput: (cents: number) => string;
}) {
  const idle = tone === "idle";
  return (
    <div className="min-w-0 space-y-3">
      <div className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4" aria-label="Visor do PDV" role="group">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]"><span>Total da venda</span><span className="tabular-nums">{units} {units === 1 ? "unidade" : "unidades"}</span></div>
        <p className="mt-1 break-words text-4xl font-bold leading-tight tracking-tight tabular-nums">{total}</p>
        <p role="status" className={cn("mt-1 text-sm font-medium tabular-nums", tone === "ready" ? "text-[var(--success)]" : tone === "pending" ? "text-[var(--warning)]" : "text-[var(--text-secondary)]")}>{status}</p>
      </div>
      <div role="group" aria-label="Receber o total em" className="grid min-w-0 grid-cols-3 gap-2">
        {methods.map(({ key, label, Icon }) => (
          <button key={key} type="button" aria-pressed={method === key} disabled={idle} onClick={() => onMethod(key)}
            className={cn("flex !min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50", method === key ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:border-[var(--accent-primary)]")}>
            <Icon aria-hidden="true" className="size-5 text-[var(--nx-brand-text,var(--accent-primary))]" /><span className="max-w-full truncate">{label}</span>
          </button>
        ))}
      </div>
      {method === "CASH" && !idle ? (
        <div className="min-w-0 space-y-2">
          <label className="grid gap-1 text-sm font-medium">Dinheiro recebido (para o troco)
            <Input inputMode="decimal" value={cashReceived} onChange={event => onCashReceived(event.target.value)} />
          </label>
          <div className="flex min-w-0 flex-wrap gap-2">{notes.filter(value => value >= totalCents).slice(0, 4).map(value => <Button key={value} type="button" variant="outline" className="min-h-11" onClick={() => onCashReceived(formatInput(value))}>{money(value)}</Button>)}</div>
        </div>
      ) : null}
    </div>
  );
}

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { adjustedCharge } from "@/lib/order-closing";
import { formatRecordedMoney } from "@/lib/organization-locale";
import type { OrderMoney } from "@shared/commerce";

type Props = {
  charge: Pick<NonNullable<OrderMoney["charge"]>, "id" | "amountCents" | "paidCents" | "correctCents">;
  currency: string;
  /** A gravação da área em que a pessoa está: Pedidos ou Financeiro. */
  adjust: (input: { chargeId: string; expectedChargeCents: number }) => Promise<unknown>;
  onSaved: () => void;
};

/** Leva a cobrança suspensa ao valor que está escrito no botão. Se o valor mudou, a API recusa e a tela se atualiza. */
export function AdjustChargeButton({ charge, currency, adjust, onSaved }: Props) {
  const [busy, setBusy] = useState(false);
  const { action, result } = adjustedCharge(charge, cents => formatRecordedMoney(cents, currency));
  const confirm = async () => {
    setBusy(true);
    try {
      await adjust({ chargeId: charge.id, expectedChargeCents: charge.correctCents });
      toast.success(charge.correctCents ? `Cobrança ajustada: ${result}.` : "Cobrança cancelada.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível ajustar a cobrança.");
    } finally {
      setBusy(false);
      onSaved();
    }
  };
  return <Button className="nexo-brand-action min-h-11" disabled={busy} onClick={() => void confirm()}>{busy ? "Ajustando…" : action}</Button>;
}

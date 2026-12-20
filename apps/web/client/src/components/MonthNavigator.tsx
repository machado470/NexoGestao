import { useId } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { monthLabel, shiftMonth } from "@/lib/month-nav";

/** Mês anterior e próximo ao alcance do polegar; o campo de mês continua para saltos maiores. */
export function MonthNavigator({ label, month, currentMonth, onChange }: { label: string; month: string; currentMonth: string; onChange: (month: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <div className="flex min-w-0 items-center gap-2">
        <Button type="button" variant="outline" className="size-11 shrink-0 p-0" disabled={!month || month <= "2000-01"} aria-label={`Mês anterior: ${month ? monthLabel(shiftMonth(month, -1)) : ""}`} onClick={() => onChange(shiftMonth(month, -1))}><ChevronLeft aria-hidden="true" className="size-5" /></Button>
        <Input id={id} type="month" min="2000-01" max="9999-12" className="min-w-0 flex-1 text-center" value={month} onChange={event => onChange(event.target.value)} />
        <Button type="button" variant="outline" className="size-11 shrink-0 p-0" disabled={!month || (currentMonth !== "" && month >= currentMonth)} aria-label={`Próximo mês: ${month ? monthLabel(shiftMonth(month, 1)) : ""}`} onClick={() => onChange(shiftMonth(month, 1))}><ChevronRight aria-hidden="true" className="size-5" /></Button>
      </div>
    </div>
  );
}

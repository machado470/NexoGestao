import { useState } from "react";
import { AppSelect } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";

const NONE = "none";

type Props = { value: string; onChange: (id: string) => void };

/**
 * Vínculo opcional da movimentação com uma O.S., escolhida pelo nome em vez do identificador técnico.
 * Sem Gestão de serviços o campo some (nem consulta a API) e a movimentação continua.
 */
export function OrderPicker(props: Props) {
  const servicesAvailable = useModuleAvailable("gestao_servicos");
  if (!servicesAvailable) return null;
  return <OrderPickerField {...props} />;
}

function OrderPickerField({ value, onChange }: Props) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const orders = trpc.serviceOrders.page.useQuery({ page, limit: 20, search: term || undefined }, transientReadOptions);
  const [chosen, setChosen] = useState<{ value: string; label: string } | null>(null);
  const found = normalizeArrayPayload<{ id: string; title?: string | null; customer?: { name?: string | null } | null }>(orders.data?.items)
    .map(order => ({ value: String(order.id), label: [order.title, order.customer?.name].filter(Boolean).join(" · ") || "O.S. sem descrição" }));
  const pages = orders.data?.meta?.pages ?? 1;
  const options = [{ value: NONE, label: "Sem O.S." }, ...(chosen && value === chosen.value && !found.some(item => item.value === value) ? [chosen] : []), ...found];
  return (
    <fieldset className="grid min-w-0 gap-2 text-sm">
      <legend className="mb-2 font-medium">O.S. (opcional)</legend>
      <Input type="search" aria-label="Buscar O.S. por serviço ou cliente" placeholder="Buscar por serviço ou cliente" maxLength={120} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      <AppSelect ariaLabel="O.S. da movimentação" value={value || NONE} onValueChange={id => { setChosen(found.find(item => item.value === id) ?? null); onChange(id === NONE ? "" : id); }} options={options} />
      {pages > 1 ? (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={page <= 1 || orders.isFetching} onClick={() => setPage(value => value - 1)}>Mais recentes</Button>
          <span className="text-xs text-[var(--text-secondary)]">Página {page} de {pages}</span>
          <Button type="button" variant="outline" className="min-h-11" disabled={page >= pages || orders.isFetching} onClick={() => setPage(value => value + 1)}>Mais antigas</Button>
        </div>
      ) : null}
      {orders.isError ? <p role="alert" className="text-[var(--text-secondary)]">Não foi possível consultar as O.S. A movimentação pode ser registrada sem vínculo.</p>
        : term && orders.isSuccess && !found.length ? <p role="status" className="text-[var(--text-secondary)]">Nenhuma O.S. encontrada.</p> : null}
    </fieldset>
  );
}

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { fieldLabel, quiet } from "./pos-ui";

/** §26 — cliente opcional: só clientes ativos da empresa, por nome ou telefone, com o mínimo de dados. */
export function CustomerField({ value, onChange }: { value: { id: string; name: string } | null; onChange: (customer: { id: string; name: string } | null) => void }) {
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search, 300).trim();
  const found = trpc.pos.customers.useQuery({ q: term }, { ...transientReadOptions, enabled: term.length >= 2 });
  if (value)
    return (
      <div className={fieldLabel}>
        <span>Cliente</span>
        <span className="flex min-h-11 min-w-0 items-center justify-between gap-1 rounded-xl border border-[var(--border-subtle)] pl-3"><span className="min-w-0 truncate font-semibold">{value.name}</span><Button type="button" variant="ghost" size="icon-lg" aria-label={`Tirar o cliente ${value.name}`} onClick={() => onChange(null)}><X aria-hidden="true" className="size-4" /></Button></span>
      </div>
    );
  const searching = term.length >= 2;
  return (
    <>
      <label className={fieldLabel}>Cliente (opcional)<Input type="search" placeholder="Nome ou telefone" autoComplete="off" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} /></label>
      {searching ? (
        <div className="order-last col-span-full min-w-0">
          <p role="status" className={cn("empty:hidden", quiet)}>{found.isError ? "Não foi possível buscar clientes. A venda pode seguir sem cliente." : found.isLoading ? "Buscando…" : found.data?.length === 0 ? "Nenhum cliente ativo encontrado. A venda pode seguir sem cliente." : null}</p>
          {found.data?.length ? (
            <ul aria-label="Clientes encontrados" className="max-h-56 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-xl border border-[var(--border-subtle)]">
              {found.data.map(customer => (
                <li key={customer.id}><button type="button" className="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 px-3 text-left text-sm hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]" onClick={() => { onChange({ id: customer.id, name: customer.name }); setSearch(""); }}><span className="min-w-0 break-words font-medium">{customer.name}</span><span className={cn("shrink-0", quiet)}>{customer.phoneHint}</span></button></li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

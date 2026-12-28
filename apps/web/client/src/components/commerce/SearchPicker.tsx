import { useId, useRef, type ChangeEvent, type ReactNode } from "react";
import { AppSelect } from "@/components/app-system";
import { Input } from "@/components/ui/input";

export type PickerOption = { value: string; label: string };

/** Mantém o que já foi escolhido entre as opções, mesmo quando a busca muda ou a página recarrega. */
export function withChosen(found: readonly PickerOption[], chosen: readonly (PickerOption | undefined)[]): PickerOption[] {
  const listed = new Set(found.map(item => item.value));
  return [...chosen.filter((item): item is PickerOption => Boolean(item) && !listed.has(item!.value)), ...found];
}

/** Guarda os registros já vistos na busca, para o formulário nunca perder o nome do que foi escolhido. */
export function useSeenRecords<T extends { id: string }>(records: readonly T[]) {
  const seen = useRef(new Map<string, T>());
  records.forEach(record => seen.current.set(record.id, record));
  return seen.current;
}

/** Escolha por nome com busca no servidor: o campo de texto só filtra, quem decide é a lista. */
export function SearchPicker({
  label, searchLabel, placeholder, search, onSearch, value, onChange, options, loading, failed, emptyText, more,
}: {
  label: string;
  searchLabel: string;
  placeholder: string;
  search: string;
  onSearch: (value: string) => void;
  value: string;
  onChange: (value: string) => void;
  options: PickerOption[];
  loading: boolean;
  failed: boolean;
  emptyText: string;
  /** Aviso quando há mais registros do que a lista mostra. */
  more?: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset className="grid min-w-0 gap-2 text-sm">
      <legend className="mb-2 font-medium">{label}</legend>
      <Input type="search" aria-label={searchLabel} aria-describedby={id} placeholder={searchLabel} maxLength={120} autoComplete="off" value={search} onChange={(event: ChangeEvent<HTMLInputElement>) => onSearch(event.target.value)} />
      <AppSelect ariaLabel={label} placeholder={placeholder} value={value} onValueChange={onChange} options={options} />
      <p id={id} role="status" className="text-xs text-[var(--text-muted)] empty:hidden">
        {failed ? "Não foi possível consultar agora. Tente buscar de novo." : loading ? "Buscando…" : !options.length ? emptyText : more}
      </p>
    </fieldset>
  );
}

/** Situação da busca de produtos de um formulário: carregando, falha, vazio ou lista parcial. */
export function ProductSearchStatus({ query, found }: { query: { isFetching: boolean; isError: boolean; data?: { pages: number } }; found: number }) {
  return (
    <p role="status" className="text-xs text-[var(--text-muted)] empty:hidden">
      {query.isError ? "Não foi possível consultar os produtos agora. Tente buscar de novo."
        : query.isFetching ? "Buscando produtos…"
        : !query.data ? null
        : !found ? "Nenhum produto encontrado."
        : query.data.pages > 1 ? "Há mais produtos. Refine a busca." : null}
    </p>
  );
}

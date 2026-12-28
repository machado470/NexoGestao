import { useEffect, useState } from "react";
import { useSearch } from "wouter";

/** Aba pedida no endereço (?view=). Valor desconhecido é ignorado e mantém a aba atual. */
export function useRouteView<T extends string>(views: readonly T[], initial: T) {
  const requested = new URLSearchParams(useSearch()).get("view");
  const valid = views.find(view => view === requested);
  const [view, setView] = useState<T>(valid ?? initial);
  useEffect(() => { if (valid) setView(valid); }, [valid]);
  return [view, setView] as const;
}

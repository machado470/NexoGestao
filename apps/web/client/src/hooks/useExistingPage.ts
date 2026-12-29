import { useEffect } from "react";

/**
 * A API responde com a última página válida quando a pedida deixou de existir. A tela acompanha, e os filtros não mudam.
 * Resposta provisória ou em releitura não decide nada: só vale a mais recente.
 */
export function pageToShow(page: number, query: { data?: { page: number }; isFetching: boolean; isPlaceholderData: boolean }) {
  return query.data && !query.isFetching && !query.isPlaceholderData ? query.data.page : page;
}

export function useExistingPage(page: number, setPage: (page: number) => void, query: Parameters<typeof pageToShow>[1]) {
  const valid = pageToShow(page, query);
  useEffect(() => {
    if (valid !== page) setPage(valid);
  }, [valid, page, setPage]);
}

/** Não começa com `x-nexo-`: esses são internos, e o servidor web os descarta na entrada. Cabeçalho com a sessão em que a aba foi aberta. Só restringe: quem autoriza é sempre o cookie, conferido na API. */
export const SESSION_VIEW_HEADER = "x-session-view";
/** Estado do cliente em que nenhuma sessão vale: o servidor recusa tudo até a aba confirmar quem está conectado. */
export const SESSION_VIEW_PENDING = "pending";
export const SESSION_CHANGED_MESSAGE = "A sessão deste navegador mudou em outra aba. Nada foi salvo por esta tela.";
/** Página aberta antes de existir a marca. É o texto que a versão antiga consegue mostrar. */
export const PAGE_OUTDATED_MESSAGE = "Esta página ficou desatualizada e não pode continuar. Recarregue para usar a versão atual. Nada foi salvo por esta tela.";

/** Recusa por troca de sessão, diferente de sessão vencida (401) e de falta de permissão (403). */
export function isSessionChangedError(error: unknown): boolean {
  const { message, data } = (error ?? {}) as { message?: unknown; data?: { httpStatus?: unknown } | null };
  return message === SESSION_CHANGED_MESSAGE && data?.httpStatus === 412;
}

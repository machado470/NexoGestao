/**
 * F2 · Lote 10 (complemento) — regras de tela para documento e telefone do cliente.
 *
 * - CPF/CNPJ completo só para ADMIN e MANAGER: para os demais papéis a API devolve o número mascarado
 *   (ex.: ***.***.***-25). O campo fica bloqueado e nunca é reenviado.
 * - Telefone compartilhado: a API recusa com `CUSTOMER_PHONE_SHARED` e a tela pede confirmação antes de
 *   salvar com `allowSharedPhone`.
 */
export const SHARED_PHONE_CODE = "CUSTOMER_PHONE_SHARED";

export const isMaskedDocument = (value: string | null | undefined) => typeof value === "string" && value.includes("*");

export const canReadCustomerDocument = (role: string | null | undefined) => role === "ADMIN" || role === "MANAGER";

/** Mensagem da API quando o telefone já está em outro cadastro; `null` para qualquer outro erro. */
export function sharedPhoneMessage(error: unknown): string | null {
  const candidate = error as { message?: string; data?: { upstreamCode?: string } } | null;
  if (candidate?.data?.upstreamCode !== SHARED_PHONE_CODE) return null;
  return candidate.message || "Este telefone já está em outro cadastro.";
}

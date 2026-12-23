/**
 * F2 · Lote 10 (complemento) — CPF/CNPJ é dado pessoal e fiscal: só ADMIN e MANAGER leem o número completo
 * (mesmos papéis que leem o Financeiro, §34). Operador e Leitura recebem o documento mascarado, com os dois
 * últimos dígitos para conferência no atendimento. Quem não lê o documento pode informá-lo quando o cadastro
 * ainda não tem um, mas não pode trocá-lo nem apagá-lo.
 */
export const CUSTOMER_DOCUMENT_READER_ROLES: ReadonlySet<string> = new Set(['ADMIN', 'MANAGER'])
export const canReadCustomerDocument = (role: string | null | undefined) => !!role && CUSTOMER_DOCUMENT_READER_ROLES.has(role)

export function maskCustomerDocument(document: string | null | undefined): string | null {
  const digits = (document ?? '').replace(/\D/g, '')
  if (!digits) return null
  const end = digits.slice(-2)
  if (digits.length === 14) return `**.***.***/****-${end}`
  if (digits.length === 11) return `***.***.***-${end}`
  return `***${end}`
}

export const isMaskedCustomerDocument = (value: string | null | undefined) => typeof value === 'string' && value.includes('*')

export function presentCustomerForRole<T>(customer: T, role: string | null | undefined): T {
  if (!customer || typeof customer !== 'object' || canReadCustomerDocument(role)) return customer
  const record = customer as Record<string, unknown>
  if (!('cpfCnpj' in record) || !record.cpfCnpj) return customer
  return { ...record, cpfCnpj: maskCustomerDocument(record.cpfCnpj as string) } as T
}

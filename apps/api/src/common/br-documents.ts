/**
 * F2 · Lote 10 — validação de CPF/CNPJ (dígitos verificadores) e de telefone, compartilhada por clientes e
 * fornecedores. Documento inválido quebra a emissão fiscal e a identificação de duplicados; telefone curto não recebe
 * WhatsApp. Só se aplica a valores informados agora (registros antigos não são reprocessados).
 */
export function onlyDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '')
}

export function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false
  const check = (length: number) => {
    let sum = 0
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i)
    const rest = (sum * 10) % 11
    return rest === 10 ? 0 : rest
  }
  return check(9) === Number(digits[9]) && check(10) === Number(digits[10])
}

export function isValidCnpj(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false
  const check = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce((acc, weight, i) => acc + Number(digits[i]) * weight, 0)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return check(12) === Number(digits[12]) && check(13) === Number(digits[13])
}

export function isValidCpfCnpj(digits: string): boolean {
  return digits.length === 11 ? isValidCpf(digits) : digits.length === 14 ? isValidCnpj(digits) : false
}

/** Telefone com DDD (10 a 13 dígitos no Brasil, até 15 no padrão internacional E.164). */
export function isPlausiblePhone(digits: string): boolean {
  return /^\d{10,15}$/.test(digits)
}

/** Nome comparável: sem acentos, minúsculas e espaços simples. */
export function comparableName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

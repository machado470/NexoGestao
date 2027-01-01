import { UnauthorizedException } from '@nestjs/common'

export const GOOGLE_EMAIL_NOT_AUTHORITATIVE_CODE = 'GOOGLE_EMAIL_NOT_AUTHORITATIVE'

/**
 * CFG-01 — quando o Google responde pelo endereço hoje: Gmail, ou conta de empresa gerenciada (claim `hd`). Num endereço
 * de outro provedor, `email_verified` só diz que ele foi comprovado algum dia; o dono pode ter mudado desde então.
 * Regra da documentação do Google para validar o ID token no servidor.
 */
export function googleOwnsEmail(profile: { email: string; emailVerified?: unknown; hostedDomain?: unknown }): boolean {
  if (profile.emailVerified !== true) return false
  if (/^[^@\s]+@gmail\.com$/i.test(profile.email.trim())) return true
  return typeof profile.hostedDomain === 'string' && profile.hostedDomain.trim() !== ''
}

/** Vale antes de procurar a conta: a recusa é igual exista ou não uma conta com este e-mail. */
export function assertGoogleOwnsEmail(profile: Parameters<typeof googleOwnsEmail>[0]): void {
  if (googleOwnsEmail(profile)) return
  throw new UnauthorizedException({
    code: GOOGLE_EMAIL_NOT_AUTHORITATIVE_CODE,
    message: 'O Google não confirma quem usa este e-mail hoje. Entre com a senha ou use "Esqueci minha senha" para receber um link no próprio e-mail.',
  })
}

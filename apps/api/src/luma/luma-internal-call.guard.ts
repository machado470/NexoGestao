import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { INTERNAL_AUTH_RESULT } from '../common/internal-auth/internal-auth.middleware'
import { InternalAuthService, type InternalAuthStatus } from '../common/internal-auth/internal-auth.service'

export const LUMA_INTERNAL_CALL_REQUIRED_MESSAGE = 'O livro de uso da Luma só aceita chamadas do BFF.'

/**
 * Luma L1-B (§15.4): as rotas do livro de uso só aceitam chamadas assinadas pelo BFF, reaproveitando
 * a autenticação interna da C7.2d (`X-Nexo-Internal-Auth`, HMAC, janela de ±30 s, nonce de uso único
 * no Redis). É o primeiro consumidor que DECIDE com base no resultado; o resto da API continua só
 * observando.
 *
 * - O resultado vem do `InternalAuthMiddleware` (aplicado a todas as rotas, antes dos guards), que já
 *   consumiu o nonce. Este guard não verifica de novo: só lê o resultado anotado na requisição.
 * - Só `valid` passa. Qualquer outro resultado (ausente, assinatura inválida, repetida, fora da janela,
 *   Redis indisponível) → 403, e o BFF trata como "indisponível", sem chamada paga.
 * - Com a autenticação interna desligada (`NEXO_INTERNAL_AUTH_MODE=off`): em produção, 403 (falha
 *   fechada: ligar a Luma exige `observe` na API e assinatura no BFF); fora de produção, passa, para
 *   desenvolvimento e testes locais sem chaves.
 * - Não muda a identidade: empresa, usuário e papel continuam vindo do JWT.
 */
@Injectable()
export class LumaInternalCallGuard implements CanActivate {
  constructor(private readonly internalAuth: InternalAuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest()
    if (this.internalAuth.config.mode === 'off') {
      if ((process.env.NODE_ENV ?? '').trim() === 'production') throw new ForbiddenException(LUMA_INTERNAL_CALL_REQUIRED_MESSAGE)
      return true
    }
    const result = req?.[INTERNAL_AUTH_RESULT] as { status?: InternalAuthStatus } | undefined
    if (result?.status === 'valid') return true
    throw new ForbiddenException(LUMA_INTERNAL_CALL_REQUIRED_MESSAGE)
  }
}

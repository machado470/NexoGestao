import { BadRequestException, Body, Controller, ForbiddenException, GoneException, HttpCode, Post, UseGuards } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { MINUTE_MS } from '../common/throttling/throttling'
import { LumaUsageStore } from './luma-usage.store'
import { LumaInternalCallGuard } from './luma-internal-call.guard'
import { LumaNativeFinishDto, LumaNativeReadsDto, LumaReserveTokensDto, LumaSettleTokensDto } from './luma-usage.dto'

type SessionUser = { userId?: string; sub?: string; id?: string } | null

/**
 * L1-C (Luma Native): a Luma não chama provedor de IA, então as rotas de tokens ficam DESATIVADAS,
 * sem exclusão (410 antes de qualquer leitura do corpo ou do livro). Reativar exige nova decisão do
 * proprietário registrada no Plano Mestre §15.
 */
export const LUMA_TOKEN_ROUTES_ENABLED = false
export const LUMA_TOKEN_ROUTES_DISABLED_MESSAGE = 'Rotas de tokens da Luma desativadas: a Luma usa o motor nativo, sem provedor de IA.'

const sessionUserId = (user: SessionUser) => user?.userId ?? user?.sub ?? user?.id

/**
 * Livro de uso da Luma (Plano Mestre §15, L1-B). Só o BFF chama estas rotas, com a sessão do
 * usuário E a assinatura interna da C7.2d (`LumaInternalCallGuard`): chamada direta recebe 403.
 * Empresa e usuário vêm da sessão; o corpo nunca identifica empresa, usuário ou limite.
 * Os papéis são os da Luma (ADMIN, MANAGER, STAFF, VIEWER). Mesmo com uma chamada assinada, o acerto
 * nunca devolve tokens e nunca passa do teto por pergunta.
 */
@Controller('luma/usage')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard, LumaInternalCallGuard)
export class LumaUsageController {
  constructor(private readonly store: LumaUsageStore) {}

  /** Conta uma pergunta do usuário no dia (UTC). */
  @Post('question')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  question(@Org() orgId: string | null, @User() user: SessionUser) {
    const userId = user?.userId ?? user?.sub ?? user?.id
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    return this.store.reserveQuestion(orgId, userId)
  }

  /**
   * Reserva o teto de tokens de UMA chamada ao provedor contra o teto mensal da empresa. Exige o
   * bilhete da pergunta do mesmo usuário (no máximo 2 chamadas e LUMA_MAX_TOKENS_PER_QUESTION).
   */
  @Post('tokens/reserve')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  reserve(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaReserveTokensDto) {
    if (!LUMA_TOKEN_ROUTES_ENABLED) throw new GoneException(LUMA_TOKEN_ROUTES_DISABLED_MESSAGE)
    const userId = user?.userId ?? user?.sub ?? user?.id
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    const estimate = body?.estimate
    if (!Number.isSafeInteger(estimate) || estimate < 1 || estimate > this.store.config.maxTokensPerCall) {
      throw new BadRequestException('Estimativa de tokens inválida')
    }
    if (typeof body?.questionId !== 'string') throw new BadRequestException('Pergunta inválida')
    return this.store.reserveTokens(orgId, userId, body.questionId, estimate)
  }

  /**
   * Acerto de uso único: soma o que passou da reserva, até o teto por pergunta; nunca devolve.
   * O valor informado não é confiável (qualquer sessão alcança a rota), por isso o teto (P1 do Codex na #1402).
   */
  @Post('tokens/settle')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  settle(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaSettleTokensDto) {
    if (!LUMA_TOKEN_ROUTES_ENABLED) throw new GoneException(LUMA_TOKEN_ROUTES_DISABLED_MESSAGE)
    const userId = user?.userId ?? user?.sub ?? user?.id
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    const actual = body?.actualTokens
    if (typeof body?.reservationId !== 'string' || typeof body?.questionId !== 'string' || !Number.isSafeInteger(actual) || actual < 0 || actual > 1_000_000) {
      throw new BadRequestException('Acerto inválido')
    }
    return this.store.settleTokens(orgId, userId, body.questionId, body.reservationId, actual)
  }

  /**
   * L1-C — começa uma pergunta do motor nativo: conta no dia (usuário e empresa) e abre a concessão
   * de concorrência (uma por usuário, N por empresa), compartilhada entre réplicas pelo Redis.
   */
  @Post('native/begin')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  nativeBegin(@Org() orgId: string | null, @User() user: SessionUser) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    return this.store.nativeBegin(orgId, userId)
  }

  /** L1-C — reserva leituras na API para a pergunta, antes de ler (teto por pergunta e por empresa no dia). */
  @Post('native/reads')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  nativeReads(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaNativeReadsDto) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    const count = body?.count
    if (typeof body?.questionId !== 'string' || !Number.isSafeInteger(count) || count < 1 || count > this.store.config.maxReadsPerQuestion) {
      throw new BadRequestException('Leituras inválidas')
    }
    return this.store.nativeReads(orgId, userId, body.questionId, count)
  }

  /** L1-C — encerra a pergunta e libera a concorrência. Pergunta de outro usuário: nada muda. */
  @Post('native/finish')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  nativeFinish(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaNativeFinishDto) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    if (typeof body?.questionId !== 'string') throw new BadRequestException('Pergunta inválida')
    return this.store.nativeFinish(orgId, userId, body.questionId)
  }
}

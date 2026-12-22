import { BadRequestException, Body, Controller, ForbiddenException, GoneException, HttpCode, Optional, Post, Req, UseGuards } from '@nestjs/common'
import { ExternalContextCreator, ModuleRef, ModulesContainer } from '@nestjs/core'
import { Throttle } from '@nestjs/throttler'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { MINUTE_MS } from '../common/throttling/throttling'
import { LumaUsageStore, lumaSessionDigest, type LumaConversationRef } from './luma-usage.store'
import { LumaInternalCallGuard } from './luma-internal-call.guard'
import { lumaApiAdmission } from './luma-api-admission'
import { LUMA_BATCH_MAX_ITEMS, LumaBatchExecutor } from './luma-batch'
import { CommercialEntitlementsService } from '../common/commercial/commercial-entitlements.service'
import { PrismaService } from '../prisma/prisma.service'
import { LumaContextClearDto, LumaNativeBatchDto, LumaNativeBeginDto, LumaNativeFinishDto, LumaNativeReadsDto, LumaReserveTokensDto, LumaSettleTokensDto } from './luma-usage.dto'

type SessionUser = { userId?: string; sub?: string; id?: string; role?: string } | null

/**
 * L1-C (Luma Native): a Luma não chama provedor de IA, então as rotas de tokens ficam DESATIVADAS,
 * sem exclusão (410 antes de qualquer leitura do corpo ou do livro). Reativar exige nova decisão do
 * proprietário registrada no Plano Mestre §15.
 */
export const LUMA_TOKEN_ROUTES_ENABLED = false
export const LUMA_TOKEN_ROUTES_DISABLED_MESSAGE = 'Rotas de tokens da Luma desativadas: a Luma usa o motor nativo, sem provedor de IA.'

const sessionUserId = (user: SessionUser) => user?.userId ?? user?.sub ?? user?.id

type RequestWithHeaders = { headers?: Record<string, string | string[] | undefined> } | undefined

/** L1-D1: sessão = hash do token da requisição (o mesmo que a guarda de JWT validou). */
export function sessionOf(req: RequestWithHeaders): string | null {
  const raw = req?.headers?.authorization
  const header = Array.isArray(raw) ? raw[0] : raw
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header.trim()) : null
  return match ? lumaSessionDigest(match[1]) : null
}

const conversationOf = (req: RequestWithHeaders, conversationId: unknown): LumaConversationRef | null => {
  const session = sessionOf(req)
  return session && typeof conversationId === 'string' ? { session, conversationId } : null
}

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
  constructor(
    private readonly store: LumaUsageStore,
    @Optional() private readonly entitlements?: CommercialEntitlementsService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly contexts?: ExternalContextCreator,
    @Optional() private readonly modulesContainer?: ModulesContainer,
  ) {}

  private batchExecutor?: LumaBatchExecutor

  /**
   * P2.6-R1 — leituras da Luma em lote. Cada item passa pelo pipeline completo da própria rota
   * (sessão revalidada, papel, organização, módulo comercial); só rotas GET da lista fechada.
   * O lote reduz idas e voltas; a concorrência dos itens é a mesma das chamadas que substitui.
   */
  @Post('native/batch')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  nativeBatch(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaNativeBatchDto, @Req() req?: RequestWithHeaders) {
    if (!orgId || !sessionUserId(user)) throw new ForbiddenException('Sessão sem organização')
    const paths = Array.isArray(body?.paths) ? body.paths : []
    if (!paths.length || paths.length > LUMA_BATCH_MAX_ITEMS) throw new BadRequestException('Lote inválido')
    if (!this.moduleRef || !this.contexts || !this.modulesContainer) throw new GoneException('Lote da Luma indisponível')
    this.batchExecutor ??= new LumaBatchExecutor(this.moduleRef, this.contexts, this.modulesContainer)
    return this.runBatch(paths, req as unknown as Record<string, unknown>)
  }

  private async runBatch(paths: string[], req: Record<string, unknown>) {
    // Em paralelo, como as chamadas HTTP separadas que o lote substitui (mesma concorrência).
    return { results: await Promise.all(paths.map(path => this.batchExecutor!.run(req, path))) }
  }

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
  nativeBegin(@Org() orgId: string | null, @User() user: SessionUser, @Body() body?: LumaNativeBeginDto, @Req() req?: RequestWithHeaders) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    // P2.6: admissão firme. Sem vaga, recusa antes de contar a pergunta (sem consumo de cota).
    const admission = lumaApiAdmission()
    if (admission && !admission.tryReserve()) return { granted: false, reason: 'api_pressure', pressure: admission.pressure() }
    return this.beginGranted(orgId, userId, body, req, admission)
  }

  private async beginGranted(orgId: string, userId: string, body: LumaNativeBeginDto | undefined, req: RequestWithHeaders | undefined, admission: ReturnType<typeof lumaApiAdmission>) {
    let reply: Awaited<ReturnType<LumaUsageStore['nativeBegin']>>
    try {
      // L1-D1: com conversa, devolve também o contexto guardado (ou null).
      reply = body?.ingress === 'queued'
        ? await this.store.nativeBegin(orgId, userId, new Date(), conversationOf(req, body.conversationId), true)
        : body?.conversationId !== undefined
          ? await this.store.nativeBegin(orgId, userId, new Date(), conversationOf(req, body.conversationId))
          : await this.store.nativeBegin(orgId, userId)
    } catch (error) {
      admission?.cancel()
      throw error
    }
    if (!admission) return reply
    if (reply.granted) admission.confirm(`${userId}:${reply.questionId}`)
    else admission.cancel()
    // Sinal de pressão para a etapa B do BFF (só com a admissão ligada).
    return { ...reply, pressure: admission.pressure() }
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
    const include = Array.isArray(body.include) ? body.include : []
    if (!include.length) return this.store.nativeReads(orgId, userId, body.questionId, count)
    return this.readsWithControl(orgId, userId, user?.role, body.questionId, count, include)
  }

  private async readsWithControl(orgId: string, userId: string, role: string | undefined, questionId: string, count: number, include: Array<'entitlements' | 'timeZone'>) {
    const reply = await this.store.nativeReads(orgId, userId, questionId, count)
    if (!reply.granted) return reply
    // P2.5-A: leituras de controle na mesma requisição, já reservadas em `count` e com a mesma sessão
    // validada (sem cache). Falha numa delas volta como ausente e o BFF falha fechado como antes.
    const [entitlements, timeZone] = await Promise.all([
      include.includes('entitlements') && this.entitlements
        ? this.entitlements.forTenant(orgId, role).then(
            value => ({ enforcement: value.enforcement, modules: value.modules.map(m => ({ id: m.id, allowed: m.allowed })) }),
            () => null)
        : Promise.resolve(undefined),
      include.includes('timeZone') && this.prisma
        ? this.prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } }).then(o => o?.timezone ?? null, () => null)
        : Promise.resolve(undefined),
    ])
    return {
      ...reply,
      ...(entitlements !== undefined ? { entitlements } : {}),
      ...(timeZone !== undefined ? { timeZone } : {}),
    }
  }

  /** L1-C — encerra a pergunta e libera a concorrência. Pergunta de outro usuário: nada muda. */
  @Post('native/finish')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  nativeFinish(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaNativeFinishDto, @Req() req?: RequestWithHeaders) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    if (typeof body?.questionId !== 'string') throw new BadRequestException('Pergunta inválida')
    // P2.6: a vaga volta sempre, antes do livro (finish nunca passa por limite). Chave presa ao usuário.
    lumaApiAdmission()?.release(`${userId}:${body.questionId}`)
    if (typeof body.context === 'string') {
      return this.store.nativeFinish(orgId, userId, body.questionId, new Date(), { conversation: conversationOf(req, body.conversationId), context: body.context })
    }
    return this.store.nativeFinish(orgId, userId, body.questionId)
  }

  /** L1-D1 — "Limpar conversa": apaga o contexto e barra respostas atrasadas dessa conversa. */
  @Post('native/context/clear')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  clearConversation(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaContextClearDto, @Req() req?: RequestWithHeaders) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    const conversation = conversationOf(req, body?.conversationId)
    if (!conversation) throw new BadRequestException('Conversa inválida')
    return this.store.clearConversation(orgId, userId, conversation)
  }

  /** L1-D1 — saída do app: apaga as conversas da sessão. */
  @Post('native/context/clear-session')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 30, ttl: MINUTE_MS } })
  clearSession(@Org() orgId: string | null, @User() user: SessionUser, @Req() req?: RequestWithHeaders) {
    const userId = sessionUserId(user)
    const session = sessionOf(req)
    if (!orgId || !userId || !session) throw new ForbiddenException('Sessão sem organização')
    return this.store.clearSession(orgId, userId, session)
  }
}

import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, NotFoundException, Optional, Post, UseGuards } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { AuditService } from '../audit/audit.service'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import { MINUTE_MS } from '../common/throttling/throttling'
import { LumaInternalCallGuard } from './luma-internal-call.guard'
import { LumaUsageStore, labRegressionCase } from './luma-usage.store'
import { isLumaTester } from './luma-test-mode'
import { LumaLabCaseDto, LumaLabFeedbackDto, LumaLabListDto, LumaLabRecordDto, LumaQuotaResetDto } from './luma-usage.dto'

type SessionUser = { userId?: string; sub?: string; id?: string; personId?: string } | undefined
const sessionUserId = (user: SessionUser) => user?.userId ?? user?.sub ?? user?.id

/**
 * Luma — cota de teste e Laboratório (Plano Mestre §15.9). Mesmas guardas do livro de uso: sessão,
 * usuário ativo, papel e assinatura interna da C7.2d (só o BFF chama). Empresa e usuário vêm da
 * sessão. Tudo, exceto o saldo do dia, exige o modo de teste da homologação ligado (trava de produção
 * em `luma-test-mode.ts`).
 */
@Controller('luma/lab')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard, LumaInternalCallGuard)
export class LumaLabController {
  constructor(private readonly store: LumaUsageStore, @Optional() private readonly audit?: AuditService) {}

  private ids(orgId: string | null, user: SessionUser) {
    const userId = sessionUserId(user)
    if (!orgId || !userId) throw new ForbiddenException('Sessão sem organização')
    return { orgId, userId }
  }

  /** Consumo, saldo e renovação do dia do próprio usuário (qualquer ambiente). */
  @Post('quota/status')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  quotaStatus(@Org() orgId: string | null, @User() user: SessionUser) {
    const { orgId: org, userId } = this.ids(orgId, user)
    return this.store.nativeUsageStatus(org, userId)
  }

  /** Reset administrativo da cota de um testador da mesma empresa, auditado. Só no modo de teste. */
  @Post('quota/reset')
  @HttpCode(200)
  @Roles('ADMIN')
  @Throttle({ default: { limit: 10, ttl: MINUTE_MS } })
  async quotaReset(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaQuotaResetDto) {
    const { orgId: org, userId } = this.ids(orgId, user)
    const target = body?.userId?.toLowerCase() ?? userId
    const result = await this.store.resetTesterQuota(org, target)
    if (!result.reset) throw new ForbiddenException(result.reason === 'test_mode_off' ? 'Modo de teste desligado' : 'Usuário não é testador autorizado')
    await this.audit?.log({
      orgId: org,
      action: AUDIT_ACTIONS.LUMA_TEST_QUOTA_RESET,
      actorUserId: userId,
      actorPersonId: user?.personId ?? null,
      entityType: 'User',
      entityId: target,
      context: 'Reset da cota de teste da Luma (homologação)',
      metadata: { consumed: result.consumed, creditBefore: result.creditBefore, creditAfter: result.creditAfter, quota: result.quota, environment: this.store.testMode.environment },
    })
    return { ...result, status: await this.store.nativeUsageStatus(org, target) }
  }

  /** O BFF registra a pergunta de teste (só testador, só no modo de teste; senão é ignorado). */
  @Post('records')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  record(@Org() orgId: string | null, @User() user: SessionUser, @Body() body: LumaLabRecordDto) {
    const { orgId: org, userId } = this.ids(orgId, user)
    return this.store.labAppend(org, userId, body)
  }

  private assertLabReader(orgId: string, userId: string, role: string | undefined) {
    if (!this.store.testMode.enabled) throw new ForbiddenException('Modo de teste desligado')
    if (role !== 'ADMIN' && !isLumaTester(this.store.testMode, orgId, userId)) throw new ForbiddenException('Laboratório só para ADMIN ou testador')
    // Quem não é ADMIN só vê, avalia e exporta os PRÓPRIOS registros (P1 do Codex na #1408): as
    // respostas guardadas seguem o papel de quem perguntou (valores financeiros, por exemplo).
    return role === 'ADMIN' ? undefined : userId
  }

  @Post('records/list')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  async list(@Org() orgId: string | null, @User() user: SessionUser & { role?: string }, @Body() body: LumaLabListDto) {
    const { orgId: org, userId } = this.ids(orgId, user)
    const owner = this.assertLabReader(org, userId, user?.role)
    return { records: await this.store.labList(org, body?.limit ?? 100, new Date(), owner) }
  }

  @Post('records/feedback')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  async feedback(@Org() orgId: string | null, @User() user: SessionUser & { role?: string }, @Body() body: LumaLabFeedbackDto) {
    const { orgId: org, userId } = this.ids(orgId, user)
    const owner = this.assertLabReader(org, userId, user?.role)
    if (body.verdict !== 'correct' && !body.errorClass) throw new BadRequestException('Classifique o erro')
    const record = await this.store.labFeedback(org, userId, body.id, { verdict: body.verdict, errorClass: body.errorClass, note: body.note }, new Date(), owner !== undefined)
    if (!record) throw new NotFoundException('Registro não encontrado ou vencido')
    return record
  }

  @Post('metrics')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 30, ttl: MINUTE_MS } })
  async metrics(@Org() orgId: string | null, @User() user: SessionUser & { role?: string }) {
    const { orgId: org, userId } = this.ids(orgId, user)
    const owner = this.assertLabReader(org, userId, user?.role)
    return this.store.labMetrics(org, new Date(), owner)
  }

  /** Falha → caso permanente de regressão (JSON para o repositório; nada muda sozinho). */
  @Post('records/regression-case')
  @HttpCode(200)
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  async regressionCase(@Org() orgId: string | null, @User() user: SessionUser & { role?: string }, @Body() body: LumaLabCaseDto) {
    const { orgId: org, userId } = this.ids(orgId, user)
    const owner = this.assertLabReader(org, userId, user?.role)
    const record = (await this.store.labList(org, 500, new Date(), owner)).find((r) => r.id === body.id)
    if (!record) throw new NotFoundException('Registro não encontrado ou vencido')
    return labRegressionCase(record)
  }
}

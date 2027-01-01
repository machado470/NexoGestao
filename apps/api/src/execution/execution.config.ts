import { Injectable } from '@nestjs/common'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import type { ActorSession } from '../auth/actor-session'
import { assertActiveAdmin, lockOrganization } from '../auth/identity-gate'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { ExpiringMap } from '../common/expiring-map'
import type { ExecutionMode, ExecutionPolicyConfig } from './execution.types'

const DEFAULT_POLICY: ExecutionPolicyConfig = {
  allowAutomaticCharge: true,
  allowWhatsAppAuto: true,
  allowOverdueReminderAuto: true,
  allowFinanceTeamNotifications: true,
  allowGovernanceFollowup: true,
  allowChargeFollowupCreation: true,
  allowRiskReviewEscalation: true,
  maxRetries: 3,
  throttleWindowMs: 1000 * 60 * 30,
}

function normalizeMode(raw: string | undefined): ExecutionMode {
  if (raw === 'auto') {
    return 'automatic'
  }
  if (raw === 'manual' || raw === 'semi_automatic' || raw === 'automatic') {
    return raw
  }
  return 'automatic'
}

/** Modo de quem não tem configuração própria. A mesma regra vale para o executor e para o que a tela mostra. */
export function resolveDefaultExecutionMode(): ExecutionMode {
  if (process.env.NODE_ENV === 'development') return 'manual'
  return normalizeMode(process.env.EXECUTION_MODE_DEFAULT)
}

function readPositiveIntEnv(name: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const raw = Number(process.env[name])
  if (!Number.isFinite(raw)) return fallback
  const normalized = Math.trunc(raw)
  if (bounds?.min !== undefined && normalized < bounds.min) return fallback
  if (bounds?.max !== undefined && normalized > bounds.max) return fallback
  return normalized
}

/**
 * CFG-01 — ponto único de ordem entre mudar a configuração e reservar uma ação. Quem reserva pega a trava compartilhada
 * (reservas não esperam umas pelas outras); quem muda pega a exclusiva. A que confirmar primeiro vale: reserva já
 * confirmada termina; mudança já confirmada impede a reserva. Vale também para empresa sem configuração gravada.
 * É de transação e nunca fica presa durante chamada externa.
 * Ordem obrigatória: esta trava vem antes da trava da empresa e da do limite comercial. Ao contrário há deadlock, porque
 * a reserva grava registros que apontam para a empresa.
 */
export async function lockExecutionConfig(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, orgId: string, mode: 'read' | 'write') {
  const key = `execution.config:${orgId}`
  await tx.$queryRaw(mode === 'write'
    ? Prisma.sql`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`
    : Prisma.sql`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`)
}

/** Por quanto tempo uma réplica pode usar a configuração lida antes de conferir de novo. */
export const EXECUTION_CONFIG_CACHE_MS = 30_000

@Injectable()
export class ExecutionConfigService {
  // Validade curta: uma mudança feita em outra réplica (ex.: sair do automático) precisa valer aqui também.
  private readonly modeCache = new ExpiringMap<ExecutionMode>()
  private readonly policyCache = new ExpiringMap<Partial<ExecutionPolicyConfig>>()

  constructor(private readonly prisma: PrismaService) {}

  getDefaultMode(): ExecutionMode {
    return resolveDefaultExecutionMode()
  }

  getMaxExecutionsPerCycle(): number {
    return readPositiveIntEnv('EXECUTION_MAX_PER_CYCLE', 5, { min: 1, max: 200 })
  }

  /** Teto de candidatos avaliados por ciclo, executados ou não: cada um custa várias consultas. */
  getMaxCandidatesPerCycle(): number {
    return readPositiveIntEnv('EXECUTION_MAX_CANDIDATES_PER_CYCLE', 1_000, { min: 1, max: 100_000 })
  }

  getCycleDelayMs(): number {
    return readPositiveIntEnv('EXECUTION_CYCLE_DELAY_MS', 1_500, { min: 250, max: 60_000 })
  }

  getBlockedRecentCooldownMs(): number {
    return readPositiveIntEnv('EXECUTION_BLOCKED_RECENT_COOLDOWN_MS', 60_000, {
      min: 5_000,
      max: 60 * 60_000,
    })
  }

  private sanitizePolicy(value: unknown): Partial<ExecutionPolicyConfig> {
    if (!value || typeof value !== 'object') return {}
    const input = value as Record<string, unknown>
    const output: Partial<ExecutionPolicyConfig> = {}

    if (typeof input.allowAutomaticCharge === 'boolean') {
      output.allowAutomaticCharge = input.allowAutomaticCharge
    }
    if (typeof input.allowWhatsAppAuto === 'boolean') {
      output.allowWhatsAppAuto = input.allowWhatsAppAuto
    }
    if (typeof input.allowOverdueReminderAuto === 'boolean') {
      output.allowOverdueReminderAuto = input.allowOverdueReminderAuto
    }
    if (typeof input.allowFinanceTeamNotifications === 'boolean') {
      output.allowFinanceTeamNotifications = input.allowFinanceTeamNotifications
    }
    if (typeof input.allowGovernanceFollowup === 'boolean') {
      output.allowGovernanceFollowup = input.allowGovernanceFollowup
    }
    if (typeof input.allowChargeFollowupCreation === 'boolean') {
      output.allowChargeFollowupCreation = input.allowChargeFollowupCreation
    }
    if (typeof input.allowRiskReviewEscalation === 'boolean') {
      output.allowRiskReviewEscalation = input.allowRiskReviewEscalation
    }
    if (Number.isFinite(input.maxRetries)) {
      output.maxRetries = Math.max(0, Number(input.maxRetries))
    }
    if (Number.isFinite(input.throttleWindowMs)) {
      output.throttleWindowMs = Math.max(5_000, Number(input.throttleWindowMs))
    }
    return output
  }

  async getExecutionMode(context: { orgId: string }): Promise<ExecutionMode> {
    const cached = this.modeCache.get(context.orgId)
    if (cached) return cached

    const config = await (this.prisma as any).organizationExecutionConfig.findUnique({
      where: { orgId: context.orgId },
      select: { mode: true, policy: true },
    })

    const mode = config?.mode ?? this.getDefaultMode()
    this.modeCache.set(context.orgId, mode, EXECUTION_CONFIG_CACHE_MS)
    if (config?.policy) {
      this.policyCache.set(context.orgId, this.sanitizePolicy(config.policy), EXECUTION_CONFIG_CACHE_MS)
    }
    return mode
  }

  async getPolicyConfig(context: { orgId: string }): Promise<ExecutionPolicyConfig> {
    const cached = this.policyCache.get(context.orgId)
    if (cached) {
      return { ...DEFAULT_POLICY, ...cached }
    }

    const config = await (this.prisma as any).organizationExecutionConfig.findUnique({
      where: { orgId: context.orgId },
      select: { policy: true },
    })

    const persisted = this.sanitizePolicy(config?.policy)
    this.policyCache.set(context.orgId, persisted, EXECUTION_CONFIG_CACHE_MS)

    return {
      ...DEFAULT_POLICY,
      ...persisted,
    }
  }

  /**
   * CFG-01 — valor gravado agora, sem cache. Usado na transação que reserva a ação: uma automação desligada em outra
   * réplica não é executada por esta, mesmo com o cache local ainda dizendo "ligada".
   */
  async readPersisted(db: Pick<Prisma.TransactionClient, 'organizationExecutionConfig'>, orgId: string) {
    const config = await db.organizationExecutionConfig.findUnique({ where: { orgId }, select: { mode: true, policy: true } })
    const override = this.sanitizePolicy(config?.policy)
    return {
      mode: (config?.mode ?? this.getDefaultMode()) as ExecutionMode,
      policy: { ...DEFAULT_POLICY, ...override } as ExecutionPolicyConfig,
      override,
    }
  }

  /** Alinha o cache desta réplica ao que acabou de ser lido ou gravado. */
  remember(orgId: string, persisted: { mode: ExecutionMode; override: Partial<ExecutionPolicyConfig> }) {
    this.modeCache.set(orgId, persisted.mode, EXECUTION_CONFIG_CACHE_MS)
    this.policyCache.set(orgId, persisted.override, EXECUTION_CONFIG_CACHE_MS)
  }

  /**
   * CFG-01 — uma transação com trava da empresa: combina as chaves enviadas com as já gravadas (mudar uma nunca religa
   * outra), registra a Auditoria com autor e grava o histórico. Duas mudanças simultâneas valem as duas.
   */
  async updateConfigForOrg(input: {
    orgId: string
    actor: ActorSession
    mode?: ExecutionMode
    resetToDefault?: boolean
    policy?: Partial<ExecutionPolicyConfig>
  }) {
    const { orgId } = input
    const result = await this.prisma.$transaction(async (tx) => {
      await lockExecutionConfig(tx, orgId, 'write')
      await lockOrganization(tx, orgId)
      await assertActiveAdmin(tx, orgId, input.actor)
      const before = await this.readPersisted(tx, orgId)
      const mode = input.mode ? normalizeMode(input.mode) : input.resetToDefault ? this.getDefaultMode() : before.mode
      const override = { ...before.override, ...this.sanitizePolicy(input.policy) }
      const after = { mode, override, policy: { ...DEFAULT_POLICY, ...override } as ExecutionPolicyConfig }
      await tx.organizationExecutionConfig.upsert({
        where: { orgId },
        update: { mode, policy: override as Prisma.InputJsonObject },
        create: { orgId, mode, policy: override as Prisma.InputJsonObject },
      })
      const snapshot = { before: { mode: before.mode, policy: before.policy }, after: { mode, policy: after.policy, persistedPolicyOverride: override } }
      await tx.auditEvent.create({
        data: {
          orgId, action: AUDIT_ACTIONS.EXECUTION_CONFIG_UPDATED, actorUserId: input.actor.userId, actorPersonId: input.actor.personId,
          entityType: 'ORGANIZATION', entityId: orgId, context: 'Configuração das automações atualizada',
          metadata: snapshot as unknown as Prisma.InputJsonObject,
        },
      })
      await this.recordConfigHistory({
        orgId, actorUserId: input.actor.userId, source: 'execution.mode.update',
        context: input.resetToDefault ? 'reset_to_default' : 'manual_update', ...snapshot,
      }, tx)
      return after
    })
    // Só depois do commit: uma gravação desfeita não pode ficar no cache.
    this.remember(orgId, result)
    return { mode: result.mode, policy: result.policy }
  }

  async recordConfigHistory(input: {
    orgId: string
    actorUserId?: string | null
    actorEmail?: string | null
    source?: string | null
    context?: string | null
    before: Record<string, unknown>
    after: Record<string, unknown>
  }, db: Pick<Prisma.TransactionClient, 'timelineEvent'> = this.prisma) {
    await db.timelineEvent.create({
      data: {
        orgId: input.orgId,
        action: 'EXECUTION_CONFIG_CHANGED',
        description: 'Configuração de execution atualizada',
        metadata: {
          orgId: input.orgId,
          actorUserId: input.actorUserId ?? null,
          actorEmail: input.actorEmail ?? null,
          source: input.source ?? 'execution_api',
          context: input.context ?? null,
          changedAt: new Date().toISOString(),
          before: input.before,
          after: input.after,
        } as Prisma.InputJsonObject,
      },
    })
  }

  async listConfigHistory(orgId: string, limit = 20) {
    const rows = await this.prisma.timelineEvent.findMany({
      where: {
        orgId,
        action: 'EXECUTION_CONFIG_CHANGED',
      },
      orderBy: { createdAt: 'desc' },
      take: Math.max(1, Math.min(100, Number(limit) || 20)),
      select: {
        id: true,
        createdAt: true,
        metadata: true,
      },
    })

    return rows.map((row) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>
      return {
        id: row.id,
        orgId,
        actorUserId: typeof metadata.actorUserId === 'string' ? metadata.actorUserId : null,
        actorEmail: typeof metadata.actorEmail === 'string' ? metadata.actorEmail : null,
        source: typeof metadata.source === 'string' ? metadata.source : null,
        context: typeof metadata.context === 'string' ? metadata.context : null,
        changedAt:
          typeof metadata.changedAt === 'string' && metadata.changedAt
            ? metadata.changedAt
            : row.createdAt.toISOString(),
        before: typeof metadata.before === 'object' && metadata.before ? metadata.before : {},
        after: typeof metadata.after === 'object' && metadata.after ? metadata.after : {},
      }
    })
  }
}

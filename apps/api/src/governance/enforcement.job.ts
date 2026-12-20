import { Injectable, Inject, Optional } from '@nestjs/common'
import { CommercialAsyncGate, admitOrProceed } from '../common/commercial/commercial-async-gate'
import { PrismaService } from '../prisma/prisma.service'
import { EnforcementEngineService } from './enforcement-engine.service'
import { GovernanceRunService } from './governance-run.service'

/**
 * Trava do motor de governança: uma execução por vez em todas as instâncias da API.
 *
 * Até o Lote M a trava era de sessão (`pg_try_advisory_lock`) e era pega e solta em duas consultas avulsas
 * do pool do Prisma. Se a liberação caísse em outra conexão, `pg_advisory_unlock` não soltava nada (devolve
 * `false`) e a trava ficava presa na conexão original, ociosa no pool; as execuções seguintes eram puladas
 * ("lock já está em uso") até a conexão ser fechada.
 *
 * Agora a trava é de transação (`pg_try_advisory_xact_lock`), pega dentro de uma transação interativa que
 * fica aberta durante toda a execução: a trava pertence a uma única sessão do PostgreSQL e é solta pelo
 * próprio banco no fim da transação (commit, rollback, erro, tempo esgotado ou queda da conexão). A chave
 * é a mesma da versão anterior (o espaço de chaves é compartilhado entre trava de sessão e de transação),
 * então uma instância antiga e uma nova continuam mutuamente exclusivas durante a troca de versão. Também
 * funciona atrás de um pgbouncer em modo transação, onde a trava de sessão não é confiável.
 */
export const ENFORCEMENT_LOCK_KEY = 910077

/** Limite da transação que segura a trava (padrão 15 min, três ciclos do agendador). */
export const ENFORCEMENT_LOCK_MAX_MS_DEFAULT = 15 * 60_000
/** Espera máxima por uma conexão livre para abrir a transação da trava. */
const ENFORCEMENT_LOCK_MAX_WAIT_MS = 10_000

export type EnforcementRunOutcome = 'executed' | 'skipped_locked'

/** Lote N: linha estruturada por execução, para provar nos logs que o motor rodou e soltou a trava. */
export const ENFORCEMENT_RUN_LOG_EVENT = 'governance.enforcement.run'

type EnforcementRunStats = { organizations: number; processed: number; skippedDebounce: number; skippedCommercial: number }

function envInt(name: string, fallback: number): number {
  const raw = (process.env[name] ?? '').trim()
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms))
}

@Injectable()
export class EnforcementJob {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,

    @Inject(EnforcementEngineService)
    private readonly engine: EnforcementEngineService,

    @Inject(GovernanceRunService)
    private readonly runService: GovernanceRunService,

    // Lote K (I-2): porta comercial do motor. Opcional só para jobs criados com `new` em testes.
    @Optional() @Inject(CommercialAsyncGate)
    private readonly commercialGate?: CommercialAsyncGate,
  ) {}

  async run(): Promise<EnforcementRunOutcome> {
    const startedAt = Date.now()
    const stats: EnforcementRunStats = { organizations: 0, processed: 0, skippedDebounce: 0, skippedCommercial: 0 }
    let outcome: EnforcementRunOutcome | 'failed' = 'failed'
    try {
      outcome = await this.withRunLock(() => this.runLocked(stats))
      if (outcome === 'skipped_locked') {
        console.log('[EnforcementJob] Execução ignorada: lock já está em uso.')
      }
      return outcome
    } finally {
      console.log(JSON.stringify({ event: ENFORCEMENT_RUN_LOG_EVENT, outcome, ...stats, durationMs: Date.now() - startedAt }))
    }
  }

  /**
   * Executa `work` com a trava, que fica na conexão da transação durante toda a execução. O trabalho usa as
   * demais conexões do pool (nada é gravado na transação da trava). Erro em `work` desfaz a transação, o
   * que solta a trava, e é repassado como antes.
   */
  private async withRunLock(work: () => Promise<void>): Promise<EnforcementRunOutcome> {
    const timeout = envInt('ENFORCEMENT_LOCK_MAX_MS', ENFORCEMENT_LOCK_MAX_MS_DEFAULT) || ENFORCEMENT_LOCK_MAX_MS_DEFAULT
    let finished = false
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(${ENFORCEMENT_LOCK_KEY}::bigint) AS locked`
          if (!rows?.[0]?.locked) return 'skipped_locked' as const
          await work()
          finished = true
          return 'executed' as const
        },
        { maxWait: ENFORCEMENT_LOCK_MAX_WAIT_MS, timeout },
      )
    } catch (error) {
      // O trabalho terminou, mas a transação expirou antes (execução mais longa que o limite): o banco já
      // soltou a trava; o resultado da execução vale e só fica o aviso para ajustar o limite.
      if (finished) {
        console.warn(`[EnforcementJob] Execução concluída depois do limite da trava (${timeout}ms); trava já liberada pelo banco.`)
        return 'executed'
      }
      throw error
    }
  }

  private async runLocked(stats: EnforcementRunStats): Promise<void> {
    const lockHoldMs = envInt('ENFORCEMENT_LOCK_HOLD_MS', 0)
    if (lockHoldMs > 0) {
      console.log(`[EnforcementJob] lock hold ${lockHoldMs}ms (teste)`)
      await sleep(lockHoldMs)
    }

    const debounceSeconds = envInt('ENFORCEMENT_DEBOUNCE_SECONDS', 60)
    const debounceFrom = new Date(Date.now() - debounceSeconds * 1000)

    const orgs = await this.prisma.organization.findMany({
      select: { id: true },
    })
    stats.organizations = orgs.length

    for (const org of orgs) {
      const recent = await this.prisma.governanceRun.findFirst({
        where: {
          orgId: org.id,
          startedAt: { gte: debounceFrom },
        },
        orderBy: { startedAt: 'desc' },
        select: { id: true, startedAt: true },
      })

      if (recent) {
        console.log(
          `[EnforcementJob] Org ${org.id}: ignorado (debounce ${debounceSeconds}s). lastStartedAt=${recent.startedAt.toISOString()}`,
        )
        stats.skippedDebounce += 1
        continue
      }

      // Lote K (I-2): ponto `governanca.enforcement_run`. Sem Governança avançada (`enforce`), a
      // organização é pulada sem abrir execução nem mudar estados; volta no próximo ciclo se o módulo
      // voltar. `off`: segue sem consulta. A organização seguinte nunca é afetada.
      const admission = await admitOrProceed(this.commercialGate, 'governanca.enforcement_run', org.id)
      if (!admission.proceed) {
        console.log(`[EnforcementJob] Org ${org.id}: ignorado (módulo governanca_avancada não contratado).`)
        stats.skippedCommercial += 1
        continue
      }

      // marca início (só pra bucket/duration serem coerentes)
      await this.runService.startRun(org.id)

      // executa engine e pega resumo
      const engineResult = await this.engine.runForOrg(org.id)

      // calcula score institucional (média do operationalRiskScore)
      const agg = await this.prisma.person.aggregate({
        where: { orgId: org.id, active: true },
        _avg: { operationalRiskScore: true },
      })

      const institutionalRiskScore = Math.min(
        100,
        Math.max(0, Math.round(agg._avg.operationalRiskScore ?? 0)),
      )

      const openCorrectivesCount = await this.prisma.correctiveAction.count({
        where: {
          status: 'OPEN',
          person: { orgId: org.id },
        },
      })

      await this.runService.finishWithAggregates({
        orgId: org.id,
        evaluated: engineResult.evaluated,
        warnings: engineResult.warnings,
        correctives: engineResult.correctivesCreated,
        institutionalRiskScore,
        restrictedCount: engineResult.restrictedCount,
        suspendedCount: engineResult.suspendedCount,
        openCorrectivesCount,
      })
      stats.processed += 1
    }
  }
}

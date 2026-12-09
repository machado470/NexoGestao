import { Injectable, Inject, Optional } from '@nestjs/common'
import { CommercialAsyncGate, admitOrProceed } from '../common/commercial/commercial-async-gate'
import { PrismaService } from '../prisma/prisma.service'
import { EnforcementEngineService } from './enforcement-engine.service'
import { GovernanceRunService } from './governance-run.service'

const ENFORCEMENT_LOCK_KEY = 910077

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

  async run() {
    const locked = await this.tryAcquireLock()
    if (!locked) {
      console.log('[EnforcementJob] Execução ignorada: lock já está em uso.')
      return
    }

    try {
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
          continue
        }

        // Lote K (I-2): ponto `governanca.enforcement_run`. Sem Governança avançada (`enforce`), a
        // organização é pulada sem abrir execução nem mudar estados; volta no próximo ciclo se o módulo
        // voltar. `off`: segue sem consulta. A organização seguinte nunca é afetada.
        const admission = await admitOrProceed(this.commercialGate, 'governanca.enforcement_run', org.id)
        if (!admission.proceed) {
          console.log(`[EnforcementJob] Org ${org.id}: ignorado (módulo governanca_avancada não contratado).`)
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
      }
    } finally {
      await this.releaseLock()
    }
  }

  private async tryAcquireLock(): Promise<boolean> {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ locked: boolean }>>(
      `select pg_try_advisory_lock(${ENFORCEMENT_LOCK_KEY}) as locked`,
    )
    return !!rows?.[0]?.locked
  }

  private async releaseLock(): Promise<void> {
    await this.prisma.$queryRawUnsafe(
      `select pg_advisory_unlock(${ENFORCEMENT_LOCK_KEY})`,
    )
  }
}

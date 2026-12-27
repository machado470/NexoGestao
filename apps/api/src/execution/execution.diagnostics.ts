import { createHash } from 'crypto'
import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { ExpiringMap } from '../common/expiring-map'
import { PrismaService } from '../prisma/prisma.service'
import { ExecutionEventsService } from './execution.events'
import type { ExecutionActionCandidate, ExecutionEventPayload } from './execution.types'

/** Intervalo mínimo entre dois eventos iguais de bloqueio na Timeline. */
export const BLOCKED_EVENT_WINDOW_MS = 60 * 60_000
/** De quanto em quanto tempo as repetições somadas na memória vão para o banco. */
export const REPETITION_FLUSH_MS = 5 * 60_000
const COUNTED_EVENT_SLACK_MS = 30_000

type RetryPolicy = { maxRetries: number; throttleWindowMs: number }

/**
 * Intervalo entre eventos que contam para o limite de tentativas. Com `maxRetries` + 1 intervalos
 * por janela e folga para o atraso do ciclo, a contagem nunca cai abaixo do limite por falta de
 * registro. Janela curta demais resulta em zero: grava sempre.
 */
export function countedEventSpacingMs(policy: RetryPolicy) {
  return Math.max(0, Math.floor(policy.throttleWindowMs / (policy.maxRetries + 1)) - COUNTED_EVENT_SLACK_MS)
}

export type RepetitionState = { nextRecordAt: number; suppressed: number; recorded: number }

/**
 * Decide se esta ocorrência entra na Timeline. Pura: recebe o estado guardado e devolve o próximo.
 *
 * Bloqueio comum: o primeiro na hora, depois um por janela. `throttled` e `failed` (`counted`) seguem outro ritmo,
 * porque `countRecentFailures` conta essas linhas para manter o limite de tentativas: sempre precisa haver pelo
 * menos `maxRetries` dentro de `throttleWindowMs`.
 */
export function nextRepetition(
  state: RepetitionState | null,
  now: number,
  count: number,
  counted: boolean,
  policy: RetryPolicy,
): RepetitionState & { record: boolean; repeated: number } {
  if (state && now < state.nextRecordAt) {
    return { ...state, suppressed: state.suppressed + count, record: false, repeated: 0 }
  }
  // Parou e voltou: conta do começo, para gravar de novo a sequência inicial.
  const continues = state !== null && now - state.nextRecordAt < COUNTED_EVENT_SLACK_MS
  const recorded = (continues ? state.recorded : 0) + 1
  const spacing = !counted ? BLOCKED_EVENT_WINDOW_MS : recorded < policy.maxRetries ? 0 : countedEventSpacingMs(policy)
  return {
    nextRecordAt: now + spacing,
    suppressed: 0,
    recorded,
    record: true,
    // A ocorrência que vira evento não é repetição; as demais que vieram junto são.
    repeated: (state?.suppressed ?? 0) + count - 1,
  }
}

export type DiagnosticInput = {
  candidate: ExecutionActionCandidate
  executionKey: string
  mode: string
  /** Motivo com o detalhe que distingue um problema do outro. */
  reason: string
  status: 'blocked' | 'requires_confirmation' | 'throttled' | 'failed'
  policy: RetryPolicy
  payload: ExecutionEventPayload
}

/**
 * Repetições do executor. A mesma ação parada é reavaliada a cada ciclo (10 s); em produção isso gerou 43 mil
 * linhas por dia na Timeline. O estado fica no PostgreSQL, então vale entre réplicas e depois de reiniciar, e o
 * evento é gravado na MESMA transação que avança a janela: ou os dois existem, ou nenhum. Não usa o Redis, para
 * que uma queda dele não volte a encher a Timeline.
 *
 * A memória só evita ir ao banco a cada ciclo: soma repetições por até `REPETITION_FLUSH_MS`. Uma queda perde no
 * máximo essa soma parcial, nunca um evento nem o limite de tentativas.
 */
@Injectable()
export class ExecutionDiagnosticsService {
  private readonly local = new ExpiringMap<{ until: number; pending: number }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: ExecutionEventsService,
  ) {}

  /** Devolve `true` quando a ocorrência virou evento na Timeline. */
  async record(input: DiagnosticInput): Promise<boolean> {
    const { candidate, status } = input
    const counted = status === 'throttled' || status === 'failed'
    // O limite de tentativas é contado por executionKey: cada uma precisa das próprias linhas.
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([
        candidate.decisionId, candidate.actionId, candidate.entityType, candidate.entityId,
        input.reason, status, input.mode, counted ? input.executionKey : null,
      ]))
      .digest('hex')
    const key = `${candidate.orgId}:${fingerprint}`
    const seen = this.local.get(key)
    if (seen && Date.now() < seen.until) {
      seen.pending += 1
      return false
    }

    const count = (seen?.pending ?? 0) + 1
    const outcome = await this.prisma.$transaction((tx) => this.advance(tx, input, fingerprint, count, counted))
    // Só depois do COMMIT: sem gravação, a memória não muda e o próximo ciclo tenta de novo.
    this.local.set(key, { until: Date.now() + Math.min(outcome.waitMs, REPETITION_FLUSH_MS), pending: 0 }, outcome.waitMs + REPETITION_FLUSH_MS)
    if (outcome.event) {
      await this.events.dispatchRecordedEventWebhook(candidate.orgId, outcome.payload, outcome.event.id)
    }
    return outcome.event !== null
  }

  private async advance(
    tx: Prisma.TransactionClient,
    { candidate, reason, status, mode, policy, payload }: DiagnosticInput,
    fingerprint: string,
    count: number,
    counted: boolean,
  ) {
    const where = Prisma.sql`"orgId" = ${candidate.orgId} AND "fingerprint" = ${fingerprint}`
    // Cria a linha se faltar e a trava: outra réplica com a mesma ação espera aqui e lê o estado já atualizado.
    const created = await tx.$executeRaw`
      INSERT INTO "ExecutionDiagnostic" ("orgId", "fingerprint", "actionId", "decisionId", "entityType", "entityId",
        "reasonCode", "status", "mode", "firstAt", "lastAt", "lastRecordedAt", "nextRecordAt")
      SELECT ${candidate.orgId}, ${fingerprint}, ${candidate.actionId}, ${candidate.decisionId}, ${candidate.entityType},
        ${candidate.entityId}, ${reason}, ${status}, ${mode}, t, t, t, t
      FROM (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS t) c
      ON CONFLICT DO NOTHING`
    const [row] = await tx.$queryRaw<Array<{ nextRecordAt: Date; suppressed: number; recorded: number; occurrences: number; firstAt: Date }>>(
      Prisma.sql`SELECT "nextRecordAt", "suppressed", "recorded", "occurrences", "firstAt" FROM "ExecutionDiagnostic" WHERE ${where} FOR UPDATE`,
    )
    // O relógio é o do banco, igual para todas as réplicas, lido depois da trava.
    const [{ now }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS now`
    const state = created ? null : { nextRecordAt: row.nextRecordAt.getTime(), suppressed: row.suppressed, recorded: row.recorded }
    const next = nextRepetition(state, now.getTime(), count, counted, policy)
    // Por milissegundos, para não depender do fuso da sessão do banco.
    const at = (ms: number) => Prisma.sql`(to_timestamp(${ms}::double precision / 1000) AT TIME ZONE 'UTC')::timestamp(3)`

    await tx.$executeRaw(Prisma.sql`
      UPDATE "ExecutionDiagnostic" SET
        "lastAt" = ${at(now.getTime())}, "occurrences" = "occurrences" + ${count}::int, "suppressed" = ${next.suppressed}::int,
        "recorded" = ${next.recorded}::int, "nextRecordAt" = ${at(next.nextRecordAt)}
        ${next.record ? Prisma.sql`, "lastRecordedAt" = ${at(now.getTime())}` : Prisma.empty}
      WHERE ${where}`)

    const waitMs = Math.max(0, next.nextRecordAt - now.getTime())
    if (!next.record) return { event: null, payload, waitMs }
    const full: ExecutionEventPayload = next.repeated > 0
      ? {
          ...payload,
          metadata: {
            ...payload.metadata,
            repeatedSinceLastEvent: next.repeated,
            occurrences: row.occurrences + count,
            firstOccurrenceAt: row.firstAt.toISOString(),
          },
        }
      : payload
    return { event: await this.events.recordEventInTransaction(candidate.orgId, full, tx), payload: full, waitMs }
  }
}

import { Inject, Injectable, Optional } from '@nestjs/common'
import type { CommercialAccessDecision } from './commercial-access-decision'
import { CommercialAsyncAction, COMMERCIAL_ASYNC_CHECKPOINTS, commercialAsyncDecision, commercialAsyncNeedsEntitlements } from './commercial-async-actions'
import { COMMERCIAL_ENFORCEMENT_STAGE, CommercialEnforcementStage, ResolvedEntitlements } from './commercial-entitlements'
import { CommercialEntitlementsService } from './commercial-entitlements.service'
import { COMMERCIAL_ENFORCEMENT_STAGE_TOKEN } from './commercial-module.interceptor'
import { CommercialShadowRecorder } from './commercial-shadow-recorder'

/** Resultado de um ponto assíncrono: `proceed = false` só com estágio `enforce` e módulo ausente. */
export type CommercialAsyncAdmission = { proceed: boolean; decision: CommercialAccessDecision }

/** Decisão constante do estágio `off`: devolvida sem nenhuma leitura. */
const OFF = (action: CommercialAsyncAction): CommercialAsyncAdmission => {
  const checkpoint = COMMERCIAL_ASYNC_CHECKPOINTS[action]
  return {
    proceed: true,
    decision: { outcome: 'allow', allowed: true, reason: 'stage_off', area: checkpoint.area, mode: 'off', required: [...checkpoint.requires], missing: [] },
  }
}

/**
 * Lote K (etapa I-2) — pontos de verificação comercial dos fluxos assíncronos (agendadores, filas e
 * WhatsApp), com a mesma decisão da guarda HTTP (`commercialAsyncDecision` → `decideRequiredModules`).
 *
 * - Estágio `off` (o atual): devolve "segue" **sem consultar direitos e sem registrar**.
 * - `shadow`: consulta, registra a recusa projetada e segue.
 * - `enforce`: só `MODULAR_ENFORCED` sem o módulo recebe `proceed = false`; o chamador decide como não
 *   agir (pular a organização, não enfileirar, recusar o envio).
 * - Falha segura: erro ao resolver direitos nunca bloqueia (é contado como na guarda HTTP).
 *
 * O estágio vem só da constante versionada; o token existe para os testes.
 */
@Injectable()
export class CommercialAsyncGate {
  constructor(
    private readonly entitlements: CommercialEntitlementsService,
    private readonly recorder: CommercialShadowRecorder,
    @Optional() @Inject(COMMERCIAL_ENFORCEMENT_STAGE_TOKEN) private readonly stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
  ) {}

  async admit(action: CommercialAsyncAction, orgId: string): Promise<CommercialAsyncAdmission> {
    if (!commercialAsyncNeedsEntitlements(this.stage)) return OFF(action)
    const path = `async:${action}`
    let resolved: ResolvedEntitlements
    try {
      resolved = await this.entitlements.resolve(orgId)
    } catch (error) {
      this.recorder.recordResolutionFailure({ orgId, method: 'ASYNC', path, error })
      const off = OFF(action)
      return { proceed: true, decision: { ...off.decision, reason: 'resolution_unavailable', mode: this.stage } }
    }
    const decision = commercialAsyncDecision(action, () => resolved, this.stage)
    this.recorder.record({ orgId, role: 'SYSTEM', method: 'ASYNC', path, decision })
    return { proceed: decision.allowed, decision }
  }
}

/**
 * Para pontos que não podem receber dependência pelo construtor em todos os usos (serviços criados com
 * `new` em testes): sem a porta, o fluxo segue como antes da I-2.
 */
export async function admitOrProceed(gate: CommercialAsyncGate | undefined | null, action: CommercialAsyncAction, orgId: string): Promise<CommercialAsyncAdmission> {
  return gate ? gate.admit(action, orgId) : OFF(action)
}

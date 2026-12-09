import { ForbiddenException } from '@nestjs/common'
import type { CommercialModuleId } from './commercial-catalog'
import {
  COMMERCIAL_ENFORCEMENT_STAGE,
  CommercialArea,
  CommercialEnforcementMode,
  CommercialEnforcementStage,
  ResolvedEntitlements,
  commercialEnforcementMode,
  commercialExtraRequirements,
  commercialGuardApplies,
} from './commercial-entitlements'

/**
 * MOD-03b — decisão de acesso comercial por rota. **Preparada, não integrada.**
 *
 * Função pura que a futura guarda (`CommercialModuleInterceptor`) consulta. Ela não concede nada:
 * só pode recusar o que o RBAC já autorizou. Por construção:
 *
 * - rota sem sessão, do Core ou não classificada → `allow` (regra única `commercialGuardApplies`);
 * - `COMMERCIAL_ENFORCEMENT_STAGE = 'off'` → `allow` sem consultar direitos (custo zero);
 * - política legada (`LEGACY_FULL_ACCESS`) ou desconhecida → `allow` (proteção do legado);
 * - política `MODULAR_ENFORCED` com estágio `shadow` → `would_deny` registrado, requisição segue;
 * - política `MODULAR_ENFORCED` com estágio `enforce` → `deny` (403 `COMMERCIAL_MODULE_NOT_INCLUDED`).
 *
 * A comparação usa a **projeção** (`projected`) — composição do plano + overrides `module:<id>` +
 * dependências obrigatórias —, porque o direito efetivo continua `legacy_full_access` para todos.
 * Módulo ausente da resolução nunca gera recusa (falha segura para o cliente).
 */
export type CommercialAccessOutcome = 'allow' | 'would_deny' | 'deny'

export type CommercialAccessReason =
  | 'unauthenticated'
  | 'unclassified'
  | 'core'
  | CommercialEnforcementMode['reason']
  | 'resolution_unavailable'
  | 'granted'
  | 'module_not_included'

export type CommercialAccessDecision = {
  outcome: CommercialAccessOutcome
  /** `false` apenas quando `outcome === 'deny'`. Modo sombra nunca bloqueia. */
  allowed: boolean
  reason: CommercialAccessReason
  area: CommercialArea | null
  mode: CommercialEnforcementMode['mode'] | 'not_applicable'
  /** Módulos exigidos pela rota (área + exigências extras), em ordem estável. */
  required: CommercialModuleId[]
  /** Módulos exigidos que a projeção não concede. Vazio quando permitido. */
  missing: CommercialModuleId[]
}

export type CommercialAccessRoute = {
  /** `GET`, `POST`… */
  method: string
  /** Caminho do modelo da rota sem o prefixo global (`/finance/charges/:chargeId/remind`). */
  path: string
  authenticated: boolean
}

export function commercialAccessDecision(
  route: CommercialAccessRoute,
  resolve: () => Pick<ResolvedEntitlements, 'policy' | 'modules'> | null,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): CommercialAccessDecision {
  const guard = commercialGuardApplies(route)
  if (!guard.applies) {
    return { outcome: 'allow', allowed: true, reason: guard.reason as 'unauthenticated' | 'unclassified' | 'core', area: guard.area, mode: 'not_applicable', required: [], missing: [] }
  }
  const area = guard.area as CommercialModuleId
  const required = [...new Set<CommercialModuleId>([area, ...commercialExtraRequirements(`${route.method.toUpperCase()} ${route.path}`)])]
  return decideRequiredModules(area, required, resolve, stage)
}

/**
 * Núcleo comum da decisão (rota HTTP ou ação assíncrona, Lote I): estágio, política e projeção.
 * Uma única implementação para a guarda HTTP e para os pontos de verificação sem rota.
 */
export function decideRequiredModules(
  area: CommercialArea | null,
  required: CommercialModuleId[],
  resolve: () => Pick<ResolvedEntitlements, 'policy' | 'modules'> | null,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): CommercialAccessDecision {
  if (stage === 'off') {
    return { outcome: 'allow', allowed: true, reason: 'stage_off', area, mode: 'off', required, missing: [] }
  }
  const entitlements = resolve()
  const mode = commercialEnforcementMode(entitlements?.policy.key, stage)
  if (!entitlements || mode.mode === 'off') {
    const reason = entitlements ? mode.reason : 'resolution_unavailable'
    return { outcome: 'allow', allowed: true, reason, area, mode: 'off', required, missing: [] }
  }
  const byId = new Map(entitlements.modules.map((module) => [module.id, module]))
  const missing = required.filter((id) => {
    const module = byId.get(id)
    return module !== undefined && !module.projected.granted
  })
  if (!missing.length) return { outcome: 'allow', allowed: true, reason: 'granted', area, mode: mode.mode, required, missing }
  if (mode.mode === 'shadow') {
    return { outcome: 'would_deny', allowed: true, reason: 'module_not_included', area, mode: 'shadow', required, missing }
  }
  return { outcome: 'deny', allowed: false, reason: 'module_not_included', area, mode: 'enforce', required, missing }
}

/** Código estável da recusa comercial (contrato da API, lido pelo BFF e pelo web). */
export const COMMERCIAL_MODULE_DENIAL_CODE = 'COMMERCIAL_MODULE_NOT_INCLUDED'
/** Para onde o cliente é levado para contratar o módulo. */
export const COMMERCIAL_UPGRADE_PATH = '/billing'

export type CommercialModuleDenialDetails = {
  module: CommercialModuleId
  missing: CommercialModuleId[]
  upgradePath: typeof COMMERCIAL_UPGRADE_PATH
}

export const COMMERCIAL_MODULE_DENIAL_MESSAGE = 'Este recurso não está incluído no plano contratado.'

/**
 * Recusa comercial: 403 com `code = COMMERCIAL_MODULE_NOT_INCLUDED` e `details` (módulo, módulos
 * ausentes e caminho de contratação). Distinta da recusa de papel (403 sem esse código): o web mostra
 * contratação, não "sem permissão". Ninguém a lança enquanto o estágio for `off`.
 */
export class CommercialModuleNotIncludedException extends ForbiddenException {
  constructor(readonly details: CommercialModuleDenialDetails) {
    super({ code: COMMERCIAL_MODULE_DENIAL_CODE, message: COMMERCIAL_MODULE_DENIAL_MESSAGE, details })
  }
}

export function commercialDenialFromDecision(decision: CommercialAccessDecision): CommercialModuleNotIncludedException | null {
  if (decision.outcome !== 'deny' || !decision.missing.length) return null
  return new CommercialModuleNotIncludedException({ module: decision.missing[0], missing: [...decision.missing], upgradePath: COMMERCIAL_UPGRADE_PATH })
}

/** `details` publicáveis da recusa: só ids de módulo conhecidos pelo formato e o caminho fixo. */
export function sanitizeCommercialDenialDetails(value: unknown): CommercialModuleDenialDetails | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = (item: unknown): item is CommercialModuleId => typeof item === 'string' && /^[a-z][a-z0-9_]{1,63}$/.test(item)
  if (!id(raw.module) || !Array.isArray(raw.missing) || !raw.missing.every(id)) return null
  return { module: raw.module, missing: [...raw.missing], upgradePath: COMMERCIAL_UPGRADE_PATH }
}

/**
 * A decisão precisa dos direitos da organização? Só rota autenticada de módulo com estágio diferente
 * de `off`. Permite à guarda não consultar o banco em nenhum outro caso.
 */
export function commercialAccessNeedsEntitlements(
  route: CommercialAccessRoute,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): boolean {
  return stage !== 'off' && commercialGuardApplies(route).applies
}

/**
 * Lote I — o que `forTenant`/`billing.entitlements` deve expor ao web quando o MOD-03b for integrado.
 * Coerência API ⇔ BFF ⇔ web: o web só esconde ou pede contratação com `active = true`, e isso só
 * acontece em `enforce` para política modular. Sombra **não muda nada na tela** (`active = false`).
 * Com o estágio `off`, é idêntico ao que a API devolvia antes (`{ active: false, mode: 'inactive' }`).
 * **Usado pelo `forTenant` desde o Lote L (I-3).**
 */
export function tenantEnforcementView(
  policyKey: string | null | undefined,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): { active: boolean; mode: 'inactive' | 'shadow' | 'enforce' } {
  const mode = commercialEnforcementMode(policyKey, stage)
  if (mode.mode === 'enforce') return { active: true, mode: 'enforce' }
  if (mode.mode === 'shadow') return { active: false, mode: 'shadow' }
  return { active: false, mode: 'inactive' }
}

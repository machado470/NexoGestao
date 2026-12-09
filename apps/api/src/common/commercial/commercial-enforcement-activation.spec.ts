/**
 * Lote G — estratégia de ativação gradual do MOD-03b, proteção do legado e rollback.
 * Tudo inativo: o estágio global é `off` e nenhuma guarda usa estas funções.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCommercialCatalog } from './commercial-catalog'
import {
  COMMERCIAL_ENFORCEMENT_STAGE,
  COMMERCIAL_ENTITLEMENT_POLICIES,
  COMMERCIAL_ENTITLEMENTS_ENFORCED,
  LEGACY_FULL_ACCESS,
  MODULAR_ENFORCED,
  commercialEnforcementMode,
  resolveEntitlements,
  type CommercialEnforcementStage,
} from './commercial-entitlements'

const MIGRATION = join(__dirname, '..', '..', '..', '..', '..', 'prisma', 'migrations', '20261223090000_commercial_policy_change_function', 'migration.sql')

describe('Lote G: ativação gradual (nada ativo)', () => {
  it('estágio global desligado e coerente com o interruptor do MOD-03a', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    expect(COMMERCIAL_ENTITLEMENTS_ENFORCED).toBe(false)
  })

  it('estágio off: ninguém é restringido, qualquer que seja a política', () => {
    for (const key of [LEGACY_FULL_ACCESS, MODULAR_ENFORCED, 'QUALQUER', null]) {
      expect(commercialEnforcementMode(key)).toEqual({ mode: 'off', reason: 'stage_off' })
    }
  })

  it('cliente legado protegido em todos os estágios', () => {
    for (const stage of ['off', 'shadow', 'enforce'] as CommercialEnforcementStage[]) {
      expect(commercialEnforcementMode(LEGACY_FULL_ACCESS, stage).mode).toBe('off')
    }
    expect(commercialEnforcementMode(LEGACY_FULL_ACCESS, 'enforce')).toEqual({ mode: 'off', reason: 'legacy_protected' })
  })

  it('política desconhecida ou ausente nunca restringe (falha segura para o cliente)', () => {
    for (const key of ['QA_LOTE_F_RESTRICTED', '', null, undefined, 'constructor', '__proto__']) {
      expect(commercialEnforcementMode(key as string, 'enforce')).toEqual({ mode: 'off', reason: 'unknown_policy' })
    }
  })

  it('cobrança modular: shadow só registra; enforce aplica', () => {
    expect(commercialEnforcementMode(MODULAR_ENFORCED, 'shadow')).toEqual({ mode: 'shadow', reason: 'stage_shadow' })
    expect(commercialEnforcementMode(MODULAR_ENFORCED, 'enforce')).toEqual({ mode: 'enforce', reason: 'stage_enforce' })
  })

  it('rollback de uma organização: voltar a LEGACY_FULL_ACCESS desliga a restrição mesmo em enforce', () => {
    expect(commercialEnforcementMode(MODULAR_ENFORCED, 'enforce').mode).toBe('enforce')
    expect(commercialEnforcementMode(LEGACY_FULL_ACCESS, 'enforce').mode).toBe('off')
  })

  it('só o legado é não aplicável; as chaves do registro são exatamente as aceitas pelo banco', () => {
    expect(Object.entries(COMMERCIAL_ENTITLEMENT_POLICIES).map(([key, value]) => [key, value.enforceable])).toEqual([
      [LEGACY_FULL_ACCESS, false],
      [MODULAR_ENFORCED, true],
    ])
    const sql = readFileSync(MIGRATION, 'utf8')
    const array = /ARRAY\[([^\]]+)\]::TEXT\[\]/.exec(sql)
    expect(array).not.toBeNull()
    const keys = array![1].split(',').map((item) => item.trim().replace(/^'|'$/g, ''))
    expect(keys).toEqual(Object.keys(COMMERCIAL_ENTITLEMENT_POLICIES))
  })

  it('o efetivo continua integral mesmo com a política modular (MOD-03b não existe ainda)', () => {
    const catalog = getCommercialCatalog()
    const resolved = resolveEntitlements({
      catalog, planCode: 'FREE', planDisplayName: 'Free', subscription: null as never, capabilities: {}, limits: {}, overrides: [],
      policy: { key: MODULAR_ENFORCED, migrationKey: 'MOD-03b/teste', source: 'snapshot' },
    })
    expect(resolved.policy.supported).toBe(true)
    expect(resolved.enforcement.active).toBe(false)
    expect(resolved.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.effective.granted)).toBe(true)
  })
})

describe('Lote G: segurança das mudanças de plano', () => {
  const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : walk(full)
      return /\.(ts|js|mjs|sql)$/.test(name) && !/\.spec\.ts$/.test(name) ? [full] : []
    })

  it('nenhum código de produção apaga assinaturas (a exclusão levaria o histórico da política em cascata)', () => {
    const root = join(__dirname, '..', '..', '..', '..', '..')
    const files = [...walk(join(root, 'apps', 'api', 'src')), ...walk(join(root, 'scripts'))]
    const offenders = files.filter((file) => {
      const source = readFileSync(file, 'utf8')
      return /\bsubscription\s*\.\s*(delete|deleteMany)\s*\(/.test(source) || /DELETE\s+FROM\s+"Subscription"/i.test(source)
    })
    expect(offenders.map((file) => file.slice(root.length + 1))).toEqual([])
  })

  it('a troca de política exige trava da assinatura e só aceita motivos de política', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    expect(sql).toMatch(/FROM "Subscription" s WHERE s\."orgId" = p_org_id\s+FOR UPDATE;/)
    expect(sql).toContain("p_reason NOT IN ('POLICY_CHANGED', 'POLICY_ROLLBACK')")
    // Só funções: nenhuma tabela, coluna, gatilho ou linha muda.
    const outside = sql.replace(/\$\$[\s\S]*?\$\$/g, '').replace(/--.*$/gm, '')
    const statements = outside.split(';').map((item) => item.trim()).filter(Boolean)
    expect(statements.length).toBe(2)
    expect(statements.every((item) => item.startsWith('CREATE OR REPLACE FUNCTION'))).toBe(true)
  })
})

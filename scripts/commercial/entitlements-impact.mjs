#!/usr/bin/env node
/**
 * Nexo Modular (MOD-03a) — relatório SOMENTE LEITURA do impacto da composição proposta (D5)
 * nos direitos atuais das organizações. Insumo das decisões D4 (migração) e D5 (composição).
 *
 * Reaproveita o serviço compilado da API (`CommercialEntitlementsService`), o mesmo de
 * `GET /admin/commercial/entitlements/impact/summary`, sem segunda implementação.
 *
 * Garantia de leitura: tudo roda numa transação `READ ONLY` do PostgreSQL; qualquer escrita
 * seria recusada pelo próprio banco. Nada é aplicado a clientes (`enforcement.active = false`).
 *
 * Uso (dentro do container da API, onde `apps/api/dist` existe):
 *   node scripts/commercial/entitlements-impact.mjs            # resumo por plano e módulo
 *   node scripts/commercial/entitlements-impact.mjs --tenants  # + lista por organização (id, plano, perdas; sem nomes)
 *   node scripts/commercial/entitlements-impact.mjs --usage    # + R6: registros dos últimos 90 dias por módulo
 *                                                              #   e módulos em uso que a composição tiraria
 *   node scripts/commercial/entitlements-impact.mjs --features # + R6: acesso às funcionalidades críticas
 *                                                              #   (`featureAccess`, separado de `projectedLosses`)
 *   node scripts/commercial/entitlements-impact.mjs --demo     # + Lote D: empresas que geraram a demonstração
 *                                                              #   oficial e cobranças de OS em aberto (só ids e contagens)
 *   node scripts/commercial/entitlements-impact.mjs --validate # + Lote I: confere a própria saída (somente leitura,
 *                                                              #   totais, ids, sem dados pessoais, cobertura) em `validation`
 *   node scripts/commercial/entitlements-impact.mjs --aggregates # + Lote N: só agregados na saída (tira `tenants` e os ids
 *                                                              #   de `demo.items` DEPOIS da validação, que vê o relatório inteiro)
 * As flags se combinam. Sem `--usage`, `--features` e `--demo`, a saída é a mesma de antes.
 *
 * Requer DATABASE_URL. Saída: JSON. Código 2 se faltar configuração ou a API não estiver compilada.
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dist = path.join(root, 'apps', 'api', 'dist', 'common')
if (!process.env.DATABASE_URL) {
  console.error('[impacto] DATABASE_URL ausente.')
  process.exit(2)
}
if (!existsSync(path.join(dist, 'commercial', 'commercial-entitlements.service.js'))) {
  console.error('[impacto] API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build` ou use o container da API.')
  process.exit(2)
}

const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { PrismaClient } = require('@prisma/client')
const { CommercialEntitlementsService } = require(path.join(dist, 'commercial', 'commercial-entitlements.service.js'))
const { CommercialPolicyService } = require(path.join(dist, 'commercial', 'commercial-policy.service.js'))
const { CommercialCatalogService } = require(path.join(dist, 'commercial', 'commercial-catalog.service.js'))
const { TenantOperationsService } = require(path.join(dist, 'tenant-ops', 'tenant-ops.service.js'))
// Lote M: estágio comercial do próprio build em execução (pré-requisito da I-4: medir com `off`).
const { COMMERCIAL_ENFORCEMENT_STAGE } = require(path.join(dist, 'commercial', 'commercial-entitlements.js'))
const withDemo = process.argv.includes('--demo')
const demoModule = path.join(root, 'apps', 'api', 'dist', 'demo', 'demo-inventory.js')
if (withDemo && !existsSync(demoModule)) {
  console.error('[impacto] --demo requer a API compilada com o Lote D (apps/api/dist/demo/demo-inventory.js).')
  process.exit(2)
}
const { demoInventory } = withDemo ? require(demoModule) : {}

const withValidation = process.argv.includes('--validate')
const validationModule = path.join(dist, 'commercial', 'commercial-impact-report-validation.js')
if (withValidation && !existsSync(validationModule)) {
  console.error('[impacto] --validate requer a API compilada com o Lote I (commercial-impact-report-validation.js).')
  process.exit(2)
}
const { validateImpactReport } = withValidation ? require(validationModule) : {}

const withTenants = process.argv.includes('--tenants')
// Lote N: relatório para circular (chat, Plano Mestre) sem nenhum id de organização.
const aggregatesOnly = process.argv.includes('--aggregates')
const options = { usage: process.argv.includes('--usage'), features: process.argv.includes('--features') }
const prisma = new PrismaClient()

try {
  const report = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const catalog = new CommercialCatalogService(tx)
      const service = new CommercialEntitlementsService(tx, new CommercialPolicyService(tx, new TenantOperationsService()), catalog)
      const current = await catalog.getCurrent()
      const summary = await service.projectionImpactSummary(undefined, options)
      let tenants
      if (withTenants) {
        tenants = []
        let cursor
        do {
          const page = await service.projectionImpact({ limit: 500, cursor, ...options })
          // Sem nomes: só identificador, plano, política, perdas e, com as flags, as seções R6.
          tenants.push(...page.tenants.map(({ name: _name, ...tenant }) => tenant))
          cursor = page.page.nextCursor ?? undefined
        } while (cursor)
      }
      // Lote D: lido na mesma transação READ ONLY; só ids e contagens.
      const demo = withDemo ? await demoInventory(tx) : undefined
      return {
        generatedAt: new Date().toISOString(),
        readOnly: true,
        commercialStage: COMMERCIAL_ENFORCEMENT_STAGE,
        catalog: { version: current.catalog.version, status: current.status, source: current.source },
        ...summary,
        ...(tenants ? { tenants } : {}),
        ...(demo ? { demo } : {}),
      }
    },
    { timeout: 300_000, maxWait: 30_000 },
  )
  // Lote I: validação depois da transação (pura, sobre o JSON); não lê o banco.
  const validated = withValidation ? { ...report, validation: validateImpactReport(report) } : report
  const output = aggregatesOnly ? onlyAggregates(validated) : validated
  console.log(JSON.stringify(output, null, 2))
  if (withValidation && !output.validation.valid) process.exitCode = 3
} catch (error) {
  console.error(`[impacto] Falha: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}

/** Lote N: remove as listas com ids (organizações e itens da demonstração); mantém totais e validação. */
function onlyAggregates(report) {
  const { tenants: _tenants, demo, ...rest } = report
  const output = { ...rest, aggregatesOnly: true }
  if (demo) {
    const { items: _items, ...demoTotals } = demo
    output.demo = demoTotals
  }
  return output
}

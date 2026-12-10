#!/usr/bin/env node
/**
 * Nexo Modular (Lote N) — relatório de aceite do modo sombra a partir dos LOGS exportados da API.
 *
 * Por que dos logs: o instantâneo do registrador fica em memória, por réplica, e some num reinício; a porta
 * do Prometheus não é pública na Railway. O registrador publica `commercial.shadow.summary` (por instância,
 * com `seq`, `stage`, `build`) e um evento por recusa projetada, recusa real e falha de resolução.
 * `aggregateShadowSummaries` (apps/api/src/common/commercial/commercial-shadow-aggregate.ts) junta tudo sem
 * contar réplica ou linha duplicada duas vezes e sem esconder eventos depois do último resumo.
 *
 * Uso (na máquina do proprietário ou no container, com `apps/api/dist` compilado):
 *   node scripts/commercial/shadow-acceptance-report.mjs logs.txt [--stage shadow] [--build abc1234] [--min-days 7] [--criteria stage1|pilot]
 *   railway logs ... | node scripts/commercial/shadow-acceptance-report.mjs -
 *   node scripts/commercial/shadow-acceptance-report.mjs janela.jsonl --criteria i4 --baseline baseline.json [--build abc1234]
 *
 * Lote O: `--criteria i4` aplica os critérios objetivos da I-4 (`commercial-i4-readiness.ts`): etapa 1,
 * duração, dias com tráfego, decisões protegidas, cobertura por módulo, alcance da guarda e latência/erros
 * contra a linha de base gravada em `off` (`traffic-baseline.mjs`). A janela é lida do mesmo arquivo
 * (eventos da sombra e `http_request`), recortada do primeiro ao último resumo usado.
 *
 * Entrada: uma linha por registro (JSON puro, objeto da Railway com `message`, ou linha do Nest).
 * Não lê banco nem rede. Saída: JSON. Código 0 se os critérios escolhidos (padrão `stage1`) passam,
 * 3 se não passam, 2 se faltar argumento ou a API não estiver compilada.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dist = path.join(root, 'apps', 'api', 'dist', 'common', 'commercial')
const moduleFile = path.join(dist, 'commercial-shadow-aggregate.js')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const source = args.find((arg, index) => !arg.startsWith('--') && (index === 0 || !args[index - 1].startsWith('--')))

if (!source) {
  console.error('[aceite] informe o arquivo de logs (ou "-" para a entrada padrão).')
  process.exit(2)
}
if (!existsSync(moduleFile)) {
  console.error('[aceite] API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build`.')
  process.exit(2)
}
const stage = option('--stage', 'shadow')
const criteria = option('--criteria', 'stage1')
if (!['shadow', 'enforce'].includes(stage) || !['stage1', 'pilot', 'i4'].includes(criteria)) {
  console.error('[aceite] --stage shadow|enforce e --criteria stage1|pilot|i4.')
  process.exit(2)
}
const baselineFile = option('--baseline', undefined)
if (criteria === 'i4' && (!baselineFile || !existsSync(baselineFile))) {
  console.error('[aceite] --criteria i4 exige --baseline <arquivo> (linha de base gravada em off com traffic-baseline.mjs).')
  process.exit(2)
}

const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { aggregateShadowSummaries, parseShadowLogLines } = require(moduleFile)
const text = readFileSync(source === '-' ? 0 : source, 'utf8')
const report = aggregateShadowSummaries(parseShadowLogLines(text), {
  stage,
  build: option('--build', undefined),
  minDays: Number(option('--min-days', '7')),
})
if (criteria === 'i4') {
  const { buildTrafficBaseline, parseHttpRequestLines } = require(path.join(dist, 'commercial-traffic-baseline.js'))
  const { evaluateI4Readiness } = require(path.join(dist, 'commercial-i4-readiness.js'))
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))
  const range = { from: report.firstStartedAt ? Date.parse(report.firstStartedAt) : undefined, to: report.lastAt ? Date.parse(report.lastAt) + 1 : undefined }
  const candidate = report.firstStartedAt ? buildTrafficBaseline(parseHttpRequestLines(text), range) : null
  const i4 = evaluateI4Readiness({ shadow: report, candidate, baseline: baseline?.kind === 'nexo.traffic-baseline' ? baseline : null })
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), criteria, ...report, traffic: candidate, i4 }, null, 2))
  process.exitCode = i4.accepted ? 0 : 3
} else {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), criteria, ...report }, null, 2))
  process.exitCode = report[criteria].accepted ? 0 : 3
}

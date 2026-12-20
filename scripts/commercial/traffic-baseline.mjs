#!/usr/bin/env node
/**
 * Nexo Modular (Lote O) — linha de base de latência e tráfego da API a partir dos logs `http_request`
 * (exportação segura de `export-logs-sanitize.mjs`, ou a saída bruta de `railway logs --json`).
 *
 * Uso:
 *   node scripts/commercial/traffic-baseline.mjs logs.jsonl [--from 2026-12-03T00:00:00Z] [--to 2026-12-10T00:00:00Z] > baseline.json
 *
 * Saída: JSON só com contagens e percentis (geral, saúde, por área comercial, rotas de módulo). Sem
 * organização, usuário, IP ou rota com ids. Não lê banco nem rede. Código 0 = ok; 2 = argumento ou build ausente.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const moduleFile = path.join(root, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-traffic-baseline.js')
const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const source = args.find((arg, index) => !arg.startsWith('--') && (index === 0 || !args[index - 1].startsWith('--')))
if (!source) {
  console.error('[linha de base] informe o arquivo de logs (ou "-" para a entrada padrão).')
  process.exit(2)
}
if (!existsSync(moduleFile)) {
  console.error('[linha de base] API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build`.')
  process.exit(2)
}
const time = (value) => (value === undefined ? undefined : Date.parse(value))
const from = time(option('--from'))
const to = time(option('--to'))
if (Number.isNaN(from) || Number.isNaN(to)) {
  console.error('[linha de base] --from/--to em ISO 8601.')
  process.exit(2)
}
const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { buildTrafficBaseline, parseHttpRequestLines } = require(moduleFile)
const baseline = buildTrafficBaseline(parseHttpRequestLines(readFileSync(source === '-' ? 0 : source, 'utf8')), { from, to })
console.log(JSON.stringify({ generatedAt: new Date().toISOString(), kind: 'nexo.traffic-baseline', ...baseline }, null, 2))

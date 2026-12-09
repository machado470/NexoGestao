#!/usr/bin/env node
/**
 * Nexo Modular (Lote I) — valida um relatório O1 já gerado (`entitlements-impact.mjs`), lido da
 * entrada padrão ou de um arquivo. Não acessa banco nem rede.
 *
 *   node scripts/commercial/validate-impact-report.mjs relatorio.json
 *   node scripts/commercial/validate-impact-report.mjs < relatorio.json
 *
 * Saída: JSON `{ valid, errors, warnings, coverage }`. Código 0 válido, 3 inválido, 2 uso incorreto.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const validationModule = path.join(root, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-impact-report-validation.js')
if (!existsSync(validationModule)) {
  console.error('[validação] API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build` ou use o container da API.')
  process.exit(2)
}
const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { validateImpactReport } = require(validationModule)

const file = process.argv[2]
let text
try {
  text = file ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8')
} catch (error) {
  console.error(`[validação] Não foi possível ler o relatório: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}
let report
try {
  report = JSON.parse(text)
} catch {
  console.error('[validação] O relatório não é JSON válido.')
  process.exit(2)
}
// Um relatório já validado traz `validation`; valida só os dados.
const { validation: _previous, ...data } = report
const result = validateImpactReport(data)
console.log(JSON.stringify(result, null, 2))
process.exitCode = result.valid ? 0 : 3

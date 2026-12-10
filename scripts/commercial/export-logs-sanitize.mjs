#!/usr/bin/env node
/**
 * Nexo Modular (Lote O) — exportação segura dos logs da API para o aceite da I-4.
 *
 * A Railway guarda os logs da homologação por 7 dias (plano Hobby/Trial), a mesma duração mínima da
 * observação: exporte **todo dia** durante a janela, com o mesmo sal. Esta etapa lê a saída de
 * `railway logs --json` e grava só o que os relatórios usam (`commercial-log-export.ts`): eventos do modo
 * sombra com a organização pseudonimizada e `http_request` sem organização, usuário, IP, agente nem ids.
 *
 * Uso (máquina do proprietário, com `apps/api/dist` compilado):
 *   railway logs --service api --environment homologacao --since 2026-12-11T00:00:00Z --until 2026-12-12T00:00:00Z --json \
 *     | node scripts/commercial/export-logs-sanitize.mjs - --salt-file ~/.nexo-i4-salt > i4-2026-12-11.jsonl
 *
 * O sal fica num arquivo local (`--salt-file`, mínimo 8 caracteres) ou em NEXO_EXPORT_SALT; nunca na saída.
 * A estatística vai para o stderr. Código 0 = ok; 2 = argumento, sal ou build ausente.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const moduleFile = path.join(root, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-log-export.js')
const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const source = args.find((arg, index) => !arg.startsWith('--') && (index === 0 || !args[index - 1].startsWith('--')))
if (!source) {
  console.error('[exportação] informe o arquivo de logs (ou "-" para a entrada padrão).')
  process.exit(2)
}
if (!existsSync(moduleFile)) {
  console.error('[exportação] API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build`.')
  process.exit(2)
}
const saltFile = option('--salt-file')
const salt = (saltFile ? readFileSync(saltFile, 'utf8') : process.env.NEXO_EXPORT_SALT ?? '').trim()
if (salt.length < 8) {
  console.error('[exportação] sal ausente ou curto: use --salt-file <arquivo> ou NEXO_EXPORT_SALT (mínimo 8 caracteres).')
  process.exit(2)
}
const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { sanitizeLogText } = require(moduleFile)
const result = sanitizeLogText(readFileSync(source === '-' ? 0 : source, 'utf8'), salt)
for (const line of result.lines) process.stdout.write(`${JSON.stringify(line)}\n`)
console.error(`[exportação] linhas lidas: ${result.read}; mantidas: ${result.kept}`)

#!/usr/bin/env node
/**
 * Nexo Modular (Lote P) — exportação diária dos logs da homologação para a janela da I-4.
 *
 * Roda **na máquina do proprietário**, agendada pelo cron (Linux, macOS, WSL) ou pelo Agendador de Tarefas
 * (Windows). Usa só a infraestrutura existente: a CLI da Railway já autenticada (somente leitura) e a
 * exportação segura do Lote O (`commercial-log-export.ts`, compilada em `apps/api/dist`). Nada é criado na
 * Railway e nenhum segredo é lido ou gravado além do sal local.
 *
 * O que faz:
 * 1. chama `railway logs ... --since <dia>T00:00:00Z --until <dia+1>T00:00:00Z --json` (ou até agora, com
 *    `--until-now`, para a exportação parcial do D8);
 * 2. limpa a saída **em memória** (o arquivo bruto nunca vai para o disco): organização pseudonimizada com o
 *    sal, `http_request` sem organização, usuário, IP, agente e ids;
 * 3. grava `i4-AAAA-MM-DD.jsonl` (ou `i4-AAAA-MM-DD-parcial.jsonl`) na pasta de saída, sem sobrescrever um
 *    arquivo do mesmo dia que tenha mais linhas (um dia que saiu da retenção não apaga o que já foi salvo);
 * 4. registra uma linha de resumo em `i4-export.log` e lista os dias faltantes desde `--from`.
 *
 * Uso:
 *   node scripts/commercial/i4-daily-export.mjs [--date AAAA-MM-DD] [--until-now] [--from AAAA-MM-DD]
 *     [--out-dir ~/nexo-i4] [--salt-file ~/.nexo-i4-salt]
 * Sem `--date`, exporta o dia UTC anterior. Códigos: 0 ok; 2 argumento, sal ou build ausente;
 * 4 a CLI não trouxe nenhuma linha (repita antes que o dia saia da retenção de 7 dias);
 * 5 linhas lidas mas nenhuma mantida (formato da CLI mudou: envie só as chaves de uma linha).
 * 6 exportação ok, mas há dias faltantes desde `--from` (exporte-os enquanto estiverem na retenção).
 * Variável `NEXO_RAILWAY_BIN` troca o executável da CLI (testes).
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const PROJECT = '598bd00d-391e-43db-9b63-87fdf4ba057d'
const ENVIRONMENT = 'homologacao'
const SERVICE = 'api'
const DAY_MS = 86_400_000

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const moduleFile = path.join(root, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-log-export.js')
const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const home = (value) => (value && value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value)
const fail = (code, message) => {
  console.error(`[i4-export] ${message}`)
  process.exit(code)
}
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)

const now = Date.now()
const date = option('--date') ?? dayOf(now - DAY_MS)
if (!isDay(date)) fail(2, `--date inválida: ${date} (use AAAA-MM-DD, dia UTC)`)
const untilNow = args.includes('--until-now')
const since = `${date}T00:00:00Z`
const until = untilNow ? new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z') : `${dayOf(Date.parse(since) + DAY_MS)}T00:00:00Z`
if (Date.parse(until) <= Date.parse(since)) fail(2, `intervalo vazio: ${since} até ${until}`)
if (!untilNow && Date.parse(until) > now) fail(2, `o dia ${date} ainda não terminou (UTC); use --until-now para a exportação parcial`)
const from = option('--from')
if (from && !isDay(from)) fail(2, `--from inválida: ${from}`)
const outDir = path.resolve(home(option('--out-dir') ?? '~/nexo-i4'))
const saltFile = home(option('--salt-file') ?? '~/.nexo-i4-salt')
if (!existsSync(moduleFile)) fail(2, 'API não compilada (apps/api/dist). Rode `pnpm --filter ./apps/api build`.')
if (!existsSync(saltFile)) fail(2, `sal ausente: ${saltFile} (crie uma vez, veja o §4.1 do Lote P)`)
const salt = readFileSync(saltFile, 'utf8').trim()
if (salt.length < 8) fail(2, 'sal curto (mínimo 8 caracteres)')

const railway = process.env.NEXO_RAILWAY_BIN || 'railway'
const cliArgs = ['logs', '-p', PROJECT, '-e', ENVIRONMENT, '-s', SERVICE, '--since', since, '--until', until, '--json']
const raw = await new Promise((resolve) => {
  const chunks = []
  let stderr = ''
  const child = spawn(railway, cliArgs, { shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (chunk) => chunks.push(chunk))
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  child.on('error', (error) => fail(2, `não foi possível executar a CLI da Railway (${error.message})`))
  child.on('close', (code) => {
    if (code !== 0) fail(4, `a CLI da Railway terminou com código ${code}: ${stderr.trim().split('\n').slice(-1)[0] ?? ''}`)
    resolve(Buffer.concat(chunks).toString('utf8'))
  })
})

const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { sanitizeLogText } = require(moduleFile)
const result = sanitizeLogText(raw, salt)
const stamp = `${new Date(now).toISOString()} dia=${date}${untilNow ? ' parcial' : ''} lidas=${result.read} mantidas=${result.kept}`
mkdirSync(outDir, { recursive: true })
appendFileSync(path.join(outDir, 'i4-export.log'), `${stamp}\n`)
if (result.read === 0) fail(4, `${stamp}: a CLI não trouxe logs; repita antes que o dia saia da retenção (7 dias)`)
if (result.kept === 0) fail(5, `${stamp}: linhas lidas mas nenhuma reconhecida; envie só as chaves de uma linha bruta (nunca a linha)`)

const target = path.join(outDir, `i4-${date}${untilNow ? '-parcial' : ''}.jsonl`)
const body = result.lines.map((line) => JSON.stringify(line)).join('\n') + '\n'
const previous = existsSync(target) ? readFileSync(target, 'utf8').split('\n').filter(Boolean).length : 0
if (previous > result.kept) {
  console.error(`[i4-export] ${path.basename(target)} já tem ${previous} linhas (> ${result.kept} agora); mantido o arquivo anterior.`)
} else {
  writeFileSync(`${target}.tmp`, body)
  renameSync(`${target}.tmp`, target)
}
const shadow = result.lines.filter((line) => String(line.event ?? '').startsWith('commercial.shadow')).length
console.error(`[i4-export] ${stamp} eventos_sombra=${shadow} arquivo=${target}`)

if (from) {
  const have = new Set(readdirSync(outDir).map((name) => /^i4-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1]).filter(Boolean))
  const missing = []
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms < Date.parse(`${dayOf(now)}T00:00:00Z`); ms += DAY_MS) {
    if (!have.has(dayOf(ms))) missing.push(dayOf(ms))
  }
  console.error(missing.length ? `[i4-export] dias faltantes desde ${from}: ${missing.join(', ')}` : `[i4-export] sem lacunas desde ${from}`)
  if (missing.length) process.exitCode = 6
}

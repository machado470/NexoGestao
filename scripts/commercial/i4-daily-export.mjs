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
 * 1. lista os deploys do serviço (`railway deployment list --json`) e escolhe **todos** os que podem ter
 *    atendido no intervalo, inclusive os já substituídos (`REMOVED`): sem o id, `railway logs` lê só o deploy
 *    bem-sucedido mais recente, e um redeploy no meio do dia apagaria da exportação a parte anterior
 *    (achado do Codex na #1350);
 * 2. para cada deploy, chama `railway logs <deploy> ... --since <início> --until <fim> --lines 5000 --json`
 *    (o dia inteiro, ou até agora com `--until-now`, para a exportação parcial do D8). A CLI faz uma só
 *    consulta, com 500 linhas por padrão, e devolve as **últimas** da janela; por isso uma resposta que
 *    chega ao limite é tratada como saturada e a janela é dividida ao meio até caber (achado do Codex na
 *    #1350). Se nem uma janela de 1 minuto couber, nada é gravado (código 7);
 * 3. junta as respostas sem linhas repetidas e limpa tudo **em memória** (o bruto nunca vai para o disco):
 *    organização pseudonimizada com o sal, `http_request` sem organização, usuário, IP, agente e ids;
 * 4. grava `i4-AAAA-MM-DD.jsonl` (ou `i4-AAAA-MM-DD-parcial.jsonl`) na pasta de saída, sem sobrescrever um
 *    arquivo do mesmo dia que tenha mais linhas (um dia que saiu da retenção não apaga o que já foi salvo);
 * 5. registra uma linha de resumo em `i4-export.log` e lista os dias faltantes desde `--from`.
 *
 * Uso:
 *   node scripts/commercial/i4-daily-export.mjs [--date AAAA-MM-DD] [--until-now] [--from AAAA-MM-DD]
 *     [--out-dir ~/nexo-i4] [--salt-file ~/.nexo-i4-salt]
 * Sem `--date`, exporta o dia UTC anterior. Códigos: 0 ok; 2 argumento, sal ou build ausente;
 * 4 a CLI falhou ou não trouxe nenhuma linha (repita antes que o dia saia da retenção de 7 dias);
 * 5 linhas lidas mas nenhuma mantida (formato da CLI mudou: envie só as chaves de uma linha).
 * 6 exportação ok, mas há dias faltantes desde `--from` (exporte-os enquanto estiverem na retenção).
 * 7 exportação incompleta, nada gravado: janela de 1 minuto ainda saturada ou lista de deploys cortada.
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
/** Linhas por consulta: o servidor aceita até 5000 (testado em 10/12/2026; 20000 é recusado). */
const LINES = 5000
/** Menor janela dividida; abaixo disso uma resposta saturada torna a exportação incompleta. */
const MIN_SLICE_MS = 60_000
const DEPLOYMENT_LIST_LIMIT = 100
/** Estados de deploy que podem ter atendido requisições (FAILED, SKIPPED e os de fila nunca atenderam). */
const SERVED = new Set(['SUCCESS', 'REMOVED', 'REMOVING', 'CRASHED', 'SLEEPING', 'DEPLOYING'])
const iso = (ms) => new Date(ms).toISOString()

const run = (cliArgs) =>
  new Promise((resolve) => {
    const chunks = []
    let stderr = ''
    const child = spawn(railway, cliArgs, { shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => fail(2, `não foi possível executar a CLI da Railway (${error.message})`))
    child.on('close', (code) => {
      if (code !== 0) fail(4, `a CLI da Railway (${cliArgs[0]}) terminou com código ${code}: ${stderr.trim().split('\n').slice(-1)[0] ?? ''}`)
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })

const startMs = Date.parse(since)
const endMs = Date.parse(until)
let deployments
try {
  deployments = JSON.parse(
    await run(['deployment', 'list', '-p', PROJECT, '-e', ENVIRONMENT, '-s', SERVICE, '--limit', String(DEPLOYMENT_LIST_LIMIT), '--json']),
  )
} catch {
  fail(4, 'a lista de deploys da CLI não é JSON; atualize a CLI da Railway')
}
if (!Array.isArray(deployments)) fail(4, 'a lista de deploys da CLI não é uma lista; atualize a CLI da Railway')
const served = deployments
  .map((item) => ({ id: String(item?.id ?? ''), status: String(item?.status ?? '').toUpperCase(), created: Date.parse(item?.createdAt ?? item?.created_at ?? '') }))
  .filter((item) => item.id && !Number.isNaN(item.created) && SERVED.has(item.status))
  .sort((a, b) => a.created - b.created)
if (deployments.length >= DEPLOYMENT_LIST_LIMIT && (served[0]?.created ?? Infinity) > startMs) {
  fail(7, `a lista de deploys veio cortada em ${DEPLOYMENT_LIST_LIMIT} e não alcança ${since}; nada gravado`)
}
// Um deploy atende do seu início até o sucessor assumir (algum tempo depois de criado): fica com os criados
// antes do fim do intervalo cujo sucessor foi criado depois de (início − 1 dia). Um deploy sem linhas na
// janela custa uma consulta vazia.
const chosen = served.filter((item, index) => item.created < endMs && (served[index + 1]?.created ?? Infinity) >= startMs - DAY_MS)

const seen = new Set()
const rawLines = []
let requests = 0
const fetchSlice = async (deployment, from, to) => {
  requests += 1
  const text = await run(['logs', deployment, '-p', PROJECT, '-e', ENVIRONMENT, '-s', SERVICE, '--since', iso(from), '--until', iso(to), '--lines', String(LINES), '--json'])
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length >= LINES) {
    if (to - from <= MIN_SLICE_MS) fail(7, `mais de ${LINES} linhas em ${iso(from)}..${iso(to)} no deploy ${deployment.slice(0, 8)}; exportação incompleta, nada gravado`)
    const middle = from + Math.floor((to - from) / 2)
    await fetchSlice(deployment, from, middle)
    await fetchSlice(deployment, middle, to)
    return
  }
  for (const line of lines) {
    if (seen.has(line)) continue
    seen.add(line)
    rawLines.push(line)
  }
}
for (const deployment of chosen) await fetchSlice(deployment.id, startMs, endMs)
const raw = rawLines.join('\n')

const require = createRequire(path.join(root, 'apps', 'api', 'package.json'))
const { sanitizeLogText } = require(moduleFile)
const result = sanitizeLogText(raw, salt)
const stamp = `${new Date(now).toISOString()} dia=${date}${untilNow ? ' parcial' : ''} lidas=${result.read} mantidas=${result.kept} deploys=${chosen.length} consultas=${requests}`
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

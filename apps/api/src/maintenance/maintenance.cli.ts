import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { applyRetention, previewRetention, setRetentionPolicy } from './retention'
import { archiveMonth, monthsBetween, pruneMonth, restoreMonth, verifyMonth } from './timeline-archive'

/** Ferramenta do operador (docs/operations/retencao-e-arquivo.md). Sem agendamento: cada comando é uma decisão. */
const USAGE = `Uso: node dist/maintenance/maintenance.cli.js <comando> --org <id> [opções]
  preview  --category <c> [--days N]                      conta o que venceria; não grava
  policy   --category <c> --days N --on|--off --operator  define a política da empresa
  apply    --category <c> --operator <nome>               descarta conforme a política ligada
  archive  --from AAAA-MM --to AAAA-MM --dir D --operator arquiva o histórico operacional; não apaga
  verify   --from AAAA-MM --to AAAA-MM --dir D            confere os arquivos
  restore  --from AAAA-MM --to AAAA-MM --dir D --operator [--since DATA] [--until DATA]
  prune    --from AAAA-MM --to AAAA-MM --dir D --operator descarta do banco o que está arquivado
  backup   --finished DATA --sha256 S --operator <nome>   registra uma cópia do banco já restaurada e conferida (sem --org)`

export async function runMaintenance(argv: string[], db: PrismaClient, print: (line: string) => void) {
  const { values: v, positionals: [command] } = parseArgs({ args: argv, allowPositionals: true, options: {
    org: { type: 'string' }, category: { type: 'string' }, days: { type: 'string' }, on: { type: 'boolean' }, off: { type: 'boolean' },
    operator: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, dir: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' },
    finished: { type: 'string' }, sha256: { type: 'string' },
  } })
  const need = (name: keyof typeof v) => { const value = v[name]; if (typeof value !== 'string' || !value.trim()) throw new Error(`Falta --${name}.\n${USAGE}`); return value }
  const date = (value: string) => { const at = new Date(value); if (Number.isNaN(at.getTime()) || at > new Date()) throw new Error(`Data inválida: ${value}`); return at }
  const show = (value: unknown) => print(JSON.stringify(value))

  if (command === 'backup') {
    const sha256 = need('sha256')
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 inválido.')
    const finishedAt = date(need('finished'))
    const run = await db.maintenanceRun.create({ data: { kind: 'BACKUP', category: 'database', status: 'COMPLETED', operator: need('operator'), detail: sha256, startedAt: finishedAt, finishedAt } })
    return show({ backup: run.id, finishedAt })
  }
  const orgId = need('org')
  if (!await db.organization.findUnique({ where: { id: orgId }, select: { id: true } })) throw new Error('Empresa não encontrada.')
  if (command === 'preview') return show(await previewRetention(db, { orgId, category: need('category'), days: v.days ? Number(v.days) : undefined }))
  if (command === 'policy') {
    if (Boolean(v.on) === Boolean(v.off)) throw new Error('Use --on ou --off.')
    return show(await setRetentionPolicy(db, { orgId, category: need('category'), days: Number(need('days')), enabled: Boolean(v.on), approvedBy: need('operator') }))
  }
  if (command === 'apply') return show(await applyRetention(db, { orgId, category: need('category'), operator: need('operator') }))
  if (!command || !['archive', 'verify', 'restore', 'prune'].includes(command)) throw new Error(USAGE)
  const dir = need('dir')
  const window = { fromAt: v.since ? date(v.since) : undefined, toAt: v.until ? date(v.until) : undefined }
  for (const month of monthsBetween(need('from'), need('to'))) {
    if (command === 'verify') { const { records } = await verifyMonth(db, { orgId, dir, month }); show({ month, records, ok: true }); continue }
    const input = { orgId, dir, month, operator: need('operator') }
    show(command === 'archive' ? await archiveMonth(db, input) : { month, ...(command === 'restore' ? await restoreMonth(db, { ...input, ...window }) : await pruneMonth(db, input)) })
  }
}

if (require.main === module) {
  const db = new PrismaClient()
  runMaintenance(process.argv.slice(2), db, (line) => console.log(line))
    .catch((error) => { console.error(error instanceof Error ? error.message : 'Falha'); process.exitCode = 1 })
    .finally(() => db.$disconnect())
}

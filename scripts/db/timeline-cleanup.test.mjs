import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const run = (...args) => spawnSync('bash', [new URL('./timeline-cleanup.sh', import.meta.url).pathname, ...args], {
  encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/none' },
})
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z/, 'Z')
const now = iso(Date.now())
const hourAgo = (hours) => iso(Date.now() - hours * 3_600_000).slice(0, 13) + ':00:00'
const ok = ['--execute', '--confirm-database', 'db', '--expected', '10', '--cutoff', '2026-12-20T10:00:00', '--manifest', new URL('./timeline-cleanup.sh', import.meta.url).pathname, '--backup-sha256', 'a'.repeat(64), '--backup-at', now, '--authorized-by', 'x']
const without = (flag) => { const copy = [...ok]; copy.splice(copy.indexOf(flag), 2); return copy }

test('o critério existe em um só arquivo, e todas as etapas o leem de lá', () => {
  assert.match(read('./timeline-cleanup-sessao.sql'), /\\set criterio `cat "\$CLEANUP_DIR\/timeline-cleanup-criterio\.sql"`/)
  for (const name of ['report', 'manifest', 'estado', 'execute']) {
    const sql = read(`./timeline-cleanup-${name}.sql`)
    assert.match(sql, /:'?criterio/, name)
    assert.doesNotMatch(sql, /PARTITION BY/, name)
  }
  assert.match(read('./timeline-restore-export.sql'), /:'criterio'/)
})
test('relatório, manifesto e conferência são somente leitura', () => {
  for (const name of ['report', 'manifest', 'verify']) {
    const sql = read(`./timeline-cleanup-${name}.sql`).replace(/--.*/g, '')
    assert.doesNotMatch(sql, /\b(DELETE|UPDATE|INSERT|TRUNCATE|DROP|VACUUM|COMMIT)\b/, name)
    if (name !== 'verify') assert.match(sql, /BEGIN TRANSACTION .* READ ONLY/)
  }
})
test('a volta só insere: nunca atualiza nem apaga linha da Timeline', () => {
  const sql = read('./timeline-restore-target.sql').replace(/--.*/g, '')
  assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/)
  assert.doesNotMatch(sql, /(UPDATE|DELETE FROM|TRUNCATE)\s+"/)
})
test('sem --execute ou --reclaim nada além do relatório é chamado', () => {
  assert.match(read('./timeline-cleanup.sh'), /^mode=report /m)
})
for (const flag of ['--confirm-database', '--expected', '--cutoff', '--manifest', '--backup-sha256', '--backup-at', '--authorized-by']) {
  test(`recusa executar sem ${flag}`, () => {
    const result = run(...without(flag))
    assert.equal(result.status, 2)
    assert.match(result.stderr, /RECUSADO/)
  })
}
test('recusa backup com mais de 24 horas, corte curto e motivo com SQL', () => {
  const old = [...ok]; old[old.indexOf('--backup-at') + 1] = '2026-01-01T00:00:00Z'
  assert.match(run(...old).stderr, /menos de 24 horas/)
  assert.match(run('--older-than-hours', '1').stderr, /menor que 2/)
  assert.match(run('--reason', "x' OR 1=1").stderr, /motivo inválido/)
})
test('recusa corte mais novo que o backup: essas linhas não teriam como voltar', () => {
  const recent = [...ok]; recent[recent.indexOf('--cutoff') + 1] = hourAgo(0)
  assert.match(run(...recent).stderr, /mais novo que o backup/)
})
test('a senha não fica na linha de comando do psql', () => {
  const script = read('./timeline-cleanup.sh')
  assert.match(script, /export PGPASSWORD/)
  assert.match(script, /-d "\$url"/)
})
test('a conferência compara conteúdo, não só quantidade, na limpeza e na recuperação', () => {
  const execute = read('./timeline-cleanup-execute.sql')
  assert.match(execute, /\(protected_after, protected_hash_after\) IS DISTINCT FROM \(protected_before, protected_hash\)/)
  assert.match(execute, /deleted <> batch\.linhas OR deleted_hash <> batch\.conteudo/)
  const reclaim = read('./timeline-cleanup-reclaim.sql')
  assert.match(reclaim, /:conteudo_antes = :conteudo_depois/)
})
test('limpeza, recuperação e volta pegam a mesma trava, no banco confirmado, e a soltam só no último comando', () => {
  const lock = read('./timeline-cleanup-trava.sql')
  assert.match(lock, /current_database\(\) <> current_setting\('cleanup\.confirm'\)/)
  assert.match(lock, /pg_try_advisory_lock\(hashtextextended\('nexo:timeline-cleanup', 0\)\)/)
  assert.match(lock, /RAISE EXCEPTION 'RECUSADO: há limpeza, recuperação ou volta em andamento'/)
  for (const file of ['timeline-cleanup-execute.sql', 'timeline-cleanup-reclaim.sql', 'timeline-restore-target.sql']) assert.match(read(`./${file}`), /^\\ir timeline-cleanup-trava\.sql$/m)
  const release = /SELECT pg_advisory_unlock\(hashtextextended\('nexo:timeline-cleanup', 0\)\) \\g \/dev\/null\n$/
  assert.match(read('./timeline-cleanup-execute.sql'), release)
  assert.match(read('./timeline-cleanup-reclaim.sql'), release)
  assert.match(read('./timeline-restore.sh'), /FROM volta;"\n {2}echo "SELECT pg_advisory_unlock/)
})
test('perder a conexão interrompe a limpeza no servidor', () => {
  assert.match(read('./timeline-cleanup-sessao.sql'), /SET client_connection_check_interval = '2s';/)
})

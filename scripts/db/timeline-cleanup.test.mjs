import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const run = (...args) => spawnSync('bash', [new URL('./timeline-cleanup.sh', import.meta.url).pathname, ...args], {
  encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/none' },
})
const criterion = (sql) => sql.split('-- criterio:inicio')[1].split('-- criterio:fim')[0].replace(/\s+/g, ' ').trim()
const now = new Date().toISOString().replace(/\.\d+Z/, 'Z')
const ok = ['--execute', '--confirm-database', 'db', '--expected', '10', '--cutoff', '2026-12-20T10:00:00', '--backup-sha256', 'a'.repeat(64), '--backup-at', now, '--authorized-by', 'x']
const without = (flag) => { const copy = [...ok]; copy.splice(copy.indexOf(flag), 2); return copy }

test('o relatório e a execução usam o mesmo critério', () => {
  assert.equal(criterion(read('./timeline-cleanup-report.sql')).replace(":'reason'", 'reason'), criterion(read('./timeline-cleanup-execute.sql')))
})
test('o relatório é somente leitura', () => {
  const sql = read('./timeline-cleanup-report.sql')
  assert.match(sql, /BEGIN TRANSACTION .* READ ONLY/)
  assert.doesNotMatch(sql, /\b(DELETE|UPDATE|INSERT|TRUNCATE|DROP|VACUUM|COMMIT)\b/)
})
test('sem --execute ou --reclaim nada além do relatório é chamado', () => {
  assert.match(read('./timeline-cleanup.sh'), /^mode=report /m)
})
for (const flag of ['--confirm-database', '--expected', '--cutoff', '--backup-sha256', '--backup-at', '--authorized-by']) {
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
test('a senha não fica na linha de comando do psql', () => {
  const script = read('./timeline-cleanup.sh')
  assert.match(script, /export PGPASSWORD/)
  assert.match(script, /-d "\$url"/)
})
test('a conferência compara conteúdo, não só quantidade, na limpeza e na recuperação', () => {
  const execute = read('./timeline-cleanup-execute.sql')
  assert.match(execute, /protected_hash_after <> protected_hash OR first_hash_after <> first_hash/)
  const reclaim = read('./timeline-cleanup-reclaim.sql')
  assert.match(reclaim, /:conteudo_antes = :conteudo_depois/)
  assert.match(reclaim, /pg_try_advisory_lock\(hashtextextended\('nexo:timeline-cleanup', 0\)\)/)
})
test('perder a conexão interrompe a limpeza no servidor', () => {
  assert.match(read('./timeline-cleanup-execute.sql'), /SET client_connection_check_interval = '2s';/)
})

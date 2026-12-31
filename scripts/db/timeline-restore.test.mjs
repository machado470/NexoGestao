import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

// O Docker é simulado: o que se prova aqui é que só um roteiro inteiro chega ao destino. O SQL de verdade, em
// PostgreSQL 18, é exercitado por rehearse-timeline-cleanup.sh.
const script = new URL('./timeline-restore.sh', import.meta.url).pathname
const hour = (name, rows) => `BEGIN;\nCOPY lote (id, action) FROM stdin;\n${rows.map(id => `${id}\t${name}`).join('\n')}\n\\.\nCALL pg_temp.devolver();\nCOMMIT;\n`
const body = hour('a', ['1', '2']) + hour('b', ['3'])
const whole = `${body}-- FIM horas=2 linhas=3\n`
const docker = `#!/usr/bin/env bash
args="$*"
case "$1" in
  rm) ;;
  run)
    if [ "$2" = -d ]; then
      while [ $# -gt 0 ]; do case "$2" in *:/volta) echo "\${2%:/volta}" > "$FAKE/dir" ;; esac; shift; done
    elif [[ "$args" == *'-f /volta/entrada.sql'* ]]; then
      cp "$(cat "$FAKE/dir")/roteiro.sql" "$FAKE/recebido"; echo 'VOLTA: lidas=3 devolvidas=3 ja_existiam=0 empresa_removida=0 sem_cliente=0'
    else cat > /dev/null; printf 'livre,9\\n2026-12-01T00,e1,2,0,limpa\\n2026-12-01T01,e1,1,0,limpa\\n'; fi ;;
  exec)
    [[ "$args" != *pg_restore* ]] || cat > /dev/null
    if [[ "$args" == *timeline-restore-export.sql* ]]; then
      echo x >> "$FAKE/tentativas"; n=$(wc -l < "$FAKE/tentativas"); dir="$(cat "$FAKE/dir")"
      [ ! -f "$FAKE/codigo.$n" ] || exit "$(cat "$FAKE/codigo.$n")"
      from="$FAKE/roteiro.$n"; [ -f "$from" ] || from="$FAKE/roteiro.inteiro"
      cp "$from" "$dir/roteiro.sql"; (cd "$dir" && sha256sum roteiro.sql > roteiro.sha256)
      [ ! -f "$FAKE/corta-depois.$n" ] || head -c 40 "$from" > "$dir/roteiro.sql"
    fi ;;
esac
`
function restore(files, args = ['--execute', '--expected', '3', '--confirm-database', 'db', '--authorized-by', 'teste']) {
  const fake = mkdtempSync(join(tmpdir(), 'nexo-volta-')), bin = join(fake, 'bin'), temporary = join(fake, 'tmp')
  mkdirSync(bin); mkdirSync(temporary)
  writeFileSync(join(bin, 'docker'), docker, { mode: 0o755 })
  writeFileSync(join(fake, 'dump'), 'backup'); writeFileSync(join(fake, 'manifesto'), '#corte=2026-12-02T00:00:00 motivo=feature_not_in_plan\n')
  for (const [name, content] of Object.entries({ 'roteiro.inteiro': whole, ...files })) writeFileSync(join(fake, name), content)
  try {
    const run = spawnSync('bash', [script, '--dump', join(fake, 'dump'), '--manifest', join(fake, 'manifesto'), '--sha256', createHash('sha256').update('backup').digest('hex'), ...args], {
      encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, FAKE: fake, TMPDIR: temporary, TARGET_DATABASE_URL: 'postgresql://x@127.0.0.1:1/db' },
    })
    const saved = name => existsSync(join(fake, name)) ? readFileSync(join(fake, name), 'utf8') : ''
    return { ...run, attempts: saved('tentativas').length / 2, received: saved('recebido'), left: readdirSync(temporary) }
  } finally { rmSync(fake, { recursive: true, force: true }) }
}

test('roteiro inteiro: uma tentativa, chega igual ao destino e o arquivo é apagado no fim', () => {
  const run = restore({})
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.attempts, 1)
  assert.equal(run.received, whole)
  assert.match(run.stdout, /Roteiro inteiro: horas=2 linhas=3/)
  assert.match(run.stdout, /RESULTADO: 3 linhas devolvidas/)
  assert.deepEqual(run.left, [])
})
for (const [name, files, reason] of [
  // O caso real: o comando terminou com código 0, mas o fim da saída se perdeu no meio de uma linha.
  ['cortado no meio de uma linha', { 'roteiro.1': body.slice(0, -40) }, /falta a marca de fim/],
  ['sem uma linha no meio', { 'roteiro.1': whole.replace('2\ta\n', '') }, /declarado horas=2 linhas=3, encontrado horas=2 linhas=2/],
  ['sem uma hora inteira', { 'roteiro.1': hour('a', ['1', '2']) + '-- FIM horas=2 linhas=3\n' }, /encontrado horas=1 linhas=2/],
  ['diferente do que o contêiner gravou', { 'corta-depois.1': '' }, /o arquivo não é o que foi gravado/],
  ['com o Docker falhando', { 'codigo.1': '1' }, /código 1/],
]) {
  test(`roteiro ${name}: é refeito antes de tocar no destino`, () => {
    const run = restore(files)
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stderr, reason)
    assert.equal(run.attempts, 2)
    assert.equal(run.received, whole)
  })
}
test('três roteiros incompletos seguidos: para, sem executar nada no destino', () => {
  const run = restore({ 'roteiro.inteiro': body })
  assert.equal(run.status, 1)
  assert.equal(run.attempts, 3)
  assert.equal(run.received, '')
  assert.match(run.stderr, /Nada foi gravado no destino/)
  assert.deepEqual(run.left, [])
})
test('erro do SQL na leitura do backup não é repetido', () => {
  const run = restore({ 'codigo.1': '3' })
  assert.equal(run.status, 1)
  assert.equal(run.attempts, 1)
  assert.equal(run.received, '')
})
test('sem --execute não prepara roteiro', () => {
  const run = restore({}, [])
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.attempts, 0)
  assert.match(run.stdout, /FALTAM=3/)
})

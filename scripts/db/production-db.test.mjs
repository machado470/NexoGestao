import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const script = new URL('./production-db.sh', import.meta.url).pathname
const SECRET = 'segredo-que-nao-pode-aparecer'

/** Ferramentas de mentira: nenhum teste alcança o Railway, o Docker ou a rede. */
function run({ args = ['backup'], prepare, input = '', target = 'production/@nexogestao/api', host = 'postgres.railway.internal' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'nexo-backup-test-'))
  const bin = join(home, 'bin'); mkdirSync(bin)
  const tool = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${home}/chamadas"\n${body}\n`); chmodSync(join(bin, name), 0o755) }
  tool('railway', `case "$*" in
    *"alvo="*) echo "Connecting..."; echo "alvo=${target}" ;;
    *DATABASE_URL*) printf 'postgresql://nexo:${SECRET}@${host}:5432/railway?schema=public\\r\\n' ;;
  esac`)
  tool('docker', `case "$*" in
    *"--network host"*pg_isready*) exit 1 ;;
    *--execute*) echo "RESULTADO: terminou" ;;
    *timeline-cleanup.sh*) printf ' linhas_hoje | a_apagar | ficam\\n---+---+---\\n 1000 | 900 | 100\\n corte=2026-12-27T13:00:00\\n' ;;
  esac`)
  tool('ssh', '')
  tool('df', 'printf "h\\nd 1 1 99999999 1%% /\\n"')
  const key = join(home, 'chave'); writeFileSync(key, 'x')
  const out = join(home, 'saida')
  prepare?.(out)
  const result = spawnSync('bash', [script, ...args], { input, encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, NEXO_SSH_KEY: key, OUT_DIR: out } })
  const calls = existsSync(join(home, 'chamadas')) ? readFileSync(join(home, 'chamadas'), 'utf8') : ''
  return { ...result, text: result.stdout + result.stderr, calls, out }
}

test('--check confere o caminho e não copia nada', () => {
  const result = run({ args: ['check'] })
  assert.equal(result.status, 0, result.text)
  assert.match(result.text, /Nada foi copiado/)
  assert.match(result.text, /rede bridge/)
  assert.match(result.calls, /-L 127\.0\.0\.1:55432:postgres\.railway\.internal:5432/)
  assert.doesNotMatch(result.calls, /sleep infinity|pg_dump/)
  assert.deepEqual(readdirSync(result.out), [])
})
test('o endereço e a senha do banco não aparecem', () => {
  const result = run({ args: ['check'] })
  assert.doesNotMatch(result.text + result.calls, new RegExp(SECRET))
})
test('para se conectar em outro ambiente ou serviço', () => {
  const result = run({ args: ['check'], target: 'homologacao/api' })
  assert.notEqual(result.status, 0)
  assert.match(result.text, /e não na API de produção/)
  assert.doesNotMatch(result.calls, /DATABASE_URL/)
})
test('para se o banco não estiver na rede privada', () => {
  assert.match(run({ args: ['check'], host: 'db.example.com' }).text, /rede privada/)
})
for (const [name, input] of [['disco cifrado', 'nao\n'], ['autorização', 'SIM\nsim\n']]) {
  test(`sem confirmar ${name}, nada é copiado`, () => {
    const result = run({ input })
    assert.notEqual(result.status, 0)
    assert.match(result.text, /nada foi feito/)
    assert.doesNotMatch(result.calls, /sleep infinity|pg_dump/)
  })
}

const proved = (age = 0, content = 'dump') => (out) => {
  mkdirSync(out)
  const at = new Date(Date.now() - age).toISOString().replace(/\.\d+Z/, 'Z')
  writeFileSync(join(out, 'nexo-x.dump'), content)
  writeFileSync(join(out, 'nexo-x.dump.sha256'), `${createHash('sha256').update('dump').digest('hex')}  nexo-x.dump\n`)
  writeFileSync(join(out, 'nexo-x.relatorio.md'), `| Backup em | ${at} |\n| Integridade | conteúdo igual em 102 tabelas |\n`)
}
test('report só lê', () => {
  const result = run({ args: ['report'] })
  assert.equal(result.status, 0, result.text)
  assert.doesNotMatch(result.calls, /--execute|--reclaim/)
})
test('cleanup recusa sem backup provado ou com o arquivo alterado', () => {
  for (const prepare of [undefined, proved(0, 'outro conteúdo')]) {
    const result = run({ args: ['cleanup'], input: '1900\nAPAGAR 900\n', prepare })
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.calls, /--execute/)
  }
})
test('cleanup exige digitar a quantidade exata e então usa o hash do backup', () => {
  const wrong = run({ args: ['cleanup'], input: '1900\nAPAGAR\n', prepare: proved() })
  assert.notEqual(wrong.status, 0)
  assert.doesNotMatch(wrong.calls, /--execute/)
  const right = run({ args: ['cleanup'], input: '1900\nAPAGAR 900\n', prepare: proved() })
  assert.equal(right.status, 0, right.text)
  assert.match(right.calls, /--execute --older-than-hours 2 --confirm-database railway --expected 900 --cutoff 2026-12-27T13:00:00 --backup-sha256 [0-9a-f]{64} --backup-at 20/)
})
test('sem espaço livre no volume, nem limpeza nem recuperação começam', () => {
  for (const [action, free, phrase] of [['cleanup', '1399', 'APAGAR 900'], ['cleanup', '', 'APAGAR 900'], ['reclaim', '499', 'AUTORIZO RECUPERAR']]) {
    const result = run({ args: [action], input: `${free}\n${phrase}\n`, prepare: proved() })
    assert.notEqual(result.status, 0)
    assert.match(result.text, /MB livres no volume/)
    assert.doesNotMatch(result.calls, /--execute|--reclaim/)
  }
  assert.match(run({ args: ['reclaim'], input: '1900\nAUTORIZO RECUPERAR\n' }).calls, /--reclaim/)
})
test('reclaim e discard exigem confirmação', () => {
  assert.doesNotMatch(run({ args: ['reclaim'], input: 'sim\n' }).calls, /--reclaim/)
  const kept = run({ args: ['discard'], input: 'sim\n', prepare: proved() })
  assert.ok(readdirSync(kept.out).includes('nexo-x.dump'))
  const gone = run({ args: ['discard'], input: 'APAGAR\n', prepare: proved() })
  assert.ok(!readdirSync(gone.out).some((name) => name.includes('.dump')))
})

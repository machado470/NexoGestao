import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const script = new URL('./production-db.sh', import.meta.url).pathname
const both = new URL('./nexo-db.sh', import.meta.url).pathname
const SECRET = 'segredo-que-nao-pode-aparecer'

/** Ferramentas de mentira: nenhum teste alcança o Railway, o Docker ou a rede. */
function run({ args = ['backup'], prepare, input = '', target = 'production/@nexogestao/api', host = 'postgres.railway.internal', free, left = 900, divergent = 0, missing = 0, file = script, env = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'nexo-backup-test-'))
  const bin = join(home, 'bin'); mkdirSync(bin)
  const tool = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${home}/chamadas"\n${body}\n`); chmodSync(join(bin, name), 0o755) }
  // Sem "free", o Railway não informa o volume e o script pergunta.
  const volume = free === undefined ? '' : JSON.stringify({ volumes: [
    { currentSizeMB: 96.5, name: 'redis-volume', serviceName: 'Redis', sizeMB: 500 },
    { currentSizeMB: 5000 - free, name: 'postgres-volume', serviceName: 'Postgres', sizeMB: 5000 },
  ] }, null, 2)
  tool('railway', `case "$*" in
    volume*) printf '%s' '${volume}' ;;
    *"alvo="*) echo "Connecting..."; echo "alvo=${target}" ;;
    *DATABASE_URL*) printf 'postgresql://nexo:${SECRET}@${host}:5432/railway?schema=public\\r\\n' ;;
  esac`)
  tool('docker', `for part in "$@"; do case "$part" in *:/volta) echo "\${part%:/volta}" > "${home}/volta" ;; esac; done
  case "$*" in
    *timeline-restore-export.sql*) cd "$(cat "${home}/volta")" || exit 1; echo '-- FIM horas=0 linhas=0' > roteiro.sql; sha256sum roteiro.sql > roteiro.sha256 ;;
    *"--network host"*pg_isready*) exit 1 ;;
    *confirm=*) echo "VOLTA: lidas=${missing} devolvidas=${missing} ja_existiam=0 empresa_removida=0 sem_cliente=0" ;;
    *"exec psql"*"-At -F,"*) printf 'livre,50\\n2026-12-27T10,empresa-1,${missing},0,limpa\\n' ;;
    *--verify*) echo "CONFERÊNCIA: autorizadas=900 restantes=${left} divergentes=${divergent}" ;;
    *--execute*) echo "RESULTADO: terminou" ;;
    *timeline-cleanup.sh*) printf ' linhas_hoje | a_apagar | ficam\\n---+---+---\\n 1000 | 900 | 100\\n corte=2026-12-27T13:00:00\\n' ;;
  esac`)
  tool('ssh', '')
  tool('df', 'printf "h\\nd 1 1 99999999 1%% /\\n"')
  const key = join(home, 'chave'); writeFileSync(key, 'x')
  const out = join(home, 'saida')
  prepare?.(out)
  const result = spawnSync('bash', [file, ...args], { input, encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, NEXO_SSH_KEY: key, OUT_DIR: out, ...env } })
  const calls = existsSync(join(home, 'chamadas')) ? readFileSync(join(home, 'chamadas'), 'utf8') : ''
  return { ...result, text: result.stdout + result.stderr, calls, out, home }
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

const proved = (age = 0, content = 'dump', extra = {}) => (out) => {
  mkdirSync(out)
  const at = new Date(Date.now() - age).toISOString().replace(/\.\d+Z/, 'Z')
  const manifest = '#corte=2026-12-27T13:00:00 motivo=feature_not_in_plan\n2026-12-27T10:00:00,empresa-1,600,1,5,1\n2026-12-27T11:00:00,empresa-2,300,1,5,1\n'
  writeFileSync(join(out, 'nexo-x.manifesto.csv'), manifest)
  writeFileSync(join(out, 'nexo-x.manifesto.csv.sha256'), `${createHash('sha256').update('manifesto' in extra ? extra.manifesto : manifest).digest('hex')}  nexo-x.manifesto.csv\n`)
  writeFileSync(join(out, 'nexo-x.dump'), content)
  writeFileSync(join(out, 'nexo-x.dump.sha256'), `${createHash('sha256').update('dump').digest('hex')}  nexo-x.dump\n`)
  writeFileSync(join(out, 'nexo-x.relatorio.md'), `| Backup em | ${at} |\n| Integridade | conteúdo igual em 102 tabelas |\n${extra.aberto ? '' : '| Concluído em | agora |\n'}`)
}
test('backup cujo ensaio não terminou não serve para limpar', () => {
  const result = run({ args: ['cleanup'], input: 'APAGAR 900\n', prepare: proved(0, 'dump', { aberto: true }), free: 1700 })
  assert.match(result.text, /não terminou o ensaio/)
  assert.doesNotMatch(result.calls, /--execute/)
})
/** Um backup provado cujo ensaio parou, como a falha de 27/12 deixaria. */
const stopped = ({ age = 60_000, content = 'dump', shift = 0, name = 'andamento', done = false } = {}) => (out) => {
  mkdirSync(out)
  const iso = (time) => new Date(time).toISOString().replace(/\.\d+Z/, 'Z')
  const at = Date.now() - age, base = join(out, `nexo-${iso(at).replace(/[-:]/g, '')}`)
  const hash = createHash('sha256').update('dump').digest('hex')
  writeFileSync(`${base}.dump`, content); writeFileSync(`${base}.dump.sha256`, `${hash}  x.dump\n`); writeFileSync(`${base}.origem.txt`, 'Tabela|1|1\n')
  writeFileSync(`${base}.${name}.md`, `| Verificação | Resultado |\n|---|---|\n| Backup em | ${iso(at + shift)} |\n| SHA-256 | \`${hash}\` |\n| Integridade | conteúdo igual em 1 tabelas |\n${done ? '| Concluído em | agora |\n' : ''}`)
}
test('resume continua do backup guardado sem se conectar à produção, e uma nova falha não o apaga', () => {
  const result = run({ args: ['resume'], prepare: stopped() })
  assert.match(result.text, /Retomado em/)
  assert.doesNotMatch(result.calls, /^(railway|ssh) /m)
  assert.doesNotMatch(result.calls, /pg_dump/)
  // O Docker de mentira não restaura nada: a comparação falha, e a cópia continua lá.
  assert.notEqual(result.status, 0)
  assert.ok(readdirSync(result.out).some((file) => file.endsWith('.dump')))
  assert.ok(!readdirSync(result.out).some((file) => file.endsWith('.relatorio.md')))
})
test('resume recusa backup vencido, alterado, com horário trocado, de versão antiga, já concluído ou ausente, sem apagar nada', () => {
  for (const [options, reason] of [
    [{ age: 86_460_000 }, /mais de 24 horas/], [{ content: 'outro' }, /arquivo do backup mudou/], [{ shift: 3_600_000 }, /horário do backup não confere/],
    [{ name: 'relatorio' }, /não há ensaio interrompido/], [{ name: 'relatorio', done: true }, /não há ensaio interrompido/],
  ]) {
    const result = run({ args: ['resume'], prepare: stopped(options) })
    assert.notEqual(result.status, 0)
    assert.match(result.text, reason)
    assert.doesNotMatch(result.calls, /docker run/)
    assert.ok(readdirSync(result.out).some((file) => file.endsWith('.dump')))
  }
  assert.match(run({ args: ['resume'] }).text, /não há ensaio interrompido/)
})
test('report só lê', () => {
  const result = run({ args: ['report'], free: 1700 })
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
  assert.match(right.calls, /--execute --older-than-hours 2 --manifest \/manifesto\.csv --confirm-database railway --expected 900 --cutoff 2026-12-27T13:00:00 --backup-sha256 [0-9a-f]{64} --backup-at 20/)
  assert.equal(readFileSync(join(right.out, 'limpeza-usou.txt'), 'utf8'), 'nexo-x\n')
})
test('cleanup recusa manifesto alterado, produção diferente do backup e limpeza já terminada', () => {
  for (const [options, reason] of [
    [{ prepare: proved(0, 'dump', { manifesto: 'outro' }) }, /manifesto mudou/],
    [{ prepare: proved(), divergent: 1 }, /não está igual ao backup/],
    [{ prepare: proved(), left: 0 }, /já terminou/],
  ]) {
    const result = run({ args: ['cleanup'], input: '1900\nAPAGAR 900\n', ...options })
    assert.notEqual(result.status, 0)
    assert.match(result.text, reason)
    assert.doesNotMatch(result.calls, /--execute/)
  }
})
test('cleanup retoma com o mesmo total e avisa quanto falta', () => {
  const result = run({ args: ['cleanup'], input: 'APAGAR 900\n', prepare: proved(), left: 400, free: 1700 })
  assert.equal(result.status, 0, result.text)
  assert.match(result.text, /RETOMADA: 500 linhas já saíram; faltam 400/)
  assert.match(result.calls, /--expected 900 /)
})
test('o espaço livre vem do volume do Postgres no Railway, sem perguntar, e limita o crescimento', () => {
  const result = run({ args: ['cleanup'], input: 'APAGAR 900\n', prepare: proved(), free: 1201 })
  assert.equal(result.status, 0, result.text)
  assert.match(result.text, /1201 MB livres, medidos no Railway/)
  assert.match(result.calls, /--max-growth-mb 700 /)
  const low = run({ args: ['cleanup'], input: 'APAGAR 900\n', prepare: proved(), free: 1199 })
  assert.match(low.text, /são necessários 1200 MB/)
  assert.doesNotMatch(low.calls, /--execute/)
})
test('verify não apaga, e reclaim só roda com a limpeza terminada', () => {
  assert.doesNotMatch(run({ args: ['verify'], prepare: proved(), free: 1700 }).calls, /--execute|--reclaim/)
  const early = run({ args: ['reclaim'], input: 'AUTORIZO RECUPERAR\n', prepare: proved(), free: 1700, left: 5 })
  assert.match(early.text, /a limpeza não terminou/)
  assert.doesNotMatch(early.calls, /--reclaim/)
})
test('restore mostra o que falta, desconta o espaço reaproveitável e só grava com a frase exata', () => {
  // O roteiro de volta de verdade roda no ensaio com PostgreSQL; aqui o Docker de mentira responde por ele.
  const options = { args: ['restore', 'empresa-1'], prepare: proved(), free: 1700, missing: 600 }
  const wrong = run({ ...options, input: 'DEVOLVER\n' })
  assert.match(wrong.text, /Vai devolver 600 linhas/)
  assert.doesNotMatch(wrong.calls, /confirm=/)
  const right = run({ ...options, input: 'DEVOLVER 600\n' })
  assert.match(right.calls, /confirm=railway .*max_growth=1200/)
  assert.match(run({ ...options, free: 799, input: 'DEVOLVER 600\n' }).text, /são necessários 800 MB/)
})
test('restore recusa identificador inválido e argumento a mais', () => {
  assert.match(run({ args: ['restore', "x' or 1=1"], prepare: proved() }).text, /identificador de empresa inválido/)
  assert.match(run({ args: ['cleanup', 'x'], prepare: proved() }).text, /só a operação/)
})
test('sem espaço livre no volume, nem limpeza nem recuperação começam', () => {
  for (const [action, free, phrase] of [['cleanup', '1199', 'APAGAR 900'], ['cleanup', '', 'APAGAR 900'], ['reclaim', '499', 'AUTORIZO RECUPERAR']]) {
    const result = run({ args: [action], input: `${free}\n${phrase}\n`, prepare: proved() })
    assert.notEqual(result.status, 0)
    assert.match(result.text, /MB livres no volume/)
    assert.doesNotMatch(result.calls, /--execute|--reclaim/)
  }
  assert.match(run({ args: ['reclaim'], input: '1900\nAUTORIZO RECUPERAR\n', prepare: proved(), left: 0 }).calls, /--reclaim/)
})
test('reclaim e discard exigem confirmação', () => {
  assert.doesNotMatch(run({ args: ['reclaim'], input: 'sim\n' }).calls, /--reclaim/)
  const kept = run({ args: ['discard'], input: 'sim\n', prepare: proved() })
  assert.ok(readdirSync(kept.out).includes('nexo-x.dump'))
  const gone = run({ args: ['discard'], input: 'APAGAR\n', prepare: proved() })
  assert.ok(!readdirSync(gone.out).some((name) => name.includes('.dump')))
})

const staging = (options) => run({ file: both, target: 'homologacao/api', ...options, args: ['homologacao', ...options.args] })
const day = 86_400_000
/** Uma cópia de "age" dias atrás; com report, completa. */
const copy = (out, age, { report = true, dump = true } = {}) => {
  mkdirSync(out, { recursive: true })
  const name = `nexo-${new Date(Date.now() - age * day).toISOString().replace(/\.\d+Z/, 'Z').replace(/[-:]/g, '')}`
  if (dump) { writeFileSync(join(out, `${name}.dump`), 'x'); writeFileSync(join(out, `${name}.dump.sha256`), 'x') }
  writeFileSync(join(out, `${name}.${report ? 'relatorio' : 'andamento'}.md`), 'x')
  return name
}
const own = (out, place) => { mkdirSync(out, { recursive: true }); writeFileSync(join(out, '.ambiente'), `${place}\n`) }

test('sem dizer o ambiente, nada começa', () => {
  for (const args of [[], ['backup'], ['check'], ['producão', 'check'], ['staging', 'check']]) {
    const result = run({ file: both, args })
    assert.notEqual(result.status, 0)
    assert.match(result.text, /informe o ambiente primeiro: producao ou homologacao/)
    assert.equal(result.calls, '')
  }
})
test('homologação usa projeto, porta e pasta próprios, sem expor a senha', () => {
  const result = staging({ args: ['check'], env: { OUT_DIR: '' } })
  assert.equal(result.status, 0, result.text)
  assert.match(result.calls, /-p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api /)
  assert.match(result.calls, /-L 127\.0\.0\.1:55433:/)
  assert.doesNotMatch(result.calls, /9a523455|-e production /)
  assert.ok(existsSync(join(result.home, 'nexo-backup-homologacao')))
  assert.ok(!existsSync(join(result.home, 'nexo-backup')))
  assert.doesNotMatch(result.text + result.calls, new RegExp(SECRET))
})
test('produção pelos dois nomes faz as mesmas chamadas', () => {
  const calls = (options) => run({ ...options, env: { OUT_DIR: '' } }).calls.replace(/\/tmp\/[^\s:]+/g, 'TMP')
  assert.equal(calls({ args: ['check'] }), calls({ file: both, args: ['producao', 'check'] }))
})
test('homologação para se a conexão cair na produção', () => {
  const result = staging({ args: ['backup'], target: 'production/@nexogestao/api' })
  assert.match(result.text, /e não na API de homologação/)
  assert.doesNotMatch(result.calls, /DATABASE_URL/)
})
test('a pasta de um ambiente é recusada pelo outro, inclusive a de cópias antigas, sem marca', () => {
  for (const action of ['backup', 'prune', 'discard', 'resume']) {
    const old = staging({ args: [action], input: 'APAGAR\n', prepare: (out) => copy(out, 30) })
    assert.match(old.text, /guarda cópias de producao/)
    assert.equal(old.calls, '')
    assert.ok(readdirSync(old.out).some((name) => name.endsWith('.dump')))
    const other = run({ args: [action], input: 'APAGAR\n', prepare: (out) => { own(out, 'homologacao'); copy(out, 30) } })
    assert.match(other.text, /guarda cópias de homologacao/)
    assert.ok(readdirSync(other.out).some((name) => name.endsWith('.dump')))
  }
})
test('a frase da produção não autoriza a cópia da homologação', () => {
  const result = staging({ args: ['backup'], input: 'SIM\nAUTORIZO COPIAR\n' })
  assert.match(result.text, /nada foi feito/)
  assert.doesNotMatch(result.calls, /sleep infinity/)
})
test('limpeza, recuperação e volta não existem na homologação', () => {
  for (const action of ['report', 'cleanup', 'verify', 'reclaim', 'restore']) {
    const result = staging({ args: [action] })
    assert.match(result.text, /informe uma destas operações: check backup resume prune discard/)
    assert.equal(result.calls, '')
  }
})
test('homologação guarda as 3 cópias completas mais novas e o ensaio recente; prune exige confirmação', () => {
  const names = {}
  const prepare = (out) => {
    own(out, 'homologacao')
    for (const age of [0.2, 10, 20, 30, 40]) names[age] = copy(out, age)
    names.recent = copy(out, 0.5, { report: false }); names.stale = copy(out, 5, { report: false }); names.empty = copy(out, 1, { dump: false })
    writeFileSync(join(out, 'minhas-notas.txt'), 'x')
  }
  const kept = staging({ args: ['prune'], input: 'sim\n', prepare })
  assert.equal(readdirSync(kept.out).filter((name) => name.endsWith('.dump')).length, 7)
  const result = staging({ args: ['prune'], input: 'APAGAR\n', prepare })
  assert.equal(result.status, 0, result.text)
  const left = readdirSync(result.out)
  assert.deepEqual(left.filter((name) => name.endsWith('.dump')).sort(), [names[0.2], names[10], names[20], names.recent].map((name) => `${name}.dump`).sort())
  for (const gone of [names[30], names[40], names.stale, names.empty]) assert.ok(!left.some((name) => name.startsWith(gone)))
  assert.ok(left.includes('minhas-notas.txt'))
  assert.equal(result.calls.match(/^(railway|ssh|docker) /m), null)
})
test('produção: prune só tira o que passou de 7 dias, poupa a cópia usada em limpeza e guarda os relatórios', () => {
  let used, old, fresh
  const prepare = (out) => { used = copy(out, 20); old = copy(out, 9); fresh = copy(out, 6); writeFileSync(join(out, 'limpeza-usou.txt'), `${used}\n`) }
  const result = run({ args: ['prune'], input: 'APAGAR\n', prepare })
  assert.equal(result.status, 0, result.text)
  const left = readdirSync(result.out)
  assert.deepEqual(left.filter((name) => name.endsWith('.dump')).sort(), [`${used}.dump`, `${fresh}.dump`].sort())
  assert.ok(left.includes(`${old}.relatorio.md`))
})
test('o Git Bash do Windows é recusado antes de qualquer passo', () => {
  const result = run({ args: ['check'], prepare: (out) => { const file = join(out, '..', 'bin', 'uname'); writeFileSync(file, '#!/bin/sh\necho MINGW64_NT-10.0\n'); chmodSync(file, 0o755) } })
  assert.match(result.text, /terminal do Ubuntu \(WSL\)/)
  assert.equal(result.calls, '')
})

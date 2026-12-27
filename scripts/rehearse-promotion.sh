#!/usr/bin/env bash
# Ensaio local e descartável da promoção: versão de produção -> candidata -> volta.
# Usa só contêineres próprios, rede própria e dados sintéticos. Não lê nem acessa ambiente remoto.
#
# Uso: BASE_REF=<commit em produção> bash scripts/rehearse-promotion.sh
#   TIMELINE_ROWS  linhas sintéticas em TimelineEvent (padrão 1000000, o volume visto em produção)
#   REPORT_FILE    onde gravar o resumo em Markdown
set -euo pipefail
cd "$(dirname "$0")/.."
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
BASE_REF="${BASE_REF:?informe BASE_REF, o commit publicado em produção}"
TIMELINE_ROWS="${TIMELINE_ROWS:-1000000}"
[[ "$TIMELINE_ROWS" =~ ^[1-9][0-9]{0,7}$ ]] || { echo 'TIMELINE_ROWS inválido' >&2; exit 1; }
base_sha="$(git rev-parse --verify "$BASE_REF^{commit}")"
candidate_sha="$(git rev-parse HEAD)"
work="$(mktemp -d "${TMPDIR:-/tmp}/nexo-rehearsal-XXXXXX")"
id="$(basename "$work" | tr '[:upper:]' '[:lower:]')"
report="${REPORT_FILE:-$work/report.md}"
net="$id" pg="$id-pg" redis="$id-redis" api="$id-api" web="$id-web"
url() { echo "postgresql://nexo:disposable@$pg:5432/$1?schema=public"; }

cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ]; then docker logs --tail 60 "$api" 2>&1 || true; docker logs --tail 20 "$web" 2>&1 || true; fi
  docker rm -fv "$web" "$api" "$pg" "$redis" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  git worktree remove --force "$work/base" >/dev/null 2>&1 || true
  [ "$report" = "$work/report.md" ] || rm -rf "$work"
  exit "$rc"
}
trap cleanup EXIT
now() { date +%s%3N; }
row() { printf '| %s | %s |\n' "$1" "$2" | tee -a "$report"; }
sql() { docker exec -i "$pg" psql -v ON_ERROR_STOP=1 -U nexo -d "$1" -At "${@:2}"; }

printf '| Verificação | Resultado |\n|---|---|\n' > "$report"
row 'Versão de partida' "\`${base_sha:0:8}\`"
row 'Versão candidata' "\`${candidate_sha:0:8}\`"

git worktree add --detach "$work/base" "$base_sha" >/dev/null
docker build -q -f "$work/base/apps/api/Dockerfile.railway" -t "$id:base" "$work/base" >/dev/null
docker build -q -f apps/api/Dockerfile.railway -t "$id:candidate" . >/dev/null
docker build -q -f "$work/base/apps/web/Dockerfile.railway" -t "$id:web-base" "$work/base" >/dev/null
docker build -q -f apps/web/Dockerfile.railway -t "$id:web-candidate" . >/dev/null

docker network create "$net" >/dev/null
docker run -d --name "$pg" --network "$net" -e POSTGRES_USER=nexo -e POSTGRES_PASSWORD=disposable -e POSTGRES_DB=origem postgres:18 >/dev/null
docker run -d --name "$redis" --network "$net" redis:8.2 >/dev/null
# A imagem reinicia o servidor uma vez depois de criar o banco: espera a porta de rede responder.
for _ in $(seq 60); do docker exec "$pg" pg_isready -h 127.0.0.1 -U nexo -d origem >/dev/null 2>&1 && break; sleep 1; done
row 'PostgreSQL' "$(sql origem -c 'show server_version')"

migrate() { # <imagem> <banco>
  docker run --rm --network "$net" -e DATABASE_URL="$(url "$2")" "$id:$1" pnpm prisma:migrate:deploy
}
start_api() { # <imagem> <banco> [opções do docker run]
  docker rm -f "$api" >/dev/null 2>&1 || true
  docker run -d --name "$api" --network "$net" -v "$PWD/scripts/rehearse-promotion-probe.mjs:/probe.mjs:ro" \
    -e DATABASE_URL="$(url "$2")" -e REDIS_URL="redis://$redis:6379" -e PORT=3000 \
    -e JWT_SECRET=disposable-rehearsal-secret-with-32-characters -e STRIPE_ENABLED=false \
    -e FRONTEND_URL=https://app.nexo.test -e APP_URL=https://app.nexo.test -e CORS_ORIGINS=https://app.nexo.test \
    -e WHATSAPP_PROVIDER=disabled "${@:3}" "$id:$1" >/dev/null
  for _ in $(seq 90); do
    docker exec "$api" curl -fsS http://localhost:3000/v1/health/readiness >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "API $1 não ficou pronta" >&2; return 1
}
probe() { docker exec "$api" node /probe.mjs "$@"; }
start_web() { # <imagem>
  docker rm -f "$web" >/dev/null 2>&1 || true
  docker run -d --name "$web" --network "$net" -v "$PWD/scripts/rehearse-web-probe.mjs:/probe.mjs:ro" \
    -e PORT=3010 -e NEXO_API_URL="http://$api:3000" "$id:web-$1" >/dev/null
  for _ in $(seq 60); do docker exec "$web" curl -fsS -o /dev/null http://localhost:3010/ 2>/dev/null && return 0; sleep 1; done
  echo "Web $1 não ficou pronta" >&2; return 1
}
web_probe() { docker exec "$web" node /probe.mjs "$@"; }
pages() { sleep 60; web_probe consultas "$accounts"; } # espera a janela do limite de requisições por pessoa
# Compara as respostas das páginas: nada que abria pode falhar, e ninguém pode passar a ver mais.
compare_pages() { # <referência> <atual>
  python3 -I - "$1" "$2" <<'PY'
import json, sys
old, new = (json.load(open(path)) for path in sys.argv[1:3])
broken = [f"{key}: {value} -> {new.get(key)}" for key, value in old.items() if value == 200 and new.get(key) != 200]
# Aberturas aprovadas pelo proprietário, uma a uma (qualquer outra continua reprovando o ensaio):
# - F2 · Lote 9 (23/12/2026): gestor lê o resumo da equipe, sem dados administrativos nem financeiros restritos.
approved = {"MANAGER people.operationalSummary"}
opened = [f"{key}: {old.get(key)} -> 200" for key, value in new.items() if value == 200 and old.get(key) in (401, 403) and key not in approved]
failing = [f"{key}: {value}" for key, value in new.items() if value >= 500 and old.get(key, 0) < 500]
for title, items in (("parou de abrir", broken), ("acesso novo", opened), ("erro 5xx", failing)):
    for item in items: print(f"{title}: {item}", file=sys.stderr)
print("sem 200 para ADMIN:", ", ".join(f"{key.split()[1]}={value}" for key, value in new.items() if key.startswith("ADMIN ") and value != 200), file=sys.stderr)
roles = {}
for key, value in new.items(): roles.setdefault(key.split()[0], []).append(value == 200)
print(", ".join(f"{role} {sum(values)}/{len(values)}" for role, values in roles.items()))
sys.exit(bool(broken or opened or failing))
PY
}

# 1. Banco como o de produção: migrações da versão de partida e dados sintéticos.
migrate base origem > "$work/migrate-base.log"
row 'Migrações na partida' "$(sql origem -c 'select count(*) from "_prisma_migrations" where finished_at is not null')"
sql origem -v rows="$TIMELINE_ROWS" <<'SQL' >/dev/null
INSERT INTO "Organization"(id,name,slug,"requiresOnboarding",timezone,currency,"createdAt")
SELECT md5('org'||g)::uuid, 'Empresa sintética '||g, 'sintetica-'||g, false, 'America/Sao_Paulo', 'BRL', now() FROM generate_series(1,6) g;
INSERT INTO "Customer"(id,"orgId",name,phone,active,"createdAt","updatedAt")
SELECT md5('cli'||g)::uuid, md5('org'||(g%6+1))::uuid, 'Cliente sintético '||g, '+55000000'||lpad(g::text,4,'0'), true, now(), now() FROM generate_series(1,600) g;
INSERT INTO "Charge"(id,"orgId","customerId","amountCents",currency,status,"dueDate","paidAt","createdAt","updatedAt")
SELECT md5('cob'||g)::uuid, md5('org'||(g%6+1))::uuid, md5('cli'||g)::uuid, 15000, 'BRL', 'PAID', now(), now(), now(), now() FROM generate_series(1,600) g;
INSERT INTO "Payment"(id,"orgId","chargeId","amountCents",method,"paidAt","createdAt")
SELECT md5('pag'||g)::uuid, md5('org'||(g%6+1))::uuid, md5('cob'||g)::uuid, 15000, 'PIX', now(), now() FROM generate_series(1,600) g;
-- Cinco cobranças pendentes com telefone: as ações que o executor reavalia a cada ciclo.
INSERT INTO "Charge"(id,"orgId","customerId","amountCents",currency,status,"dueDate","createdAt","updatedAt")
SELECT md5('pend'||g)::uuid, md5('org'||(g%6+1))::uuid, md5('cli'||g)::uuid, 15000, 'BRL', 'PENDING', now()+interval '10 days', now(), now() FROM generate_series(1,5) g;
INSERT INTO "TimelineEvent"(id,action,description,"customerId",metadata,"createdAt","orgId")
SELECT gen_random_uuid(), 'EXECUTION_EVENT', 'EXECUTION_BLOCKED | action-send-whatsapp-payment-link => blocked', md5('cli'||(g%5+1))::uuid,
  jsonb_build_object('eventType','EXECUTION_BLOCKED','status','blocked','reasonCode','feature_not_in_plan','executionKey','k'||(g%5),'correlationId',gen_random_uuid(),
    'timestamp',g,'explanation',repeat('x',600)),
  now()-interval '3 hours'-((:rows-g)*2||' seconds')::interval, md5('org'||((g%5+1)%6+1))::uuid FROM generate_series(1,:rows) g;
ANALYZE;
SQL
row 'Linhas em TimelineEvent' "$(sql origem -c 'select count(*) from "TimelineEvent"')"
row 'Tamanho do banco' "$(sql origem -c "select pg_size_pretty(pg_database_size(current_database()))")"

# Conteúdo de cada tabela que já existia, coluna a coluna, sem depender da ordem física.
fingerprint() { # <banco>
  sql "$1" -F '|' -f - <<SQL
SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended(row(%s)::text, 0)::numeric), 0) FROM %I;', t.table_name,
  string_agg(format('%I', c.column_name), ',' ORDER BY c.ordinal_position), t.table_name)
FROM information_schema.tables t JOIN information_schema.columns c USING (table_schema, table_name)
WHERE t.table_schema='public' AND t.table_type='BASE TABLE' AND t.table_name <> '_prisma_migrations'
  AND (t.table_name, c.column_name) IN (SELECT * FROM rehearsal_columns)
GROUP BY t.table_name ORDER BY t.table_name \gexec
SQL
}
sql origem -c "CREATE TABLE rehearsal_columns AS SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema='public'" >/dev/null
fingerprint origem > "$work/before.txt"

# 2. Backup e restauração, com tempo e conferência de conteúdo.
t=$(now); docker exec "$pg" pg_dump -U nexo -d origem -Fc -f /tmp/backup.dump; backup_ms=$(( $(now)-t ))
row 'Backup' "${backup_ms} ms, $(docker exec "$pg" du -h /tmp/backup.dump | cut -f1)"
sql postgres -c 'CREATE DATABASE ensaio' >/dev/null
t=$(now); docker exec "$pg" pg_restore -U nexo -d ensaio --exit-on-error -j 2 /tmp/backup.dump; restore_ms=$(( $(now)-t ))
fingerprint ensaio > "$work/restored.txt"
diff -u "$work/before.txt" "$work/restored.txt" >/dev/null || { echo 'Restauração com conteúdo diferente' >&2; exit 1; }
row 'Restauração' "${restore_ms} ms, conteúdo igual em $(wc -l < "$work/before.txt") tabelas"
sql postgres -c 'DROP DATABASE origem' >/dev/null

# 3. Versão de partida no ar sobre o banco restaurado.
start_api base ensaio
probe escrever partida > "$work/state.json"
row 'Fluxo na versão de partida' 'cadastro, cliente, cobrança, pagamento e isolamento'
count_blocked() { sql ensaio -c "select count(*) from \"TimelineEvent\" where action='EXECUTION_EVENT'"; }
before=$(count_blocked); sleep 60; base_growth=$(( $(count_blocked)-before ))
row 'Eventos de bloqueio em 60 s, versão de partida' "$base_growth"

# Páginas como a produção as serve hoje, com quatro papéis da mesma empresa.
admin="$(sed -E 's/.*"email":"([^"]+)".*/\1/' "$work/state.json")"
sql ensaio -v admin="$admin" <<'SQL' >/dev/null
INSERT INTO "User"(id,email,password,"sessionVersion",role,active,"emailVerifiedAt","orgId","createdAt","updatedAt")
SELECT gen_random_uuid(), lower(r)||'-'||email, password, "sessionVersion", r::"UserRole", active, now(), "orgId", now(), now()
FROM "User", unnest(ARRAY['MANAGER','STAFF','VIEWER']) r WHERE email = :'admin';
INSERT INTO "Person"(id,name,email,role,"orgId","userId","createdAt","updatedAt")
SELECT gen_random_uuid(), 'Pessoa '||role, email, role::text, "orgId", id, now(), now() FROM "User" WHERE email LIKE '%-'||:'admin';
SQL
accounts="{\"ADMIN\":\"$admin\",\"MANAGER\":\"manager-$admin\",\"STAFF\":\"staff-$admin\",\"VIEWER\":\"viewer-$admin\"}"
start_web base
pages > "$work/pages-base.json"
seen="$(compare_pages "$work/pages-base.json" "$work/pages-base.json")"; row 'Consultas das páginas, Web e API de partida' "$seen"

# A limpeza precisa se recusar enquanto o executor antigo grava.
clean() { docker run --rm --network "$net" -v "$PWD/scripts/db:/db:ro" -v "$work:/ensaio:ro" -e DATABASE_URL="$(url ensaio)" postgres:18 bash /db/timeline-cleanup.sh "$@"; }
fake_sha="$(printf '0%.0s' $(seq 64))"
echo '#corte=2020-01-01T00:00:00 motivo=feature_not_in_plan' > "$work/manifesto-vazio.csv"
if clean --execute --manifest /ensaio/manifesto-vazio.csv --confirm-database ensaio --expected 1 --cutoff 2020-01-01T00:00:00 --backup-sha256 "$fake_sha" --backup-at "$(date -u +%FT%TZ)" --authorized-by ensaio > "$work/refused.log" 2>&1; then
  echo 'A limpeza rodou com o executor antigo no ar' >&2; exit 1
fi
grep -q 'ainda recebe bloqueios repetidos' "$work/refused.log"
row 'Limpeza com a versão de partida gravando' 'recusada, como esperado'

# Contenção de emergência: a própria versão de partida, com o executor parado por variável.
start_api base ensaio -e DISABLE_EXECUTION_RUNNER=1
before=$(count_blocked); sleep 40; contained=$(( $(count_blocked)-before ))
[ "$contained" = 0 ] || { echo "A contenção não parou o crescimento: $contained" >&2; exit 1; }
probe conferir "$(cat "$work/state.json")" >/dev/null
row 'Contenção: versão de partida com DISABLE_EXECUTION_RUNNER=1' '0 eventos em 40 s; aplicação funcionando'
# O mesmo backup que o William roda na produção, antes da publicação: prova, migrações e limpeza na cópia.
SOURCE_DATABASE_URL="$(url ensaio)" SOURCE_NETWORK="$net" OUT_DIR="$work/backup-partida" bash scripts/db/backup-and-prove.sh --rehearse-migrations --rehearse-cleanup > "$work/prove-partida.log" 2>&1 || { tail -20 "$work/prove-partida.log" >&2; exit 1; }
grep -E '^\| (Integridade|Migra|Limpeza|Volta|Banco)' "$work/prove-partida.log" | sed 's/^| /| Backup antes da publicação: /' | tee -a "$report"
# Quantas migrações a candidata traz além da versão de partida: calculado, para não envelhecer a cada PR.
new_migrations=$(LC_ALL=C comm -23 <(ls -d prisma/migrations/[0-9]*/ | xargs -n1 basename | LC_ALL=C sort) \
  <(ls -d "$work/base/prisma/migrations/"[0-9]*/ | xargs -n1 basename | LC_ALL=C sort) | wc -l)
grep -q "^| Migrações na cópia | ${new_migrations} aplicadas" "$work/prove-partida.log" \
  || { echo "Esperadas ${new_migrations} migrações novas na cópia" >&2; grep '^| Migrações na cópia' "$work/prove-partida.log" >&2; exit 1; }
start_api base ensaio

# 4. Migrações com a versão de partida ainda atendendo, como acontece no Railway.
# Com o aplicativo no ar, rotinas próprias mudam estas tabelas (Person recebe o estado operacional a cada
# 10 min). A comparação delas foi feita acima, na cópia do backup, sem aplicativo nenhum.
fingerprint_migrations() { fingerprint ensaio | grep -vE '^(Person|Notification|NotificationRecipient|GovernanceRun|TimelineEvent|TenantRateLimitBucket|IdempotencyRecord|UsageMetric|OperationalOutboxEvent)\|'; }
fingerprint_migrations > "$work/pre-migration.txt"
( while [ ! -f "$work/stop" ]; do
    docker exec "$api" curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://localhost:3000/v1/health/readiness; sleep 0.2
  done > "$work/availability.txt" ) & watcher=$!
t=$(now); migrate candidate ensaio > "$work/migrate-candidate.log"; migrate_ms=$(( $(now)-t ))
touch "$work/stop"; wait "$watcher"
fingerprint_migrations > "$work/post-migration.txt"
diff -u "$work/pre-migration.txt" "$work/post-migration.txt" >/dev/null || { echo 'A migração alterou dados existentes' >&2; diff "$work/pre-migration.txt" "$work/post-migration.txt" >&2; exit 1; }
row 'Migrações aplicadas' "$(sql ensaio -c "select count(*)||' no total; novas: '||count(*) filter (where finished_at > now()-interval '10 minutes' and migration_name >= '20261222')||' em '||round(sum(extract(epoch from finished_at-started_at)*1000) filter (where finished_at > now()-interval '10 minutes' and migration_name >= '20261222'))||' ms de banco' from \"_prisma_migrations\"") (${migrate_ms} ms com a inicialização)"
row 'Dados anteriores após a migração' 'iguais'
row 'Versão de partida durante a migração' "$(awk '$1!="200"{bad++} $2>m{m=$2} END{printf "%d consultas, %d falhas, pior resposta %.0f ms", NR, bad, m*1000}' "$work/availability.txt")"
if awk '$1!="200"{exit 1}' "$work/availability.txt"; then :; else echo 'Indisponibilidade durante a migração' >&2; exit 1; fi
sql ensaio -c 'DROP TABLE rehearsal_columns' >/dev/null
docker run --rm --network "$net" -e DATABASE_URL="$(url ensaio)" "$id:candidate" pnpm prisma:check:drift > "$work/drift.log" || { tail -20 "$work/drift.log" >&2; exit 1; }

# 5. Versão candidata.
probe conferir "$(cat "$work/state.json")" >/dev/null
start_api candidate ensaio
probe conferir "$(cat "$work/state.json")" >/dev/null
probe escrever candidata > "$work/state2.json"
probe sessao-encerrar candidata > "$work/sessions.json"
row 'Sessão encerrada individualmente na candidata' 'recusada (401); outra sessão da pessoa e outra empresa seguem válidas'
row 'Fluxo na candidata' 'lê o que a versão de partida gravou e repete o fluxo'
before=$(count_blocked); sleep 60; new_growth=$(( $(count_blocked)-before ))
row 'Eventos de bloqueio em 60 s, candidata' "$new_growth"
[ "$new_growth" -le 5 ] || { echo 'O executor continua enchendo a Timeline' >&2; exit 1; }

# Entre publicar a API e publicar a Web, a Web antiga conversa com a API nova.
pages > "$work/pages-mixed.json"
seen="$(compare_pages "$work/pages-base.json" "$work/pages-mixed.json")"; row 'Consultas das páginas, Web de partida com API candidata' "$seen"
web_probe gravar "$admin" >/dev/null
row 'Gravação pela Web de partida com API candidata' 'cliente, cobrança e pagamento'
start_web candidate
pages > "$work/pages-candidate.json"
seen="$(compare_pages "$work/pages-base.json" "$work/pages-candidate.json")"; row 'Consultas das páginas, Web e API candidatas' "$seen"
web_probe gravar "$admin" >/dev/null

# 6. Limpeza com a candidata atendendo. Os eventos reais gravados pela versão de partida entram no teste:
# recuam no tempo, como se a publicação tivesse ocorrido horas antes.
sql ensaio -c "UPDATE \"TimelineEvent\" SET \"createdAt\"=\"createdAt\"-interval '4 hours' WHERE action='EXECUTION_EVENT' AND metadata->>'timestamp' LIKE '____-__-__T%'" >/dev/null
real_before=$(sql ensaio -c "select count(*) from \"TimelineEvent\" where action='EXECUTION_EVENT' and metadata->>'timestamp' like '____-__-__T%'")
sql ensaio -c 'VACUUM ANALYZE "TimelineEvent"' -c CHECKPOINT >/dev/null
SOURCE_DATABASE_URL="$(url ensaio)" SOURCE_NETWORK="$net" OUT_DIR="$work/backup" bash scripts/db/backup-and-prove.sh --rehearse-cleanup > "$work/prove.log" || { tail -20 "$work/prove.log" >&2; exit 1; }
grep -E '^\| (Backup|Restauração|Integridade|Limpeza|Volta|Banco)' "$work/prove.log" | sed 's/^| /| Prova de backup: /' | tee -a "$report"
backup_sha="$(cut -d' ' -f1 "$work"/backup/*.dump.sha256)"
manifest="$(basename "$work"/backup/*.manifesto.csv)"
backup_at="$(sed -n 's/^| Backup em | \(.*\) |$/\1/p' "$work"/backup/*.relatorio.md)"
cutoff="$(sed -n '1s/^#corte=\([0-9T:-]*\) .*/\1/p' "$work/backup/$manifest")"
clean --cutoff "$cutoff" > "$work/clean-report.txt"
expected="$(awk -F'|' '/a_apagar/{getline; getline; gsub(/ /,"",$2); print $2; exit}' "$work/clean-report.txt")"
everything_else() { sql ensaio -c "select count(*), sum(hashtextextended(t::text,0)::numeric) from \"TimelineEvent\" t where action<>'EXECUTION_EVENT' or metadata->>'reasonCode' is distinct from 'feature_not_in_plan'"; }
data_size() { docker exec "$pg" sh -c 'du -sm "${PGDATA%/*}" | cut -f1'; }
else_before="$(everything_else)"; disk_before=$(data_size)
rm -f "$work/stop"
( while [ ! -f "$work/stop" ]; do data_size; sleep 1; done > "$work/disk.txt" ) & disk_watcher=$!
( while [ ! -f "$work/stop" ]; do
    docker exec "$api" curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://localhost:3000/v1/health/readiness; sleep 0.2
  done > "$work/availability-clean.txt" ) & watcher=$!
t=$(now); clean --execute --older-than-hours 2 --manifest "/ensaio/backup/$manifest" --confirm-database ensaio --expected "$expected" --cutoff "$cutoff" --backup-sha256 "$backup_sha" \
  --backup-at "$backup_at" --authorized-by ensaio > "$work/clean.log" 2>&1 || { tail -20 "$work/clean.log" >&2; exit 1; }
clean_ms=$(( $(now)-t ))
size_deleted="$(sql ensaio -c "select pg_size_pretty(pg_database_size(current_database()))")"
t=$(now); sql ensaio -c 'VACUUM (ANALYZE) "TimelineEvent"' >/dev/null; vacuum_ms=$(( $(now)-t ))
size_vacuum="$(sql ensaio -c "select pg_size_pretty(pg_database_size(current_database()))")"
clean --reclaim --confirm-database ensaio --authorized-by ensaio > "$work/reclaim.log" 2>&1 || { tail -20 "$work/reclaim.log" >&2; exit 1; }
probe conferir "$(cat "$work/state.json")" >/dev/null
sql ensaio -c CHECKPOINT >/dev/null
touch "$work/stop"; wait "$watcher" "$disk_watcher"
[ "$else_before" = "$(everything_else)" ] || { echo 'A limpeza alterou registros fora do critério' >&2; exit 1; }
row 'Limpeza' "$expected linhas em ${clean_ms} ms; todo o resto da Timeline igual"
row 'Eventos reais da versão de partida' "$real_before antes, $(sql ensaio -c "select count(*) from \"TimelineEvent\" where action='EXECUTION_EVENT' and metadata->>'timestamp' like '____-__-__T%'") depois"
row 'Banco depois de apagar' "$size_deleted"
row 'Banco depois do VACUUM comum' "$size_vacuum (${vacuum_ms} ms)"
row 'VACUUM FULL' "$(grep -m1 -oE '(Time|Tempo): .*' "$work/reclaim.log"); banco em $(sql ensaio -c "select pg_size_pretty(pg_database_size(current_database()))")"
row 'Disco do PostgreSQL (dados e WAL)' "${disk_before} MB antes, pico de $(sort -n "$work/disk.txt" | tail -1) MB, $(data_size) MB depois"
row 'API durante a limpeza' "$(awk '$1!="200"{bad++} $2>m{m=$2} END{printf "%d consultas, %d falhas, pior resposta %.0f ms", NR, bad, m*1000}' "$work/availability-clean.txt")"
awk '$1!="200"{exit 1}' "$work/availability-clean.txt"
clean --cutoff "$cutoff" > "$work/clean-after.txt"
left="$(awk -F'|' '/a_apagar/{getline; getline; gsub(/ /,"",$2); print $2; exit}' "$work/clean-after.txt")"
[ "$left" = 0 ] || { echo "Ainda restam $left linhas repetidas" >&2; exit 1; }

# 7. Volta: o pré-deploy da versão antiga roda de novo e ela precisa atender sobre o banco migrado.
migrate base ensaio > "$work/migrate-rollback.log"
t=$(now); start_api base ensaio; rollback_ms=$(( $(now)-t ))
probe conferir "$(cat "$work/state.json")" >/dev/null
probe conferir "$(cat "$work/state2.json")" >/dev/null
probe escrever volta > /dev/null
# Volta sem o procedimento: a versão anterior não conhece sessões por aparelho.
before_sql="$(probe sessao-situacao "$(cat "$work/sessions.json")")"
sql ensaio < scripts/db/rollback-revoked-sessions.sql > /dev/null
after_sql="$(probe sessao-situacao "$(cat "$work/sessions.json")")"
python3 -I - "$before_sql" "$after_sql" <<'PY' || { echo "Procedimento de sessões na volta falhou: antes $before_sql, depois $after_sql" >&2; exit 1; }
import json, sys
before, after = (json.loads(v) for v in sys.argv[1:3])
assert after == {"revoked": 401, "kept": 401, "control": 200}, after
PY
row 'Sessão encerrada, depois da volta e sem o procedimento' "$(python3 -c 'import json,sys; print("voltou a valer (200)" if json.loads(sys.argv[1])["revoked"]==200 else "continua recusada")' "$before_sql")"
row 'Procedimento de sessões na volta (rollback-revoked-sessions.sql)' 'sessão encerrada recusada; demais sessões da pessoa pedem novo login; outras empresas intactas'
start_web base
pages > "$work/pages-back.json"
seen="$(compare_pages "$work/pages-base.json" "$work/pages-back.json")"; row 'Consultas das páginas depois da volta' "$seen"
row 'Volta para a versão de partida' "pronta em ${rollback_ms} ms; lê e grava sobre o banco migrado"
echo 'Ensaio de promoção concluído; nenhum ambiente remoto foi acessado.'

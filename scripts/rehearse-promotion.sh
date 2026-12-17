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
net="$id" pg="$id-pg" redis="$id-redis" api="$id-api"
url() { echo "postgresql://nexo:disposable@$pg:5432/$1?schema=public"; }

cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ]; then docker logs --tail 60 "$api" 2>&1 || true; fi
  docker rm -f "$api" "$pg" "$redis" >/dev/null 2>&1 || true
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

docker network create "$net" >/dev/null
docker run -d --name "$pg" --network "$net" -e POSTGRES_USER=nexo -e POSTGRES_PASSWORD=disposable -e POSTGRES_DB=origem postgres:18 >/dev/null
docker run -d --name "$redis" --network "$net" redis:8.2 >/dev/null
# A imagem reinicia o servidor uma vez depois de criar o banco: espera a porta de rede responder.
for _ in $(seq 60); do docker exec "$pg" pg_isready -h 127.0.0.1 -U nexo -d origem >/dev/null 2>&1 && break; sleep 1; done
row 'PostgreSQL' "$(sql origem -c 'show server_version')"

migrate() { # <imagem> <banco>
  docker run --rm --network "$net" -e DATABASE_URL="$(url "$2")" "$id:$1" pnpm prisma:migrate:deploy
}
start_api() { # <imagem> <banco>
  docker rm -f "$api" >/dev/null 2>&1 || true
  docker run -d --name "$api" --network "$net" -v "$PWD/scripts/rehearse-promotion-probe.mjs:/probe.mjs:ro" \
    -e DATABASE_URL="$(url "$2")" -e REDIS_URL="redis://$redis:6379" -e PORT=3000 \
    -e JWT_SECRET=disposable-rehearsal-secret-with-32-characters -e STRIPE_ENABLED=false \
    -e FRONTEND_URL=https://app.nexo.test -e APP_URL=https://app.nexo.test -e CORS_ORIGINS=https://app.nexo.test \
    -e WHATSAPP_PROVIDER=disabled "$id:$1" >/dev/null
  for _ in $(seq 90); do
    docker exec "$api" curl -fsS http://localhost:3000/v1/health/readiness >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "API $1 não ficou pronta" >&2; return 1
}
probe() { docker exec "$api" node /probe.mjs "$@"; }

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
    'explanation',repeat('x',600)),
  now()-((:rows-g)||' seconds')::interval, md5('org'||((g%5+1)%6+1))::uuid FROM generate_series(1,:rows) g;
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

# 3. Versão de partida no ar sobre o banco restaurado.
start_api base ensaio
probe escrever partida > "$work/state.json"
row 'Fluxo na versão de partida' 'cadastro, cliente, cobrança, pagamento e isolamento'
count_blocked() { sql ensaio -c "select count(*) from \"TimelineEvent\" where action='EXECUTION_EVENT'"; }
before=$(count_blocked); sleep 60; base_growth=$(( $(count_blocked)-before ))
row 'Eventos de bloqueio em 60 s, versão de partida' "$base_growth"

# 4. Migrações com a versão de partida ainda atendendo, como acontece no Railway.
fingerprint_migrations() { fingerprint ensaio | grep -vE '^(TimelineEvent|TenantRateLimitBucket|IdempotencyRecord|UsageMetric|OperationalOutboxEvent)\|'; }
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
row 'Fluxo na candidata' 'lê o que a versão de partida gravou e repete o fluxo'
before=$(count_blocked); sleep 60; new_growth=$(( $(count_blocked)-before ))
row 'Eventos de bloqueio em 60 s, candidata' "$new_growth"
[ "$new_growth" -le 5 ] || { echo 'O executor continua enchendo a Timeline' >&2; exit 1; }

# 6. Volta: o pré-deploy da versão antiga roda de novo e ela precisa atender sobre o banco migrado.
migrate base ensaio > "$work/migrate-rollback.log"
t=$(now); start_api base ensaio; rollback_ms=$(( $(now)-t ))
probe conferir "$(cat "$work/state.json")" >/dev/null
probe conferir "$(cat "$work/state2.json")" >/dev/null
probe escrever volta > /dev/null
row 'Volta para a versão de partida' "pronta em ${rollback_ms} ms; lê e grava sobre o banco migrado"
echo 'Ensaio de promoção concluído; nenhum ambiente remoto foi acessado.'

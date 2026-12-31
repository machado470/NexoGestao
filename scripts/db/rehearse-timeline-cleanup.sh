#!/usr/bin/env bash
# Ensaio completo da limpeza da Timeline em banco descartável, com dados sintéticos. Nunca toca em banco real:
# cria o próprio PostgreSQL, sem porta publicada, e o apaga no fim.
#
#   bash scripts/db/rehearse-timeline-cleanup.sh                                 rápido, 12 mil linhas (CI)
#   ROWS=1450000 VOLUME_BYTES=5003804672 START_BYTES=3238936576 \
#     bash scripts/db/rehearse-timeline-cleanup.sh                               no tamanho de produção (exige root)
#
# Com VOLUME_BYTES, o banco fica em um disco ext4 desse tamanho, e o pico de cada etapa é o do disco inteiro.
# SCHEMA_REF escolhe de que commit vêm as migrações (padrão: a árvore atual).
set -euo pipefail
cd "$(dirname "$0")/../.."
rows="${ROWS:-12000}"; volume="${VOLUME_BYTES:-0}"; start="${START_BYTES:-0}"
image="${POSTGRES_IMAGE:-postgres:18}"
[[ "$rows" =~ ^[0-9]+$ ]] && ((rows >= 5000)) || { echo 'ROWS precisa ser 5000 ou mais' >&2; exit 2; }
tag="nexo-ensaio-timeline-$$"; pg="$tag-pg"; net="$tag"
work="$(mktemp -d)"; report="${REPORT:-$work/relatorio.md}"
finish() {
  rc=$?; touch "$work/stop"
  [ "$rc" = 0 ] || { echo "FALHOU (código $rc)" >&2; tail -n 15 "$work"/*.log >&2 2>/dev/null || true; }
  docker ps -aq --filter "name=$tag" | xargs -r docker rm -fv >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  if [ "$volume" != 0 ]; then umount "$work/disco" 2>/dev/null || true; fi
  rm -rf "$work"; exit "$rc"
}
trap finish EXIT
trap 'echo "linha $LINENO" >&2' ERR
row() { printf '| %s | %s |\n' "$1" "$2" | tee -a "$report"; }
fail() { echo "ERRO: $*" >&2; exit 1; }
printf '| Etapa | Resultado |\n|---|---|\n' | tee "$report"

docker network create "$net" >/dev/null
mount=()
if [ "$volume" != 0 ]; then
  mkdir "$work/disco"; truncate -s "$volume" "$work/disco.img"; mkfs.ext4 -q -m 0 "$work/disco.img"; mount -o loop "$work/disco.img" "$work/disco"
  mkdir "$work/disco/pg"; mount=(-v "$work/disco/pg:/var/lib/postgresql")
fi
docker run -d --name "$pg" --network "$net" --shm-size 256m "${mount[@]}" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=ensaio "$image" >/dev/null
for _ in $(seq 60); do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d ensaio >/dev/null 2>&1 && break; sleep 1; done
sql() { docker exec -i "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d ensaio "$@"; }
url="postgresql://postgres@$pg:5432/ensaio"

# As migrações entram uma a uma, como na publicação; CREATE INDEX CONCURRENTLY não aceita transação.
mkdir "$work/schema"; git archive "${SCHEMA_REF:-HEAD}" prisma/migrations | tar -x -C "$work/schema"
applied=0
for file in "$work"/schema/prisma/migrations/[0-9]*/migration.sql; do
  once=-1; ! grep -q '^CREATE INDEX CONCURRENTLY' "$file" || once=
  sql $once -f - < "$file" > "$work/migrate.log" 2>&1; applied=$((applied + 1))
done
# O backup confere quantas migrações existem; aqui a tabela do Prisma é só um registro.
sql -c 'CREATE TABLE IF NOT EXISTS "_prisma_migrations" (id text primary key, migration_name text, finished_at timestamptz)' 2>/dev/null
for dir in "$work"/schema/prisma/migrations/[0-9]*/; do echo "INSERT INTO \"_prisma_migrations\" VALUES (gen_random_uuid(), '$(basename "$dir")', now());"; done | sql -f -
row 'Esquema' "$applied migrações de ${SCHEMA_REF:-HEAD}"

disk() { if [ "$volume" != 0 ]; then df -B1 --output=used "$work/disco" | tail -1; else docker exec "$pg" sh -c 'du -sb "$(dirname "$PGDATA")" 2>/dev/null | cut -f1'; fi; }
mb() { echo $(( $1 / 1000000 )); }
# Pico do disco inteiro (dados, índices, temporários e log de transações) enquanto um comando roda.
step() { # nome, arquivo de log, comando...
  local name="$1" log="$work/$2.log" before after peak t rc=0; shift 2
  before=$(disk); rm -f "$work/stop"; echo "$before" > "$work/peak"
  ( m=$before; while [ ! -f "$work/stop" ]; do n=$(disk 2>/dev/null || echo 0); if ((n > m)); then m=$n; echo "$m" > "$work/peak"; fi; sleep 0.1; done ) & local watcher=$!
  t=$(date +%s%3N); "$@" > "$log" 2>&1 || rc=$?; t=$(( $(date +%s%3N) - t ))
  touch "$work/stop"; wait "$watcher"; after=$(disk); peak=$(cat "$work/peak"); if ((after > peak)); then peak=$after; fi
  row "$name" "${t} ms; disco $(mb "$before") → $(mb "$after") MB, pico $(mb "$peak") MB (+$(mb $((peak - before))))"
  return "$rc"
}

echo 'Gerando dados sintéticos'
# Só durante a carga: o log de transações precisa partir pequeno, como está em produção.
sql -c "ALTER SYSTEM SET max_wal_size = '128MB'" -c 'SELECT pg_reload_conf()' >/dev/null
sql >/dev/null <<'SQL'
INSERT INTO "Organization"(id, name, slug) SELECT '00000000-0000-4000-8000-00000000000'||g, 'Empresa '||g, 'empresa-'||g FROM generate_series(1, 7) g;
INSERT INTO "Customer"(id, name, phone, "orgId", "updatedAt") SELECT '10000000-0000-4000-8000-00000000000'||g, 'Cliente '||g, '5511900000'||(100+g), '00000000-0000-4000-8000-00000000000'||(1 + g % 3), now() FROM generate_series(0, 5) g;
SQL
# Identificadores no formato real (UUID): com nomes curtos, uma ordenação grande coube no limite e passou despercebida.
# Três empresas, uma gravação a cada 2 s, como o executor antigo fazia: ~1.800 por hora, até 3 horas atrás.
chunk=20000
for ((from = 1; from <= rows; from += chunk)); do
  to=$((from + chunk - 1)); ((to <= rows)) || to=$rows
  sql >/dev/null <<SQL
INSERT INTO "TimelineEvent"(id, action, description, metadata, "createdAt", "orgId", "customerId")
SELECT gen_random_uuid(), 'EXECUTION_EVENT', 'EXECUTION_BLOCKED | action-charge-send-whatsapp => blocked',
  jsonb_build_object('eventType','EXECUTION_BLOCKED','status','blocked','reasonCode','feature_not_in_plan','actionId',(ARRAY['action-charge-send-whatsapp','action-generate-charge'])[1+g%2],
    'decisionId','decision-overdue-charge-'||(g%6),'entityType','charge','entityId','20000000-0000-4000-8000-00000000000'||(g%6),'executionKey','00000000-0000-4000-8000-00000000000'||(1+g%3)||':charge:'||(g%6),'orgId','00000000-0000-4000-8000-00000000000'||(1+g%3),
    'mode','automatic','cooldownUntil',null,'correlationId',gen_random_uuid(),'timestamp',now(),'explanation',jsonb_build_object('ruleReason',repeat('regra do plano ',18),'policy',repeat('p',60))),
  date_trunc('hour', now() at time zone 'UTC') - interval '3 hours' - g * interval '2 seconds', '00000000-0000-4000-8000-00000000000'||(1+g%3), CASE WHEN g%6 < 3 THEN '10000000-0000-4000-8000-00000000000'||(g%6) END
FROM generate_series($from, $to) g;
CHECKPOINT;
SQL
done
sql >/dev/null <<'SQL'
-- O que não pode sair: vizinhos quase iguais aos elegíveis, em todas as formas que o critério precisa recusar.
INSERT INTO "TimelineEvent"(id, action, description, metadata, "createdAt", "orgId")
SELECT gen_random_uuid(), a, 'protegido', m, date_trunc('hour', now() at time zone 'UTC') - interval '3 hours' - g * interval '7 seconds', '00000000-0000-4000-8000-00000000000'||(1+g%4)
FROM generate_series(1, 100) g, (VALUES
  ('EXECUTION_EVENT', '{"eventType":"EXECUTION_STARTED","status":"executed","executionKey":"k"}'::jsonb),
  ('EXECUTION_EVENT', '{"eventType":"EXECUTION_FAILED","status":"failed","executionKey":"k"}'),
  ('EXECUTION_EVENT', '{"eventType":"EXECUTION_BLOCKED","status":"throttled","reasonCode":"feature_not_in_plan"}'),
  ('EXECUTION_EVENT', '{"eventType":"EXECUTION_BLOCKED","status":"blocked","reasonCode":"blocked_recent_execution"}'),
  ('EXECUTION_EVENT', '{"eventType":"EXECUTION_BLOCKED","status":"blocked"}'), ('EXECUTION_EVENT', NULL),
  ('PAYMENT_RECEIVED', '{"reasonCode":"feature_not_in_plan","status":"blocked","eventType":"EXECUTION_BLOCKED"}'),
  ('PERSON_SUSPENDED', '{}'), ('CUSTOMER_UPDATED', NULL)) x(a, m);
SQL
# Como em produção, onde a tabela já foi lida e passou pela limpeza automática.
sql -c 'VACUUM ANALYZE'
sql -c 'ALTER SYSTEM RESET max_wal_size' -c 'SELECT pg_reload_conf()' >/dev/null
if ((start > 0)); then
  # O log de transações da carga sai com o banco parado: em produção ele parte de 84 MB.
  docker stop -t 60 "$pg" >/dev/null
  docker run --rm --user postgres "${mount[@]}" "$image" sh -c 'pg_resetwal "$PGDATA"' >/dev/null
  docker start "$pg" >/dev/null
  for _ in $(seq 60); do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d ensaio >/dev/null 2>&1 && break; sleep 1; done
  # Alcança a ocupação medida em produção: o que falta entra como arquivo parado dentro do volume.
  sql -c CHECKPOINT; lack=$((start - $(disk))); ((lack <= 0)) || fallocate -l "$lack" "$work/disco/preenchimento"
fi
row 'Banco de partida' "$(sql -c "select (select count(*) from \"TimelineEvent\")||' linhas; banco '||pg_database_size(current_database())/1000000||' MB; dados '||pg_table_size('\"TimelineEvent\"')/1000000||' MB; índices '||pg_indexes_size('\"TimelineEvent\"')/1000000||' MB'"); disco $(mb "$(disk)") MB$([ "$volume" = 0 ] || echo " de $(mb "$volume")")"

whole() { sql -c "SET datestyle='ISO, YMD'" -c "select count(*)||'|'||coalesce(sum(hashtextextended(t::text,0)::numeric),0) from \"TimelineEvent\" t where ${1:-true}"; }
everything="$(whole)"
others_now() { docker exec -i "$pg" psql -X -At -U postgres -d ensaio -f - < scripts/db/table-fingerprint.sql | grep -v '^TimelineEvent|'; }
others="$(others_now)"

if [ -n "${OLD_REPORT_REF:-}" ]; then
  git show "$OLD_REPORT_REF:scripts/db/timeline-cleanup-report.sql" > "$work/antigo.sql"
  step "Relatório ANTIGO ($OLD_REPORT_REF)" old-report sql -v hours=2 -v reason=feature_not_in_plan -f - < "$work/antigo.sql" || row 'Relatório ANTIGO' 'FALHOU'
fi

backup() { SOURCE_DATABASE_URL="$url" SOURCE_NETWORK="$net" OUT_DIR="$work/backup" POSTGRES_IMAGE="$image" bash scripts/db/backup-and-prove.sh "$@"; }
# Primeiro uma falha depois da prova: a cópia fica, sem servir para limpar, e o ensaio continua dela sem a origem.
fail_after_proof() { backup --rehearse-cleanup & local p=$!
  for _ in $(seq 6000); do ! grep -qs '^| Integridade ' "$work"/backup/*.andamento.md || break; sleep 0.1; done
  docker ps -q --filter "label=nexo.backup=$work/backup" --filter 'name=-banco$' | xargs -r docker kill >/dev/null; wait "$p"; }
if step 'Backup que falha depois da prova de integridade' backup-failed fail_after_proof; then fail 'o backup deveria ter falhado'; fi
base="$(ls "$work"/backup/nexo-*.dump)" || fail 'a falha apagou o backup já provado'
base="${base%.dump}"; manifest="$base.manifesto.csv"
[ ! -e "$base.relatorio.md" ] || fail 'um ensaio incompleto ficou com nome de completo'
first="$(sha256sum < "$base.dump")"
resume() { SOURCE_DATABASE_URL='' OUT_DIR="$work/backup" POSTGRES_IMAGE="$image" bash scripts/db/backup-and-prove.sh --resume "$(basename "$base")" "$@"; }
step 'Ensaio retomado do backup guardado, sem a origem' backup resume ${REHEARSE_ON_COPY:+--rehearse-cleanup}
[ "$first" = "$(sha256sum < "$base.dump")" ] || fail 'a retomada mudou o backup'
sha="$(cut -d' ' -f1 "$base.dump.sha256")"
taken="$(sed -n 's/^| Backup em | \(.*\) |$/\1/p' "$base.relatorio.md")"
cutoff="$(sed -n '1s/^#corte=\([0-9T:-]*\) .*/\1/p' "$manifest")"
expected="$(awk -F, '!/^#/ {n += $3} END {printf "%d", n}' "$manifest")"
grep -E '^\| (Integridade|Arquivos temporários|Linhas no manifesto|Volta)' "$base.relatorio.md" | sed 's/^| /| Backup: /' | tee -a "$report"

# Mede a trava no instante em que a etapa termina, no mesmo contêiner: abrir outro já daria tempo de ela cair sozinha.
mkdir "$work/ensaio"; echo '"$@"; rc=$?; echo "TRAVA=$(psql -XqAt -d "$DATABASE_URL" -c "select count(*) from pg_locks where locktype = '"'advisory'"'")"; exit $rc' > "$work/ensaio/trava.sh"
clean() { docker run --rm --name "$tag-cliente-$RANDOM" --network "$net" -e DATABASE_URL="$url" -v "$PWD/scripts/db:/db:ro" -v "$work/ensaio:/ensaio:ro" -v "${use_manifest:-$manifest}:/manifesto.csv:ro" "$image" ${LOCK_AFTER:+bash /ensaio/trava.sh} bash /db/timeline-cleanup.sh "$@"; }
execute() { local n="$1"; shift; clean --execute --older-than-hours 2 --manifest /manifesto.csv --confirm-database ensaio --expected "$n" --cutoff "$cutoff" --backup-sha256 "$sha" --backup-at "$taken" --authorized-by ensaio --pause-ms 5 "$@"; }
verify() { clean --verify --manifest /manifesto.csv --cutoff "$cutoff" | grep '^CONFERÊNCIA: '; }
restore() { TARGET_DATABASE_URL="$url" TARGET_NETWORK="$net" POSTGRES_IMAGE="$image" bash scripts/db/timeline-restore.sh --dump "$base.dump" --sha256 "$sha" --manifest "$manifest" "$@"; }
refused() { # motivo esperado, comando...
  local reason="$1"; shift
  if "$@" > "$work/refused.log" 2>&1; then fail "deveria ter recusado: $reason"; fi
  grep -q "$reason" "$work/refused.log" || { cat "$work/refused.log" >&2; fail "recusou por outro motivo: $reason"; }
}

# Vale para qualquer quantidade: nenhuma etapa ordena a tabela em disco. O contador só anda quando a sessão termina.
temporary() { sleep 1; sql -c "select temp_bytes from pg_stat_database where datname = current_database()"; }
no_temp() { local used=$(( $(temporary) - $2 )); ((used < 1000000)) || fail "$1 gravou $(mb "$used") MB de arquivos temporários"; row "Arquivos temporários: $1" "$used bytes"; }
mark=$(temporary)
step 'Relatório por empresa, categoria e mês' report clean --older-than-hours 2 --backup-at "$taken"
no_temp relatório "$mark"
counted="$(awk -F'|' '/a_apagar/{getline; getline; gsub(/ /,"",$2); print $2; exit}' "$work/report.log")"
[ "$counted" = "$expected" ] || fail "relatório ($counted) e manifesto ($expected) divergem"
by_group="$(awk -F'|' '/ apagar /{f=1; next} f && /^\(/{exit} f && NF>4 {gsub(/ /,"",$4); n+=$4} END{print n}' "$work/report.log")"
[ "$by_group" = "$expected" ] || fail "a soma por empresa ($by_group) não dá o total ($expected)"
# Contagem independente, por outro caminho: linhas menos grupos distintos.
independent="$(sql -c 'set enable_sort = off' -c "set work_mem = '256MB'" -c "select sum(n - 1) from (select count(*) n from \"TimelineEvent\" where description like 'EXECUTION_BLOCKED |%' and \"createdAt\" < '$cutoff'
  group by date_trunc('hour', \"createdAt\"), \"orgId\", \"customerId\", description, md5((metadata - 'correlationId' - 'timestamp')::text)) g")"
[ "$independent" = "$expected" ] || fail "contagem independente ($independent) diverge ($expected)"
row 'Quantidade autorizada' "$expected; igual no relatório, na soma por empresa, no manifesto e em contagem independente"

# Recusas: nenhuma pode apagar nada.
refused 'o autorizado foi' execute "$((expected + 1))"
sed '2s/,[0-9]*,/,1,/' "$manifest" > "$work/adulterado.csv"; use_manifest="$work/adulterado.csv" refused 'RECUSADO' execute "$expected"
refused 'mais novo que o backup permite' clean --execute --older-than-hours 2 --manifest /manifesto.csv --confirm-database ensaio --expected "$expected" --cutoff "$(date -u +%Y-%m-%dT%H:00:00)" --backup-sha256 "$sha" --backup-at "$taken" --authorized-by ensaio
one="$(sql -c "select id from \"TimelineEvent\" where description like 'EXECUTION_BLOCKED |%' and \"createdAt\" < '$cutoff' order by \"createdAt\" limit 1")"
sql -c "update \"TimelineEvent\" set description = description || ' x' where id = '$one'"
refused 'não são iguais às do backup' execute "$expected"
sql -c "update \"TimelineEvent\" set description = left(description, -2) where id = '$one'"
sql -c 'create function f() returns trigger language plpgsql as $$ begin return old; end $$' -c 'create trigger espiao before delete on "TimelineEvent" for each row execute function f()'
refused 'há gatilhos' execute "$expected"
sql -c 'drop trigger espiao on "TimelineEvent"' -c 'drop function f()'
refused 'limite de tempo\|INTERROMPIDA' execute "$expected" --max-growth-mb 0 --max-rows 0
[ "$(whole)" = "$everything" ] || fail 'uma recusa alterou a Timeline'
row 'Recusas' 'total errado, manifesto adulterado, corte mais novo que o backup, linha alterada, gatilho e limite zero: nada apagado'

# Execução parcial pelo limite, depois interrupção à força, depois retomada.
if step 'Limpeza parcial, até um terço' partial execute "$expected" --max-rows $((expected / 3)); then fail 'a parcial deveria avisar que não terminou'; fi
grep -q 'INTERROMPIDA (limite de linhas)' "$work/partial.log" || fail 'parcial sem aviso'
state="$(verify)"; [[ "$state" == *' divergentes=0' ]] || fail "parcial deixou divergência: $state"; row 'Depois da parcial' "${state#CONFERÊNCIA: }"
# Só derruba depois que ela passou das conferências e começou a apagar.
kill_midway() { execute "$expected" --pause-ms "${KILL_PAUSE:-1500}" & local p=$!
  for _ in $(seq 1200); do ! grep -q 'Início' "$work/killed.log" || break; sleep 0.1; done; sleep 2
  docker ps -q --filter "name=$tag-cliente" | xargs -r docker kill >/dev/null; wait "$p"; }
if step 'Limpeza derrubada à força no meio' killed kill_midway; then fail 'a derrubada terminou antes da hora'; fi
for _ in $(seq 20); do [ "$(sql -c "select count(*) from pg_stat_activity where application_name='nexo-timeline-cleanup'")" != 0 ] || break; sleep 1; done
[ "$(sql -c "select count(*) from pg_stat_activity where application_name='nexo-timeline-cleanup'")" = 0 ] || fail 'o servidor seguiu apagando sem o cliente'
state2="$(verify)"; [[ "$state2" == *' divergentes=0' ]] || fail "derrubada deixou divergência: $state2"
[ "$state2" != "$state" ] && [[ "$state2" != *' restantes=0 '* ]] || fail "a derrubada não caiu no meio: $state2"
row 'Depois da derrubada' "${state2#CONFERÊNCIA: }; servidor parou sozinho"
mark=$(temporary)
step 'Limpeza retomada até o fim' resumed execute "$expected"
no_temp limpeza "$mark"
grep -q "$expected no total autorizado" "$work/resumed.log" || fail 'a retomada não fechou o total'
state="$(verify)"; [[ "$state" == *' restantes=0 divergentes=0' ]] || fail "não terminou limpa: $state"
gone=$(( ${everything%%|*} - $(sql -c 'select count(*) from "TimelineEvent"') ))
[ "$gone" = "$expected" ] || fail "saíram $gone, autorizadas $expected"
row 'Exatidão' "$gone linhas a menos, $expected autorizadas; 0 divergentes"
[ "$others" = "$(others_now)" ] || fail 'outra tabela mudou'
row 'Outras tabelas' "$(wc -l <<< "$others") iguais em quantidade e conteúdo"

if [ -n "${WAIT_AUTOVACUUM:-}" ]; then
  waiting() { for _ in $(seq 240); do [ "$(sql -c "select last_autovacuum is not null and n_dead_tup = 0 from pg_stat_user_tables where relname='TimelineEvent'")" != t ] || return 0; sleep 1; done; return 1; }
  step 'Limpeza automática do PostgreSQL (autovacuum), em seguida' autovacuum waiting || row 'Autovacuum' 'não terminou em 4 min'
fi
if [ -n "${RESTORE_BEFORE_RECLAIM:-}" ]; then
  missing="$(restore | sed -n 's/.*FALTAM=//p')"; step 'Volta total ANTES da recuperação física' early-restore restore --execute --expected "$missing" --confirm-database ensaio --authorized-by ensaio
  [ "$(whole)" = "$everything" ] || fail 'a volta antes da recuperação não ficou igual'
  step 'Limpeza repetida' again execute "$expected"
fi
# A trava entre as etapas. Com o disco lento, o servidor demora a encerrar a sessão da limpeza; a recuperação vem logo depois.
sql -c 'ALTER SYSTEM SET commit_delay = 100000' -c 'ALTER SYSTEM SET commit_siblings = 0' -c 'SELECT pg_reload_conf()' >/dev/null
for _ in 1 2 3; do
  LOCK_AFTER=1 execute "$expected" > "$work/lock.log" 2>&1 || fail 'repetir a limpeza terminada deveria passar'
  grep -qx 'TRAVA=0' "$work/lock.log" || fail 'a limpeza terminou e deixou a trava presa'
done
sql -c 'ALTER SYSTEM RESET commit_delay' -c 'ALTER SYSTEM RESET commit_siblings' -c 'SELECT pg_reload_conf()' >/dev/null
hold() { sql -c "select pg_advisory_lock(hashtextextended('nexo:timeline-cleanup', 0))" -c "select pg_sleep($1)" >/dev/null & holder=$!
  for _ in $(seq 50); do [ "$(sql -c "select count(*) from pg_locks where locktype = 'advisory' and granted")" = 0 ] || return 0; sleep 0.1; done; fail 'a trava do teste não foi pega'; }
hold 45
refused 'em andamento' clean --reclaim --confirm-database ensaio --authorized-by ensaio
wait "$holder"; hold 5
row 'Trava entre etapas' 'solta ao terminar, mesmo com disco lento; etapa em andamento recusa a recuperação; sessão que demora a sair é esperada'
step 'Recuperação física (VACUUM FULL)' reclaim clean --reclaim --confirm-database ensaio --authorized-by ensaio
row 'Banco depois da recuperação' "$(sql -c "select pg_database_size(current_database())/1000000||' MB; Timeline '||pg_total_relation_size('\"TimelineEvent\"')/1000000||' MB'"); disco $(mb "$(disk)") MB"

# Depois do backup, a vida seguiu: eventos novos, um cliente removido e um bloqueio novo.
sql >/dev/null <<'SQL'
INSERT INTO "TimelineEvent"(id, action, description, metadata, "orgId") SELECT 'novo-'||g, 'CUSTOMER_UPDATED', 'criado depois do backup', '{"n":1}', '00000000-0000-4000-8000-00000000000'||(1+g%7) FROM generate_series(1, 500) g;
INSERT INTO "TimelineEvent"(id, action, description, metadata, "orgId") VALUES ('novo-bloqueio', 'EXECUTION_EVENT', 'novo', '{"eventType":"EXECUTION_BLOCKED","status":"blocked","reasonCode":"feature_not_in_plan"}', '00000000-0000-4000-8000-000000000001');
SQL
new="$(whole "id like 'novo-%'")"
missing="$(restore --org 00000000-0000-4000-8000-000000000002 | tee "$work/plan.log" | sed -n 's/.*FALTAM=//p')"
[ "$missing" -gt 0 ] || fail 'nada a devolver para a empresa 2'
others_before="$(whole "\"orgId\" <> '00000000-0000-4000-8000-000000000002'")"
refused 'o autorizado foi' restore --org 00000000-0000-4000-8000-000000000002 --execute --expected $((missing + 1)) --confirm-database ensaio --authorized-by ensaio
step 'Volta só da empresa 2' restore-org restore --org 00000000-0000-4000-8000-000000000002 --execute --expected "$missing" --confirm-database ensaio --authorized-by ensaio
[ "$others_before" = "$(whole "\"orgId\" <> '00000000-0000-4000-8000-000000000002'")" ] || fail 'a volta de uma empresa mexeu em outra'
row 'Isolamento' "$missing linhas da empresa 2; as outras empresas iguais"
missing="$(restore | sed -n 's/.*FALTAM=//p')"
kill_restore() { restore --execute --expected "$missing" --confirm-database ensaio --authorized-by ensaio & local p=$!
  for _ in $(seq 600); do [ "$(sql -c "select count(*) from pg_stat_activity where application_name='nexo-timeline-restore' and query like 'CALL pg_temp%'")" = 0 ] || break; sleep 0.1; done
  sleep "${KILL_RESTORE_AFTER:-0.2}"; sql -c "select pg_terminate_backend(pid) from pg_stat_activity where application_name='nexo-timeline-restore'" >/dev/null; wait "$p"; }
if step 'Volta derrubada à força no meio' restore-killed kill_restore; then fail 'a volta derrubada terminou antes da hora'; fi
left="$(restore | sed -n 's/.*FALTAM=//p')"; [ "$left" -gt 0 ] && [ "$left" -lt "$missing" ] || fail "a derrubada da volta não caiu no meio: faltavam $missing, faltam $left"
row 'Depois da volta derrubada' "$((missing - left)) devolvidas, faltam $left"
mark=$(temporary)
step 'Volta retomada até o fim' restore-all restore --execute --expected "$left" --confirm-database ensaio --authorized-by ensaio
no_temp volta "$mark"
[ "$(whole "id not like 'novo-%'")" = "$everything" ] || fail 'a Timeline devolvida não é igual à de antes da limpeza'
[ "$(whole "id like 'novo-%'")" = "$new" ] || fail 'eventos criados depois do backup mudaram'
[ "$(restore | sed -n 's/.*FALTAM=//p')" = 0 ] || fail 'ainda falta linha'
row 'Depois da volta' "Timeline igual à de antes da limpeza, linha a linha; 501 eventos criados depois do backup intactos; 0 duplicadas"

# Cliente removido e linha alterada depois do backup.
execute "$expected" > "$work/again.log" 2>&1
sql -c "update \"TimelineEvent\" set \"customerId\" = null where \"customerId\" = '10000000-0000-4000-8000-000000000000'" -c "delete from \"Customer\" where id = '10000000-0000-4000-8000-000000000000'"
missing="$(restore --org 00000000-0000-4000-8000-000000000001 | sed -n 's/.*FALTAM=//p')"
restore --org 00000000-0000-4000-8000-000000000001 --execute --expected "$missing" --confirm-database ensaio --authorized-by ensaio > "$work/customer.log" 2>&1
grep -Eq 'sem_cliente=[1-9]' "$work/customer.log" || fail 'a volta deveria tratar o cliente removido'
row 'Cliente removido depois do backup' 'linhas voltam sem o vínculo; o cliente não reaparece'
echo 'ENSAIO COMPLETO'

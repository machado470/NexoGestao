#!/usr/bin/env bash
# P2.4 — protocolo A/B/B/A com dois BFFs em pilha DESCARTÁVEL (runner do GitHub ou máquina local).
# Reaproveita seed.mjs, load.mjs, sample*.{cjs,sh}, report.mjs, compare.mjs e session-check.mjs.
# Não publica, não implanta e não toca em ambientes reais.
#
# Uso: REF=<sha> CAND=<sha> RESULT_DIR=<dir> [PROFILE=official|reduced] [SUSTAINED=1] bash tools/luma-scale/run-p24.sh
#   official: STAGES=10,50,100,500,1000, 60 s por patamar (critério da P2.3/P2.4) + compare.mjs.
#   reduced:  STAGES=10,50, 30 s por patamar; só valida o executor e as sessões (sem compare).
#
# Robustez (P2.4.1):
# - cada serviço roda em grupo de processos próprio (setsid); o encerramento mata o grupo inteiro,
#   espera e força, e confere que as portas ficaram livres antes da rodada seguinte;
# - toda espera tem prazo; falha registra a etapa, o código de saída e o fim do log do serviço;
# - uma rodada com falha não derruba as outras, mas o roteiro termina com código ≠ 0;
# - run.log (etapas com horário), status.tsv (rodada/etapa/código) e diagnostics/ ficam no resultado.
set -uo pipefail
: "${REF:?}" "${CAND:?}" "${RESULT_DIR:?}"
PROFILE="${PROFILE:-official}"
# P2.5: variantes da candidata (opções só na pilha descartável). Referência sempre com os padrões.
REF_API_ENV="${REF_API_ENV:-}"; REF_WEB_ENV="${REF_WEB_ENV:-}"
P26_A1="LUMA_COMPOSITE_READS=true"
case "${VARIANT:-none}" in
  none) CAND_API_ENV="${CAND_API_ENV:-}"; CAND_WEB_ENV="${CAND_WEB_ENV:-}" ;;
  # P2.6: cada evolução isolada (a referência recebe tudo o que vem antes dela).
  r1) REF_WEB_ENV="$P26_A1"; CAND_API_ENV=""; CAND_WEB_ENV="$P26_A1 LUMA_BATCH_READS=true" ;;
  adm) REF_WEB_ENV="$P26_A1 LUMA_BATCH_READS=true"; CAND_API_ENV="LUMA_API_ADMISSION_ENABLED=true"; CAND_WEB_ENV="$P26_A1 LUMA_BATCH_READS=true LUMA_GATE_MODE=v2" ;;
  full) CAND_API_ENV="LUMA_API_ADMISSION_ENABLED=true"; CAND_WEB_ENV="$P26_A1 LUMA_BATCH_READS=true LUMA_GATE_MODE=v2" ;;
  a) CAND_API_ENV=""; CAND_WEB_ENV="LUMA_COMPOSITE_READS=true" ;;
  # ab/abc: históricas (P2.5). O B1 (LUMA_API_BUDGET_ENABLED) foi removido na P2.6: em commits atuais a
  # variável é ignorada; servem só para reproduzir a P2.5 em commits anteriores a ela.
  ab) CAND_API_ENV="LUMA_API_BUDGET_ENABLED=true"; CAND_WEB_ENV="LUMA_COMPOSITE_READS=true" ;;
  abc) CAND_API_ENV="LUMA_API_BUDGET_ENABLED=true"; CAND_WEB_ENV="LUMA_COMPOSITE_READS=true LUMA_GATE_MODE=v2" ;;
  *) echo "VARIANT inválida: $VARIANT" >&2; exit 2 ;;
esac
root="$(pwd)"; tools="$root/tools/luma-scale"; out="$RESULT_DIR"; mkdir -p "$out/diagnostics"
log="$out/run.log"; status="$out/status.tsv"; : > "$status"
say() { echo "[$(date -u +%FT%T.%3NZ)] $*" | tee -a "$log"; }
mark() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$status"; }
trap 'say "ERRO linha $LINENO: $BASH_COMMAND (código $?)"' ERR

cpus=$(nproc); app_cpus="0,1"; gen_cpus="0,1"; [ "$cpus" -ge 3 ] && gen_cpus="2-$((cpus - 1))"
{ echo "nproc=$cpus app=$app_cpus gen=$gen_cpus profile=$PROFILE"; free -m; cat /sys/fs/cgroup/cpu.max 2>/dev/null || true; node -v; docker --version; } > "$out/host.txt" 2>&1
case "$PROFILE" in
  official) load_env=(STAGES=10,50,100,500,1000 STAGE_MS=60000 THINK_MS=20000) ;;
  # P2.6: capacidade operacional por patamares intermediários (não substitui o perfil oficial).
  capacity) load_env=(STAGES=100,200,300,400,500,700,1000 STAGE_MS=60000 THINK_MS=20000) ;;
  reduced) load_env=(STAGES=10,50 STAGE_MS=30000 THINK_MS=20000) ;;
  *) echo "PROFILE inválido: $PROFILE" >&2; exit 2 ;;
esac
export REDIS_PASSWORD=disposable-redis-password
DB_URL="postgresql://nexo_scale:disposable-scale-password@127.0.0.1:55439/nexo_scale"
REDIS_URL_LOCAL="redis://:$REDIS_PASSWORD@127.0.0.1:56379"
JWT=disposable-scale-jwt-secret-at-least-32-characters
key="$(openssl rand -hex 32)"
groups=()
created_trees=() # só as árvores criadas por esta execução são removidas no fim

start_group() { # $1 arquivo de log, resto: comando. Novo grupo de processos; registra o PGID.
  local file="$1"; shift
  setsid "$@" > "$file" 2>&1 < /dev/null &
  groups+=("$!")
}

# Qualquer escuta nas portas da pilha (127.0.0.1, 0.0.0.0, *, ::) conta como ocupada; a API escuta em 0.0.0.0.
ports_free() { ! ss -Hltn 2>/dev/null | awk '{print $4}' | grep -qE ':(3000|3010|3011|55439|56379)$'; }

stop_stack() {
  local pg
  for pg in "${groups[@]:-}"; do [ -n "$pg" ] && kill -TERM -- "-$pg" 2>/dev/null; done
  for _ in $(seq 1 20); do
    local alive=0
    for pg in "${groups[@]:-}"; do [ -n "$pg" ] && kill -0 -- "-$pg" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break; sleep 0.5
  done
  for pg in "${groups[@]:-}"; do [ -n "$pg" ] && kill -KILL -- "-$pg" 2>/dev/null; done
  groups=()
  docker rm -f p2db p2redis >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do ports_free && return 0; sleep 0.5; done
  say "portas ainda ocupadas após encerramento"; ss -ltnp > "$out/diagnostics/ports-$(date +%s).txt" 2>&1 || true
  return 1
}

final() {
  local code=$?
  say "encerrando pilha (código do roteiro $code)"
  stop_stack || true
  { date -u; free -m; docker ps -a; ps -eo pid,pgid,rss,etime,cmd --sort=-rss | head -25; dmesg 2>/dev/null | tail -40; } \
    > "$out/diagnostics/final.txt" 2>&1
  for dir in "${created_trees[@]:-}"; do [ -n "$dir" ] && git worktree remove --force "$dir" >/dev/null 2>&1; done
}
trap final EXIT
trap 'say "sinal recebido (INT/TERM/HUP)"; exit 130' INT TERM HUP

wait_until() { # $1 descrição, $2 prazo em s, $3 log do serviço, resto: teste
  local what="$1" limit="$2" file="$3"; shift 3
  local start=$SECONDS
  until "$@" >/dev/null 2>&1; do
    if (( SECONDS - start >= limit )); then
      say "prazo de ${limit}s esgotado: $what"; [ -f "$file" ] && tail -40 "$file" | tee -a "$log" >/dev/null
      return 1
    fi
    sleep 1
  done
  say "pronto: $what ($((SECONDS - start)) s)"
}
api_up() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/v1/me)" = 401 ]; }
bff_up() { curl -s -o /dev/null "http://127.0.0.1:$1/"; }

build() { # $1 sha → árvore compilada em $root/../tree-$1
  local dir="$root/../tree-$1"
  local t; for t in "${created_trees[@]:-}"; do [ "$t" = "$dir" ] && return 0; done
  if [ -e "$dir" ]; then say "$dir já existe e não foi criada por esta execução; não será usada nem removida"; return 1; fi
  say "compilando $1"
  git worktree add --detach "$dir" "$1" >> "$log" 2>&1 || return 1
  created_trees+=("$dir")
  ( cd "$dir" && corepack enable && pnpm install --frozen-lockfile \
    && pnpm --dir apps/api exec prisma generate --schema ../../prisma/schema.prisma \
    && pnpm --dir apps/api run build && pnpm --dir apps/web run build ) > "$out/diagnostics/build-$1.log" 2>&1
}

run_once() { # $1 rótulo, $2 sha, resto: ambiente extra da carga
  local label="$1" sha="$2"; shift 2
  local dir="$root/../tree-$sha" w="$out/$label"; mkdir -p "$w"
  say "== rodada $label ($sha)"
  stop_stack || { mark "$label" ports 1; return 1; }
  docker run -d --name p2db -p 127.0.0.1:55439:5432 -e POSTGRES_USER=nexo_scale -e POSTGRES_DB=nexo_scale \
    -e POSTGRES_PASSWORD=disposable-scale-password --cpuset-cpus "$app_cpus" postgres:16-alpine \
    -c shared_preload_libraries=pg_stat_statements >> "$log" 2>&1 || { mark "$label" postgres 1; return 1; }
  docker run -d --name p2redis -p 127.0.0.1:56379:6379 --cpuset-cpus "$app_cpus" redis:7-alpine \
    redis-server --requirepass "$REDIS_PASSWORD" >> "$log" 2>&1 || { mark "$label" redis 1; return 1; }
  wait_until "postgres" 90 /dev/null docker exec p2db pg_isready -U nexo_scale -d nexo_scale || { mark "$label" postgres 1; return 1; }
  ( cd "$dir/apps/api" && DATABASE_URL="$DB_URL" pnpm exec prisma migrate deploy --schema ../../prisma/schema.prisma ) \
    > "$w/migrate.log" 2>&1 || { mark "$label" migrate 1; return 1; }
  JWT_SECRET=$JWT node "$tools/seed.mjs" "${USERS:-1000}" 10 "$w" > "$w/seed.log" 2>&1 || { mark "$label" seed 1; return 1; }
  docker exec -i p2db psql -q -U nexo_scale -d nexo_scale -v ON_ERROR_STOP=1 < "$w/seed.sql" >> "$w/seed.log" 2>&1 \
    || { mark "$label" seed 1; return 1; }
  local common=(NODE_ENV=development JWT_SECRET=$JWT LUMA_CHAT_ENABLED=true LUMA_INGRESS_ENABLED=true LUMA_REPLICAS=2)
  local api_extra=() web_extra=()
  case "$label" in
    b*|sustained-b) read -r -a api_extra <<< "${CAND_API_ENV:-}"; read -r -a web_extra <<< "${CAND_WEB_ENV:-}" ;;
    *) read -r -a api_extra <<< "${REF_API_ENV:-}"; read -r -a web_extra <<< "${REF_WEB_ENV:-}" ;;
  esac
  say "variante $label: api=[${api_extra[*]:-}] web=[${web_extra[*]:-}]"
  ( cd "$dir/apps/api" && start_group "$w/api.log" env "${common[@]}" "${api_extra[@]}" PORT=3000 API_PORT=3000 DATABASE_URL="$DB_URL" \
    REDIS_URL="$REDIS_URL_LOCAL" LUMA_USAGE_STORAGE=redis WHATSAPP_PROVIDER=disabled STRIPE_ENABLED=false \
    FRONTEND_URL=http://127.0.0.1:3010 CORS_ORIGINS=http://127.0.0.1:3010 THROTTLE_STORAGE=memory \
    LUMA_MAX_QUESTIONS_PER_USER_PER_DAY=500 LUMA_MAX_QUESTIONS_PER_ORG_PER_DAY=50000 LUMA_MAX_READS_PER_ORG_PER_DAY=500000 \
    NEXO_INTERNAL_AUTH_MODE=observe NEXO_INTERNAL_AUTH_KEYS="scale1:$key" METRICS="$w/api.metrics" \
    NODE_OPTIONS="--require=$tools/sample.cjs --require=$tools/sample-session.cjs" \
    taskset -c "$app_cpus" node dist/main.js; echo "${groups[-1]}" > "$w/.api.pgid" )
  groups+=("$(cat "$w/.api.pgid")")
  wait_until "api" 180 "$w/api.log" api_up || { mark "$label" api 1; return 1; }
  local bff port
  for bff in web:3010 web2:3011; do
    port="${bff#*:}"
    ( cd "$dir/apps/web" && start_group "$w/${bff%%:*}.log" env "${common[@]}" "${web_extra[@]}" PORT="$port" \
      NEXO_API_URL=http://127.0.0.1:3000/v1 NEXO_INTERNAL_AUTH_KEY_ID=scale1 NEXO_INTERNAL_AUTH_SECRET="$key" \
      NEXO_INTERNAL_AUTH_SIGNING=true METRICS="$w/${bff%%:*}.metrics" NODE_OPTIONS="--require=$tools/sample.cjs" \
      taskset -c "$app_cpus" node dist/index.js; echo "${groups[-1]}" > "$w/.${bff%%:*}.pgid" )
    groups+=("$(cat "$w/.${bff%%:*}.pgid")")
    wait_until "${bff%%:*}" 120 "$w/${bff%%:*}.log" bff_up "$port" || { mark "$label" "${bff%%:*}" 1; return 1; }
  done
  sleep 7
  docker exec p2db psql -q -U nexo_scale -d nexo_scale -c "create extension if not exists pg_stat_statements; select pg_stat_statements_reset();" >> "$log" 2>&1 || true
  ( start_group "$w/db.metrics" bash "$tools/sample-db.sh"; echo "${groups[-1]}" > "$w/.db.pgid" )
  groups+=("$(cat "$w/.db.pgid")")
  say "carga $label: ${load_env[*]} $*"
  local code=0 timer=()
  [ -x /usr/bin/time ] && timer=(/usr/bin/time -v)
  ( cd "$w" && env LOAD_SEED=1427 WEB_URL=http://127.0.0.1:3010 LUMA_SECOND_LOCAL_BFF=1 TOKENS="$w/tokens.json" \
    OUT="$w/result.json" "${load_env[@]}" "$@" "${timer[@]}" taskset -c "$gen_cpus" node "$tools/load.mjs" ) \
    > "$w/load.log" 2> "$w/load.stderr" || code=$?
  mark "$label" load "$code"
  (( code > 128 )) && say "gerador encerrado por sinal $((code - 128))"
  for pg in $(cat "$w"/.*.pgid 2>/dev/null); do kill -0 -- "-$pg" 2>/dev/null || say "serviço do grupo $pg saiu durante a carga"; done
  docker exec p2db psql -tA -U nexo_scale -d nexo_scale -c "select calls, round(mean_exec_time::numeric,2), round(total_exec_time::numeric,1), left(regexp_replace(query, '\s+', ' ', 'g'), 120) from pg_stat_statements order by total_exec_time desc limit 15" \
    > "$w/pg-top.txt" 2>&1 || true
  sleep 3
  local ok=0
  if [ -f "$w/result.json" ]; then
    node "$tools/report.mjs" "$w" > "$out/$label.json" 2> "$w/report.stderr"; local rc=$?; mark "$label" report "$rc"; (( rc )) && ok=1
  else
    mark "$label" report missing; ok=1
  fi
  LUMA_API_DIR="$dir/apps/api" DATABASE_URL="$DB_URL" NODE_ENV=development node "$tools/session-check.mjs" > "$w/session-check.log" 2>&1
  local sc=$?; mark "$label" session-check "$sc"; (( sc )) && ok=1
  (( code )) && ok=1
  rm -f "$w/tokens.json" "$w/seed.sql" "$w"/.*.pgid
  return $ok
}

failed=0
build "$REF" || { say "falha ao compilar $REF"; mark build "$REF" 1; exit 1; }
build "$CAND" || { say "falha ao compilar $CAND"; mark build "$CAND" 1; exit 1; }
echo "ordem: a1=$REF b1=$CAND b2=$CAND a2=$REF perfil=$PROFILE variante=${VARIANT:-none} ref=[api:$REF_API_ENV web:$REF_WEB_ENV] cand=[api:$CAND_API_ENV web:$CAND_WEB_ENV]" > "$out/order.txt"
run_once a1 "$REF" || failed=1
run_once b1 "$CAND" || failed=1
run_once b2 "$CAND" || failed=1
[ "${SUSTAINED:-0}" = 1 ] && [ "$PROFILE" = official ] && { run_once sustained-b "$CAND" STAGES=1000 STAGE_MS=300000 || failed=1; }
run_once a2 "$REF" || failed=1
[ "${SUSTAINED:-0}" = 1 ] && [ "$PROFILE" = official ] && { run_once sustained-a "$REF" STAGES=1000 STAGE_MS=300000 || failed=1; }
if [ "$PROFILE" = capacity ]; then
  if node "$tools/capacity.mjs" "$out/a1.json" "$out/b1.json" "$out/b2.json" "$out/a2.json" > "$out/capacity.json" 2> "$out/capacity.stderr"; then
    mark capacity all 0
  else
    mark capacity all 1; failed=1
  fi
fi
if [ "$PROFILE" = official ]; then
  if node "$tools/compare.mjs" "$out/a1.json" "$out/b1.json" "$out/b2.json" "$out/a2.json" > "$out/compare.json" 2> "$out/compare.stderr"; then
    mark compare all 0
  else
    mark compare all 1; failed=1
  fi
fi
say "fim (falhas=$failed)"
exit $failed

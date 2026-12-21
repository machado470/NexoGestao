#!/usr/bin/env bash
# P2.4 — protocolo A/B/B/A com dois BFFs em pilha DESCARTÁVEL (runner do GitHub, execução manual).
# Reaproveita load.mjs, seed.mjs, sample*.{cjs,sh}, report.mjs e compare.mjs. Não publica nem implanta nada.
# Uso: REF=<sha> CAND=<sha> RESULT_DIR=<dir> [SUSTAINED=1] bash tools/luma-scale/run-p24.sh
# Processos de aplicação em CPUs 0,1 e gerador na CPU restante quando houver (taskset); registra a topologia.
set -euo pipefail
: "${REF:?}" "${CAND:?}" "${RESULT_DIR:?}"
root="$(pwd)"; tools="$root/tools/luma-scale"; out="$RESULT_DIR"; mkdir -p "$out"
cpus=$(nproc); app_cpus="0,1"; gen_cpus="0,1"; [ "$cpus" -ge 3 ] && gen_cpus="2-$((cpus - 1))"
{ echo "nproc=$cpus app=$app_cpus gen=$gen_cpus"; cat /sys/fs/cgroup/cpu.max 2>/dev/null || true; node -v; } > "$out/host.txt"
export REDIS_PASSWORD=disposable-redis-password
DB_URL="postgresql://nexo_scale:disposable-scale-password@127.0.0.1:55439/nexo_scale?schema=public"
key="$(openssl rand -hex 32)"
pids=()

stop_stack() {
  for pid in "${pids[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  pids=()
  docker rm -f p2db p2redis >/dev/null 2>&1 || true
}
trap stop_stack EXIT

build() { # $1 sha → árvore compilada em $root/../tree-$1
  local dir="$root/../tree-$1"
  [ -d "$dir" ] && return 0
  git worktree add --detach "$dir" "$1" >/dev/null
  (cd "$dir" && corepack enable >/dev/null 2>&1; pnpm install --frozen-lockfile >/dev/null \
    && pnpm --dir apps/api exec prisma generate --schema ../../prisma/schema.prisma >/dev/null \
    && pnpm --dir apps/api run build >/dev/null && pnpm --dir apps/web run build >/dev/null)
}

run_once() { # $1 rótulo, $2 sha, $3 extra de ambiente da carga
  local label="$1" dir="$root/../tree-$2" w="$out/$1"; mkdir -p "$w"
  stop_stack
  docker run -d --name p2db -p 127.0.0.1:55439:5432 -e POSTGRES_USER=nexo_scale -e POSTGRES_DB=nexo_scale \
    -e POSTGRES_PASSWORD=disposable-scale-password --cpuset-cpus "$app_cpus" postgres:16-alpine \
    -c shared_preload_libraries=pg_stat_statements >/dev/null
  docker run -d --name p2redis -p 127.0.0.1:56379:6379 --cpuset-cpus "$app_cpus" redis:7-alpine \
    redis-server --requirepass "$REDIS_PASSWORD" >/dev/null
  until docker exec p2db pg_isready -U nexo_scale >/dev/null 2>&1; do sleep 1; done
  (cd "$dir/apps/api" && DATABASE_URL="$DB_URL" pnpm exec prisma migrate deploy --schema ../../prisma/schema.prisma >/dev/null)
  JWT_SECRET=disposable-scale-jwt-secret-at-least-32-characters node "$tools/seed.mjs" "${USERS:-1000}" 10 "$w"
  docker exec -i p2db psql -q -U nexo_scale -d nexo_scale -v ON_ERROR_STOP=1 < "$w/seed.sql"
  local common=(NODE_ENV=development JWT_SECRET=disposable-scale-jwt-secret-at-least-32-characters
    LUMA_CHAT_ENABLED=true LUMA_INGRESS_ENABLED=true LUMA_REPLICAS=2)
  (cd "$dir/apps/api" && env "${common[@]}" PORT=3000 API_PORT=3000 DATABASE_URL="$DB_URL" \
    REDIS_URL="redis://:$REDIS_PASSWORD@127.0.0.1:56379" LUMA_USAGE_STORAGE=redis WHATSAPP_PROVIDER=disabled \
    STRIPE_ENABLED=false FRONTEND_URL=http://127.0.0.1:3010 CORS_ORIGINS=http://127.0.0.1:3010 \
    LUMA_MAX_QUESTIONS_PER_USER_PER_DAY=500 LUMA_MAX_QUESTIONS_PER_ORG_PER_DAY=50000 LUMA_MAX_READS_PER_ORG_PER_DAY=500000 \
    NEXO_INTERNAL_AUTH_MODE=observe NEXO_INTERNAL_AUTH_KEYS="scale1:$key" METRICS="$w/api.metrics" \
    NODE_OPTIONS="--require=$tools/sample.cjs --require=$tools/sample-session.cjs" \
    taskset -c "$app_cpus" node dist/main.js > "$w/api.log" 2>&1) & pids+=($!)
  until curl -sf -o /dev/null http://127.0.0.1:3000/v1/health 2>/dev/null || curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/v1/me | grep -q 401; do sleep 1; done
  for bff in web:3010 web2:3011; do
    (cd "$dir/apps/web" && env "${common[@]}" PORT="${bff#*:}" NEXO_API_URL=http://127.0.0.1:3000/v1 \
      NEXO_INTERNAL_AUTH_KEY_ID=scale1 NEXO_INTERNAL_AUTH_SECRET="$key" NEXO_INTERNAL_AUTH_SIGNING=true \
      METRICS="$w/${bff%%:*}.metrics" NODE_OPTIONS="--require=$tools/sample.cjs" \
      taskset -c "$app_cpus" node dist/index.js > "$w/${bff%%:*}.log" 2>&1) & pids+=($!)
  done
  for port in 3010 3011; do until curl -s -o /dev/null "http://127.0.0.1:$port/"; do sleep 1; done; done
  sleep 7
  docker exec p2db psql -q -U nexo_scale -d nexo_scale -c "create extension if not exists pg_stat_statements; select pg_stat_statements_reset();" >/dev/null || true
  bash "$tools/sample-db.sh" > "$w/db.metrics" 2>/dev/null & pids+=($!)
  (cd "$w" && env LOAD_SEED=1427 WEB_URL=http://127.0.0.1:3010 LUMA_SECOND_LOCAL_BFF=1 TOKENS="$w/tokens.json" \
    OUT="$w/result.json" $3 taskset -c "$gen_cpus" node "$tools/load.mjs" > "$w/load.log" 2>&1) || true
  sleep 3
  node "$tools/report.mjs" "$w" > "$out/$label.json"
  (cd "$dir/apps/api" && DATABASE_URL="$DB_URL" REDIS_URL="redis://:$REDIS_PASSWORD@127.0.0.1:56379" \
    node "$tools/session-check.mjs" > "$w/session-check.log" 2>&1) || echo "session-check falhou" >> "$w/session-check.log"
  rm -f "$w/tokens.json" "$w/seed.sql"
}

build "$REF"; build "$CAND"
echo "ordem: a1=$REF b1=$CAND b2=$CAND a2=$REF" > "$out/order.txt"
run_once a1 "$REF" ""
run_once b1 "$CAND" ""
run_once b2 "$CAND" ""
[ "${SUSTAINED:-0}" = 1 ] && run_once sustained-b "$CAND" "STAGES=1000 STAGE_MS=300000"
run_once a2 "$REF" ""
[ "${SUSTAINED:-0}" = 1 ] && run_once sustained-a "$REF" "STAGES=1000 STAGE_MS=300000"
node "$tools/compare.mjs" "$out/a1.json" "$out/b1.json" "$out/b2.json" "$out/a2.json" > "$out/compare.txt" 2>&1 \
  && echo "compare=ok" >> "$out/order.txt" || echo "compare=falhou" >> "$out/order.txt"

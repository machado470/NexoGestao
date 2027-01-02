#!/usr/bin/env bash
# L1-D1.1 — teste de escala e resiliência da Luma em pilha Compose DESCARTÁVEL (runner do CI).
# Nada aqui toca homologação ou produção. Critérios de interrupção: docs/operations/luma-escala.md §2.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$(mktemp -d "${TMPDIR:-/tmp}/luma-scale-XXXXXX")"
export COMPOSE_PROJECT_NAME="lumascale$(date +%s)"
export NEXO_ENV_FILE="$work/compose.env"
compose=(docker compose --project-name "$COMPOSE_PROJECT_NAME" --env-file "$NEXO_ENV_FILE" -f docker-compose.prod.yml)
cleanup() {
  "${compose[@]}" logs --no-color api > "$work/api.log" 2>&1 || true
  "${compose[@]}" logs --no-color web > "$work/web.log" 2>&1 || true
  mkdir -p "${RESULT_DIR:-/tmp/luma-scale-result}"
  # Sem tokens nem SQL (mesmo descartáveis): só resultados, amostras e logs.
  cp "$work"/load-result.json "$work"/*.log "$work"/samples.tsv "${RESULT_DIR:-/tmp/luma-scale-result}/" 2>/dev/null || true
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT
key="$(openssl rand -hex 32)"
cat > "$NEXO_ENV_FILE" <<ENV
POSTGRES_USER=nexo_scale
POSTGRES_PASSWORD=disposable-scale-password
POSTGRES_DB=nexo_scale
DATABASE_URL=postgresql://nexo_scale:disposable-scale-password@postgres:5432/nexo_scale?schema=public
REDIS_PASSWORD=disposable-redis-password
REDIS_URL=redis://:disposable-redis-password@redis:6379
JWT_SECRET=disposable-scale-jwt-secret-at-least-32-characters
STRIPE_ENABLED=false
DOMAIN=nexo.test
TLS_CERT_DIR=$work
HTTP_PORT=0
HTTPS_PORT=0
VITE_API_URL=https://api.nexo.test
APP_URL=https://app.nexo.test
FRONTEND_URL=https://app.nexo.test
CORS_ORIGINS=https://app.nexo.test
WHATSAPP_PROVIDER=disabled
LUMA_CHAT_ENABLED=true
LUMA_USAGE_STORAGE=redis
LUMA_MAX_QUESTIONS_PER_USER_PER_DAY=500
LUMA_MAX_QUESTIONS_PER_ORG_PER_DAY=50000
LUMA_MAX_READS_PER_ORG_PER_DAY=500000
NEXO_INTERNAL_AUTH_MODE=observe
NEXO_INTERNAL_AUTH_KEYS=scale1:$key
NEXO_INTERNAL_AUTH_KEY_ID=scale1
NEXO_INTERNAL_AUTH_SECRET=$key
NEXO_INTERNAL_AUTH_SIGNING=true
ENV
chmod 600 "$NEXO_ENV_FILE"
"${compose[@]}" build api web migrate
"${compose[@]}" up -d --wait postgres redis
"${compose[@]}" run --rm migrate
"${compose[@]}" up -d --wait --wait-timeout 300 api web
JWT_SECRET=disposable-scale-jwt-secret-at-least-32-characters node tools/luma-scale/seed.mjs "${USERS:-1000}" 10 "$work"
"${compose[@]}" exec -T postgres psql -q -U nexo_scale -d nexo_scale -v ON_ERROR_STOP=1 < "$work/seed.sql"
cp tools/luma-scale/load.mjs tools/luma-scale/probe.mjs tools/luma-scale/session.mjs "$work/"
net="$(docker network ls --format '{{.Name}}' | grep "^${COMPOSE_PROJECT_NAME}_" | head -1)"
runner=(docker run --rm --network "$net" -v "$work:/work" -e STAGES -e STAGE_MS -e THINK_MS -e LOAD_SEED node:22-alpine)

# Amostras de recursos a cada 5 s: CPU/memória dos contêineres, memória e chaves do Redis, conexões do PostgreSQL.
sample() {
  printf 'ts\tcontainer\tcpu\tmem\n' > "$work/samples.tsv"
  while true; do
    ts=$(date +%s)
    docker stats --no-stream --format "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}" | grep "$COMPOSE_PROJECT_NAME" | sed "s/^/$ts\t/" >> "$work/samples.tsv" || true
    redis=$("${compose[@]}" exec -T redis redis-cli -a disposable-redis-password --no-auth-warning INFO memory 2>/dev/null | grep -E '^used_memory:' | cut -d: -f2 | tr -d '\r' || true)
    keys=$("${compose[@]}" exec -T redis redis-cli -a disposable-redis-password --no-auth-warning --scan --pattern '*luma*' 2>/dev/null | wc -l || true)
    pg=$("${compose[@]}" exec -T postgres psql -tA -U nexo_scale -d nexo_scale -c 'select count(*) from pg_stat_activity' 2>/dev/null || true)
    printf '%s\tredis\t-\tused_memory=%s luma_keys=%s\n%s\tpostgres\t-\tconnections=%s\n' "$ts" "$redis" "$keys" "$ts" "$pg" >> "$work/samples.tsv"
    sleep 5
  done
}
sample & sampler=$!

"${runner[@]}" node /work/load.mjs | tee "$work/load.log"
kill $sampler || true

# ── Análise (sem dados privados): motivos das recusas da Luma e pico de recursos por contêiner ──
"${compose[@]}" logs --no-color web > "$work/web-load.log" 2>&1 || true
"${compose[@]}" logs --no-color api > "$work/api-load.log" 2>&1 || true
{
  echo "ANALYSIS luma.ask=$(grep -c 'luma.ask' "$work/web-load.log" || true)"
  echo "ANALYSIS outcomes $(grep -o '"outcome": *"[a-z_]*"' "$work/web-load.log" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
  echo "ANALYSIS admission $(grep -o '"admission": *"[a-z_]*"' "$work/web-load.log" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
  echo "ANALYSIS breaker $(grep -o '"breaker": *"[a-z_]*"' "$work/web-load.log" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
  echo "ANALYSIS dedup $(grep -o '"readsDeduplicated": *[0-9]*' "$work/web-load.log" | cut -d: -f2 | tr -d ' ' | paste -sd+ | bc 2>/dev/null || echo 0)"
  echo "ANALYSIS resources_lines $(grep -c 'luma.resources' "$work/web-load.log" || true)"
  grep -A40 'luma.resources' "$work/web-load.log" | grep -E '"(refused|breaker|reads|capability|infra)[^"]*": *[0-9]+' | tr -s ' ' | sort | uniq -c | head -20 | sed 's/^/ANALYSIS counter /'
  awk -F'\t' 'NR>1 && $3!="-" { gsub("%","",$3); split($4,m," "); v=m[1]; u=v; gsub(/[0-9.]/,"",u); gsub(/[^0-9.]/,"",v); mb=(u=="GiB")?v*1024:(u=="KiB")?v/1024:v; if($3>cpu[$2]) cpu[$2]=$3; if(mb>mem[$2]) mem[$2]=mb } END { for (c in cpu) printf "ANALYSIS peak %s cpu=%s%% mem=%.0fMiB\n", c, cpu[c], mem[c] }' "$work/samples.tsv"
  awk -F'\t' '$2=="redis" { split($4,a," "); split(a[1],m,"="); split(a[2],k,"="); if (m[2]+0>mm) mm=m[2]+0; if (k[2]+0>kk) kk=k[2]+0 } $2=="postgres" { split($4,p,"="); if (p[2]+0>pp) pp=p[2]+0 } END { printf "ANALYSIS redis_used_memory_peak=%d luma_keys_peak=%d postgres_connections_peak=%d\n", mm, kk, pp }' "$work/samples.tsv"
} | tee "$work/resilience.log"

# ── Resiliência (cada falha, depois recuperação) ──
probe() { "${runner[@]}" node /work/probe.mjs "$@" | tee -a "$work/resilience.log"; }
probe "normal" 1
"${compose[@]}" stop redis; probe "redis_fora" 1; "${compose[@]}" start redis; probe "redis_recuperado" 120000 1
"${compose[@]}" stop postgres; probe "postgres_fora" 1; "${compose[@]}" start postgres; sleep 5; probe "postgres_recuperado" 120000 1
"${compose[@]}" stop api; probe "api_fora" 1; "${compose[@]}" start api; probe "api_recuperada" 180000 1
"${compose[@]}" restart web; probe "web_reiniciado" 120000 1
"${compose[@]}" restart api; probe "api_reiniciada" 180000 1
sleep 35
gi=$("${compose[@]}" exec -T redis redis-cli -a disposable-redis-password --no-auth-warning ZCARD 'nexogestao:production:luma:v1:gi:{luma-global}' < /dev/null | tr -d '\r')
echo "GLOBAL_SLOTS_AFTER_LEASE ${gi:-0}" | tee -a "$work/resilience.log"

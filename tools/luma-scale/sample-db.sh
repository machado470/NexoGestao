#!/usr/bin/env bash
# Executar apenas no perfil local descartável, uma linha por amostra em db.metrics.
set -eu
db() { docker exec p2db psql -tA -U nexo_scale -c "$1"; }
export REDISCLI_AUTH="${REDIS_PASSWORD:?}"
redis() { docker exec -e REDISCLI_AUTH p2redis redis-cli "$@"; }
while true; do
  now=$(date +%s%3N)
  pg=$(db "select count(*)||' '||count(*) filter(where state='active') from pg_stat_activity where datname=current_database()")
  memory=$(redis info memory | awk -F: '/^used_memory:/{print int($2/1024)}')
  slots=$(redis zcard 'nexogestao:development:luma:v1:gi:{luma-global}')
  keys=$(redis dbsize)
  echo "$now $pg $memory $slots $keys"
  sleep 4
done

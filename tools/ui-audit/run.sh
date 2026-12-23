#!/usr/bin/env bash
# F1 — sobe a pilha descartável (mesma do luma-scale) com o código do checkout e captura as telas.
# Uso: OUT=<dir> bash tools/ui-audit/run.sh   (runner do GitHub; não toca em ambientes reais)
set -uo pipefail
root="$(pwd)"; tools="$root/tools/luma-scale"; out="${OUT:?}"; mkdir -p "$out"
export REDIS_PASSWORD=disposable-redis-password
DB_URL="postgresql://nexo_scale:disposable-scale-password@127.0.0.1:55439/nexo_scale"
JWT=disposable-scale-jwt-secret-at-least-32-characters
key="$(openssl rand -hex 32)"
cleanup() { pkill -f "node dist/main.js" || true; pkill -f "node dist/index.js" || true; docker rm -f p2db p2redis >/dev/null 2>&1 || true; }
trap cleanup EXIT
corepack enable
pnpm install --frozen-lockfile > "$out/build.log" 2>&1 \
  && pnpm --dir apps/api exec prisma generate --schema ../../prisma/schema.prisma >> "$out/build.log" 2>&1 \
  && pnpm --dir apps/api run build >> "$out/build.log" 2>&1 && pnpm --dir apps/web run build >> "$out/build.log" 2>&1 || { tail -40 "$out/build.log"; exit 1; }
# F2 · Lote 12.1: atualização de uma instalação anterior (esquema da main + dados) com as migrações da PR, em Postgres isolado.
if [ "${SCRIPT:-}" = "lote121.mjs" ]; then
  {
    git fetch --depth=1 origin main >/dev/null 2>&1
    rm -rf /tmp/mainprisma && mkdir -p /tmp/mainprisma && git archive origin/main prisma | tar -x -C /tmp/mainprisma
    docker run -d --name pgup -p 127.0.0.1:55441:5432 -e POSTGRES_USER=nexo -e POSTGRES_DB=postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
    for _ in $(seq 1 60); do docker exec pgup pg_isready -U nexo -d postgres >/dev/null 2>&1 && break; sleep 1; done
    UP="postgresql://nexo@127.0.0.1:55441/postgres"
    echo "-- main: $(git rev-parse --short origin/main) migrações: $(ls /tmp/mainprisma/prisma/migrations | grep -c _)"
    (cd apps/api && DATABASE_URL="$UP" pnpm exec prisma migrate deploy --schema /tmp/mainprisma/prisma/schema.prisma 2>&1 | tail -3)
    docker exec -i pgup psql -q -U nexo -d postgres -v ON_ERROR_STOP=1 < tools/ui-audit/upgrade-seed.sql && echo "-- dados da instalação anterior gravados"
    (cd apps/api && DATABASE_URL="$UP" pnpm exec prisma migrate deploy --schema ../../prisma/schema.prisma 2>&1 | tail -6)
    (cd apps/api && pnpm exec prisma migrate diff --from-url "$UP" --to-schema-datamodel ../../prisma/schema.prisma --exit-code >/dev/null 2>&1; echo "-- drift_exit=$? (0 = banco atualizado igual ao esquema da PR)")
    docker exec -i pgup psql -At -U nexo -d postgres < tools/ui-audit/upgrade-check.sql 2>&1
    docker rm -f pgup >/dev/null 2>&1
  } > "$out/upgrade.log" 2>&1
  echo "==UPGRADE-INICIO=="; cat "$out/upgrade.log"; echo "==UPGRADE-FIM=="
fi
# F2 · Lote 7: testes de banco das consultas novas (Postgres isolado, descartado antes da pilha).
if [ -n "${RUN_SPECS:-}" ] && [ -f apps/api/src/commerce/sales-orders-list.postgres.spec.ts ]; then
  docker run -d --name pgspec -p 127.0.0.1:55439:5432 -e POSTGRES_USER=nexo -e POSTGRES_DB=postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
  for _ in $(seq 1 60); do docker exec pgspec pg_isready -U nexo -d postgres >/dev/null 2>&1 && break; sleep 1; done
  SPEC_URL="postgresql://nexo@127.0.0.1:55439/postgres"
  (cd apps/api && DATABASE_URL="$SPEC_URL" pnpm exec prisma migrate deploy --schema ../../prisma/schema.prisma >/dev/null 2>&1 \
    && SALES_LIST_TEST_DATABASE_URL="$SPEC_URL" RESTOCK_TEST_DATABASE_URL="$SPEC_URL" RETURNS_SALES_TEST_DATABASE_URL="$SPEC_URL" \
       PARTIAL_PAYMENTS_TEST_DATABASE_URL="$SPEC_URL" OS_AGENDA_TEST_DATABASE_URL="$SPEC_URL" TEAM_OPERATIONS_TEST_DATABASE_URL="$SPEC_URL" RELATIONSHIP_TEST_DATABASE_URL="$SPEC_URL" QUOTE_ORDER_TEST_DATABASE_URL="$SPEC_URL" NOTIFICATIONS_RELEVANCE_TEST_DATABASE_URL="$SPEC_URL" ACCOUNT_SECURITY_TEST_DATABASE_URL="$SPEC_URL" APPOINTMENT_SERIES_TEST_DATABASE_URL="$SPEC_URL" PURCHASE_PAYABLES_TEST_DATABASE_URL="$SPEC_URL" TREASURY_TEST_DATABASE_URL="$SPEC_URL" \
       PURCHASES_TEST_DATABASE_URL="$SPEC_URL" FINANCIAL_AUDIT_TEST_DATABASE_URL="$SPEC_URL" \
       pnpm exec jest --config jest.config.js --runInBand src/commerce/sales-orders-list.postgres.spec.ts src/commerce/restock.postgres.spec.ts src/commerce/sales-returns.postgres.spec.ts \
         $(ls src/auth/account-security.postgres.spec.ts src/notifications/notifications-relevance.postgres.spec.ts src/commerce/quote-order.postgres.spec.ts src/customers/relationship.postgres.spec.ts src/people/team-operations.postgres.spec.ts src/service-orders/os-agenda.postgres.spec.ts src/appointments/appointment-series.postgres.spec.ts src/finance/partial-payments.postgres.spec.ts src/finance/treasury.postgres.spec.ts src/commerce/purchase-payables.postgres.spec.ts src/commerce/purchases.postgres.spec.ts src/finance/financial-audit.postgres.spec.ts 2>/dev/null) 2>&1 | tail -80) | sed 's/^/[specs] /'
  docker rm -f pgspec >/dev/null 2>&1
fi
docker run -d --name p2db -p 127.0.0.1:55439:5432 -e POSTGRES_USER=nexo_scale -e POSTGRES_DB=nexo_scale -e POSTGRES_PASSWORD=disposable-scale-password postgres:16-alpine postgres -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=all >/dev/null
docker run -d --name p2redis -p 127.0.0.1:56379:6379 redis:7-alpine redis-server --requirepass "$REDIS_PASSWORD" >/dev/null
for _ in $(seq 1 60); do docker exec p2db pg_isready -U nexo_scale -d nexo_scale >/dev/null 2>&1 && break; sleep 1; done
(cd apps/api && DATABASE_URL="$DB_URL" pnpm exec prisma migrate deploy --schema ../../prisma/schema.prisma) > "$out/migrate.log" 2>&1 || { tail -30 "$out/migrate.log"; exit 1; }
JWT_SECRET=$JWT node "$tools/seed.mjs" 50 "${PER_ORG:-2}" "$out" > "$out/seed.log" 2>&1
docker exec -i p2db psql -q -U nexo_scale -d nexo_scale -v ON_ERROR_STOP=1 < "$out/seed.sql" >> "$out/seed.log" 2>&1 || { tail -20 "$out/seed.log"; exit 1; }
common=(NODE_ENV=development JWT_SECRET=$JWT LUMA_CHAT_ENABLED=true)
(cd apps/api && env "${common[@]}" PORT=3000 API_PORT=3000 DATABASE_URL="$DB_URL" REDIS_URL="redis://:$REDIS_PASSWORD@127.0.0.1:56379" \
  LUMA_USAGE_STORAGE=redis WHATSAPP_PROVIDER=disabled STRIPE_ENABLED=false FRONTEND_URL=http://127.0.0.1:3010 CORS_ORIGINS=http://127.0.0.1:3010 \
  NEXO_INTERNAL_AUTH_MODE=observe NEXO_INTERNAL_AUTH_KEYS="scale1:$key" nohup node dist/main.js > "$out/api.log" 2>&1 &)
for _ in $(seq 1 120); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/v1/me)" = 401 ] && break; sleep 1; done
# Web como na homologação: só a A1 ligada; demais opções experimentais desligadas.
(cd apps/web && env "${common[@]}" LUMA_COMPOSITE_READS=true PORT=3010 NEXO_API_URL=http://127.0.0.1:3000/v1 NEXO_INTERNAL_AUTH_KEY_ID=scale1 \
  NEXO_INTERNAL_AUTH_SECRET="$key" NEXO_INTERNAL_AUTH_SIGNING=true nohup node dist/index.js > "$out/web.log" 2>&1 &)
for _ in $(seq 1 120); do curl -s -o /dev/null http://127.0.0.1:3010/ && break; sleep 1; done
mkdir -p /tmp/pw && cp tools/ui-audit/*.mjs /tmp/pw/ && cd /tmp/pw && npm init -y >/dev/null && npm i --silent playwright@1.49.1 >/dev/null \
  && npx playwright install --with-deps chromium >/dev/null 2>&1 && BASE=http://127.0.0.1:3010 API=http://127.0.0.1:3000/v1 TOKENS="$out/tokens.json" OUT="$out/capturas" node "${SCRIPT:-capture.mjs}" \
  && { [ "${SCRIPT:-}" != "lote3.mjs" ] || { npx playwright install --with-deps webkit >/dev/null 2>&1 && ENGINE=webkit BASE=http://127.0.0.1:3010 TOKENS="$out/tokens.json" OUT="$out/capturas" node lote3.mjs || echo "webkit indisponível"; }; }
code=$?
# F2 · Lote 13: recursos ao final da auditoria (PostgreSQL, Redis, API e Web).
{
  echo "-- containers"; docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' p2db p2redis
  echo "-- processos"; ps -o pid,rss,etime,time,args -C node | grep -E "dist/(main|index).js" | awk '{printf "%s rss=%dMB etime=%s cpu=%s\n", $6, $2/1024, $3, $4}'
  echo "-- postgres"; docker exec p2db psql -At -U nexo_scale -d nexo_scale -c "select 'tamanho='||pg_size_pretty(pg_database_size('nexo_scale'))||' conexoes='||numbackends||' commits='||xact_commit||' rollbacks='||xact_rollback||' deadlocks='||deadlocks||' temp_bytes='||temp_bytes||' cache_hit='||round(100.0*blks_hit/nullif(blks_hit+blks_read,0),2) from pg_stat_database where datname='nexo_scale'"
  docker exec p2db psql -At -U nexo_scale -d nexo_scale -c "select 'max_conexoes_simultaneas_agora='||count(*) from pg_stat_activity where datname='nexo_scale'"
  docker exec p2db psql -At -U nexo_scale -d nexo_scale -c "select 'lentas>50ms: '||calls||'x '||round(mean_exec_time::numeric,1)||'ms '||left(regexp_replace(query,'\s+',' ','g'),140) from pg_stat_statements where mean_exec_time>50 order by mean_exec_time desc limit 8" 2>/dev/null
  echo "-- redis"; docker exec p2redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning INFO memory | grep -E "^(used_memory_human|used_memory_peak_human|mem_fragmentation_ratio):"
  docker exec p2redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning INFO stats | grep -E "^(total_commands_processed|instantaneous_ops_per_sec|rejected_connections|evicted_keys|keyspace_hits|keyspace_misses):"
  docker exec p2redis redis-cli -a "$REDIS_PASSWORD" --no-auth-warning INFO keyspace | grep "^db"
  echo "-- erros 5xx na API"; grep -c '"status":5' "$out/api.log" || true
  grep '"status":5' "$out/api.log" | grep -o '"route":"[^"]*","status":5[0-9][0-9]' | sort | uniq -c | sort -rn | head -10
} > "$out/recursos.log" 2>&1
echo "==RECURSOS-INICIO=="; cat "$out/recursos.log"; echo "==RECURSOS-FIM=="
rm -f "$out/tokens.json" "$out/seed.sql"
exit $code

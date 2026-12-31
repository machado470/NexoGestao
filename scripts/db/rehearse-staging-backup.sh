#!/usr/bin/env bash
# Ensaio do backup da homologação com Docker e PostgreSQL de verdade e dados sintéticos. Só o Railway e o túnel
# são de mentira: o "banco da homologação" é um contêiner descartável, publicado apenas neste computador.
#   bash scripts/db/rehearse-staging-backup.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
image="${POSTGRES_IMAGE:-postgres:18}"; port="${NEXO_TUNNEL_PORT:-55433}"
work="$(mktemp -d)"; pg="nexo-ensaio-homologacao-$$"; secret="s%40nha-$RANDOM$RANDOM"
finish() { rc=$?; [ "$rc" = 0 ] || tail -n 40 "$work"/*.log >&2 || true; docker rm -fv "$pg" >/dev/null 2>&1 || true; rm -rf "$work"; exit "$rc"; }
trap finish EXIT
fail() { echo "ERRO: $*" >&2; exit 1; }

docker run -d --name "$pg" -p "127.0.0.1:$port:5432" -e POSTGRES_PASSWORD="${secret/\%40/@}" -e POSTGRES_DB=railway "$image" >/dev/null
for _ in $(seq 60); do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d railway >/dev/null 2>&1 && break; sleep 1; done
sql() { docker exec -i "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d railway "$@"; }
sql -c 'CREATE TABLE IF NOT EXISTS "_prisma_migrations" (id text primary key, migration_name text, finished_at timestamptz)'
# A última migração fica pendente, para o ensaio na cópia ter o que aplicar.
names=(prisma/migrations/[0-9]*/); last="${names[-1]}"
for dir in "${names[@]}"; do
  [ "$dir" != "$last" ] || break
  once=-1; ! grep -q '^CREATE INDEX CONCURRENTLY' "$dir/migration.sql" || once=
  sql $once -f - < "$dir/migration.sql" >> "$work/migrate.log" 2>&1
  sql -c "INSERT INTO \"_prisma_migrations\" VALUES (gen_random_uuid(), '$(basename "$dir")', now())"
done
sql -c 'CREATE TABLE ensaio AS SELECT n, md5(n::text) AS texto FROM generate_series(1, 20000) n'

mkdir "$work/bin" "$work/home"; touch "$work/chave"
cat > "$work/bin/railway" <<EOF
#!/bin/sh
echo "\$*" >> "$work/chamadas"
case "\$*" in
  *alvo=*) echo 'alvo=homologacao/api' ;;
  *DATABASE_URL*) echo 'postgresql://postgres:$secret@postgres.railway.internal:5432/railway?schema=public' ;;
esac
EOF
printf '#!/bin/sh\n' > "$work/bin/ssh"; chmod +x "$work/bin/"*
out="$work/home/nexo-backup-homologacao"; mkdir "$out"; echo homologacao > "$out/.ambiente"
for old in 20261201T100000Z 20261202T100000Z 20261203T100000Z; do touch "$out/nexo-$old.dump" "$out/nexo-$old.relatorio.md"; done
staging() { HOME="$work/home" PATH="$work/bin:$PATH" NEXO_SSH_KEY="$work/chave" NEXO_TUNNEL_PORT="$port" bash scripts/db/nexo-db.sh homologacao "$@"; }

staging check
printf 'SIM\nAUTORIZO COPIAR HOMOLOGACAO\n' | staging backup | tee "$work/backup.log"
report="$(ls "$out"/nexo-*.relatorio.md | tail -n 1)"; base="${report%.relatorio.md}"
for line in 'Ambiente | homologação' 'Integridade | conteúdo igual' 'Migrações na cópia | 1 aplicadas' 'Concluído em |'; do grep -qF "| $line" "$report" || fail "falta no relatório: $line"; done
(cd "$out" && sha256sum -c "$(basename "$base").dump.sha256") || fail 'SHA-256 não confere'
[ "$(ls "$out"/*.dump | wc -l)" = 3 ] || fail 'a retenção não deixou 3 cópias'
[ ! -e "$out/nexo-20261201T100000Z.dump" ] || fail 'a mais antiga não saiu'
[ ! -e "$work/home/nexo-backup" ] || fail 'mexeu na pasta da produção'
[ "$(stat -c %a "$base.dump")" = 600 ] || fail 'a cópia ficou legível para outros usuários'
! grep -rqF -e "$secret" -e "${secret/\%40/@}" "$work/backup.log" "$work/chamadas" "$out"/*.md "$out"/*.txt || fail 'a senha apareceu'
[ "$(sql -c 'SELECT count(*) FROM ensaio')" = 20000 ] || fail 'a origem mudou'
[ "$(sql -c 'SELECT count(*) FROM "_prisma_migrations"')" = $((${#names[@]} - 1)) ] || fail 'a origem recebeu migração'
[ -z "$(docker ps -aq --filter "label=nexo.backup=$out")" ] || fail 'sobrou contêiner do ensaio'
echo 'ENSAIO OK: cópia, SHA-256, restauração sem rede, migração pendente na cópia, retenção e origem intacta'
[ -z "${REPORT:-}" ] || { echo '### Backup da homologação'; echo; cat "$report"; } >> "$REPORT"

#!/usr/bin/env bash
# Faz um backup do PostgreSQL, restaura em um banco descartável SEM REDE e prova que o conteúdo é igual.
# A origem só é lida: uma transação somente leitura, com o mesmo retrato para o backup e a conferência.
#
#   read -rs SOURCE_DATABASE_URL; export SOURCE_DATABASE_URL     (não cola a senha no histórico)
#   OUT_DIR=/disco/cifrado/nexo bash scripts/db/backup-and-prove.sh [--rehearse-migrations] [--rehearse-cleanup]
#
# No banco restaurado também roda a auditoria de pagamentos e o relatório da limpeza. Com
# --rehearse-migrations, aplica ali as migrações pendentes deste repositório e confere os dados; com
# --rehearse-cleanup, executa a limpeza, a recuperação de espaço e a volta das linhas ALI, nunca na origem.
# Se algo falhar depois da prova de integridade, o backup fica guardado e o ensaio continua dele, sem reler a origem:
#   OUT_DIR=... bash scripts/db/backup-and-prove.sh --resume nexo-DATA [--rehearse-migrations] [--rehearse-cleanup]
# Até terminar, o relatório se chama .andamento.md e nenhuma limpeza real o aceita.
# Ficam em OUT_DIR: o backup (contém dados reais: guarde cifrado e apague no prazo), o hash e os relatórios.
set -euo pipefail
umask 077
: "${OUT_DIR:?informe OUT_DIR, em disco cifrado}"
rehearse=false migrations=false resume=''
while (($#)); do
  case "$1" in
    --rehearse-cleanup) rehearse=true ;;
    --rehearse-migrations) migrations=true ;;
    --resume) resume="${2:-}"; [[ "$resume" =~ ^nexo-[0-9]{8}T[0-9]{6}Z$ ]] || { echo 'informe o backup: --resume nexo-DATA' >&2; exit 2; }; shift ;;
    *) echo "opção desconhecida: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$resume" ] || : "${SOURCE_DATABASE_URL:?informe SOURCE_DATABASE_URL no ambiente}"
image="${POSTGRES_IMAGE:-postgres:18}"
here="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(cd "$here/.." && pwd)"
# Um backup dentro do repositório pode acabar em um commit.
mkdir -p "$OUT_DIR"; OUT_DIR="$(cd "$OUT_DIR" && pwd -P)"
case "$OUT_DIR/" in "$repo"/*) echo 'OUT_DIR não pode ficar dentro do repositório' >&2; exit 2 ;; esac
stamp="$(date -u +%Y%m%dT%H%M%SZ)"; [ -z "$resume" ] || stamp="${resume#nexo-}"
# O nome e o horário do backup são o mesmo instante: a validade de 24 horas conta dele, também na retomada.
taken_at="$(sed -E 's/(....)(..)(..)T(..)(..)(..)Z/\1-\2-\3T\4:\5:\6Z/' <<< "$stamp")"
base="$OUT_DIR/nexo-$stamp" progress="$OUT_DIR/nexo-$stamp.andamento.md"
tag="nexo-prova-$(printf '%s' "$stamp" | tr '[:upper:]' '[:lower:]')-$$"
client="$tag-cliente" proof="$tag-banco"
proven=false
cleanup() {
  rc=$?; docker rm -fv "$client" "$proof" >/dev/null 2>&1 || true
  if [ "$rc" != 0 ] && $proven; then echo "O backup provado ficou guardado em $base.dump. Depois de corrigir a causa, continue dele com: resume" >&2
  elif [ "$rc" != 0 ] && [ -z "$resume" ]; then rm -f "$base".*; fi
  exit "$rc"
}
trap cleanup EXIT
ms() { date +%s%3N; }
row() { printf '| %s | %s |\n' "$1" "$2" | tee -a "$progress"; }

if [ -n "$resume" ]; then
  stop() { echo "RECUSADO: $*" >&2; exit 2; }
  ! grep -qs '^| \(Concluído em\|Volta das linhas na cópia\) |' "$base.relatorio.md" || stop 'este backup já terminou o ensaio'
  # A versão anterior gravava o andamento já com o nome final.
  [ -f "$progress" ] || [ ! -f "$base.relatorio.md" ] || mv "$base.relatorio.md" "$progress"
  for file in "$progress" "$base.dump" "$base.dump.sha256" "$base.origem.txt"; do [ -s "$file" ] || stop "falta $(basename "$file"); faça outro backup"; done
  # A comparação com a origem é refeita adiante de qualquer jeito.
  grep -q '^| \(Integridade | conteúdo igual\|Retomado em |\)' "$progress" || stop 'este backup não chegou a ser provado; faça outro'
  # A versão anterior lia o relógio duas vezes: o relatório pode estar um segundo à frente do nome.
  named="$(date -u -d "$taken_at" +%s)"; taken_at="$(sed -n 's/^| Backup em | \(20[0-9T:-]*Z\) |$/\1/p' "$progress")"
  written="$(date -u -d "${taken_at:-1970-01-01}" +%s)"
  ((written - named >= 0 && written - named <= 1)) || stop 'o horário do backup não confere com o nome do arquivo'
  age=$(( $(date -u +%s) - written ))
  ((age >= 0 && age <= 86400)) || stop 'o backup tem mais de 24 horas; faça outro'
  hash="$(sha256sum "$base.dump" | cut -d' ' -f1)"
  [ "$hash" = "$(cut -d' ' -f1 "$base.dump.sha256")" ] && grep -qF "\`$hash\`" "$progress" || stop 'o arquivo do backup mudou'
  # Só o que descreve a cópia continua valendo; daqui em diante tudo é refeito.
  grep -E '^\| (Verificação|---|Backup em|PostgreSQL de origem|Backup|SHA-256) \||^\|---' "$progress" > "$base.retomada" && mv "$base.retomada" "$progress"
  rm -f "$base".manifesto.csv*; proven=true
  cat "$progress"; row 'Retomado em' "$(date -u +%FT%TZ), sem ler a origem"
else
# O psql e o pg_dump não aceitam os parâmetros próprios do Prisma.
PGURL="$(printf '%s' "$SOURCE_DATABASE_URL" | sed -E 's/([?&])(schema|connection_limit|pool_timeout|pgbouncer)=[^&]*/\1/g; s/[?&]+$//; s/\?&+/?/; s/&&+/\&/g')"
export PGURL
docker run -d --name "$client" --network "${SOURCE_NETWORK:-host}" -e PGURL -e PGOPTIONS='-c default_transaction_read_only=on' \
  -v "$here:/scripts:ro" "$image" sleep infinity >/dev/null
printf '| Verificação | Resultado |\n|---|---|\n' > "$progress"
row 'Backup em' "$taken_at"

# A sessão que exporta o retrato fica aberta até a conferência terminar.
coproc SNAP { docker exec -i "$client" sh -c 'exec psql -XAtq -v ON_ERROR_STOP=1 -d "$PGURL"'; }
# Cópias dos descritores: o bash fecha os originais quando o psql termina.
exec 7>&"${SNAP[1]}" 8<&"${SNAP[0]}"; snap_in=7 snap_out=8
echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot(); SELECT current_setting('server_version_num');" >&"$snap_in"
read -r -t 60 snapshot <&"$snap_out"; read -r -t 60 version <&"$snap_out"
[[ "$snapshot" =~ ^[0-9A-F-]+$ ]] || { echo 'Não foi possível abrir o retrato da origem' >&2; exit 1; }
row 'PostgreSQL de origem' "$version"
t=$(ms)
docker exec "$client" sh -c 'exec pg_dump -d "$PGURL" --snapshot="$1" -Fc --no-owner --no-acl' sh "$snapshot" > "$base.dump"
row 'Backup' "$(( $(ms)-t )) ms, $(du -h "$base.dump" | cut -f1)"
echo '\i /scripts/db/table-fingerprint.sql' >&"$snap_in"; echo "SELECT 'FIM'; ROLLBACK; \q" >&"$snap_in"
while IFS= read -r line <&"$snap_out"; do [ "$line" != FIM ] || break; printf '%s\n' "$line"; done > "$base.origem.txt"
[ -s "$base.origem.txt" ] || { echo 'Conferência da origem vazia' >&2; exit 1; }
hash="$(sha256sum "$base.dump" | cut -d' ' -f1)"
printf '%s  %s\n' "$hash" "$(basename "$base.dump")" > "$base.dump.sha256"
row 'SHA-256' "\`$hash\`"
docker rm -f "$client" >/dev/null
fi

# Banco descartável, sem rede nenhuma: nada ali alcança a origem nem a internet.
docker run -d --name "$proof" --label "nexo.backup=$OUT_DIR" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=prova \
  -v "$here:/scripts:ro" -v "$repo/prisma/migrations:/migrations:ro" "$image" >/dev/null
for _ in $(seq 60); do docker exec "$proof" pg_isready -h 127.0.0.1 -U postgres -d prova >/dev/null 2>&1 && break; sleep 1; done
t=$(ms)
docker exec -i "$proof" pg_restore -U postgres -d prova --no-owner --no-acl --exit-on-error < "$base.dump"
row 'Restauração' "$(( $(ms)-t )) ms"
q() { docker exec -e PGOPTIONS="${OPTS:-}" "$proof" psql -X -v ON_ERROR_STOP=1 -U postgres -d prova "$@"; }
q -Atq -f /scripts/db/table-fingerprint.sql > "$base.restaurado.txt"
cmp "$base.origem.txt" "$base.restaurado.txt" || { echo 'O conteúdo restaurado é DIFERENTE da origem' >&2; exit 1; }
row 'Integridade' "conteúdo igual em $(wc -l < "$base.origem.txt") tabelas"
proven=true
# Um banco recém-restaurado não tem estatísticas; a produção tem, e o plano das consultas depende delas.
q -qc 'ANALYZE'
temporary() { q -Atqc "SELECT temp_bytes FROM pg_stat_database WHERE datname = current_database()"; }
row 'Migrações no backup' "$(q -Atqc 'select count(*) from "_prisma_migrations" where finished_at is not null')"
q -f /scripts/audits/manual-payments-consistency.sql > "$base.financeiro.txt"
proof_url='postgresql://postgres@127.0.0.1:5432/prova'
cleanup_sh() { docker exec -e DATABASE_URL="$proof_url" "$proof" bash /scripts/db/timeline-cleanup.sh "$@"; }
used=$(temporary)
cleanup_sh --older-than-hours 2 --backup-at "$taken_at" > "$base.limpeza.txt"
# O que a limpeza poderá apagar, linha por linha, conferido por hash. Sai daqui, da cópia já provada.
cleanup_sh --write-manifest --older-than-hours 2 --backup-at "$taken_at" > "$base.manifesto.csv"
cutoff="$(sed -n '1s/^#corte=\([0-9T:-]*\) .*/\1/p' "$base.manifesto.csv")"
expected="$(awk -F, '!/^#/ {n += $3} END {printf "%d", n}' "$base.manifesto.csv")"
[ -n "$cutoff" ] || { echo 'O manifesto da limpeza saiu vazio' >&2; exit 1; }
row 'Arquivos temporários do relatório e do manifesto' "$(( ($(temporary) - used) / 1000000 )) MB; o limite por sessão é 128 MB"
row 'Corte da limpeza' "$cutoff"
row 'Linhas no manifesto' "$expected"
(cd "$OUT_DIR" && sha256sum "$(basename "$base").manifesto.csv") > "$base.manifesto.csv.sha256"

if $migrations; then
  # As mesmas migrações que a publicação da API aplicará, na mesma ordem, cada uma em uma transação.
  q -qc 'DROP TABLE IF EXISTS rehearsal_columns'
  q -qc "CREATE TABLE rehearsal_columns AS SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema = 'public'"
  q -Atq -f /scripts/db/table-fingerprint-columns.sql > "$base.antes-migracao.txt"
  q -Atqc 'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL' | LC_ALL=C sort > "$base.aplicadas.txt"
  applied=0; started=$(ms)
  while IFS= read -r name; do
    t=$(ms)
    # CREATE INDEX CONCURRENTLY não aceita transação; o Prisma também o executa fora de uma.
    once=-1; ! grep -q '^CREATE INDEX CONCURRENTLY' "$repo/prisma/migrations/$name/migration.sql" || once=
    q -q $once -c "SET lock_timeout = '10s'" -f "/migrations/$name/migration.sql" < /dev/null
    applied=$((applied + 1)); row "Migração $name" "$(( $(ms)-t )) ms"
  done < <(cd "$repo/prisma/migrations" && ls -d [0-9]*/ | tr -d / | LC_ALL=C sort | LC_ALL=C comm -23 - "$base.aplicadas.txt")
  q -Atq -f /scripts/db/table-fingerprint-columns.sql > "$base.depois-migracao.txt"
  cmp "$base.antes-migracao.txt" "$base.depois-migracao.txt" || { echo 'As migrações ALTERARAM dados existentes na cópia' >&2; exit 1; }
  q -qc 'DROP TABLE rehearsal_columns'
  row 'Migrações na cópia' "$applied aplicadas em $(( $(ms)-started )) ms; dados anteriores iguais"
fi

if $rehearse; then
  # Só na cópia: afasta os últimos minutos, para o bloqueio de "executor antigo no ar" não disparar aqui.
  q -qc "UPDATE \"TimelineEvent\" SET \"createdAt\" = \"createdAt\" - interval '20 minutes' WHERE action = 'EXECUTION_EVENT' AND \"createdAt\" > now() AT TIME ZONE 'UTC' - interval '20 minutes'"
  size() { q -Atqc 'select pg_size_pretty(pg_database_size(current_database()))'; }
  row 'Banco antes da limpeza' "$(size)"
  if [ "$expected" -gt 0 ]; then
    docker cp -q "$base.manifesto.csv" "$proof:/manifesto.csv"
    docker exec "$proof" chmod 644 /manifesto.csv
    # O histórico inteiro da Timeline, para provar que a volta devolve exatamente o que saiu.
    timeline_print() { q -Atqc "SET datestyle='ISO, YMD'; SELECT count(*), sum(hashtextextended(t::text, 0)::numeric) FROM \"TimelineEvent\" t"; }
    before="$(timeline_print)"
    t=$(ms)
    cleanup_sh --execute --older-than-hours 2 --manifest /manifesto.csv --confirm-database prova --expected "$expected" --cutoff "$cutoff" \
      --backup-sha256 "$hash" --backup-at "$taken_at" --authorized-by 'ensaio na cópia' >> "$base.limpeza.txt" 2>&1 || { grep -E "ERROR|RECUSADO|PAROU|FALHOU|INTERROMPIDA" "$base.limpeza.txt" | tail -5 >&2; exit 1; }
    row 'Limpeza na cópia' "$expected linhas em $(( $(ms)-t )) ms"
    cleanup_sh --reclaim --confirm-database prova --authorized-by 'ensaio na cópia' >> "$base.limpeza.txt" 2>&1 || { grep -E "ERROR|RECUSADO|PAROU|FALHOU|INTERROMPIDA" "$base.limpeza.txt" | tail -5 >&2; exit 1; }
    row 'Banco depois da limpeza' "$(size)"
    t=$(ms)
    TARGET_DATABASE_URL="$proof_url" TARGET_NETWORK="container:$proof" POSTGRES_IMAGE="$image" bash "$here/db/timeline-restore.sh" --execute \
      --dump "$base.dump" --sha256 "$hash" --manifest "$base.manifesto.csv" --expected "$expected" --confirm-database prova \
      --authorized-by 'ensaio na cópia' >> "$base.limpeza.txt" 2>&1 || { grep -E "ERROR|RECUSADO|PAROU|FALHOU|INTERROMPIDA" "$base.limpeza.txt" | tail -5 >&2; exit 1; }
    [ "$before" = "$(timeline_print)" ] || { echo 'A volta NÃO devolveu a Timeline igual' >&2; exit 1; }
    row 'Volta das linhas na cópia' "$expected linhas em $(( $(ms)-t )) ms; Timeline igual à de antes da limpeza"
  fi
fi
row 'Concluído em' "$(date -u +%FT%TZ)"
mv "$progress" "$base.relatorio.md"
echo "Pronto. Backup restaurado e conferido. Relatórios em $base.*"
echo "Para a limpeza real: --backup-sha256 $hash --backup-at $taken_at --cutoff $cutoff --expected $expected"

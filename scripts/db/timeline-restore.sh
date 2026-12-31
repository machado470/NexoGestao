#!/usr/bin/env bash
# Devolve à Timeline as linhas que a limpeza apagou, a partir do backup provado e do manifesto dele.
#
# Abre o backup em um PostgreSQL descartável SEM REDE, confere tudo contra o manifesto, grava em arquivo o roteiro
# com as horas que faltam, confere se ele está inteiro e só então o executa no destino, uma hora por transação.
# Só insere: linha que já existe fica como está, e nada criado depois do backup é tocado. Pode ser interrompida e
# repetida. O arquivo fica em TMPDIR, com o tamanho das linhas que voltam, e é apagado no fim.
#
#   TARGET_DATABASE_URL=... timeline-restore.sh --dump ARQ --sha256 HASH --manifest ARQ          só mostra o que faria
#   ... --execute --expected N --confirm-database NOME --authorized-by "Nome"                    devolve
# Opções: --org IDENTIFICADOR (só uma empresa) | --max-growth-mb 3500
# Ambiente: TARGET_NETWORK (rede do Docker até o destino; padrão host), POSTGRES_IMAGE
set -euo pipefail
umask 077
execute=false dump='' manifest='' sha='' org='' expected='' confirm='' who='' max_growth=3500
die() { echo "RECUSADO: $*" >&2; exit 2; }
while (($#)); do
  if [ "$1" = --execute ]; then execute=true; shift; continue; fi
  [ $# -ge 2 ] || die "falta o valor de $1"
  case "$1" in
    --dump) dump="$2" ;; --manifest) manifest="$2" ;; --sha256) sha="$2" ;; --org) org="$2" ;;
    --expected) expected="$2" ;; --confirm-database) confirm="$2" ;; --authorized-by) who="$2" ;; --max-growth-mb) max_growth="$2" ;;
    *) die "opção desconhecida: $1" ;;
  esac
  shift 2
done
[ -n "${TARGET_DATABASE_URL:-}" ] || die 'TARGET_DATABASE_URL ausente'
[ -s "$dump" ] && [ -s "$manifest" ] || die 'informe --dump e --manifest do mesmo backup'
[[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die '--sha256 é obrigatório: o hash do backup'
[ -z "$org" ] || [[ "$org" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || die 'identificador de empresa inválido'
[[ "$max_growth" =~ ^[0-9]{1,6}$ ]] || die 'número inválido'
[ "$(sha256sum "$dump" | cut -d' ' -f1)" = "$sha" ] || die 'o arquivo do backup não confere com o hash'
if $execute; then
  [[ "$expected" =~ ^[1-9][0-9]{0,8}$ ]] || die '--expected é obrigatório: use o total mostrado sem --execute'
  [ -n "$confirm" ] && [ -n "$who" ] || die '--confirm-database e --authorized-by são obrigatórios'
fi
header="$(head -n 1 "$manifest" | tr -d '\r')"
[[ "$header" =~ ^\#corte=(20[0-9T:-]{17})\ motivo=([a-z_]{3,80})$ ]] || die 'manifesto sem cabeçalho'
cutoff="${BASH_REMATCH[1]}" reason="${BASH_REMATCH[2]}"
image="${POSTGRES_IMAGE:-postgres:18}"
here="$(cd "$(dirname "$0")" && pwd)"
manifest="$(cd "$(dirname "$manifest")" && pwd)/$(basename "$manifest")"
source_db="nexo-volta-$(date -u +%Y%m%dt%H%M%Sz)-$$"
work="$(mktemp -d)"; mkdir "$work/volta"
finish() { rc=$?; docker rm -fv "$source_db" >/dev/null 2>&1 || true; rm -rf "$work"; exit "$rc"; }
trap finish EXIT
target_url="$(printf '%s' "$TARGET_DATABASE_URL" | sed -E 's/([?&])(schema|connection_limit|pool_timeout|pgbouncer)=[^&]*/\1/g; s/[?&]+$//; s/\?&+/?/; s/&&+/\&/g')"
export PGURL="$target_url"
# shellcheck disable=SC2016  # as variáveis são expandidas dentro do contêiner
target() { docker run --rm -i --network "${TARGET_NETWORK:-host}" -e PGURL -e CLEANUP_DIR=/db -e CLEANUP_MANIFEST=/manifesto -e PGCONNECT_TIMEOUT=10 \
  -e PGAPPNAME=nexo-timeline-restore -v "$here:/db:ro" -v "$manifest:/manifesto:ro" -v "$work/volta:/volta:ro" "$image" sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -d "$PGURL" "$@"' sh "$@"; }

echo '1. Abrindo o backup em um banco isolado, sem rede'
docker run -d --name "$source_db" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=volta -e CLEANUP_DIR=/db -e CLEANUP_MANIFEST=/manifesto \
  -v "$here:/db:ro" -v "$manifest:/manifesto:ro" -v "$work/volta:/volta" "$image" >/dev/null
for _ in $(seq 60); do docker exec "$source_db" pg_isready -h 127.0.0.1 -U postgres -d volta >/dev/null 2>&1 && break; sleep 1; done
docker exec -i "$source_db" pg_restore -U postgres -d volta --no-owner --no-acl --exit-on-error --section=pre-data --section=data -t TimelineEvent < "$dump"
docker exec "$source_db" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d volta -c 'CREATE INDEX "TimelineEvent_action_createdAt_idx" ON "TimelineEvent" (action, "createdAt")' \
  -c 'ALTER TABLE "TimelineEvent" ADD PRIMARY KEY (id)' -c 'ANALYZE "TimelineEvent"'

echo '2. Comparando o destino com o manifesto (somente leitura)'
printf '%s\n' '\ir /db/timeline-cleanup-sessao.sql' '\ir /db/timeline-cleanup-schema.sql' '\ir /db/timeline-cleanup-estado.sql' \
  "SELECT 'livre', (SELECT CASE WHEN s.n_dead_tup > 50000 THEN -1 ELSE greatest(0, pg_total_relation_size(s.relid) - s.n_live_tup * 2100) / 1000000 END FROM pg_stat_user_tables s WHERE s.relname = 'TimelineEvent');" \
  "SELECT to_char(hora, 'YYYY-MM-DD\"T\"HH24'), \"orgId\", autorizado, restante, situacao FROM estado WHERE autorizado > 0 AND situacao <> 'intacta' AND (:'org' = '' OR \"orgId\" = :'org') ORDER BY 1, 2;" \
  | target -At -F, -v cutoff="$cutoff" -v reason="$reason" -v org="$org" -f - > "$work/faltam"
# Espaço que a limpeza deixou dentro da própria tabela, que a volta reaproveita. -1: o PostgreSQL ainda não o liberou.
reusable="$(sed -n 's/^livre,//p' "$work/faltam")"; sed -i '/^livre,/d' "$work/faltam"
missing="$(awk -F, '{n += $3 - $4} END {printf "%d", n}' "$work/faltam")"
echo "   Faltam no destino: $missing linhas, em $(cut -d, -f1 "$work/faltam" | sort -u | grep -c . || true) horas${org:+, só da empresa $org}"
awk -F, '{n[$2] += $3 - $4} END {for (o in n) printf "   empresa %s: %d\n", o, n[o]}' "$work/faltam" | sort
if ! $execute; then echo "   Espaço reaproveitável dentro da tabela: ${reusable:-0} MB"; echo "Nada foi gravado. FALTAM=$missing"; exit 0; fi
[ "$missing" = "$expected" ] || die "faltam $missing linhas e o autorizado foi $expected"

echo '3. Preparando o roteiro e conferindo se está inteiro'
hours="$(cut -d, -f1 "$work/faltam" | sort -u | paste -sd, -)"
script="$work/volta/roteiro.sql"
# Gravado de dentro do contêiner, e não pela saída do "docker exec": ela já perdeu o fim e mesmo assim devolveu 0.
# shellcheck disable=SC2016  # as variáveis são expandidas dentro do contêiner
export_script() { docker exec "$source_db" sh -c 'cd /volta && rm -f roteiro.sql roteiro.sha256 && psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d volta "$@" > roteiro.sql && sha256sum roteiro.sql > roteiro.sha256' sh \
  -v cutoff="$cutoff" -v reason="$reason" -v org="$org" -v horas="$hours" -f /db/timeline-restore-export.sql; }
# Inteiro: o mesmo hash dos dois lados, a marca de fim na última linha e as horas e linhas que ela declara.
script_problem() {
  (cd "$work/volta" && sha256sum --status -c roteiro.sha256) 2>/dev/null || { echo 'o arquivo não é o que foi gravado'; return; }
  local declared found
  declared="$(tail -n 1 "$script" | sed -n 's/^-- FIM \(horas=[0-9]* linhas=[0-9]*\)$/\1/p')"
  [ -n "$declared" ] || { echo 'falta a marca de fim'; return; }
  found="$(awk '/^COPY lote \(.*\) FROM stdin;$/ && !copying {copying = 1; next} $0 == "\\." {copying = 0; hours++; next} copying {lines++} END {printf "horas=%d linhas=%d", hours, lines}' "$script")"
  [ "$found" = "$declared" ] || echo "declarado $declared, encontrado $found"
}
attempts=3
for ((attempt = 1; ; attempt++)); do
  code=0; export_script || code=$?
  # Erro do próprio SQL se repetiria igual: o psql já explicou o motivo.
  [ "$code" != 3 ] || { echo 'PAROU: a leitura do backup falhou. Nada foi gravado no destino.' >&2; exit 1; }
  if [ "$code" = 0 ]; then problem="$(script_problem)"; else problem="a gravação terminou com o código $code"; fi
  [ -n "$problem" ] || break
  echo "   Tentativa $attempt de $attempts: $problem" >&2
  ((attempt < attempts)) || { echo 'PAROU: o roteiro não ficou inteiro. Nada foi gravado no destino.' >&2; exit 1; }
done
echo "   Roteiro inteiro: $(tail -n 1 "$script" | cut -d' ' -f3-)"

echo '4. Devolvendo, uma hora por transação'
# Sem a última linha, a execução foi cortada no meio, e o resultado não é apresentado como completo.
cat > "$work/volta/entrada.sql" <<'SQL'
\ir /db/timeline-restore-target.sql
\i /volta/roteiro.sql
SELECT 'VOLTA: lidas=' || coalesce(sum(lidas), 0) || ' devolvidas=' || coalesce(sum(devolvidas), 0) || ' ja_existiam=' || coalesce(sum(ja_existiam), 0) || ' empresa_removida=' || coalesce(sum(empresa_removida), 0) || ' sem_cliente=' || coalesce(sum(sem_cliente), 0) FROM volta;
SQL
target -At -v org="$org" -v confirm="$confirm" -v who="$who" -v sha="$sha" -v max_growth="$max_growth" -f /volta/entrada.sql < /dev/null | tee "$work/resultado"
result="$(grep '^VOLTA: ' "$work/resultado")" || { echo 'PAROU: a volta não terminou. O que já voltou fica; rode de novo para continuar.' >&2; exit 1; }
number() { sed -n "s/.* $1=\([0-9]*\).*/\1/p" <<< "$result"; }
[ "$(number lidas)" -ge "$expected" ] || { echo "CONFERÊNCIA FALHOU: autorizadas $expected; $result" >&2; exit 1; }
echo "RESULTADO: $(number devolvidas) linhas devolvidas com o conteúdo do backup; $(number ja_existiam) já existiam; nenhuma linha existente alterada"

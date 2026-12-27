#!/usr/bin/env bash
# Limpeza seletiva dos bloqueios repetidos do executor de automações em "TimelineEvent".
#
# Apaga SÓ a repetição: linhas EXECUTION_EVENT / EXECUTION_BLOCKED / blocked, do motivo informado,
# idênticas a outra da mesma hora em tudo, menos id, hora e correlationId. A primeira de cada hora
# fica, que é o que a versão corrigida grava. Qualquer outra linha não entra no critério.
#
# Uso (DATABASE_URL no ambiente, nunca na linha de comando):
#   timeline-cleanup.sh                       relatório; transação somente leitura, não apaga nada
#   timeline-cleanup.sh --write-manifest      manifesto por hora e empresa, na saída padrão; somente leitura
#   timeline-cleanup.sh --verify --manifest ARQUIVO --cutoff CORTE
#                                             compara o banco com o manifesto; não apaga nada
#   timeline-cleanup.sh --execute --manifest ARQUIVO \
#     --confirm-database NOME --expected N --cutoff CORTE --backup-sha256 HASH --backup-at 2026-12-21T12:00:00Z \
#     --authorized-by "Nome"                  apaga em lotes, uma hora de eventos por transação; retomável
#   timeline-cleanup.sh --reclaim --confirm-database NOME --authorized-by "Nome"
#                                             devolve o espaço ao disco; trava a tabela por instantes
# O manifesto vem da cópia restaurada do backup. --expected é o total dele: qualquer diferença recusa.
# Opções: --older-than-hours 24 (mínimo 2) | --reason feature_not_in_plan | --max-rows 2000000
#         --max-minutes 30 | --pause-ms 50 | --max-growth-mb 700 (para se o disco crescer mais que isso)
# Com --backup-at, o corte conta a partir do backup: nada mais novo que ele pode ser apagado.
set -euo pipefail
mode=report hours=24 reason=feature_not_in_plan max_rows=2000000 max_minutes=30 pause_ms=50 max_growth=700 manifest=''
confirm='' expected='' cutoff='' sha='' backup_at='' who=''
die() { echo "RECUSADO: $*" >&2; exit 2; }
while (($#)); do
  case "$1" in
    --execute) mode=execute; shift; continue ;;
    --reclaim) mode=reclaim; shift; continue ;;
    --verify) mode=verify; shift; continue ;;
    --write-manifest) mode=manifest; shift; continue ;;
  esac
  [ $# -ge 2 ] || die "falta o valor de $1"
  case "$1" in
    --older-than-hours) hours="$2" ;;
    --reason) reason="$2" ;;
    --max-rows) max_rows="$2" ;;
    --max-minutes) max_minutes="$2" ;;
    --pause-ms) pause_ms="$2" ;;
    --max-growth-mb) max_growth="$2" ;;
    --manifest) manifest="$2" ;;
    --confirm-database) confirm="$2" ;;
    --expected) expected="$2" ;;
    --cutoff) cutoff="$2" ;;
    --backup-sha256) sha="$2" ;;
    --backup-at) backup_at="$2" ;;
    --authorized-by) who="$2" ;;
    *) die "opção desconhecida: $1" ;;
  esac
  shift 2
done
for n in "$hours" "$max_rows" "$max_minutes" "$pause_ms" "$max_growth"; do [[ "$n" =~ ^[0-9]{1,8}$ ]] || die 'número inválido'; done
((hours >= 2)) || die '--older-than-hours não pode ser menor que 2'
((max_minutes >= 1 && max_minutes <= 240)) || die '--max-minutes entre 1 e 240'
[[ "$reason" =~ ^[a-z_]{3,80}$ ]] || die 'motivo inválido'
[ -n "${DATABASE_URL:-}" ] || die 'DATABASE_URL ausente'
if [ "$mode" = execute ] || [ "$mode" = reclaim ]; then
  [ -n "$confirm" ] || die '--confirm-database é obrigatório'
  [ -n "$who" ] || die '--authorized-by é obrigatório'
fi
[ -z "$cutoff" ] || [[ "$cutoff" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00$ ]] || die '--cutoff inválido: use o corte do relatório'
[ -z "$backup_at" ] || [[ "$backup_at" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:]{5,8}Z$ ]] || die '--backup-at inválido: informe em UTC'
if [ "$mode" = execute ] || [ "$mode" = verify ]; then
  [ -n "$cutoff" ] || die '--cutoff é obrigatório: use o corte do relatório'
fi
if [ "$mode" = execute ]; then
  [[ "$expected" =~ ^[1-9][0-9]{0,8}$ ]] || die '--expected é obrigatório: use o total do relatório'
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die '--backup-sha256 é obrigatório: o hash do backup restaurado com sucesso'
  [ -n "$backup_at" ] || die '--backup-at é obrigatório, em UTC'
  age=$(( $(date -u +%s) - $(date -u -d "$backup_at" +%s) ))
  ((age >= 0 && age <= 86400)) || die 'o backup precisa ter menos de 24 horas'
  # O que é mais novo que o backup não teria como voltar.
  (( $(date -u -d "${cutoff}Z" +%s) + hours * 3600 <= $(date -u -d "$backup_at" +%s) )) || die 'o corte é mais novo que o backup permite'
fi
if [ "$mode" = execute ] || [ "$mode" = verify ]; then
  [ -s "$manifest" ] || die '--manifest é obrigatório: o arquivo gerado junto com o backup'
fi
if [ -z "$cutoff" ]; then
  now=$(date -u +%s); from=$now; [ -z "$backup_at" ] || from=$(date -u -d "$backup_at" +%s)
  ((from <= now)) || from=$now
  cutoff="$(date -u -d "@$((from - hours * 3600))" +%Y-%m-%dT%H:00:00)"
fi
# psql não aceita os parâmetros próprios do Prisma (?schema=, ?connection_limit=).
export PGAPPNAME=nexo-timeline-cleanup PGCONNECT_TIMEOUT=10
url="$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])(schema|connection_limit|pool_timeout|pgbouncer)=[^&]*/\1/g; s/[?&]+$//; s/\?&+/?/; s/&&+/\&/g')"
# A senha vai por variável de ambiente, para não aparecer na lista de processos.
if [[ "$url" =~ ^(postgres(ql)?://[^:/@]+):([^@]*)@(.*)$ ]]; then
  encoded="${BASH_REMATCH[3]}"; url="${BASH_REMATCH[1]}@${BASH_REMATCH[4]}"
  PGPASSWORD="$(printf '%b' "${encoded//%/\\x}")"; export PGPASSWORD
fi
dir="$(cd "$(dirname "$0")" && pwd)"
export CLEANUP_DIR="$dir" CLEANUP_MANIFEST="$manifest"
run() {
  psql -X -q -v ON_ERROR_STOP=1 -d "$url" \
    -v hours="$hours" -v reason="$reason" -v max_rows="$max_rows" -v max_minutes="$max_minutes" -v pause_ms="$pause_ms" -v max_growth="$max_growth" \
    -v confirm="$confirm" -v expected="${expected:-0}" -v cutoff="$cutoff" -v sha="$sha" -v backup_at="$backup_at" -v who="$who" "$@"
}
case "$mode" in
  report) run -f "$dir/timeline-cleanup-report.sql" ;;
  manifest) run -At -f "$dir/timeline-cleanup-manifest.sql" ;;
  verify) run -f "$dir/timeline-cleanup-verify.sql" ;;
  execute) run -f "$dir/timeline-cleanup-execute.sql" ;;
  reclaim) run -f "$dir/timeline-cleanup-reclaim.sql" ;;
esac

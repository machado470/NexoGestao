#!/usr/bin/env bash
# Operações no banco de PRODUÇÃO, executadas pelo William, no WSL ou Linux:
#
#   bash scripts/db/production-db.sh check     confere ferramentas, chave e túnel; não copia nem muda nada
#   bash scripts/db/production-db.sh backup    copia, restaura sem rede, prova e ensaia na cópia
#   bash scripts/db/production-db.sh report    mostra o que a limpeza apagaria; somente leitura
#   bash scripts/db/production-db.sh cleanup   apaga os bloqueios repetidos; exige backup provado de hoje
#   bash scripts/db/production-db.sh reclaim   devolve o espaço ao disco, depois da limpeza
#   bash scripts/db/production-db.sh discard   apaga as cópias guardadas neste computador
#
# Conecta pela rede privada do Railway com a chave SSH do próprio William: não abre o banco para a
# internet, não muda variável nem publica nada. O endereço do banco não aparece na tela.
set -euo pipefail
umask 077
project=9a523455-f4b8-4cd2-9a2f-552c490527ba
environment=production
service='@nexogestao/api'
key="${NEXO_SSH_KEY:-$HOME/.ssh/railway_nexo_producao}"
out="${OUT_DIR:-$HOME/nexo-backup}"
port="${NEXO_TUNNEL_PORT:-55432}"
image="${POSTGRES_IMAGE:-postgres:18}"
here="$(cd "$(dirname "$0")" && pwd)"
die() { printf '\nPAROU: %s\n' "$*" >&2; exit 1; }
ok() { printf '  ok  %s\n' "$*"; }
action="${1:-}"
case "$action" in check|backup|report|cleanup|reclaim|discard) ;; *) die 'informe: check, backup, report, cleanup, reclaim ou discard' ;; esac
[ $# -eq 1 ] || die 'informe só a operação'
# O PostgreSQL não enxerga o tamanho do volume; quem opera lê no painel do Railway.
need_free() { local free; read -r -p "Quantos MB livres o volume do PostgreSQL mostra no Railway agora? " free
  [[ "$free" =~ ^[0-9]{1,7}$ ]] && ((10#$free >= $1)) || die "são necessários $1 MB livres no volume; nada foi feito."; }
ask() { local answer; read -r -p "$1 " answer; [ "$answer" = "$2" ] || die 'não confirmado; nada foi feito.'; }

if [ "$action" = discard ]; then
  [ -d "$out" ] || die "não há cópias em $out"
  find "$out" -maxdepth 1 -name 'nexo-*.dump*' -printf '  %f  %s bytes\n'
  ask 'Digite APAGAR para remover os backups acima:' APAGAR
  find "$out" -maxdepth 1 -name 'nexo-*.dump*' -delete
  printf 'Apagado em %s por %s\n' "$(date -u +%FT%TZ)" "$(whoami)" | tee -a "$out/descarte.txt"
  echo 'Os relatórios, sem dados pessoais, ficaram. Esvazie também qualquer outra cópia que tenha feito.'
  exit 0
fi

echo '1. Ferramentas'
for tool in docker ssh railway sha256sum comm; do command -v "$tool" >/dev/null || die "falta instalar: $tool"; done
docker info >/dev/null 2>&1 || die 'o Docker não está respondendo. Abra o Docker Desktop ou inicie o serviço.'
unset RAILWAY_TOKEN
railway whoami >/dev/null 2>&1 || die 'entre no Railway com: railway login'
[ -f "$key" ] || die "falta a chave. Crie e registre:
  ssh-keygen -t ed25519 -f $key -C nexo-producao-backup
  railway ssh keys add --key $key.pub --name nexo-producao-backup"
mkdir -p "$out"
free_gb=$(( $(df -Pk "$out" | awk 'NR==2 {print $4}') / 1048576 ))
((free_gb >= 10)) || die "há ${free_gb} GB livres em $out; são necessários 10"
ok "Docker, Railway, chave e ${free_gb} GB livres"

echo '2. Conexão com a produção'
remote() { railway ssh -p "$project" -e "$environment" -s "$service" -i "$key" -- sh -c "$1" < /dev/null; }
where="$(remote 'echo "alvo=$RAILWAY_ENVIRONMENT_NAME/$RAILWAY_SERVICE_NAME"' | tr -d '\r' | grep -o 'alvo=.*' || true)"
[ "$where" = "alvo=$environment/$service" ] || die "conectou em \"${where:-nada}\", e não na API de produção"
ok "$where"
# O endereço fica só na memória deste script.
url="$(remote 'printf "%s\n" "$DATABASE_URL"' | tr -d '\r' | grep -oE 'postgres(ql)?://[^[:space:]]+' | head -n 1 || true)"
[[ "$url" =~ ^(postgres(ql)?://[^@/]+@)([^:/@]+)(:([0-9]+))?(/.*)$ ]] || die 'não foi possível ler o endereço do banco'
credentials="${BASH_REMATCH[1]}" db_host="${BASH_REMATCH[3]}" db_port="${BASH_REMATCH[5]:-5432}" path="${BASH_REMATCH[6]}"
[[ "$db_host" == *.railway.internal ]] || die 'o banco não está na rede privada do Railway; confira antes de seguir'

tmp="$(mktemp -d)"; control="$tmp/ssh"
stop() { rc=$?; ssh -S "$control" -O exit nexo-producao-tunel >/dev/null 2>&1 || true; rm -rf "$tmp"; exit "$rc"; }
trap stop EXIT
railway ssh config -p "$project" -e "$environment" -s "$service" -i "$key" --alias nexo-producao-tunel --path "$tmp/config" >/dev/null
ssh -F "$tmp/config" -f -N -M -S "$control" -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 \
  -L "127.0.0.1:$port:$db_host:$db_port" nexo-producao-tunel
# O Docker Desktop e o Docker do Linux enxergam este computador por caminhos diferentes.
network='' target=''
for option in "host 127.0.0.1" "bridge host.docker.internal"; do
  read -r candidate address <<< "$option"
  if docker run --rm --network "$candidate" "$image" pg_isready -q -t 10 -h "$address" -p "$port"; then network="$candidate" target="$address"; break; fi
done
[ -n "$network" ] || die 'o túnel abriu, mas o Docker não alcança o banco por ele'
ok "banco alcançado pelo túnel (rede $network)"

if [ "$action" = check ]; then echo; echo 'Tudo pronto. Nada foi copiado.'; exit 0; fi
export DATABASE_URL="$credentials$target:$port$path"

if [ "$action" != backup ]; then
  clean() { docker run --rm --network "$network" -e DATABASE_URL -v "$here:/db:ro" "$image" bash /db/timeline-cleanup.sh "$@"; }
  database="${path#/}"; database="${database%%\?*}"
  log="$out/operacao-$(date -u +%Y%m%dT%H%M%SZ)-$action.txt"
  if [ "$action" = reclaim ]; then
    echo 'Vai reescrever a tabela da Timeline e devolver o espaço ao disco. Ela fica travada por instantes.'
    need_free 500
    ask 'Digite AUTORIZO RECUPERAR para continuar:' 'AUTORIZO RECUPERAR'
    clean --reclaim --confirm-database "$database" --authorized-by "$(whoami)" 2>&1 | tee "$log"
    exit 0
  fi
  if [ "$action" = cleanup ]; then
    proof="$(ls -t "$out"/nexo-*.relatorio.md 2>/dev/null | head -n 1 || true)"; prefix="${proof%.relatorio.md}"
    [ -n "$proof" ] && grep -q '^| Integridade | conteúdo igual' "$proof" || die 'não há backup provado. Rode antes: backup'
    (cd "$out" && sha256sum -c --quiet "$(basename "$prefix").dump.sha256") || die 'o arquivo do backup mudou ou sumiu'
    taken_at="$(sed -n 's/^| Backup em | \(.*\) |$/\1/p' "$proof")"; hash="$(cut -d' ' -f1 "$prefix.dump.sha256")"
  fi
  clean --older-than-hours 2 | tee "$log"
  [ "$action" = cleanup ] || exit 0
  expected="$(awk -F'|' '/a_apagar/{getline; getline; gsub(/ /,"",$2); print $2; exit}' "$log")"
  [[ "$expected" =~ ^[1-9][0-9]*$ ]] || die 'não há nada a apagar'
  cutoff="$(sed -n 's/.*corte=\([0-9T:-]*\).*/\1/p' "$log" | head -n 1)"
  [ -n "$cutoff" ] || die 'o relatório não informou o corte'
  need_free 1400
  echo "Backup provado de $taken_at. A limpeza vai apagar exatamente $expected linhas repetidas da PRODUÇÃO, anteriores a $cutoff UTC."
  ask "Digite APAGAR $expected para continuar:" "APAGAR $expected"
  clean --execute --older-than-hours 2 --confirm-database "$database" --expected "$expected" --cutoff "$cutoff" \
    --backup-sha256 "$hash" --backup-at "$taken_at" --authorized-by "$(whoami)" 2>&1 | tee -a "$log"
  echo "Registro em $log. Confira a Timeline, um cliente e o Financeiro antes de rodar: reclaim"
  exit 0
fi

cat <<EOF

3. Autorização
   Vou copiar TODOS os dados de produção para $out, neste computador.
   A cópia precisa ser apagada em até 7 dias, com: bash scripts/db/production-db.sh discard
   Na cópia, sem rede, rodam: comparação, auditoria financeira, migrações e limpeza.
   A produção só é lida.
EOF
ask 'O disco deste computador está criptografado (BitLocker ou equivalente)? Digite SIM:' SIM
ask 'Digite AUTORIZO COPIAR para continuar:' 'AUTORIZO COPIAR'
printf 'Cópia autorizada em %s por %s\n' "$(date -u +%FT%TZ)" "$(whoami)" >> "$out/autorizacoes.txt"
SOURCE_DATABASE_URL="$DATABASE_URL" SOURCE_NETWORK="$network" OUT_DIR="$out" POSTGRES_IMAGE="$image" \
  bash "$here/backup-and-prove.sh" --rehearse-migrations --rehearse-cleanup

latest="$(ls -t "$out"/nexo-*.relatorio.md | head -n 1)"; prefix="${latest%.relatorio.md}"
bundle="$prefix-para-enviar.tar.gz"
tar -czf "$bundle" -C "$out" "$(basename "$prefix").relatorio.md" "$(basename "$prefix").limpeza.txt" "$(basename "$prefix").financeiro.txt"
echo
echo "Envie na conversa só este arquivo: $bundle"
echo "NÃO envie o arquivo .dump: ele tem os dados reais."

#!/usr/bin/env bash
# Operações nos bancos do Nexo, executadas pelo William, no WSL ou Linux. O ambiente é sempre o primeiro argumento:
#
#   bash scripts/db/nexo-db.sh homologacao check | backup | resume | prune | discard
#   bash scripts/db/nexo-db.sh producao    todas as operações abaixo (ou, igual: production-db.sh OPERAÇÃO)
#
#   check     confere ferramentas, chave e túnel; não copia nem muda nada
#   backup    copia, restaura sem rede, prova e ensaia na cópia
#   resume    continua um ensaio que falhou, do backup já provado; não se conecta ao banco
#   prune     apaga as cópias que passaram da política de retenção
#   discard   apaga todas as cópias guardadas neste computador
#   Só na produção:
#   report    conta o que a limpeza apagaria, por empresa e mês; somente leitura
#   cleanup   apaga os bloqueios repetidos; exige backup provado de hoje; retomável
#   verify    compara o banco com o backup usado; não apaga nada
#   reclaim   devolve o espaço ao disco, depois da limpeza
#   restore [empresa]   devolve as linhas apagadas, todas ou de uma empresa
#
# Cada ambiente tem projeto, pasta, porta do túnel e frase de autorização próprios, e uma pasta com cópias de um
# ambiente é recusada pelo outro.
# Retenção: na homologação, ficam as 3 cópias completas mais novas, e as demais saem ao fim de cada backup. Na
# produção, a cópia vale 7 dias e só sai quando o William manda (prune ou discard); a usada em uma limpeza é poupada.
# Conecta pela rede privada do Railway com a chave SSH do próprio William: não abre o banco para a
# internet, não muda variável nem publica nada. O endereço do banco não aparece na tela.
set -euo pipefail
umask 077
die() { printf '\nPAROU: %s\n' "$*" >&2; exit 1; }
ok() { printf '  ok  %s\n' "$*"; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) die 'rode no terminal do Ubuntu (WSL), e não no Git Bash' ;; esac
place="${1:-}"
case "$place" in
  producao)
    label='produção' project=9a523455-f4b8-4cd2-9a2f-552c490527ba environment=production service='@nexogestao/api'
    folder=nexo-backup default_port=55432 min_gb=10 phrase='AUTORIZO COPIAR' rehearsal=(--rehearse-migrations --rehearse-cleanup)
    actions='check backup resume prune discard report cleanup verify reclaim restore' ;;
  homologacao)
    label='homologação' project=598bd00d-391e-43db-9b63-87fdf4ba057d environment=homologacao service=api
    folder=nexo-backup-homologacao default_port=55433 min_gb=2 phrase='AUTORIZO COPIAR HOMOLOGACAO' rehearsal=(--rehearse-migrations)
    actions='check backup resume prune discard' ;;
  *) die 'informe o ambiente primeiro: producao ou homologacao' ;;
esac
shift
# A chave é da conta no Railway, e não de um ambiente: a mesma serve aos dois.
key="${NEXO_SSH_KEY:-$HOME/.ssh/railway_nexo_producao}"
out="${OUT_DIR:-$HOME/$folder}"
port="${NEXO_TUNNEL_PORT:-$default_port}"
image="${POSTGRES_IMAGE:-postgres:18}"
here="$(cd "$(dirname "$0")" && pwd)"
action="${1:-}"
[[ -n "$action" && " $actions " == *" $action "* ]] || die "na $label, informe uma destas operações: $actions"
org=''
if [ "$action" = restore ] && [ $# -eq 2 ]; then org="$2"; [[ "$org" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || die 'identificador de empresa inválido'
else [ $# -eq 1 ] || die 'informe só a operação'; fi
# O PostgreSQL não enxerga o tamanho do volume: quem informa é o Railway, em MB de 1.000.000 de bytes.
volume_free() {
  railway volume -p "$project" -e "$environment" list --json 2>/dev/null < /dev/null | tr -d '\r' | awk '
    /"currentSizeMB":/ {gsub(/[^0-9.]/, "", $2); used = $2} /"serviceName":/ {pg = /"Postgres"/}
    /"sizeMB":/ {gsub(/[^0-9.]/, "", $2); if (pg && used != "") {printf "%d", $2 - used; exit}}' || true
}
free=''
need_free() {
  free="$(volume_free)"
  if [[ "$free" =~ ^[0-9]{1,7}$ ]]; then echo "Volume do PostgreSQL: $free MB livres, medidos no Railway."
  else read -r -p "Quantos MB livres o volume do PostgreSQL mostra no Railway agora? " free; fi
  [[ "$free" =~ ^[0-9]{1,7}$ ]] && ((10#$free >= $1)) || die "são necessários $1 MB livres no volume; nada foi feito."
}
ask() { local answer; read -r -p "$1 " answer; [ "$answer" = "$2" ] || die 'não confirmado; nada foi feito.'; }

# Antes da separação por ambiente, toda cópia era de produção.
owner="$(cat "$out/.ambiente" 2>/dev/null || true)"
if [ -z "$owner" ] && compgen -G "$out/nexo-*" >/dev/null; then owner=producao; fi
[ -z "$owner" ] || [ "$owner" = "$place" ] || die "$out guarda cópias de $owner. Confira o ambiente e a variável OUT_DIR; nada foi feito."

# Cópias fora da política de retenção, pelo horário que está no nome.
expired() {
  local name stamp age kept=0
  while IFS= read -r name; do
    stamp="$(sed -E 's/^nexo-(....)(..)(..)T(..)(..)(..)Z$/\1-\2-\3T\4:\5:\6Z/' <<< "$name")"
    age=$(( $(date -u +%s) - $(date -u -d "$stamp" +%s) ))
    if [ "$place" = producao ]; then
      [ -f "$out/$name.dump" ] && ((age > 7 * 86400)) && ! grep -qsxF "$name" "$out/limpeza-usou.txt" || continue
    elif [ -f "$out/$name.dump" ] && [ -f "$out/$name.relatorio.md" ]; then
      kept=$((kept + 1)); ((kept > 3)) || continue
    # Um ensaio interrompido pode ser retomado por 24 horas.
    elif [ -f "$out/$name.dump" ] && ((age <= 86400)); then continue; fi
    printf '%s\n' "$name"
  done < <(find "$out" -maxdepth 1 -type f -name 'nexo-*' -printf '%f\n' | sed -nE 's/^(nexo-[0-9]{8}T[0-9]{6}Z)[.-].*$/\1/p' | sort -ru)
}
# Na produção ficam os relatórios, sem dados pessoais, como no discard.
prune() {
  local name; while IFS= read -r name; do
    if [ "$place" = producao ]; then rm -f -- "$out/$name.dump" "$out/$name.dump.sha256"; else rm -f -- "$out/$name".*; fi
    printf 'Retenção: %s apagado em %s\n' "$name" "$(date -u +%FT%TZ)" | tee -a "$out/descarte.txt"
  done <<< "$1"
}

if [ "$action" = prune ]; then
  [ -d "$out" ] || die "não há cópias em $out"
  old="$(expired)"
  [ -n "$old" ] || { echo "Nenhuma cópia de $label fora da política em $out."; exit 0; }
  echo "Cópias de $label fora da política, em $out:"; sed 's/^/  /' <<< "$old"
  ask 'Digite APAGAR para remover:' APAGAR
  prune "$old"; exit 0
fi

if [ "$action" = discard ]; then
  [ -d "$out" ] || die "não há cópias em $out"
  echo "Cópias de $label em $out:"
  find "$out" -maxdepth 1 -name 'nexo-*.dump*' -printf '  %f  %s bytes\n'
  [ ! -s "$out/limpeza-usou.txt" ] || echo 'Houve limpeza com um destes backups: sem ele, as linhas apagadas não voltam mais.'
  ask 'Digite APAGAR para remover os backups acima:' APAGAR
  find "$out" -maxdepth 1 -name 'nexo-*.dump*' -delete
  printf 'Apagado em %s por %s\n' "$(date -u +%FT%TZ)" "$(whoami)" | tee -a "$out/descarte.txt"
  echo 'Os relatórios, sem dados pessoais, ficaram. Esvazie também qualquer outra cópia que tenha feito.'
  exit 0
fi

if [ "$action" = resume ]; then
  for tool in docker sha256sum comm; do command -v "$tool" >/dev/null || die "falta instalar: $tool"; done
  docker info >/dev/null 2>&1 || die 'o Docker não está respondendo. Abra o Docker Desktop ou inicie o serviço.'
  last="$(ls -t "$out"/nexo-*.andamento.md 2>/dev/null | head -n 1 || true)"
  [ -n "$last" ] || die "não há ensaio interrompido em $out. Rode: backup"
  echo "Continuando de $(basename "$last" .andamento.md), neste computador, em um banco sem rede. A $label não é acessada."
  unset SOURCE_DATABASE_URL
  OUT_DIR="$out" BACKUP_ENVIRONMENT="$label" POSTGRES_IMAGE="$image" bash "$here/backup-and-prove.sh" --resume "$(basename "$last" .andamento.md)" "${rehearsal[@]}"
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
((free_gb >= min_gb)) || die "há ${free_gb} GB livres em $out; são necessários $min_gb"
ok "Docker, Railway, chave e ${free_gb} GB livres"

echo "2. Conexão com a $label"
remote() { railway ssh -p "$project" -e "$environment" -s "$service" -i "$key" -- sh -c "$1" < /dev/null; }
where="$(remote 'echo "alvo=$RAILWAY_ENVIRONMENT_NAME/$RAILWAY_SERVICE_NAME"' | tr -d '\r' | grep -o 'alvo=.*' || true)"
[ "$where" = "alvo=$environment/$service" ] || die "conectou em \"${where:-nada}\", e não na API de $label"
ok "$where"
# O endereço fica só na memória deste script.
url="$(remote 'printf "%s\n" "$DATABASE_URL"' | tr -d '\r' | grep -oE 'postgres(ql)?://[^[:space:]]+' | head -n 1 || true)"
[[ "$url" =~ ^(postgres(ql)?://[^@/]+@)([^:/@]+)(:([0-9]+))?(/.*)$ ]] || die 'não foi possível ler o endereço do banco'
credentials="${BASH_REMATCH[1]}" db_host="${BASH_REMATCH[3]}" db_port="${BASH_REMATCH[5]:-5432}" path="${BASH_REMATCH[6]}"
[[ "$db_host" == *.railway.internal ]] || die 'o banco não está na rede privada do Railway; confira antes de seguir'

tmp="$(mktemp -d)"; control="$tmp/ssh"
stop() { rc=$?; ssh -S "$control" -O exit nexo-$place-tunel >/dev/null 2>&1 || true; rm -rf "$tmp"; exit "$rc"; }
trap stop EXIT
railway ssh config -p "$project" -e "$environment" -s "$service" -i "$key" --alias nexo-$place-tunel --path "$tmp/config" >/dev/null
ssh -F "$tmp/config" -f -N -M -S "$control" -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 \
  -L "127.0.0.1:$port:$db_host:$db_port" nexo-$place-tunel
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
  database="${path#/}"; database="${database%%\?*}"
  log="$out/operacao-$(date -u +%Y%m%dT%H%M%SZ)-$action.txt"
  prefix='' manifest='' cutoff='' expected='' taken_at='' hash=''
  clean() { docker run --rm --network "$network" -e DATABASE_URL -v "$here:/db:ro" ${manifest:+-v "$manifest:/manifesto.csv:ro"} "$image" bash /db/timeline-cleanup.sh "$@"; }
  # Backup provado, com manifesto, e os arquivos ainda iguais aos daquele momento.
  load_proof() {
    local proof="$1"; prefix="${proof%.relatorio.md}"
    [ -f "$proof" ] && grep -q '^| Integridade | conteúdo igual' "$proof" || die 'não há backup provado. Rode antes: backup'
    grep -q '^| Concluído em |' "$proof" || die 'este backup não terminou o ensaio na cópia. Rode: backup'
    [ -s "$prefix.manifesto.csv" ] || die 'este backup é de uma versão antiga, sem manifesto. Rode de novo: backup'
    (cd "$out" && sha256sum -c --quiet "$(basename "$prefix").manifesto.csv.sha256") || die 'o manifesto mudou ou sumiu'
    if [ "${2:-}" = dump ]; then (cd "$out" && sha256sum -c --quiet "$(basename "$prefix").dump.sha256") || die 'o arquivo do backup mudou ou sumiu'; fi
    manifest="$prefix.manifesto.csv"
    taken_at="$(sed -n 's/^| Backup em | \(.*\) |$/\1/p' "$proof")"; hash="$(cut -d' ' -f1 "$prefix.dump.sha256")"
    cutoff="$(sed -n '1s/^#corte=\([0-9T:-]*\) .*/\1/p' "$manifest")"
    expected="$(awk -F, '!/^#/ {n += $3} END {printf "%d", n}' "$manifest")"
    [ -n "$cutoff" ] || die 'o manifesto não informa o corte'
  }
  latest="$(ls -t "$out"/nexo-*.relatorio.md 2>/dev/null | head -n 1 || true)"
  # Conferir, recuperar espaço e devolver usam o backup da limpeza, não um mais novo, que já não tem as linhas.
  used="$(tail -n 1 "$out/limpeza-usou.txt" 2>/dev/null || true)"; used="${NEXO_BACKUP:-$used}"
  used="${used:+$out/$used.relatorio.md}"; used="${used:-$latest}"
  verify() { clean --verify --manifest /manifesto.csv --cutoff "$cutoff" --older-than-hours 2 | tee "$log"; summary="$(grep '^CONFERÊNCIA: ' "$log" || true)"; [ -n "$summary" ] || die 'a conferência não terminou'; }

  case "$action" in
  report)
    need_free 300
    if [ -n "$latest" ] && [ -s "${latest%.relatorio.md}.manifesto.csv" ]; then load_proof "$latest"; fi
    clean --older-than-hours 2 ${cutoff:+--cutoff "$cutoff"} | tee "$log"
    [ -n "$cutoff" ] || { echo 'Contagem sem backup: serve para consulta. A autorização sai do backup.'; exit 0; }
    found="$(awk -F'|' '/a_apagar/{getline; getline; gsub(/ /,"",$2); print $2; exit}' "$log")"
    if [ "$found" = "$expected" ]; then echo "CONFERE: produção e backup de $taken_at têm as mesmas $expected linhas a apagar, anteriores a $cutoff UTC."
    else echo "Diferença: produção tem $found e o backup de $taken_at, $expected. Normal só se a limpeza já começou; confira com: verify"; fi ;;
  verify) load_proof "$used"; need_free 300; verify ;;
  cleanup)
    load_proof "$latest" dump
    [[ "$expected" =~ ^[1-9][0-9]*$ ]] || die 'não há nada a apagar'
    need_free 1200
    verify
    [[ "$summary" == *' divergentes=0' ]] || die 'a produção não está igual ao backup. Nada foi apagado; faça outro backup'
    left="$(sed -n 's/.* restantes=\([0-9]*\) .*/\1/p' <<< "$summary")"
    [ "$left" != 0 ] || die 'esta limpeza já terminou; não há nada a apagar'
    [ "$left" = "$expected" ] || echo "RETOMADA: $((expected - left)) linhas já saíram; faltam $left."
    # Para bem antes de encher o disco, com o que já saiu preservado e retomável.
    growth=$((10#$free - 500)); ((growth <= 700)) || growth=700
    echo "Backup provado de $taken_at. A limpeza vai apagar exatamente $expected linhas repetidas da PRODUÇÃO, anteriores a $cutoff UTC."
    ask "Digite APAGAR $expected para continuar:" "APAGAR $expected"
    basename "$prefix" >> "$out/limpeza-usou.txt"
    clean --execute --older-than-hours 2 --manifest /manifesto.csv --confirm-database "$database" --expected "$expected" --cutoff "$cutoff" \
      --backup-sha256 "$hash" --backup-at "$taken_at" --max-growth-mb "$growth" --authorized-by "$(whoami)" 2>&1 | tee -a "$log"
    echo "Registro em $log. Confira a Timeline, um cliente e o Financeiro antes de rodar: reclaim" ;;
  reclaim)
    load_proof "$used"
    need_free 500
    verify
    [[ "$summary" == *' restantes=0 divergentes=0' ]] || die 'a limpeza não terminou ou o banco está diferente do previsto'
    echo 'Vai reescrever a tabela da Timeline e devolver o espaço ao disco. Ela fica travada por instantes.'
    ask 'Digite AUTORIZO RECUPERAR para continuar:' 'AUTORIZO RECUPERAR'
    clean --reclaim --confirm-database "$database" --authorized-by "$(whoami)" 2>&1 | tee -a "$log" ;;
  restore)
    load_proof "$used" dump
    back() { TARGET_DATABASE_URL="$DATABASE_URL" TARGET_NETWORK="$network" POSTGRES_IMAGE="$image" bash "$here/timeline-restore.sh" \
      --dump "$prefix.dump" --sha256 "$hash" --manifest "$manifest" ${org:+--org "$org"} "$@"; }
    back | tee "$log"
    missing="$(sed -n 's/.*FALTAM=\([0-9]*\).*/\1/p' "$log")"
    [[ "$missing" =~ ^[1-9][0-9]*$ ]] || die 'não falta nenhuma linha deste backup'
    # Cada linha volta a ocupar cerca de 2 kB com os nove índices; 800 MB são log de transações e folga.
    reusable="$(sed -n 's/.*dentro da tabela: \([0-9]*\) MB.*/\1/p' "$log")"
    [ -n "$reusable" ] || { reusable=0; echo 'O PostgreSQL ainda não liberou o espaço da limpeza; em alguns minutos a volta exige menos disco.'; }
    needed=$((missing * 21 / 10000 - reusable)); ((needed > 0)) || needed=0
    need_free $((needed + 800))
    echo "Vai devolver $missing linhas à PRODUÇÃO, do backup de $taken_at. Nada que existe hoje é alterado."
    ask "Digite DEVOLVER $missing para continuar:" "DEVOLVER $missing"
    back --execute --expected "$missing" --confirm-database "$database" --max-growth-mb $((10#$free - 500)) --authorized-by "$(whoami)" 2>&1 | tee -a "$log" ;;
  esac
  exit 0
fi

[ "$place" = producao ] && limit='A cópia precisa ser apagada em até 7 dias, com: bash scripts/db/production-db.sh discard' tests='comparação, auditoria financeira, migrações, limpeza e volta das linhas'
[ "$place" = homologacao ] && limit='Ficam as 3 cópias completas mais novas; as anteriores saem sozinhas.' tests='comparação, auditoria financeira e migrações'
cat <<EOF

3. Autorização
   Vou copiar TODOS os dados de $label para $out, neste computador.
   $limit
   Na cópia, sem rede, rodam: $tests.
   A $label só é lida.
EOF
ask 'O disco deste computador está criptografado (BitLocker ou equivalente)? Digite SIM:' SIM
ask "Digite $phrase para continuar:" "$phrase"
printf '%s\n' "$place" > "$out/.ambiente"
printf 'Cópia autorizada em %s por %s\n' "$(date -u +%FT%TZ)" "$(whoami)" >> "$out/autorizacoes.txt"
SOURCE_DATABASE_URL="$DATABASE_URL" SOURCE_NETWORK="$network" OUT_DIR="$out" BACKUP_ENVIRONMENT="$label" POSTGRES_IMAGE="$image" \
  bash "$here/backup-and-prove.sh" "${rehearsal[@]}"

latest="$(ls -t "$out"/nexo-*.relatorio.md | head -n 1)"; prefix="${latest%.relatorio.md}"
old="$(expired)"
if [ "$place" = homologacao ]; then
  [ -z "$old" ] || prune "$old"
  printf '\nBackup de homologação provado: %s\nPara mostrar o resultado, envie só o relatório: %s\n' "$prefix.dump" "$latest"
else
  bundle="$prefix-para-enviar.tar.gz"
  tar -czf "$bundle" -C "$out" "$(basename "$prefix").relatorio.md" "$(basename "$prefix").limpeza.txt" "$(basename "$prefix").financeiro.txt" "$(basename "$prefix").manifesto.csv"
  echo
  echo "Envie na conversa só este arquivo: $bundle"
  [ -z "$old" ] || printf 'Há cópias com mais de 7 dias. Para apagar: bash scripts/db/production-db.sh prune\n%s\n' "$old"
fi
echo "NÃO envie o arquivo .dump: ele tem os dados reais."

# Luma — teste de escala e resiliência (L1-D1.1)

Roteiro do teste de escala da Luma Native. Os critérios foram definidos **antes** da execução. O teste roda só em pilha **descartável**: Compose no runner do CI, com Postgres, Redis, API e web próprios e dados sintéticos. Carga na homologação compartilhada exige autorização específica do proprietário.

## 1. Como roda

- Workflow `luma-scale` (`.github/workflows/luma-scale.yml`): roda só em push para a branch temporária `claude/luma-scale-run`.
- `tools/luma-scale/run.sh` sobe a pilha de produção do Compose em modo descartável, com:
  - `LUMA_CHAT_ENABLED=true`;
  - livro de uso em Redis;
  - assinatura interna C7.2d;
  - limites diários altos para não mascarar a concorrência.
  Os limites de concorrência ficam no padrão: 4 por empresa, 32 globais e 1 por usuário.
- `seed.mjs` cria os dados sintéticos e os tokens de sessão com o segredo da pilha descartável:
  - 1.000 usuários da Luma, em empresas de 10 usuários;
  - 60 usuários de sonda;
  - papéis variados.
- `load.mjs` roda numa rede interna e chama o web direto (`http://web:3010`).
  - Base: 45 s só com a sonda da operação principal, com 60 usuários lendo `dashboard.kpis` a cada 7 s (abaixo do limite padrão da API, de 10 requisições/min por usuário).
  - Etapas com 10, 50, 100, 500 e 1.000 usuários simulados da Luma: 60 s cada, com pausa de 10 a 30 s entre perguntas e mistura de perguntas, continuações, contestações e explicações.
  - Recuperação: 45 s só com a sonda.
- Amostras a cada 5 s: CPU e memória dos contêineres, memória do Redis, chaves da Luma e conexões do PostgreSQL.
- Resiliência, depois da carga: Redis, PostgreSQL e API fora e de volta; reinício do web e da API.
  - Mede a resposta durante a falha e o tempo até a Luma voltar a responder.
  - Confere se as vagas globais (`gi`) zeraram depois da concessão.

## 2. Critérios de interrupção (definidos antes)

A rampa para na etapa em que ocorrer qualquer um destes:
- p95 da operação principal (sonda) acima de 3× o p95 da base, e mais de 500 ms acima dela;
- erro na operação principal acima de 1% (qualquer HTTP diferente de 200);
- 5xx ou falha de conexão nas chamadas da Luma acima de 5%.

Recusas da Luma por proteção (`limit`, `unavailable` por saturação) **não** são erro: são o mecanismo funcionando. Elas aparecem separadas por status.

## 3. Critérios de aceite

- Nenhuma etapa interrompida pelos critérios do §2 até 500 usuários. Em 1.000, o teste registra se a operação principal se manteve.
- Na recuperação, o p95 da operação principal volta a até 1,5× a base.
- Com Redis ou PostgreSQL fora, a Luma responde `unavailable`, sem 5xx do web. Depois da volta, ela responde de novo em até 2 minutos (disjuntor de 30 s).
- Vagas globais em zero depois da concessão (nenhuma vaga presa).

## 4. Limites do que o teste prova

- É um runner do GitHub (4 vCPU, 16 GB), com um processo de API e um de web. Não é a topologia do Railway.
- Os números valem como comparação (com e sem Luma, por etapa), não como capacidade de produção.
- Os dados sintéticos são pequenos, e as leituras são rápidas.
- Usuários simulados não são pessoas: a pausa entre perguntas é fixa no intervalo.

## 5. Resultados (15/12/2026, runner do GitHub, pilha descartável)

Três execuções com o mesmo roteiro. A tabela usa a 3ª (`3d75b94`), a que tem a análise de motivos. As outras duas confirmam a ordem de grandeza: na 1ª (`24abba0`), a operação principal teve p95 de 126 ms com 1.000 usuários.

| Etapa | Luma req/s | Luma p50 / p95 / p99 (ms) | Respostas da Luma | Operação principal p50 / p95 / p99 (ms) | Erros |
|---|---|---|---|---|---|
| Base (sem Luma) | — | — | — | 13 / 21 / 62 | 0 |
| 10 usuários | 0,4 | 30 / 55 / 105 | 27 respondidas, 8 sem dado | 12 / 16 / 24 | 0 |
| 50 | 2,0 | 27 / 48 / 71 | 137 / 36 | 12 / 17 / 23 | 0 |
| 100 | 3,8 | 27 / 52 / 74 | 261 / 69 | 12 / 17 / 23 | 0 |
| 500 | 19,1 | 30 / 217 / 518 | 1.290 / 339, **72 recusadas (proteção)** | 11 / 50 / 149 | 0 |
| 1.000 | 38,2 | 47 / 309 / 555 | 2.251 / 589, **584 recusadas (proteção)** | 15 / 104 / 230 | 0 |
| Recuperação (sem Luma) | — | — | — | 12 / 15 / 24 | 0 |

- **Interrupções:** nenhuma etapa bateu os critérios do §2. Com 1.000 usuários, o p95 da operação principal foi 5× o da base (104 ms contra 21 ms), mas ficou abaixo do limite de +500 ms. Na recuperação voltou a 15 ms.
- **Recusas por proteção:** 656, todas pelo limite por processo (`process_inflight`, 16 perguntas simultâneas no BFF), que agora aparece no log.
  - O disjuntor ficou fechado o tempo todo. Não houve recusa por heap, event loop ou leituras pendentes.
  - Nenhum HTTP diferente de 200 em 11.326 chamadas.
- **"Sem dado" (~20%):** são continuações sem contexto ou perguntas sobre dados que não existem na base sintética. É o comportamento esperado.
- **Picos de recursos (amostras a cada 5 s):**
  - API: CPU de 91% e 461 MiB. É o gargalo: as leituras da Luma e o painel passam por ela.
  - Web: 10% e 100 MiB.
  - PostgreSQL: 10% e 86 MiB.
  - Redis: 7% e 10 MiB.
- **Leituras reaproveitadas:** 0 nesta mistura de perguntas, que têm uma consulta por pergunta. O reaproveitamento é coberto pelos testes de unidade.

### Resiliência (1ª execução, `24abba0`)

| Falha | Luma durante a falha | Operação principal | Volta da Luma |
|---|---|---|---|
| Redis fora | `unavailable` em 93 ms (falha fechada) | 200 | respondeu em 3,2 s |
| PostgreSQL fora | 401 (sessão não validada) | 401 | 0,2 s depois da volta |
| API fora | 401 | 401 | 3,3 s |
| Web reiniciado | — | — | 3,3 s |
| API reiniciada | — | — | 6,4 s |

- Nenhuma vaga global ficou presa depois da concessão (`gi` = 0).
- **Achado (fora da Luma):** com PostgreSQL ou API fora, o BFF trata a sessão como inválida (401) em todo o app, porque a validação `/me` falha. Isso é anterior à Luma e não foi corrigido neste lote.
- Os 429 da sonda logo depois de algumas voltas vinham do limite padrão de 10 requisições/min por usuário, porque a sonda repetia o mesmo usuário. A sonda foi corrigida.

## P2 — comparação local reproduzível

Para o Compose do §1, use `LOAD_SEED=1427 bash tools/luma-scale/run.sh`.
Para comparar o motor antigo e o novo em uma mesma máquina, use os instrumentos
desta revisão nas duas cópias, mantendo o código de aplicação de cada revisão.
A semente fixa as pausas de cada usuário. Os IDs das conversas continuam aleatórios.
O teste é de ciclo fechado. Um atendimento mais lento pode reduzir o número de
perguntas concluídas. Não comparar apenas a porcentagem de recusas.

### Perfil local de 19/12

1. Em máquina isolada, use Node 24, um processo por aplicação e apenas dados
   sintéticos. Use o bloco de variáveis descartáveis de `run.sh` (inclusive a
   chave efêmera), com `NODE_ENV=development`. Substitua os hosts do banco e
   do Redis por `127.0.0.1`, portas 55439 e 56379. Use `API_PORT=3000`,
   `WEB_PORT=3010`, `NEXO_API_URL=http://127.0.0.1:3000` e
   `WEB_URL=http://127.0.0.1:3010`. Nunca use um .env compartilhado.
2. Para cada rodada crie contêineres vazios, `p2db` (postgres:15, opção
   `-c shared_preload_libraries=pg_stat_statements`) e `p2redis` (redis:7 com
   `--requirepass`), expondo portas apenas no loopback. Aplique as migrations.
   Gere uma vez `node tools/luma-scale/seed.mjs 1000 10 "$work"` em diretório
   privado e importe o mesmo seed.sql via psql nas duas rodadas dentro das 4 h
   dos tokens. Execute `CREATE EXTENSION pg_stat_statements` e `ANALYZE`.
3. Compile a API com `tsc -p tsconfig.build.json` em apps/api e o BFF em apps/web
   com `esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist --define:process.env.NODE_ENV='"production"'`.
   Com `dir` absoluto e vazio por rodada, `tools` apontando para tools/luma-scale
   e as variáveis acima exportadas, execute a partir da raiz.

```bash
export TOKENS="$work/tokens.json" OUT="$dir/result.json" LOAD_SEED=1427
(cd apps/api && METRICS="$dir/api.metrics" exec node -r "$tools/sample.cjs" dist/main.js) >"$dir/api.log" 2>&1 & api=$!
(cd apps/web && METRICS="$dir/web.metrics" exec node -r "$tools/sample.cjs" dist/index.js) >"$dir/web.log" 2>&1 & web=$!
sleep 6
docker exec p2db psql -U nexo_scale -c 'SELECT pg_stat_statements_reset()'
bash "$tools/sample-db.sh" >"$dir/db.metrics" & sampler=$!
node "$tools/load.mjs"
kill "$sampler"
node "$tools/report.mjs" "$dir" >"$dir/summary.json"
docker exec p2db psql -U nexo_scale -c 'SELECT calls,total_exec_time,left(query,130) FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 12'
```

Confira `stopped` antes de prosseguir. Ao final das duas medições, na segunda
pilha descartável, rode o cenário complementar uma vez, antes de derrubar as
dependências. Use `docker exec -i p2db psql -U nexo_scale < "$tools/balances.sql"`
e `node "$tools/balances.mjs"`. Siga a ordem de falhas e sondas de `run.sh`,
usando o arquivo temporário de tokens em `probe.mjs`. Encerre os processos e
remova os contêineres e volumes descartáveis locais, chaves, SQL e logs.
Publique somente os agregados sanitizados.

### Interpretação

- O tempo por intenção inclui a rede local. O tempo por capacidade mede a
  pergunta no motor, inclusive espera. Uma pergunta pode acionar mais de uma
  capacidade. As leituras lógicas incluem direitos e fuso, excluem o livro e
  autenticação. Não correspondem ao número de comandos SQL.
- `initial5s` usa a hora do evento menos a latência do motor, posterior ao
  acesso ao BFF. O roteiro mantém a rajada de entrada em 5 s e 60 s de emissão
  com pausas de 10–30 s. RPS divide pelos segundos reais incluindo drenagem.
- CPU por processo em porcentagem de um núcleo e RSS em MiB, a cada segundo.
  O atraso é o maior P99 das janelas de 1 s, com resolução de 10 ms. Amostras
  de banco e Redis a cada ~4,3 s podem perder picos. O PostgreSQL inclui a
  conexão da sonda. A recuperação é uma janela de 45 s após drenagem.
- HTTP 200 inclui recusas e ausência de dados. Conte as recusas por admissão
  separadamente de limites do livro, falhas de etapas, direitos e `no_data`.
  O verificador confere fatos citados. Não é uma auditoria humana da resposta.

### P2.1 — dois BFFs, mesma API e mesmo Redis (20/12)

Use o perfil local anterior com `dir` novo e sem outros processos na máquina.
Recrie as bases a partir do mesmo seed antes de cada ensaio. A referência
é o código de aplicação de `9f417524` com o gerador e as sondas desta revisão.
Nos comandos de inicialização, acrescente `-r "$tools/sample-session.cjs"` ao
Node da API antes de dist/main.js. Essa instrumentação local mede o tempo
decorrido na validação persistida, incluindo a espera pelo banco. Não mede
a verificação criptográfica nem grava argumentos ou retornos.

Antes da pausa de inicialização, adicione o segundo BFF e ative a distribuição
local no gerador. A sonda do painel mantém afinidade por usuário. As perguntas
alternam de processo a cada turno da mesma conversa, com a primeira réplica
escolhida pela paridade do índice do usuário. A soma de usuários permanece
a mesma. Ambos os BFFs usam a mesma API. Não há balanceador externo.

```bash
(cd apps/web && WEB_PORT=3011 METRICS="$dir/web2.metrics" exec node -r "$tools/sample.cjs" dist/index.js) >"$dir/web2.log" 2>&1 & web2=$!
export LUMA_SECOND_LOCAL_BFF=1 WEB_URL=http://127.0.0.1:3010
```

1. Execute a rampa integral nas duas versões com os limites originais. Consulte
   `stopped` e os critérios do §2 antes de seguir. Aqueça ambas da mesma forma
   usando somente a fase base do próprio gerador.
2. Para a medição adicional, use `STAGES=1000 STAGE_MS=300000 node "$tools/load.mjs"`
   em pilha limpa da revisão candidata após a rampa. Mantenha uma única
   rajada inicial e as pausas normais. Compare cada minuto do motor e a
   primeira janela separadamente da média de cinco minutos. O último minuto
   incorpora a drenagem. Percentis por minuto medem o motor desde a admissão,
   enquanto os da etapa incluem o transporte e a validação de sessão no BFF.
3. Em outra pilha limpa da revisão candidata, repita toda a rampa exportando
   `LUMA_MAX_INFLIGHT_PER_PROCESS=8` antes de iniciar ambos os BFFs. Esse
   ensaio divide entre as réplicas o orçamento local do perfil de um processo.
   O limite Redis é sempre 32. A configuração do produto permanece inalterada.

Interrompa os processos após cada execução, incluindo `kill "$web2"`.
Gere o relatório pelo mesmo `report.mjs`. Janelas de sessão usam o instante
de conclusão e incluem todas as rotas, inclusive o painel. As durações por
rota cobrem a rodada inteira. Só entram nomes de rotas conhecidos. O total
de recusas de concorrência inclui `process_inflight`, `busy_global`,
`busy_organization` e `busy_user`. Em caso de outras proteções, examine
também os contadores de pressão e disjuntor. Não some recusas de admissão
duas vezes. Compare as taxas de todas as etapas e inclua regressões.

### P2.2 — admissão antes de /me e afinidade de CPU (20/12/2026)

Reproduzir o perfil de dois BFFs da P2.1 com os limites normais. O host usado
expôs CPUs lógicas 0, 1 e 2 com uma cota total de 200.000 µs por 100.000 µs.
Confirme o conjunto disponível com `taskset -pc $$` e a cota de cgroup em
`/sys/fs/cgroup/cpu.max`. Use os mesmos conjuntos em todas as rodadas.

- Inicie os dois contêineres locais com `--cpuset-cpus 0,1`, API e BFFs com
  `exec taskset -c 0,1 node` e os mesmos arquivos de instrumentação do P2.1.
  Execute o gerador com `taskset -c 2 node "$tools/load.mjs"`. Essa afinidade
  separa o escalonamento em CPUs lógicas. O host e a cota continuam compartilhados.
- Em base vazia e com a mesma massa, compare a rampa de `ead7ccc8` com a
  candidata usando `LUMA_INGRESS_ENABLED=true` nos dois BFFs da candidata.
  Aguarde sete segundos após a inicialização e zere pg_stat_statements.
  Preserve as etapas, sondas e critérios de parada dos §§1–3. Após a rampa,
  faça o ensaio adicional de cinco minutos em pilha limpa com a candidata
  e `STAGES=1000 STAGE_MS=300000`. Mantenha `LOAD_SEED=1427` em todos.
- A fila experimental é local e desligada por padrão. Reserva até seis
  requisições HTTP por processo do início da validação até fim ou desconexão.
  Apenas POST isolado de luma.ask com credencial segue este caminho.
  Lotes continuam sujeitos aos limites do motor. No máximo 192 esperas e
  uma pendente por digest de credencial. O digest serve apenas para limitar
  duplicatas. A identidade depende da resposta validada de /me. Não há
  alteração em limites do motor, disjuntor, papéis, cotas ou Redis.
- Só corpos de tamanho declarado entre 1 e 4.096 bytes sem codificação podem
  esperar. O máximo é o menor entre 3 s e metade do prazo do motor. A espera
  é descontada do prazo do motor e não reserva cota. Desconexão ou cancelamento
  local na limpeza da conversa e saída da sessão retiram a espera. A limpeza
  em outra réplica não alcança esta fila antes da admissão no Redis. Evitar
  ativação fora do ensaio até validar esse caso e a justiça entre empresas.
- O relatório distingue `ingress` (antes da sessão) de `engine` (após a sessão).
  As recusas de entrada já aparecem em `resource_protection`. Na rodada longa
  use `clientMinutes` para contar todas as chegadas, inclusive as que não
  alcançaram o motor. Compare também `answered`, fontes, volume, P95/P99 e
  recuperação. A espera afeta o volume no gerador de ciclo fechado.
- Rollback do experimento pela remoção da variável nos dois BFFs e reinício.
  Não há alteração em contrato de dados, chave ou versão do banco.

### P2.2 — limpeza entre réplicas

Para repetir a comparação do §16.23, use o perfil de afinidade acima em
`f06cfa26` e na candidata, com `LUMA_INGRESS_ENABLED=true` na API e em
ambos os BFFs nas duas rodadas. A API antiga ignora a opção. Na candidata,
inicie a API atualizada antes dos BFFs. A opção continua desligada por padrão.
Sem coordenação na API, perguntas com conversa que esperaram na fila são
recusadas. A configuração deve ser uniforme em todas as réplicas da API.

- A limpeza em outro processo não retira imediatamente a espera local.
  A API grava um marcador por empresa, usuário e sessão por 30 s no Redis.
  O início atômico verifica o marcador antes de vincular a pergunta ou consumir
  cota. Se o início aconteceu primeiro, a limpeza desfaz o vínculo normal.
  Nesse intervalo uma nova pergunta da mesma sessão que também precise esperar
  pode ser recusada, inclusive em outra conversa. Perguntas imediatas seguem
  normalmente. A proteção não cobre perda do estado do Redis.
- Após a carga, para testar a corrida em loopback, reinicie a pilha local
  com a massa sintética e `NODE_ENV=development`. Somente no segundo BFF
  (porta 3011), use `node --import="$tools/clear-queued.mjs" dist/index.js`
  em apps/web, com a API em 127.0.0.1:3000. Antes de outras perguntas, rode
  `TOKENS="$work/tokens.json" node "$tools/clear-queued.mjs"` no gerador.
  O teste atrasa os seis primeiros GET de sessão desse BFF por um segundo.
  Confirme seis respostas, limpeza pelo BFF 3010, recusa da sétima pergunta
  e sucesso da pergunta imediata seguinte. Remova o preload após o teste.
  Nunca use o atraso nas medições de desempenho.
- Na reversão, primeiro desligue a opção nos BFFs e drene as esperas.
  Em seguida desligue na API. Os marcadores vencem sem limpeza manual.

### P2.3 — comparação de rajadas (20/12/2026)

Reproduza o perfil local do P2.2, com o mesmo host, afinidade, semente,
massa sintética, consumidores, cotas e limites. Use o gerador existente.
Recrie a pilha antes de cada rodada. Preserve a interrupção do §2. Mantenha
a admissão experimental ligada somente nos processos descartáveis. Verifique
o mesmo conjunto de CPUs e a mesma versão dos binários em cada par.

1. Execute quatro rampas na ordem referência, candidata, candidata, referência.
   Use a mesma versão do gerador e do relatório em todas. Guarde cada saída
   de `report.mjs` em um JSON próprio. Intercale ensaios sustentados de cinco
   minutos em pilha limpa após a segunda candidata e a referência final.
   Registre a ordem e as versões dos processos. O comparador confere a
   configuração da carga. Afinidade, identidade da massa e versões precisam
   ser verificadas por quem executa o ensaio.
2. Rode `node tools/luma-scale/compare.mjs a1.json b1.json b2.json a2.json`.
   As metas são avaliadas por execução, sem arredondar o valor comparado.
   O pior resultado continua visível. A ferramenta rejeita etapas ausentes
   ou interrompidas, erros HTTP, mudança de perfil, falhas do motor ou
   resultados fora do mix previsto (resposta, sem dados, proteção).
   O resumo não autoriza ativação. Confira também P95 do painel e da Luma,
   os motivos de recusa e a integridade dos resultados.
   Valide o comparador com `node --test tools/luma-scale/compare.test.mjs`.
3. Em `startup`, os intervalos [0,10) e [10,20) s usam a conclusão registrada
   nos processos. `ingress.accepted` conta apenas quem precisou esperar.
   A soma das decisões de espera com os eventos do motor contaria duas vezes
   os admitidos após espera. Use `luma.status` para a taxa da etapa.
   `sessions` inclui a operação principal. O P95 de espera considera só
   as esperas admitidas. Para a taxa do primeiro minuto use `clientMinutes`.
4. Após a carga, com a API compilada e a massa original, execute
   `node tools/luma-scale/session-check.mjs` na raiz, no ambiente local
   descrito acima (PostgreSQL em 127.0.0.1:55439, base e usuário nexo_scale,
   NODE_ENV=development). O script testa a validação persistida diretamente,
   reverte as alterações e verifica a restauração da conta. Os testes HTTP
   continuam necessários para assinatura e expiração.
5. Para comparar máquinas distintas quando houver outro host autorizado,
   use as duas portas de loopback do gerador encaminhadas por canal privado
   aos BFFs descartáveis. Mantenha os relógios sincronizados para correlacionar
   amostras, proteja os tokens sintéticos e mantenha banco e Redis locais à
   aplicação. Registre separadamente as cotas de CPU e a latência de rede.
   Esta variante ainda não foi executada.

### P2.4 — admissão em duas etapas (20/12/2026, pendente de ensaio)

Diagnóstico de origem: na A1 da P2.3, com 1.000 usuários, as 507 recusas
vieram todas da fila de entrada (281 expiradas, 226 fila cheia). A vaga do
`LumaIngress(6, 192)` ficava presa do /me até o fim da resposta, limitando
cada BFF a seis perguntas e o conjunto a 12 das 32 vagas globais (pico
observado: 11). Nenhuma medição nova foi feita neste incremento.

Tudo continua atrás de `LUMA_INGRESS_ENABLED`, desligada por padrão. Com a
opção desligada o caminho é o mesmo da `main`.

- **Etapa A (antes da autenticação).** Mesmas 6 vagas e 192 esperas. A vaga
  é devolvida assim que `resolveSession` termina; fim ou desconexão da
  resposta seguem como rede de segurança. Credencial inválida ocupa a vaga
  só durante o /me falho e gera o registro `invalid_credential`.
  `LUMA_INGRESS_MAX_WAIT_PER_IP` limita esperas por endereço de socket.
  O BFF não confia em cabeçalhos encaminhados, então atrás de proxy todos
  compartilham o endereço do proxy: o padrão (192) não tem efeito.
- **Etapa B (depois do /me, antes do begin).** Fila local que reveza entre
  empresas, ordem de chegada dentro de cada uma, no máximo 4 simultâneas por
  empresa (teto fixo, mesmo que `LUMA_MAX_CONCURRENT_PER_ORG` seja maior).
  Teto = min(`LUMA_MAX_INFLIGHT_PER_PROCESS`, ceil(`LUMA_MAX_CONCURRENT_GLOBAL`
  / `LUMA_REPLICAS`)); com 16, 32 e 2 réplicas, 16. Nenhum limite aumenta.
  A concorrência começa em 6, sobe de um em um por segundo com demanda
  represada e saúde (loop P99 < 50 ms e begin/reads P95 < 150 ms) e cai pela
  metade com loop P99 > 100 ms ou P95 > 250 ms. A espera usa o que sobrou dos
  mesmos 3 s e é descontada do prazo do motor. Quem tem espera estimada maior
  que o prazo restante é recusado na hora (`estimated`). Cancelamento por
  limpeza de conversa ou saída, desconexão e duplicata funcionam como na A.
  A vaga B é devolvida depois que o motor retorna, ou seja, depois do
  `finish` (que devolve a vaga global). Espera em qualquer etapa marca a
  pergunta como `queued` para a barreira de limpeza na API.
- **Não feito, por segurança.** Paralelizar `reads` com direitos comerciais
  e fuso horário leria antes de reservar a leitura; soltar a vaga antes do
  `finish` deixaria a vaga global ocupada além do teto local e geraria
  recusas `busy_global`. O motor não foi alterado.
- **Ferramentas.** `report.mjs` passa a mostrar `ingressByStage` (decisões e
  minutos por etapa) e `gate` (tempo médio de vaga, pico do teto adaptativo,
  pico por empresa, credenciais inválidas). `LOAD_START_MS` altera o
  espalhamento da primeira pergunta só para diagnóstico; o critério oficial
  usa 5.000 ms e `compare.mjs` rejeita execuções com outro valor.

**Protocolo.** O da P2.3: mesmo host, afinidade, semente 1427, massa e
limites; pilha recriada a cada rodada; ordem referência (`f187d42`),
candidata, candidata, referência; ensaio de 5 min com 1.000 usuários em
pilha limpa; `session-check.mjs` ao final. Como o gerador usa um único
endereço, mantenha `LUMA_INGRESS_MAX_WAIT_PER_IP` no padrão. Defina
`LUMA_REPLICAS=2` nos dois BFFs.

**Critérios de aprovação (todas as execuções, sem arredondar).** 1.000
usuários < 10%; 500 usuários 0%; primeiro minuto < 10%; prolongado < 2%;
nenhum erro HTTP, `failedSteps` 0, `breakerOpen` 0, `globalSlotsAfter` 0;
respostas verificadas iguais às citadas; cotas e leituras conciliadas, sem
leitura antes do begin; P95 do painel com 1.000 ≤ referência + 20% e dentro
do §3; loop da API P99 ≤ 100 ms; `gate.peakOrgActive` ≤ 4; memória de BFFs e
API ≤ 1,2× a inicial até 2 min após a recuperação. Interrupção pelo §2.

**Rollback.** Desligar `LUMA_INGRESS_ENABLED` nos BFFs, esperar as filas
esvaziarem (no máximo 3 s) e reiniciar; depois desligar na API. Não há
migração, chave nova ou script novo no Redis.

**Execução manual no runner.** Actions → luma-scale → Run workflow, perfil
`p24`, SHAs de referência e candidata e ensaio sustentado. Saídas em
`luma-scale-p24` (a1/b1/b2/a2 e sustentados em JSON, `compare.txt`,
`order.txt`, `host.txt`, logs e métricas). Tokens e seed são apagados antes
do upload.

**Resultado oficial P2.4 (21/12/2026): NO-GO.** Ver PLANO_MESTRE §16.25.1 e
`docs/audits/2026/2026-12-21-luma-p24.json`. Perfil `reduced` disponível para
validar o executor (`load_profile=reduced`).

**P2.5 (21/12/2026): NO-GO.** Opções `LUMA_COMPOSITE_READS` (BFF), `LUMA_API_BUDGET_ENABLED`
(API, com `LUMA_API_MAX_INFLIGHT`, `LUMA_API_QUEUE_MS`, `LUMA_API_LAG_CUT_MS`) e
`LUMA_GATE_MODE=v2` (BFF), todas desligadas. O executor aceita `variant=a|ab|abc`.
Rollback: remover as variáveis. Ver PLANO_MESTRE §16.26 e
`docs/audits/2026/2026-12-21-luma-p25.json`.

**P2.6 (21/12/2026): NO-GO.** Opções `LUMA_BATCH_READS` (BFF), `LUMA_API_ADMISSION_ENABLED`
(API, com `LUMA_API_REPLICAS`, `LUMA_LEASE_MS`, `LUMA_API_ESSENTIAL_P95_MS`) e
`LUMA_GATE_MODE=v2` (BFF), todas desligadas; o B1 da P2.5 (`LUMA_API_BUDGET_ENABLED`) foi
removido. Executor: `variant=r1|adm|full`, `load_profile=capacity`. Capacidade comprovada da
configuração atual: 300 usuários simultâneos sem recusas, 400 abaixo de 10% (pior caso).
Ver PLANO_MESTRE §16.27 e `docs/audits/2026/2026-12-21-luma-p26.json`.

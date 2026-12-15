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

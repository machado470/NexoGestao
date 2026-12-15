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

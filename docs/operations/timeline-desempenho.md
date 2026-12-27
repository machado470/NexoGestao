# Timeline V2: desempenho e escala (TL-06)

Medições de 27/12/2026, com dados sintéticos, em PostgreSQL 18 descartável (4 CPUs, configuração padrão, mesma máquina).
Valores em ms, mediana, **antes → depois**. "Antes" é o commit `ce1b420`. Servem para comparar, não para prever tempos
de produção. Entre rodadas do mesmo código houve variação de até 40% nas consultas de poucos milissegundos.

Cada banco tem uma empresa grande (5 mil clientes, 8 mil O.S., 10 mil cobranças, 300 mil eventos em 90 dias) e as demais
normais (20 clientes, 25 O.S., 30 cobranças, 200 eventos). Total de eventos: 320 mil, 500 mil e 2,3 milhões.

## Empresa grande, por quantidade de empresas no banco

| Tela ou rotina | 100 | 1.000 | 10.000 |
|---|---:|---:|---:|
| Histórico do cliente | 309,9 → 6,6 | 339,5 → 8,9 | 281,5 → 8,4 |
| Ficha do cliente | 341 → 31,5 | 333,8 → 38,1 | 310,9 → 35,6 |
| Histórico da O.S. | 234,7 → 5,5 | 240,1 → 6,7 | 215,6 → 5,6 |
| Atividade, 1ª página | 3,9 → 3,3 | 5,3 → 4,3 | 3,4 → 4,4 |
| Atividade, página seguinte | 4,8 → 3,9 | 5,2 → 4,8 | 3,7 → 4,6 |
| Atividade, filtro por ação | 4,7 → 3,4 | 4,3 → 4 | 3,5 → 4,1 |
| Financeiro, fila de cobrança | 47,7 → 27,4 | 51,1 → 27,1 | 52,3 → 28,8 |
| Financeiro/Luma, saldos abertos | 10,3 → 13,3 | 12,6 → 11,5 | 7,2 → 8,6 |
| Luma/Painel, indicadores | 44,5 → 36,9 | 43,8 → 35,8 | 35,7 → 40,5 |
| Automações, resumo 24 h | 14,1 → 1,4 | 11,4 → 1,9 | 9,4 → 1,5 |
| Automações, eventos executados | 5,5 → 2,8 | 6,8 → 2,9 | 4,1 → 2,7 |
| WhatsApp, evento já registrado? | 92,1 → 1,3 | 152,1 → 1,5 | 60,3 → 1,4 |
| Equipe, resumo | 114,3 → 110,4 | 148,3 → 138,5 | 145,3 → 174,5 |
| Clientes, resumo | 3871 → 996,7 | 67277,5 → 3749,5 | não terminou em 85 s → 3930,6 |
| Risco de uma pessoa | 143,1 → 78,3 | 121 → 86,3 | 147,8 → 108,1 |
| Diagnóstico operacional | 84,2 → 85,6 | 146,1 → 130,4 | 743,1 → 419,9 |

## Empresa normal

| Tela ou rotina | 100 | 1.000 | 10.000 |
|---|---:|---:|---:|
| Histórico do cliente | 2,6 → 3,1 | 2,5 → 3,9 | 3,1 → 4,2 |
| Ficha do cliente | 6,8 → 6,5 | 5,9 → 6,4 | 7,2 → 7,4 |
| Histórico da O.S. | 2,4 → 3,1 | 2 → 3,7 | 2,4 → 4,4 |
| Atividade, 1ª página | 3,9 → 3,6 | 3,3 → 3,4 | 3,5 → 4 |
| Atividade, página seguinte | 1,6 → 1,4 | 1,2 → 1,5 | 1,5 → 1,6 |
| Atividade, filtro por ação | 3,2 → 2,7 | 2,4 → 2,8 | 2,5 → 2,8 |
| Financeiro, fila de cobrança | 7,6 → 4,2 | 7,2 → 5,2 | 7,3 → 6,7 |
| Financeiro/Luma, saldos abertos | 3 → 2,8 | 2,8 → 3,3 | 2,8 → 3,5 |
| Luma/Painel, indicadores | 19,6 → 17,7 | 16,6 → 18,4 | 16,8 → 23,7 |
| Automações, resumo 24 h | 1,5 → 0,7 | 0,6 → 0,5 | 0,8 → 1,4 |
| Automações, eventos executados | 2,5 → 1,4 | 1,6 → 1,4 | 1,7 → 1,8 |
| WhatsApp, evento já registrado? | 1,5 → 0,6 | 0,8 → 0,5 | 0,9 → 1,3 |
| Equipe, resumo | 14,6 → 12,8 | 11,3 → 16,3 | 12,3 → 17,4 |
| Clientes, resumo | 15,8 → 16,9 | 14 → 14,2 | não terminou em 85 s → 18,8 |
| Risco de uma pessoa | 13 → 9,3 | 13,6 → 10,6 | 65,7 → 12,8 |
| Diagnóstico operacional | 29,2 → 5,3 | 164,7 → 5,8 | 567,7 → 5,8 |

## O que estava errado

- **Vínculos no JSON.** Histórico do cliente, histórico da O.S. e "este aviso já foi registrado?" liam a Timeline inteira
  da empresa. Agora usam um índice GIN único (68 MB em 2,3 milhões de eventos).
- **Resumo de clientes.** A paginação só por `id` fazia o PostgreSQL percorrer as tabelas de todas as empresas.
- **`NOT IN` sem empresa.** Os filtros "sem pagamento" e "sem cobrança" montavam a lista de todas as empresas. Agora a
  subconsulta também tem a empresa. Vale para risco, diagnóstico, painel, O.S. e executor.
- **Limites que davam resultado errado, não só lento.** A fila de cobrança olhava os 500 eventos mais recentes da empresa
  e dizia "sem contato" para cliente contatado. O resumo da equipe escondia a atividade de quem trabalha menos. O resumo
  do executor parava em 2.000 eventos, e o filtro da lista só valia para as últimas linhas. Os quatro foram corrigidos.

A Atividade já usava os índices certos e a paginação por cursor: não mudou. A Luma lê painel e saldos por essas mesmas
rotas (cerca de 40 e 10 ms na empresa grande, sem ganho a buscar aqui); seu histórico próprio fica no Redis, com prazo.

## Executor de automações

Um ciclo atende até 200 empresas. A pausa configurada entre ciclos (1,5 s) foi reduzida a 250 ms no ensaio.

| Situação, com 10.000 empresas | Ciclo (mediana) | Consultas por ciclo |
|---|---:|---:|
| Empresas com direito à automação | 0,43 s | 123 |
| Todas sem direito, primeira varredura | 9 s | 9.687 |

- Sem direito, a empresa só volta a ser varrida depois de 1 hora. Se as 10 mil estivessem nessa situação ao mesmo tempo,
  seriam cerca de 50 ciclos de 9 s por hora, em uma conexão.
- Com um ciclo a cada 10 s, a volta completa por 10 mil empresas leva pelo menos 8 minutos.
- O limite padrão de 5 execuções por ciclo dá cerca de 30 por minuto **para a plataforma inteira**. Com milhares de
  empresas ativas, `EXECUTION_MAX_PER_CYCLE` precisa subir (aceita até 200).

## Índice em produção

- `CREATE INDEX CONCURRENTLY`, em migração própria de um só comando: não bloqueia gravações.
- Levou 19 s com 2,3 milhões de eventos na máquina de ensaio. O custo por gravação foi de cerca de 0,006 ms por evento.
- **Recomendado: fazer a limpeza autorizada antes de publicar**, para o índice nascer sobre poucas linhas.
- Se a criação for interrompida, o conserto está no comentário da migração.

## Limites conhecidos

- Diagnóstico operacional da empresa grande: 420 ms, por procurar eventos com `metadata` vazio. Rota administrativa, mantida.
- Resumo de clientes: ainda devolve 8 MB para 5 mil clientes. Reduzir exige mudar o contrato com a tela.
- Não houve ensaio com muitos usuários simultâneos nem com o disco do Railway.

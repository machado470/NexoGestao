# Limpeza emergencial da Timeline em produção (TL-00)

Situação em 27/12/2026, 15:23 UTC. **Nada foi apagado em produção.** A limpeza e a recuperação do espaço são duas operações, com duas autorizações separadas.

## O que foi medido (somente leitura)

| Item | Valor |
|---|---|
| Volume do PostgreSQL | 5.000 MB; 3.089 MB em uso, estável depois da publicação |
| Banco | 2.793 MB |
| `TimelineEvent` | 2.774 MB (99,3%): 1.507 MB de dados e 1.267 MB em nove índices |
| Linhas | cerca de 1.445.857 (estimativa do PostgreSQL) |
| Crescimento | Antes, cerca de 0,6 MB a cada 10 minutos; depois da publicação, praticamente zero |
| API, Web, PostgreSQL, Redis | No ar, sem erro relevante nos registros |

**A quantidade exata de linhas elegíveis ainda não foi medida.** Ela só sai do comando `report`, que roda no computador do proprietário.

## O que a limpeza apaga

Só bloqueios repetidos do executor com o motivo `feature_not_in_plan` e mais de 2 horas. De cada grupo igual (empresa, ação, item, motivo e modo), o **primeiro de cada hora fica**. Falhas, limitações, execuções feitas e qualquer evento de outra área não entram.

## Proteções

- Exige backup provado há menos de 24 horas, com o SHA-256 conferido.
- Exige o corte e o total exatos do relatório, sem margem. Uma linha a mais ou a menos recusa antes de apagar; durante a execução, para antes de passar do autorizado. Se parar no meio, é preciso novo relatório e nova autorização.
- Recusa banco errado, segunda limpeza simultânea e executor antigo ainda gravando.
- Apaga em lotes, com pausa; pode ser interrompida e retomada.
- Se o computador perder a conexão, o banco para em segundos.
- Compara o conteúdo do que deve ficar antes e depois, coluna por coluna, e não só a quantidade.

## Ensaio

Banco descartável, PostgreSQL 18, 1.445.635 linhas sintéticas (2.145 MB):

| Etapa | Resultado |
|---|---|
| Relatório | 13 s |
| Limpeza | 1.437.855 linhas em cerca de 100 s; WAL até 304 MB |
| Recuperação | cerca de 1 s com a tabela travada; o banco foi de 2.145 MB para 27 MB |
| Comparação | 7.780 linhas mantidas idênticas por identificador e conteúdo; outras 110 tabelas iguais |
| Falhas provocadas | Banco errado, total divergente, concorrência, conexão perdida e linha protegida alterada: todas barradas ou detectadas |

O ensaio não usou dados reais nem o disco do Railway. Em produção o tempo pode ser maior.

## Espaço esperado

- A **limpeza sozinha não devolve espaço ao disco**. Só a recuperação devolve.
- Estimativa depois das duas: cerca de 2,7 GB devolvidos, com o volume entre 0,3 e 0,4 GB. Confirmar com o `report`.

## Procedimento

Usar os scripts desta frente, que têm as proteções acima.

1. Conferir ferramentas e conexão:

   ```bash
   bash scripts/db/production-db.sh check
   ```

2. Fazer um backup **novo**. O último, de 27/12 14:18 UTC, é anterior à publicação e às 9 migrações:

   ```bash
   bash scripts/db/production-db.sh backup
   ```

3. Ver o total exato, sem mudar nada:

   ```bash
   bash scripts/db/production-db.sh report
   ```

4. **Autorização 1.** Limpar:

   ```bash
   bash scripts/db/production-db.sh cleanup
   ```

5. Conferir Atividade, um cliente, uma O.S. e o Financeiro.

6. **Autorização 2**, em horário de pouco uso. Devolver o espaço:

   ```bash
   bash scripts/db/production-db.sh reclaim
   ```

## Critérios

| | GO | NO-GO |
|---|---|---|
| Backup | Novo, restaurado e comparado, há menos de 24 h | Anterior à publicação, vencido ou sem prova |
| Relatório | Total perto de 1,4 milhão | Muito diferente, ou protegidos entre os elegíveis |
| Volume livre | 1.400 MB para limpar; 500 MB para recuperar | Menos que isso |
| Executor | Poucos bloqueios por hora | Ainda perto de 30 por minuto |
| Saúde | API e Web sem erro | Incidente ou publicação em andamento |
| Recuperação | Limpeza concluída, zero restante, telas conferidas | Qualquer divergência |

## Riscos

- **Trava na recuperação:** quem abrir ou gravar algo com Timeline espera até o fim. No ensaio foi 1 s.
- **Volta:** depois da limpeza, as linhas só voltam pelo backup.
- **Sem cópia contínua:** o banco não arquiva WAL. O ponto de recuperação é o último backup.
- **Cópia fora do Railway:** o arquivo cifrado no Drive não foi aberto nesta auditoria; o SHA-256 e a restauração se comprovam no computador do proprietário.

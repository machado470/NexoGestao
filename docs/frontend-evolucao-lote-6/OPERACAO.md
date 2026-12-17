# Operação: backup, e-mail, alertas e incidentes

Propostas. Nada foi configurado.

## Backups hoje

| Ambiente | Backups | Agendamento |
|---|---|---|
| Produção | 28/11 (496 MB, vence em 19/12/2026) e 12/12 (2.035 MB, vence em 11/01/2027) | Nenhum |
| Homologação | Nenhum | Nenhum |

**Os dois são automáticos do Railway**, feitos antes de aumentar o disco e antes de uma atualização de segurança. O Lote 5 os chamou de manuais; estava errado. Nenhum foi restaurado.

Segundo a documentação do Railway, backup manual e agendado exigem o plano Pro. O plano atual não foi confirmado.

## Política proposta

| Item | Proposta |
|---|---|
| RPO (perda máxima) | 24 h, como no Plano Mestre |
| RTO (tempo para voltar) | 4 h |
| Frequência | Diária, e sempre antes de uma promoção |
| Retenção | Diário 6 dias, semanal 27, mensal 89: os prazos do Railway |
| Cópia fora do Railway | Semanal, criptografada, com acesso restrito |
| Prova de restauração | Mensal, em ambiente descartável |
| Responsável | A definir pelo William |

| Caminho | A favor | Contra |
|---|---|---|
| Plano Pro do Railway | Agendado, sem manutenção | Custo mensal; fica no mesmo fornecedor |
| `scripts/run-production-backup.sh` fora do Railway | Cópia independente; já tem checksum e testes | Precisa de máquina, acesso ao banco e alguém cuidando |

Recomendo os dois: o primeiro para o dia a dia, o segundo como cópia externa.

**RTO medido:** 24 s de restauração no ensaio, com 2 GB sintéticos. Na prática, conte também decidir, acessar, publicar e conferir. A meta de 4 h é folgada, mas só vale depois de um ensaio com o banco real.

## Roteiro do ensaio com dados reais (depende de A2 e A3)

1. William autoriza por escrito, com data e quem executa.
2. Operador gera a cópia com `scripts/backup-db.sh`, por conexão de leitura, e guarda o checksum.
3. Restaura em um PostgreSQL 18 isolado, sem saída para a internet e sem chaves de e-mail, WhatsApp ou Stripe.
4. Compara contagens e somas por tabela.
5. Aplica as migrações e sobe a versão antiga e a nova.
6. Roda `scripts/audits/manual-payments-consistency.sql`.
7. Registra tempos e resultados, sem dados pessoais.
8. Apaga a cópia e registra quem apagou e quando.

## Limpeza dos eventos repetidos (depende de A8)

Só depois do backup provado e da promoção. O critério são as linhas `EXECUTION_EVENT` com `status = blocked` e `reasonCode = feature_not_in_plan`. Manter a primeira e a última de cada ação. Apagar em lotes pequenos, fora do horário de uso, e conferir a contagem antes e depois. O espaço só volta ao disco com `VACUUM FULL` ou `REINDEX`, que bloqueiam a tabela; sem eles, o PostgreSQL reaproveita o espaço por dentro. Para parar de crescer, a correção basta.

## E-mail

| Ambiente | `RESEND_API_KEY` | `EMAIL_FROM` |
|---|---|---|
| Homologação | Presente | Presente |
| Produção | **Ausente** | **Ausente** |

**Efeito em produção:** recuperação de senha e convite respondem que o envio está indisponível. A confirmação de e-mail não é enviada, mas não é exigida para entrar.

**Sem `EMAIL_FROM`, o código usa dois remetentes padrão diferentes** (`onboarding@resend.dev` e `noreply@nexogestao.com`). Configurar as duas variáveis juntas. A readiness mostra `email: configured` só pela chave, então não prova o remetente.

1. William verifica o domínio no Resend, com SPF e DKIM. Recomendo DMARC começando em `p=none`.
2. Cria uma chave **só de envio**, restrita a esse domínio e diferente da homologação.
3. Cadastra as variáveis direto no Railway, sem passar por mensagem, código ou print.
4. Testa os três fluxos na homologação, com um endereço próprio: link chega, funciona uma vez e o segundo uso é recusado.
5. Configura produção em janela própria, pois a mudança publica a API.
6. Se a chave vazar, revoga no Resend e troca.

## Alertas

Não há nenhum monitor nos dois ambientes, e `SENTRY_DSN` está ausente.

| Sinal | Aviso | Crítico | Hoje em produção |
|---|---|---|---|
| Disco do PostgreSQL | 60% (3 GB) | 80% (4 GB) | 48% |
| Memória da API | 400 MB | 700 MB | 190 MB |
| Memória do PostgreSQL | 1 GB | 1,5 GB | 460 MB |
| Publicação falha ou serviço caído | — | Qualquer | Sem aviso |
| 5xx no site | 5 em 10 min | 1% por 5 min | 7 em 7 dias |
| Readiness | — | 2 falhas seguidas | Sem aviso |
| Idade do backup | 26 h | 48 h | Não há rotina |

Disco, memória e CPU: monitores do Railway, por e-mail. Publicação e queda: webhook do Railway. 5xx e erros da aplicação: Sentry, que já está no código e precisa da variável. Readiness: verificação externa.

## Desempenho medido (7 dias)

| Item | Homologação | Produção |
|---|---|---|
| 95% das respostas do site | até 285 ms | até 77 ms |
| Memória da API | 170 MB | 190 MB |
| Memória da Web | 145 MB | 89 MB |
| 5xx | 29 (defeito antigo, corrigido) | 7 em 648 acessos |

O volume é pequeno: serve como ponto de partida, não como prova de capacidade. Os 5xx de produção são seis do canal de notificações e um em Clientes.

## Incidentes

| Nível | Exemplo | Primeira resposta |
|---|---|---|
| Crítico | Fora do ar, dado de outra empresa, valor errado | 30 min |
| Alto | Um módulo parado, e-mail sem envio | 4 h |
| Normal | Defeito com alternativa | 1 dia útil |

1. Registrar hora, sintoma e versão publicada.
2. Conter: voltar a versão, se o problema veio dela. Não apagar logs nem dados.
3. Dado de outra empresa ou vazamento: parar o serviço afetado, preservar evidência e avisar o William na hora. A comunicação a clientes e à ANPD precisa de apoio jurídico.
4. Valor errado: não corrigir direto no banco; seguir o roteiro financeiro do README.
5. Comunicar os clientes afetados.
6. Em até 3 dias, registrar causa, correção e o que evita repetir.

Os logs somem em 7 dias: exportar o necessário logo no início.

| Papel | Pessoa |
|---|---|
| Decide parar, voltar e comunicar | William (proposta) |
| Executa volta e restauração | A definir |
| Recebe alertas | A definir, com substituto |

Com uma só pessoa, a operação para se ela estiver indisponível. Definir um acesso de emergência é parte de B7.

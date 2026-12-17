# Lote 7 — estabilização final, limpeza do banco e preparo para produção (17/12/2026)

Base: `main` em `aa18f22` (Lotes 1 a 6). Uma única PR, a #1423, sem merge sem aprovação do William.

**Recomendação para produção: NO-GO hoje.** Não falta desenvolvimento conhecido. Faltam ações sobre dados e acessos reais, que só o William pode autorizar. Com elas feitas até 21/12, a publicação entre 21 e 23/12 é viável.

| Documento | Conteúdo |
|---|---|
| Este | Resultados, evidências, riscos e o pedido único de autorizações |
| [ROTEIRO.md](ROTEIRO.md) | Passo a passo definitivo de backup, publicação, limpeza e volta, com a matriz GO/NO-GO |

Nada mudou em produção, Railway, variáveis, Stripe, preços, assinaturas, catálogo, enforcement, flags ou Luma. Nenhum dado real foi copiado, alterado ou apagado.

## Crescimento do banco

### A correção funcionou na homologação

| | Antes (14:00 a 15:20 UTC) | Depois da publicação do Lote 6 (15:30 a 16:10 UTC) |
|---|---|---|
| Disco do PostgreSQL | +2,5 MB por hora | **0** |

Produção ainda tem a versão antiga: 2,42 GB de 5 GB em 17/12, crescendo 93 MB por dia.

### Faltavam dois caminhos

O Lote 6 corrigiu os bloqueios. Sobravam dois casos que também gravavam a cada 10 segundos enquanto durassem: ação que atingiu o limite de tentativas e ação com dados incompletos. Seriam 8.640 linhas por dia por ação. Agora são cerca de 205, com o limite de tentativas preservado: ele conta essas linhas, e um teste simula três janelas completas com quatro configurações para provar que a contagem nunca fica abaixo do limite.

### Limpeza

`scripts/db/timeline-cleanup.sh`. Sem opções, só gera o relatório.

**O que apaga:** bloqueio idêntico a outro da mesma hora em tudo, menos id, horário e código de correlação. O primeiro de cada hora fica, que é o que a versão corrigida grava. O histórico continua mostrando o que ficou bloqueado, quando e por quê.

**O que nunca entra:** pagamento, cobrança, O.S., agenda, mensagem, risco, mudança de configuração, execução feita ou com falha, limite de tentativas, outro motivo de bloqueio e qualquer linha ligada a pessoa, O.S., agendamento ou cobrança.

**Travas:** exige nome do banco, total do relatório, hash de um backup com menos de 24 horas e nome de quem autorizou. Recusa-se a rodar se o executor antigo ainda estiver gravando. Trabalha em lotes de uma hora de eventos, com limite de linhas e de tempo. No fim, confere se o resto ficou igual. Pode ser interrompida e repetida.

O script não consegue provar que o backup foi restaurado: ele confere o formato do hash e a data. Quem autoriza garante o resto.

| Medida no ensaio (dados sintéticos, 1 milhão de linhas) | Resultado |
|---|---|
| Linhas apagadas | 997.285 em 56 s |
| Restante da Timeline | Igual |
| Eventos gravados pela versão real de produção | 75 → 5, o primeiro de cada ação |
| Banco depois de apagar | 1.738 MB: **apagar não devolve disco** |
| Banco depois do `VACUUM` comum | 1.738 MB |
| Banco depois do `VACUUM FULL` | **23 MB**, com a tabela travada por 0,3 s |
| Pico extra de disco | 1.138 MB, pelo log de transações |
| API durante tudo | 270 consultas, nenhuma falha |

**Espaço recuperável em produção (estimativa):** cerca de 1,9 GB. `TimelineEvent` ocupa 1,95 GB e só uma fração mínima fica. O disco pode mostrar até 1 GB a mais logo depois, até o PostgreSQL reciclar o log.

**`VACUUM FULL`:** só depois de apagar. Antes, copiaria 2 GB com a tabela travada. O script recusa se ainda houver mais de 200 mil linhas ou 200 MB.

**Índices:** os 9 índices da tabela ocupam 881 MB e encolhem junto. Nenhum foi removido.

**Prazo:** a limpeza precisa de cerca de 1,2 GB livres. Com o crescimento atual, essa folga acaba por volta de 1º de janeiro, e o disco enche por volta do dia 14. O limite prático é fazer tudo **até 31/12**.

### Retenção proposta

Com a correção, 5 ações paradas geram cerca de 120 linhas por dia. Não é preciso apagar nada por rotina. Proposta: rodar o relatório uma vez por mês e só agir se a Timeline passar de 200 MB. Nenhuma exclusão automática foi criada.

### Contenção, se a publicação atrasar

`DISABLE_EXECUTION_RUNNER=1` na API de produção. A versão atual já entende essa variável. No ensaio, o crescimento foi a zero e a aplicação continuou funcionando. O efeito é parar todas as automações; hoje elas já são todas bloqueadas pelo plano Free. Cobrança vencida, relatórios e mensagens usam outras rotinas. Com isso ligado, a limpeza também pode rodar sem publicar a versão nova.

## Backup

`scripts/db/backup-and-prove.sh` faz, em um comando: backup com leitura apenas, restauração em PostgreSQL 18 **sem rede**, comparação de todas as tabelas, auditoria de pagamentos, relatório da limpeza e, com `--rehearse-cleanup`, a limpeza na cópia. Ele resolve B1 e B4 de uma vez e adianta B2.

No ensaio: backup em 5,7 s, restauração em 36 s e conteúdo igual em 110 tabelas. **Ainda não rodou com dados reais.**

Em produção há dois backups automáticos do Railway, sem agendamento: 28/11 (vence em **19/12/2026**) e 12/12 (vence em 11/01/2027). Nenhum foi restaurado.

Política: RPO de 24 horas e RTO de 4 horas, com um backup diário pelo mesmo script, 7 diários e 4 semanais, em disco cifrado. Sem contratar nada, alguém precisa rodar ou agendar em uma máquina própria. O agendamento nativo do Railway exige o plano Pro.

## Compatibilidade na publicação

Pela primeira vez, o ensaio usou a Web real de produção conversando com a API nova. São 73 consultas de página, com quatro papéis, pelo mesmo caminho do navegador.

**Defeito encontrado e corrigido:** a fila do Dashboard daria erro para todos entre publicar a API e publicar a Web, e também em uma volta só da Web. A API nova enviava um campo que a Web antiga recusa. Agora o campo só vai para quem pede.

| Combinação | ADMIN | MANAGER | STAFF | VIEWER |
|---|---|---|---|---|
| Web e API de produção | 69 | 40 | 26 | 29 |
| Web de produção, API nova | 69 | 40 | 26 | 29 |
| Web e API novas | 69 | 40 | 26 | 29 |

Nenhuma página deixou de abrir e **nenhum papel ganhou acesso**. As demais são recusas esperadas; para ADMIN, as 4 são da administração da plataforma.

## QA, financeiro, e-mail e alertas

| Frente | Feito | Falta |
|---|---|---|
| QA | Quatro papéis e duas empresas, por automação, em ambiente descartável | Pessoas usando a homologação, com credenciais. **Não feito** |
| Financeiro | Consulta pronta, incluída no script de backup | Rodar nos dados reais. **Não feito** |
| E-mail | Configuração documentada no Lote 6 | Chave de produção e teste real. **Não feito** |
| Alertas | Limites definidos abaixo | Criar e testar. **Não feito** |

| Disco do PostgreSQL (5 GB) | Valor | Ação |
|---|---|---|
| 70% | 3,50 GB | Rodar o relatório da limpeza |
| 85% | 4,25 GB | Conter o executor. A limpeza já não cabe com folga |
| 95% | 4,75 GB | Incidente crítico: ampliar o volume |

Demais alertas (memória, 5xx, readiness, idade do backup): [Operação, Lote 6](../frontend-evolucao-lote-6/OPERACAO.md#alertas). Filas: 1 ou mais mensagens na fila de falhas, ou espera acima de 15 minutos.

## Riscos

- **Atualização automática do banco:** o Railway pode reiniciar o PostgreSQL de produção entre sábado e domingo. Foi assim em 12/12. Evitar operar nesses dias.
- **Dados sintéticos são mais regulares que os reais.** O relatório mostra quanto a limpeza real alcança; se o número for muito menor que 1 milhão, parar e avaliar.
- **Quem opera:** há uma só pessoa com acesso.
- Dívidas P3 do Lote 5 continuam: CSP parcial, 14 arquivos sem uso e contraste do tema legado.

## Pedido único de autorizações

| # | Autorização | Desbloqueia |
|---|---|---|
| 1 | Merge da PR #1423 | Homologação e commit candidato |
| 2 | Copiar os dados de produção para um computador do William, com disco cifrado, e apagar a cópia em até 7 dias | B1, B2, B4 |
| 3 | Contas de teste na homologação: quatro papéis e duas empresas | B3 |
| 4 | Chave do Resend em produção, ou aceite escrito de publicar sem e-mail; e e-mails de teste na homologação | B5 |
| 5 | Criar os alertas no Railway e dizer quem recebe | B6 |
| 6 | RPO de 24 h, RTO de 4 h e nome do responsável | B7 |
| 7 | Publicar em produção o commit do merge da #1423, com data e hora | B8 |
| 8 | Depois da publicação: apagar os eventos repetidos e recuperar o disco | Limpeza |
| 9 | Se a 7 não ocorrer até 23/12: ligar `DISABLE_EXECUTION_RUNNER=1` | Contenção |

As autorizações 7, 8 e 9 valem para aquele ato. Ter concedido as outras não as inclui.

# Limpeza emergencial da Timeline em produção

Atualizado em 27/12/2026. **Nada foi apagado em produção.** Limpeza, recuperação do espaço e volta são três operações, cada uma com autorização própria.

> **Não usar o `report` antigo**, da `main`. Ele ordena a tabela inteira em disco. No ensaio, com a ocupação de produção, encheu o volume e falhou. Em produção, na madrugada de 27/12, o volume chegou a 4.856 de 5.004 MB, no horário de uma medição.

## O que foi medido em produção (somente leitura, 27/12, 17:10 UTC)

| Item | Valor (MB de 1.000.000 de bytes) |
|---|---|
| Volume | 5.004 MB; 3.239 em uso; **1.765 livres** |
| Banco | 2.793 MB; `TimelineEvent` com 1.507 de dados e 1.267 em nove índices |
| Linhas | cerca de 1.445.862 (estimativa do PostgreSQL) |
| Crescimento | praticamente zero depois da publicação |

A quantidade exata de linhas elegíveis ainda não foi medida. Ela sai do passo 3, no computador do proprietário.

## O que a limpeza apaga

Só bloqueios repetidos do executor, com motivo `feature_not_in_plan`, mais de 2 horas antes do backup e sem vínculo com pessoa, O.S., agendamento ou cobrança. De cada grupo igual (empresa, cliente, ação, item, motivo e modo), o **primeiro de cada hora fica**. Execuções feitas, falhas, limitações, pagamentos e eventos de outras áreas não entram. Nenhuma outra tabela é tocada.

O critério está em um só arquivo, `scripts/db/timeline-cleanup-criterio.sql`, lido por todas as etapas.

## Como a quantidade é garantida

1. O backup é restaurado sem rede e comparado com a origem.
2. Dessa cópia sai o **manifesto**: por hora e empresa, quantas linhas saem, quantas ficam e o hash do conteúdo de cada conjunto. Ele não tem nomes nem conteúdo.
3. A limpeza compara a produção com o manifesto antes de começar. Uma hora diferente recusa tudo.
4. Cada hora é uma transação. O que foi apagado precisa ter a quantidade e o hash do manifesto; senão, aquela hora é desfeita e a limpeza para.
5. No fim, tudo é conferido de novo, incluindo o conteúdo das linhas protegidas.

Consequência: **só sai linha que está, idêntica, no backup provado.** Se parar no meio, basta repetir o comando; as horas já limpas são reconhecidas e puladas.

## Quando ela recusa ou para

| Situação | O que acontece |
|---|---|
| Backup sem prova, com mais de 24 h, ou arquivo/manifesto alterado | Não começa |
| Total digitado diferente do manifesto, ou corte mais novo que o backup | Não começa |
| Coluna nova, gatilho, tabela dependente ou índice inválido na Timeline | Não começa |
| Executor antigo ainda gravando | Não começa |
| Outra limpeza, recuperação ou volta em andamento | Espera até 30 s; se continuar, não começa |
| Menos de 1.200 MB livres (limpeza) ou 500 MB (recuperação), medidos no Railway | Não começa |
| Disco cresce mais de 700 MB, ou 30 minutos | Para entre lotes; retomável |
| Conexão perdida ou janela fechada | O banco para sozinho; retomável |

Os arquivos temporários ficam limitados a 128 MB por sessão, se o usuário do banco tiver permissão para isso.

## Ensaio

Banco descartável, PostgreSQL 18, 1.450.900 linhas sintéticas, 137 migrações do commit publicado (`c721fe00`), em um disco ext4 de 5.004 MB que parte com os 3.239 MB medidos em produção. O pico é do disco inteiro: dados, índices, temporários e log de transações.

| Etapa | Tempo | Pico do disco | Crescimento |
|---|---|---|---|
| **Relatório antigo** | falhou | **4.821 MB, disco cheio** | 1.582 MB |
| Relatório novo, por empresa, categoria e mês | 28 s | 3.329 MB | 90 MB |
| Backup, restauração isolada e prova (373 s com limpeza e volta ensaiadas na cópia) | 110 s | 3.239 MB | 0 |
| Limpeza de 1.445.164 linhas, em três execuções | 103 s | 3.743 MB | cerca de 420 MB somados |
| Limpeza automática do PostgreSQL, em seguida | 1 a 2 min | 3.810 MB | 67 a 268 MB |
| Recuperação física | 1,3 a 1,6 s, com a Timeline travada | 3.997 MB | 8 MB; o disco cai para 0,8 a 1,0 GB |
| Volta de todas as linhas **antes** da recuperação física | 145 s | 3.991 MB | 181 MB |
| Volta de uma empresa (481.722 linhas), depois da recuperação | 95 s | 1.970 MB | 959 MB |
| Volta das demais, retomada depois de derrubada (886.236 linhas) | 129 s | 3.352 MB | 831 MB |

O banco vai de 2,8 GB para 25 MB. O disco não cai tanto de imediato porque o log de transações encolhe aos poucos.

**Provocado de propósito, sem perda nem divergência:**

- limpeza parcial até um terço, derrubada à força no meio e retomada: 1.445.164 autorizadas, 1.445.164 apagadas;
- total errado, manifesto adulterado, corte mais novo que o backup, linha alterada e gatilho na tabela: recusados sem apagar nada;
- volta de uma empresa só, volta derrubada no meio e retomada;
- 501 eventos criados depois do backup, intactos; cliente removido depois do backup, que não reaparece.

**Falha na primeira execução real (27/12):** na cópia restaurada, o relatório passou do limite de 128 MB de arquivos temporários e parou. Contar empresas e horas distintas ordenava todas as linhas em disco. O ensaio usava identificadores curtos e não pegou; agora usa UUIDs e exige menos de 1 MB de temporários no relatório, na limpeza e na volta. O limite não mudou.

**Segunda execução real (28/12):** a limpeza na cópia apagou 1.441.292 linhas, e a recuperação física recusou por "limpeza em andamento". A limpeza já tinha terminado, mas a trava só caía quando o servidor encerrava a sessão, o que demora com o disco ocupado. Agora cada etapa solta a trava no último comando, e a seguinte espera no máximo 30 s. O ensaio repete isso com gravação lenta.

A quantidade foi igual no relatório, na soma por empresa, no manifesto e em uma contagem independente. As outras 110 tabelas ficaram iguais.

Repetir (Linux, como root, cerca de 20 minutos e 25 GB livres):

```bash
sudo env ROWS=1450000 VOLUME_BYTES=5003804672 START_BYTES=3238936576 SCHEMA_REF=c721fe00 WAIT_AUTOVACUUM=1 bash scripts/db/rehearse-timeline-cleanup.sh
```

Uma versão com 300 mil linhas roda no CI a cada mudança em `scripts/db`.

## Procedimento no Windows (WSL)

Rodar tudo no terminal do Ubuntu (WSL), com o Docker Desktop aberto e a integração com o WSL ligada. O disco do Windows precisa estar com BitLocker, com 10 GB livres. Um comando por vez.

**1. Preparar**

No PowerShell, para abrir o Ubuntu:

```powershell
wsl
```

Se ainda não tiver o repositório:

```bash
git clone https://github.com/machado470/NexoGestao.git ~/NexoGestao
```

Entrar e usar os scripts desta PR, não os da `main` antiga:

```bash
cd ~/NexoGestao && git fetch origin claude/great-bardeen-meari6 && git switch --detach FETCH_HEAD
```

```bash
railway login
```

Só na primeira vez, criar e registrar a chave:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/railway_nexo_producao -C nexo-producao-backup
```

```bash
railway ssh keys add --key ~/.ssh/railway_nexo_producao.pub --name nexo-producao-backup
```

Conferir ferramentas e conexão. Não copia nada:

```bash
bash scripts/db/production-db.sh check
```

**2. Backup e restauração isolada**

Lê a produção; restaura em um banco sem rede; compara tabela por tabela; e, na cópia, ensaia migrações, limpeza, recuperação e volta:

```bash
bash scripts/db/production-db.sh backup
```

Conferir as linhas `Integridade`, `Linhas no manifesto`, `Volta das linhas na cópia` e `Concluído em`. Não enviar o arquivo `.dump`: ele tem os dados reais.

Se falhar **depois** de `Integridade`, a cópia fica guardada. Corrigida a causa, continuar dela, sem se conectar à produção:

```bash
bash scripts/db/production-db.sh resume
```

A retomada restaura o arquivo de novo, confere o SHA-256 e compara outra vez todas as tabelas com o retrato da origem. O manifesto é refeito. Só um ensaio interrompido por esta versão é aceito: cópias antigas nunca são reaproveitadas. O prazo de 24 horas continua contando do backup original. Enquanto o ensaio não termina, a limpeza recusa esse backup. A cópia guardada também tem dados reais e entra no descarte de 7 dias.

**3. Contagem exata, por empresa, categoria e mês**

Somente leitura. Precisa terminar em `CONFERE`:

```bash
bash scripts/db/production-db.sh report
```

**4. Autorização 1: limpar**

Pede para digitar `APAGAR` e o total exato. Se parar, repetir o mesmo comando:

```bash
bash scripts/db/production-db.sh cleanup
```

**5. Validar**

Precisa mostrar `restantes=0 divergentes=0`:

```bash
bash scripts/db/production-db.sh verify
```

Abrir Atividade, um cliente, uma O.S. e o Financeiro.

**6. Autorização 2: recuperação física**

Em horário de pouco uso. A Timeline fica travada enquanto é reescrita. Se não conseguir a trava em 5 segundos, desiste sem efeito:

```bash
bash scripts/db/production-db.sh reclaim
```

**7. Só se for preciso voltar (autorização 3)**

Todas as empresas:

```bash
bash scripts/db/production-db.sh restore
```

Uma empresa, com o identificador que aparece no relatório:

```bash
bash scripts/db/production-db.sh restore IDENTIFICADOR_DA_EMPRESA
```

**8. Descartar as cópias, em até 7 dias**

Depois disto, as linhas apagadas não voltam mais:

```bash
bash scripts/db/production-db.sh discard
```

## Como funciona a volta

- Usa o backup da própria limpeza, aberto em um banco sem rede e conferido contra o manifesto.
- **Só insere o que falta.** Não atualiza nem apaga: o que nasceu depois do backup não é tocado.
- Linha com o mesmo identificador não duplica. Se existir com outro conteúdo, a volta para.
- Com uma empresa informada, qualquer linha de outra empresa interrompe o lote.
- Cliente removido depois do backup não reaparece: a linha volta sem o vínculo. Empresa removida é pulada e contada.
- Uma hora por transação; interrompida, basta repetir.
- Precisa de cerca de 2,1 kB por linha, menos o espaço que a limpeza deixou dentro da tabela, mais 800 MB de folga. O script calcula e recusa se faltar. Logo depois da limpeza, esperar alguns minutos: o PostgreSQL precisa liberar esse espaço primeiro.
- Se houve dois backups e duas limpezas, escolher qual com `NEXO_BACKUP=nexo-DATA` antes do comando. Os nomes estão em `~/nexo-backup/limpeza-usou.txt`.

## Critérios

| | GO | NO-GO |
|---|---|---|
| Backup | Do mesmo dia, restaurado, comparado e com a volta ensaiada | Vencido ou sem prova |
| Contagem | `CONFERE`, perto de 1,4 milhão | Diferença, ou total muito distante |
| Volume livre | 1.200 MB para limpar; 500 MB para recuperar | Menos que isso |
| Executor | Poucos bloqueios por hora | Ainda perto de 30 por minuto |
| Saúde | API e Web sem erro | Incidente ou publicação em andamento |
| Recuperação | `restantes=0 divergentes=0` e telas conferidas | Qualquer divergência |

## Riscos que ficam

- **Dados sintéticos:** o ensaio não usou dados reais nem o disco do Railway. O passo 2 repete tudo na cópia real; em produção os tempos podem ser maiores.
- **Conexão com a produção:** o túnel SSH e a leitura do volume pela CLI só se confirmam no computador do proprietário. Sem a leitura, o script pergunta o valor do painel.
- **Sem cópia contínua:** o banco não arquiva WAL. O que for gravado depois do backup só existe em produção.
- **Unificar clientes durante a limpeza** muda o conteúdo das linhas e faz a conferência parar. Evitar nesse intervalo.
- **Depois de descartar o backup, não há volta.**

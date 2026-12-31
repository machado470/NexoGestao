# Backup da homologação

Cópia do banco da homologação, provada e guardada no computador do proprietário. Usa o mesmo mecanismo do backup de produção (`scripts/db/nexo-db.sh`), com o ambiente sempre dito no comando. Nenhum serviço novo no Railway.

Fazer antes de ligar uma chave, antes de uma migração e antes de um teste que mexa em muitos dados.

## Antes da primeira vez

No Windows, com o Docker Desktop aberto e a integração com o WSL ligada, abrir o terminal do Ubuntu (WSL2). O Git Bash é recusado.

- Disco do Windows com BitLocker e 2 GB livres.
- `railway login` feito dentro do Ubuntu.
- Chave SSH registrada. É a mesma do backup de produção, porque pertence à conta do Railway e não a um ambiente. Se ainda não existir, o comando `check` mostra como criar.
- Manter as cópias dentro do Ubuntu (o padrão). Em `/mnt/c`, o Windows ignora a permissão que deixa o arquivo legível só para você.

## Comandos

Conferir ferramentas e conexão, sem copiar nada:

```bash
bash scripts/db/nexo-db.sh homologacao check
```

Copiar, restaurar em um banco sem rede e comparar:

```bash
bash scripts/db/nexo-db.sh homologacao backup
```

Pede `SIM`, para o disco criptografado, e a frase `AUTORIZO COPIAR HOMOLOGACAO`. Termina com `Backup de homologação provado`. No relatório, conferir `Ambiente`, `SHA-256`, `Integridade` e `Concluído em`.

| Comando | O que faz |
|---|---|
| `homologacao resume` | Continua um ensaio que falhou depois da prova, sem se conectar ao banco |
| `homologacao prune` | Aplica a retenção agora; pede `APAGAR` |
| `homologacao discard` | Apaga todas as cópias da homologação; pede `APAGAR` |

## O que separa os dois ambientes

| | Produção | Homologação |
|---|---|---|
| Comando | `production-db.sh OPERAÇÃO`, como sempre | `nexo-db.sh homologacao OPERAÇÃO` |
| Pasta no Ubuntu | `~/nexo-backup` | `~/nexo-backup-homologacao` |
| Porta do túnel | 55432 | 55433 |
| Frase | `AUTORIZO COPIAR` | `AUTORIZO COPIAR HOMOLOGACAO` |
| Ensaio na cópia | Migrações, limpeza da Timeline e volta | Migrações |
| Retenção | 7 dias, só com o comando `prune` ou `discard` | 3 cópias completas mais novas, sozinha |

- Sem o ambiente no comando, nada começa.
- Depois de conectar, o script confere no Railway em que ambiente e serviço está. Se não for o pedido, para antes de ler o endereço do banco.
- Cada pasta guarda a marca do seu ambiente (`.ambiente`), e o outro a recusa. Uma pasta antiga, sem marca, é tratada como de produção.
- Limpeza, recuperação de espaço e volta de linhas não existem para a homologação.

## Retenção

Na homologação, ao fim de um backup **provado**, saem as cópias completas além das 3 mais novas e os ensaios interrompidos há mais de 24 horas. Um backup que falha não apaga nenhuma cópia anterior. O que saiu fica anotado em `descarte.txt`. Só arquivos `nexo-DATA.*` da pasta são tocados.

Na produção nada sai sozinho. O fim do backup avisa quando há cópia com mais de 7 dias, e `production-db.sh prune` as apaga, menos a usada em uma limpeza da Timeline, que é a única forma de devolver aquelas linhas.

O espaço apagado volta a ser usado pelo Ubuntu, mas o arquivo de disco do WSL2 no Windows não encolhe sozinho.

## Credenciais

O endereço do banco é lido pela rede privada do Railway, fica só na memória e não vai para a tela, para os relatórios nem para o disco. O banco não é aberto para a internet. O arquivo `.dump` não deve ser enviado a ninguém; o relatório pode.

## O que ainda não é coberto

Não há comando que devolva a cópia por cima do banco da homologação. A prova mostra que o arquivo restaura por inteiro em um PostgreSQL 18 vazio. Uma volta real seria uma operação à parte, com autorização própria.

# Roteiro definitivo: publicação e limpeza

Nada aqui foi executado em produção. Cada etapa só começa com a anterior concluída.

## Matriz GO/NO-GO (18/12/2026)

| # | Requisito | Evidência | Estado |
|---|---|---|---|
| 1 | CI e revisão do Codex | CI da `main` em `e7123de`; última revisão da PR #1423 sem apontamentos | GO |
| 2 | Homologação saudável | `e7123de` publicado em 18/12; medições na PR da operação final | GO |
| 3 | Crescimento do banco corrigido | Homologação: de 2,5 MB por hora para zero | GO |
| 4 | Migrações, Web antiga com API nova e volta | Ensaio em PostgreSQL 18 com dados sintéticos | GO com ressalva |
| 5 | Limpeza | Ensaio com 1 milhão de linhas sintéticas | GO com ressalva |
| 6 | Permissões entre versões | Quatro papéis, 73 consultas, sem acesso novo | GO |
| B1 | Backup atual com restauração provada | Script pronto | **NO-GO** |
| B2 | Ensaio com cópia do banco real | As 6 migrações rodam na cópia, no mesmo comando de B1 | **NO-GO** |
| B3 | QA com login na homologação | Sem credenciais | **NO-GO** |
| B4 | Auditoria financeira real | Roda junto com B1 | **NO-GO** |
| B5 | E-mail de produção, ou aceite escrito | — | **NO-GO** |
| B6 | Alertas com responsável | Os monitores do Railway exigem o plano Pro; sem contratar, é preciso outro caminho | **NO-GO** |
| B7 | RPO, RTO e responsável | 24 h e 4 h propostos | **NO-GO** |
| B8 | Commit aprovado por escrito | Candidato: `e7123de` | **NO-GO** |

## Calendário proposto

| Dia | O quê |
|---|---|
| Qui 17 e sex 18/12 | Merge, homologação, QA com login, e-mail de teste, alertas |
| Sex 18/12 | Etapa 1, com a cópia real |
| Sáb 19 e dom 20/12 | Nada: o Railway pode reiniciar o banco |
| Seg 21/12 | Decisão GO/NO-GO. Se GO, publicar à noite |
| Ter 22/12 | Limpeza, depois de uma noite estável |
| Qua 23/12 | Reserva. Sem publicação até aqui, ligar a contenção |

## Etapa 1 — Backup e prova com dados reais

Executada pelo William, no WSL com Docker (ou Linux), com o disco do Windows criptografado pelo BitLocker e 10 GB livres. O banco **não** é aberto para a internet: o caminho é a rede privada do Railway, com a chave SSH do próprio William. O túnel ainda não foi testado com a produção; o `check` existe para isso.

**Preparar, uma vez:**

```bash
npm i -g @railway/cli && railway login
```

```bash
ssh-keygen -t ed25519 -f ~/.ssh/railway_nexo_producao -C nexo-producao-backup
```

```bash
railway ssh keys add --key ~/.ssh/railway_nexo_producao.pub --name nexo-producao-backup
```

```bash
git clone https://github.com/machado470/NexoGestao.git && cd NexoGestao
```

Para digitar a senha da chave uma vez só: `eval "$(ssh-agent)" && ssh-add ~/.ssh/railway_nexo_producao`.

**Conferir sem copiar nada:**

```bash
bash scripts/db/production-db.sh check
```

**Copiar e provar:**

```bash
bash scripts/db/production-db.sh backup
```

O script pede duas confirmações, lê o endereço do banco sem mostrá-lo e faz tudo: backup, restauração sem rede, comparação de todas as tabelas, auditoria financeira, as 6 migrações e a limpeza, sempre na cópia. No fim, diz qual arquivo enviar. **O `.dump` tem dados reais e não deve ser enviado.**

**Conferir:** conteúdo igual em todas as tabelas, 128 migrações no backup, 6 aplicadas na cópia com dados anteriores iguais, financeiro sem linhas nas consultas 2 a 5.

**Parar se** qualquer item divergir.

**Em até 7 dias:** `bash scripts/db/production-db.sh discard`. Depois da limpeza, retirar a chave com `railway ssh keys remove`.

## Etapa 2 — Publicação

Janela de 1 hora, à noite, com aviso aos usuários. Não mudar variáveis na mesma janela.

1. Rodar `production-db.sh backup` de novo, no mesmo dia.
2. Anotar as publicações atuais: API `76c5e1c5` e Web `7e26dbd4`, ambas em `e84109a`.
3. Publicar a **API** no commit aprovado. Ela **aplica as 6 migrações sozinha**. Esperar `SUCCESS`.
4. Publicar a **Web** no mesmo commit.
5. Rodar os testes rápidos do [Lote 6](../frontend-evolucao-lote-6/PROMOCAO.md#testes-rápidos).
6. Acompanhar por 1 hora.

## Etapa 3 — Conferir que parou de crescer

Esperar 15 minutos. O disco deve parar de subir. Se continuar subindo no ritmo de 4 MB por hora, não limpar: investigar.

## Etapa 4 — Limpeza

No dia seguinte, com autorização específica, executada pelo William.

1. Backup novo: `bash scripts/db/production-db.sh backup`. A limpeza exige um com menos de 24 horas.
2. Conferir pelo menos 1,5 GB livres no volume do Railway.
3. Relatório, só leitura: `bash scripts/db/production-db.sh report`.
4. Limpeza: `bash scripts/db/production-db.sh cleanup`. Ela confere o backup, mostra o total e só segue se você digitar `APAGAR` com o número exato.
5. Conferir a linha `RESULTADO`. Ela precisa dizer `terminou`. Se parou por limite, repetir o passo 4.
6. Abrir a Timeline, um cliente e o Financeiro.
7. Recuperar o disco: `bash scripts/db/production-db.sh reclaim`. Trava a tabela por instantes; se não conseguir em 5 segundos, desiste sem efeito, e basta repetir.
8. Anotar o disco antes, logo depois e em 24 horas.

`CONFERÊNCIA FALHOU` significa parar, não repetir e avaliar o backup.

## Volta

| Problema | O que fazer |
|---|---|
| API não fica pronta | O Railway mantém a anterior. Não publicar a Web |
| Defeito depois de publicar | Voltar a Web e depois a API, pelo Rollback. Manter as migrações |
| Depois da volta | O banco volta a crescer. Ligar a contenção se durar mais de 2 dias |
| Limpeza apagou algo indevido | Recuperar as linhas a partir do `.dump`, em um banco separado, e reinserir só o que faltar. Não restaurar por cima |

A limpeza não impede a volta: o ensaio voltou à versão antiga depois dela.

**Critérios para voltar:** falha de entrada, erro em gravação financeira ou de estoque, dado de outra empresa, ou 5xx acima de 1% por 5 minutos.

## Contenção (só se a publicação atrasar)

1. No Railway, API de produção, criar `DISABLE_EXECUTION_RUNNER` com valor `1`.
2. **Antes de confirmar,** conferir que a publicação será do commit `e84109a`. Aplicar uma variável publica o serviço de novo. Se aparecer outro commit, cancelar: ele aplicaria as migrações.
3. Esperar 15 minutos e conferir que o disco parou.
4. Se preciso, rodar a etapa 4 sem publicar a versão nova.
5. Remover a variável depois da publicação, em outra janela.

## Depois

- 24 horas: disco, 5xx, readiness e conexões.
- 7 dias: apagar a cópia dos dados reais e registrar quem apagou.
- Mensal: relatório da limpeza e prova de restauração.

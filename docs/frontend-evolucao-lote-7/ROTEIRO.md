# Roteiro definitivo: publicação e limpeza

Nada aqui foi executado em produção. Cada etapa só começa com a anterior concluída.

## Matriz GO/NO-GO (17/12/2026)

| # | Requisito | Evidência | Estado |
|---|---|---|---|
| 1 | CI e revisão do Codex | PR #1423 | Ver a PR |
| 2 | Homologação saudável | `aa18f22` na API e na Web; nenhum erro 4xx ou 5xx no site e nenhum erro na API desde a publicação | GO |
| 3 | Crescimento do banco corrigido | Homologação: de 2,5 MB por hora para zero | GO |
| 4 | Migrações, Web antiga com API nova e volta | Ensaio em PostgreSQL 18 com dados sintéticos | GO com ressalva |
| 5 | Limpeza | Ensaio com 1 milhão de linhas sintéticas | GO com ressalva |
| 6 | Permissões entre versões | Quatro papéis, 73 consultas, sem acesso novo | GO |
| B1 | Backup atual com restauração provada | Script pronto | **NO-GO** |
| B2 | Ensaio com cópia do banco real | Script pronto | **NO-GO** |
| B3 | QA com login na homologação | Sem credenciais | **NO-GO** |
| B4 | Auditoria financeira real | Roda junto com B1 | **NO-GO** |
| B5 | E-mail de produção, ou aceite escrito | — | **NO-GO** |
| B6 | Alertas com responsável | Limites definidos | **NO-GO** |
| B7 | RPO, RTO e responsável | 24 h e 4 h propostos | **NO-GO** |
| B8 | Commit aprovado por escrito | Candidato: merge da #1423 | **NO-GO** |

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

Precisa de um computador com disco cifrado, Docker, 10 GB livres e o Railway CLI. O banco de produção não tem acesso público e **não é preciso abrir**: a conexão passa pela rede privada do Railway.

1. Entrar com `railway login` e escolher o projeto `brilliant-kindness`, ambiente `production`, serviço `@nexogestao/api`.
2. Abrir o túnel em outro terminal. O `railway ssh config` gera a entrada de SSH; com ela: `ssh -N -L 55432:postgres.railway.internal:5432 NOME_GERADO`. Este passo vem da documentação do Railway e não foi testado por mim. O nome privado do banco está em `PGHOST`, no serviço Postgres.
3. Rodar:

```bash
read -rs SOURCE_DATABASE_URL; export SOURCE_DATABASE_URL
OUT_DIR="$HOME/nexo-backup" bash scripts/db/backup-and-prove.sh --rehearse-cleanup
```

Colar o endereço quando o terminal esperar, com `127.0.0.1:55432` no lugar do servidor. Ele não aparece na tela nem no histórico. No Mac ou no Windows, usar `host.docker.internal:55432` e `SOURCE_NETWORK=bridge`.

4. Conferir: "conteúdo igual" em todas as tabelas, 128 migrações, financeiro sem divergência nas consultas 2 a 5 e o total a apagar no relatório da limpeza.
5. Enviar só os relatórios (`.relatorio.md`, `.limpeza.txt`, `.financeiro.txt`). **O arquivo `.dump` tem dados reais e não deve ser enviado.**

Para B2, restaurar o mesmo `.dump` em um PostgreSQL 18 isolado, aplicar as 6 migrações e subir as duas versões sem chaves de e-mail, WhatsApp ou Stripe, como faz `scripts/rehearse-promotion.sh`.

**Parar se** alguma tabela divergir ou se a auditoria financeira mostrar linhas.

## Etapa 2 — Publicação

Janela de 1 hora, à noite, com aviso aos usuários. Não mudar variáveis na mesma janela.

1. Repetir a etapa 1 sem `--rehearse-cleanup`, no mesmo dia. Guardar o hash e o horário que o script mostra.
2. Anotar as publicações atuais: API `76c5e1c5` e Web `7e26dbd4`, ambas em `e84109a`.
3. Publicar a **API** no commit aprovado. Ela **aplica as 6 migrações sozinha**. Esperar `SUCCESS`.
4. Publicar a **Web** no mesmo commit.
5. Rodar os testes rápidos do [Lote 6](../frontend-evolucao-lote-6/PROMOCAO.md#testes-rápidos).
6. Acompanhar por 1 hora.

## Etapa 3 — Conferir que parou de crescer

Esperar 15 minutos. O disco deve parar de subir. Se continuar subindo no ritmo de 4 MB por hora, não limpar: investigar.

## Etapa 4 — Limpeza

No dia seguinte, com autorização específica. Usar o mesmo túnel da etapa 1.

1. Backup novo, com `backup-and-prove.sh --rehearse-cleanup`. Ele mostra o resultado na cópia.
2. Conferir pelo menos 1,5 GB livres no volume.
3. Relatório:

```bash
read -rs DATABASE_URL; export DATABASE_URL
bash scripts/db/timeline-cleanup.sh --older-than-hours 2
```

4. Executar, trocando os valores em maiúsculas:

```bash
bash scripts/db/timeline-cleanup.sh --execute --older-than-hours 2 \
  --confirm-database BANCO --expected A_APAGAR \
  --backup-sha256 HASH --backup-at HORARIO --authorized-by "William"
```

5. Conferir a linha `RESULTADO`. Ela precisa dizer `terminou`. Se parou por limite, repetir desde o relatório.
6. Abrir a Timeline, um cliente e o Financeiro.
7. Recuperar o disco. Trava a tabela por menos de 1 segundo no ensaio; se não conseguir em 5 segundos, desiste sem efeito, e basta repetir:

```bash
bash scripts/db/timeline-cleanup.sh --reclaim --confirm-database BANCO --authorized-by "William"
```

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

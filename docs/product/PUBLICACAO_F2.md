# Publicação da F2 (PR #1435): atualização, backup, recuperação e volta

Roteiro preparado no Lote 13 (23/12/2026). **Nada aqui foi executado em produção.** A publicação depende da aprovação final do proprietário.

## 1. O que vai para a produção

| | |
|---|---|
| Em produção hoje | `e84109a` (07/12/2026, PR #1311), na API e na Web do Railway |
| Candidata | `main` depois do merge da PR #1435 |
| Distância | 811 commits da `main` ainda não publicados + 73 da PR |
| Migrações novas | 9. Seis já estão na `main`: `20261222`, `20261223`, `20261230`, `20270101`, `20270102` e `20270103` (tesouraria v9, que segue bloqueada). Três são da PR: `20270104`, `20270105` e `20270106` |
| Tesouraria | `TREASURY_WRITE_RELEASE_ENABLED = false`; nenhuma variável a liga |

A publicação é maior que a PR: leva junto tudo o que entrou na `main` desde 07/12. O ensaio de promoção cobre exatamente esse salto (`e84109a` → candidata).

## 2. Antes de publicar

1. Ensaio de promoção verde na PR: backup, restauração, migrações com a versão antiga no ar, candidata, Web antiga com API nova, limpeza e volta.
2. `bash scripts/db/production-db.sh check`: ferramentas, chave e túnel. Não copia nada.
3. `bash scripts/db/production-db.sh backup`:
   - faz a cópia, restaura sem rede e confere o conteúdo tabela por tabela;
   - aplica as 9 migrações na cópia e confere que os dados anteriores não mudaram;
   - roda a conferência de pagamentos manuais.
   - **Guardar o SHA-256 e o horário do backup.** São o ponto de recuperação.
4. Escolher um horário fora do pico. A migração `20270105` recria o índice de telefone de clientes sem `CONCURRENTLY` e bloqueia a gravação em `Customer` por instantes. Num banco de 2 GB, o ensaio mediu 347 ms.
5. Anotar o deploy atual da API e da Web no Railway (`76c5e1c5…` na API) para a volta.

## 3. Publicação

1. Merge da PR #1435 na `main`, com aprovação do proprietário.
2. **API primeiro.** O `preDeployCommand` (`pnpm prisma:migrate:deploy`) aplica as 9 migrações enquanto a API antiga continua atendendo. No ensaio: 45 ms de banco, nenhuma falha de disponibilidade.
3. Conferir a API nova: `/v1/health/readiness` 200, login, Meu perfil › Sessões abertas, lista de clientes, uma cobrança.
4. **Web depois.** No intervalo, a Web antiga conversa com a API nova; o ensaio cobre essa combinação (páginas e gravação).
5. Depois de publicar, acompanhar por 30 minutos:
   - 5xx;
   - latência do `/v1/me`;
   - crescimento de `TimelineEvent` (até 5 eventos de bloqueio por minuto);
   - memória da API (referência: 180–220 MB);
   - conexões do PostgreSQL.

## 4. Volta (rollback)

O ensaio prova que a versão `e84109a` volta a atender sobre o banco migrado: lê e grava, e as páginas abrem como antes. **As migrações não são desfeitas.** Todas são aditivas, e a versão antiga ignora as colunas e tabelas novas.

1. Railway › API › deploy `76c5e1c5…` › Rollback. Depois, a Web.
2. Sessões encerradas uma a uma na versão nova voltariam a valer na antiga, que só confere `sessionVersion`, até o token expirar (7 dias). Logo depois da volta da API, rodar `scripts/db/rollback-revoked-sessions.sql` no banco de produção:
   - incrementa `sessionVersion` só dos usuários com sessão encerrada e ainda não vencida;
   - essas pessoas entram de novo;
   - não altera nenhum outro dado.

   **Validado no ensaio de promoção:**
   - na versão anterior, sem o procedimento, a sessão encerrada voltou a valer (200);
   - depois do procedimento, ela e as demais sessões da mesma pessoa receberam 401;
   - a sessão de outra empresa continuou válida.
3. Na versão antiga, o telefone de cliente volta a não ter conferência de duplicidade no banco (o índice único foi trocado por um comum). Cadastros com o mesmo telefone continuam válidos.
4. Clientes unificados continuam inativos e apontando para o cliente principal. A versão antiga os mostra como inativos.

## 5. Recuperação (último recurso)

Só se a migração ou a aplicação corromperem dados. Nenhum ensaio indicou esse risco.

1. Parar a API e a Web.
2. Restaurar o backup do passo 2.3 num banco novo. Nunca sobrescrever o atual antes de ter a cópia.
3. Conferir com `table-fingerprint.sql` e apontar a `DATABASE_URL`, o que exige aprovação do proprietário.
4. Publicar `e84109a`.
5. O que foi gravado entre o backup e a parada se perde. Por isso o backup precisa ser feito imediatamente antes da publicação.

## 6. Depois da publicação

- Tokens emitidos antes da publicação continuam válidos até expirar (até 7 dias) e não aparecem em Sessões abertas. "Encerrar todas" também os derruba.
- `UserSession` cresce uma linha por entrada. O relatório de Retenção mostra as sessões encerradas ou vencidas há mais de 90 dias; não há limpeza automática.
- Microcache no BFF: avaliado e **não implementado**, porque atrasaria a revogação de sessões.

## 7. Pendência do proprietário antes ou depois da publicação

- Excluir a branch pública `audit-f2-l13-regressao-capturas`, com capturas de dados fictícios da regressão do Lote 13. O passo que a criou está desligado. O acesso automatizado não permite excluir branches.


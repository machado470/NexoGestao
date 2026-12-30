---
status: current
owner: nexogestao
last_reviewed: 2026-12-30
source_of_truth: true
---

# Publicação da API e da Web em produção

Procedimento para levar à produção a versão que contém os Lotes 1 a 5 do Comercial. **Nada aqui foi executado em produção.** Quem publica é o proprietário, ou quem ele autorizar para aquela versão (`railway-deploy-policy.md`).

A API e a Web são publicadas em momentos diferentes. Este documento existe por causa desse intervalo.

## O que vai junto

A produção está em `c721fe0`. Publicar a `main` leva os 57 commits até `0f7babd`, não só o Comercial: também a navegação, a Timeline, o executor de ações e as rotinas de manutenção (Plano Mestre, seções 17 a 23). Se a intenção for publicar só uma parte, este procedimento não serve.

| Comparação entre `c721fe0` e `0f7babd` (30/12/2026) | Resultado |
|---|---|
| Rotas da API removidas | Nenhuma. 16 novas. |
| Procedimentos do servidor da Web removidos | Nenhum. |
| Pedidos de venda (lista) | Só ganhou campos. A Web de produção ignora os que não conhece. |
| Produtos do Estoque | Mesmo formato. |
| Movimentos, fornecedores e fila de separação | Formato anterior mantido por tradução (Plano Mestre, 21.1, 22.2 e 23.1). |
| Reposição | Mesmo formato, com um campo a mais. Produto inativo deixa de aparecer. |
| Migrações | 3, só com tabelas e índice novos: `20270107090000`, `20270108090000` e `20270109090000`. Nenhuma linha existente muda. |
| Variáveis obrigatórias novas | Nenhuma. `RETENTION_ENFORCEMENT` e `ARCHIVE_ENCRYPTION_KEY` não devem ser definidas no serviço. |

A comparação foi feita pela leitura do código das duas versões. Refazer se o commit aprovado for outro.

## O intervalo entre a API e a Web

| Momento | Quem atende | Envio de pedidos |
|---|---|---|
| Antes | API e Web anteriores | Como hoje. |
| API nova, Web anterior | Telas anteriores com a API nova | **Aceito, e protegido só pelo saldo.** Uma tela que ficou aberta pode registrar de novo peças que já saíram, até o total do pedido. |
| API nova, Web nova, aba antiga aberta | Aba antiga com o servidor novo | Recusado: "Esta tela é de uma versão anterior. Nada foi enviado agora." |
| Tudo novo, página recarregada | Tela nova | Aceito só com a leitura atual do pedido. |

A segunda linha é o único período sem proteção completa. Ela não é exclusiva da publicação: a produção já funciona assim hoje. O que muda é que, durante a troca, mais pessoas ficam com telas desatualizadas.

**A pausa nos envios começa antes de publicar a API e só termina quando a Web nova está no ar e a página foi recarregada.** Não é preciso parar vendas, PDV, compras nem consultas.

Publicar a Web primeiro não funciona: ela só abre a porta depois que a API responde pela rota `/commerce/sales-indicators`. Fora de ordem, a publicação falha sozinha e a Web anterior continua no ar.

## Antes do dia

- [ ] Commit aprovado por escrito pelo proprietário, com API e Web em `SUCCESS` na homologação nesse mesmo commit.
- [ ] CI da `main` verde nesse commit.
- [ ] Comparação acima refeita, se o commit não for `0f7babd`.
- [ ] Backup, restauração em cópia e as 3 migrações aplicadas na cópia: `bash scripts/db/production-db.sh backup`, executado pelo proprietário. O `.dump` tem dados reais e não é enviado a ninguém.
- [ ] Na mesma cópia, volta ensaiada: a API `c721fe0` sobe com o banco já migrado, inclusive o passo de migração dela. **Ainda não foi ensaiado com estas três migrações.**
- [ ] Janela combinada fora do horário de separação, e quem separa avisado, com o texto abaixo.
- [ ] Nenhuma mudança de variável na mesma janela.

Aviso sugerido a quem separa e envia:

> Hoje, das __ às __, o NexoGestão será atualizado. Termine os envios em andamento antes das __ e não registre outros até avisarmos. Quando avisarmos, recarregue a página e confira o pedido antes de enviar. Vendas e PDV continuam funcionando.

## No dia

1. Repetir o backup. Não seguir sem ele: publicar a API aplica as migrações sozinha.
2. Anotar as publicações atuais para a volta: Web `b0a06475` e API `fefef27d`, ambas em `c721fe0`. Conferir se ainda são essas.
3. Confirmar que os envios pararam. Anotar quantos pedidos estão a enviar.
4. Publicar a **API** no commit aprovado. Esperar `SUCCESS`. Conferir no registro que as 3 migrações foram aplicadas.
5. Publicar a **Web** no **mesmo commit**, em seguida. Esperar `SUCCESS`. Este é o intervalo a encurtar: não fazer mais nada entre os passos 4 e 5.
6. Recarregar a página e conferir, sem gravar nada:
   - entrada com um usuário real e Dashboard;
   - Pedidos: contagens por situação e detalhe de um pedido;
   - Separação e envio: a quantidade de pedidos do passo 3 e a abertura de um deles;
   - Estoque, Compras, Indicadores comerciais e Financeiro abrem sem erro.
7. Avisar quem separa: recarregar a página antes de enviar. O primeiro envio real é acompanhado: conferir o pedido, o estoque e o nome de quem enviou.
8. Acompanhar por 1 hora: erros 5xx, memória e conexões do banco.

## Se algo der errado

| Situação | O que fazer |
|---|---|
| Migração ou API falha | O Railway mantém a API anterior. Não publicar a Web. Guardar o registro. Se parou no índice `20270108090000`, seguir a instrução escrita na própria migração. |
| Web não sobe | A Web anterior continua. **A pausa nos envios continua.** Corrigir ou voltar a API. |
| Defeito depois de tudo no ar | Voltar a **Web** primeiro e a **API** depois. Manter as migrações. A pausa nos envios volta a valer até o fim. |
| Só a API voltou | Estoque, Compras e Separação mostram erro de leitura até a Web voltar também. |

**Critérios para voltar:** falha de entrada, erro ao gravar dinheiro ou estoque, dado de outra empresa, ou 5xx acima de 1% por 5 minutos.

## Depois

- 24 horas: disco, 5xx e conexões.
- 7 dias: conferir as condições de remoção das compatibilidades (Plano Mestre, 21.1, 22.2 e 23.1) e apagar a cópia dos dados reais, com registro de quem apagou.

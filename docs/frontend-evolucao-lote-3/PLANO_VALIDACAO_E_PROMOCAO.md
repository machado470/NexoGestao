# Validação do Lote 3 e futura promoção para produção

Documento de planejamento. **Nada aqui foi executado.** A promoção exige aprovação explícita do William para um commit determinado (Plano Mestre §13 e `docs/operations/railway-deploy-policy.md`).

## O tamanho real da promoção

Produção estava em `e84109a` (07/12/2026), consultada só para leitura em 16/12/2026. Promover não leva só o Lote 3: leva **127 integrações** feitas desde então, entre elas Nexo Modular, tesouraria, Luma e os Lotes 1 e 2.

| Item | Situação |
|---|---|
| Migrações novas | 6, de `20261222090000` a `20270103090000`. Nenhuma apaga tabela ou coluna, nem troca tipo de coluna, pela leitura dos arquivos |
| Migrações do Lote 3 | Nenhuma |
| Variável nova nos exemplos | `COMMERCIAL_CATALOG_PUBLISHING_ENABLED`. Definir o valor é decisão do proprietário |
| Luma, Stripe e enforcement | Os interruptores de produção precisam ser conferidos antes, para nenhum recurso ligar sem decisão |

## 1. Validação em homologação

Depois do merge, a homologação publica sozinha quando a CI passa. Conferir `SUCCESS` na API e na Web, no mesmo commit, e `/v1/health/readiness` pronto.

Usar uma empresa de teste com dados representativos: 30 clientes, 3 fornecedores, 40 produtos, 8 serviços (2 com foto), cobranças em todas as situações e uma com pagamento parcial, 5 pedidos abertos e 3 compras.

| Fluxo | Passos | Esperado |
|---|---|---|
| Notificações | Abrir dez páginas em 30 s | Nenhum 503 em `/api/notifications/stream` |
| Sessão | Sair e entrar com outra empresa | Nenhum aviso da empresa anterior |
| Financeiro | Buscar cliente, título de O.S. e código; filtrar vencidas | Total do servidor; fluxo de caixa não muda com o filtro |
| Compras | Criar com dois itens; receber parte; depois "Chegou tudo" | Estoque sobe só pelo recebido; situação muda |
| Reposição | Montar compra pela sugestão | Produto e quantidade já no formulário |
| Expedição | Ler código, enviar parte, sair no meio de outra | Confirmação com restante; aviso ao sair |
| Catálogo | Cadastrar com foto, editar, arquivar | Contagens acompanham |
| Fiscal | Preparar a partir de uma O.S. | Cliente, descrição e valor preenchidos; nada emitido |
| Saúde | Voltar dois meses | Comparação com o mês anterior ao escolhido |
| Conciliação | Seguir cada atalho da conferência mensal | Abre a área e a seção certas |
| Agenda | Escolher um dia e alternar | O dia acompanha |
| Clientes | Cliente com agendamento antigo e futuro | Mostra o futuro |
| Busca e Criar | Repetir com ADMIN, MANAGER, STAFF e VIEWER | Só o que o papel pode abrir |
| Isolamento | Buscar, na empresa A, nome e código que só existem na B | Nenhum resultado |

Repetir os fluxos principais em iPhone/Safari, Android e desktop, nos temas claro e escuro. Não registrar cobrança, mensagem ou pagamento reais.

**Aprovado para promoção quando:** todos os fluxos passam, não há 5xx novo por 24 h e as decisões pendentes do lote estão respondidas ou adiadas por escrito.

## 2. Antes da janela

1. William escolhe o commit homologado e aprova por escrito.
2. Fazer backup do PostgreSQL e **provar a restauração** em ambiente descartável. O runbook registra essa prova em produção como pendente.
3. Comparar as variáveis de produção com as da homologação, sem copiar segredos.
4. Conferir que Luma, Stripe, enforcement e publicação de catálogo estão como o proprietário quer.
5. Ensaiar as 6 migrações sobre uma cópia da base de produção e medir o tempo.
6. Escolher horário de pouco uso e avisar os usuários.

## 3. Promoção (só com aprovação)

1. Aplicar as migrações uma vez, com o comando do runbook.
2. Publicar a **API** no commit aprovado e esperar `/v1/health/readiness`.
3. Publicar a **Web** no mesmo commit logo em seguida. As PRs #1411 e #1412 pedem Web antes ou junto da API; o Lote 3 pede API antes ou junto. Como as duas regras só se conciliam com publicação próxima, a janela precisa aceitar alguns minutos de telas com erro.
4. Teste sem efeito: entrar, abrir Dashboard, Clientes, Agenda, O.S., Financeiro, Estoque e Busca.

## 4. Acompanhamento e retorno

Observar por 1 h e depois por 24 h: 5xx por rota, 429, readiness, conexões do PostgreSQL, filas e memória.

**Voltar se:** houver falha de entrada, erro em gravação financeira ou de estoque, dado de outra empresa, ou 5xx acima de 1% por 5 minutos.

**Como:** republicar `e84109a` na Web e na API, em sequência imediata. As migrações ficam no banco, porque só acrescentam estrutura. Essa compatibilidade da versão antiga com o banco novo **precisa ser provada no ensaio do passo 2.5**. Restaurar o backup é o último recurso e perde o que foi gravado depois dele.

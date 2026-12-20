# Evolução do front-end — Lote 2: ecossistema operacional e comercial (16/12/2026)

Base: `main` em `a3894c3` (PR #1410, Lote 1). Entrega em PRs independentes, sem merge sem aprovação do William. Nada foi alterado em produção, Railway, Stripe, preços, catálogo comercial, enforcement, flags ou Luma. Nenhuma cobrança, mensagem, venda ou movimentação real foi feita.

As imagens desta pasta são os componentes reais com o CSS real, renderizados no Chromium com **dados fictícios** e bibliotecas de interface simuladas. Não são capturas da homologação.

## PRs

| PR | Frente | Conteúdo | API |
|---|---|---|---|
| #1411 | A | D1: totais reais nos alertas e em Caixa em risco, com o V5 preservado | sim |
| #1412 | A | D2: etapas em Orçamentos. D3: histórico por pessoa na Timeline | sim (Orçamentos) |
| #1413 | B | O.S. como bancada de execução e tela do colaborador | não |
| #1414 | C | Equipe como central de pessoas | não |
| #1415 | D, E | Radar de reposição, vitrine de produtos, movimentação com saldo | não |
| #1416 | F | PDV como estação de vendas | não |
| #1417 | G | Jornada do pedido de venda | não |

O estado de CI e da revisão do Codex é o de cada PR, no último commit dela. O ensaio local das sete juntas, na ordem da tabela, integrou sem conflito.

**Publicação:** nas PRs #1411 e #1412, o Web precisa ir antes ou junto da API, porque o BFF anterior recusa campos novos. Em rollback, a API volta primeiro.

## Matriz de rotas

| Rota | Função da página | Estado neste lote | Próximo passo |
|---|---|---|---|
| `/executive-dashboard` | Ver a operação | Contagens corrigidas (#1411) | valor vencido: original ou saldo |
| `/quotes` | Negociar | Etapas com totais que filtram (#1412) | — |
| `/timeline` | Histórico | Filtro por pessoa (#1412) | lote 4 |
| `/service-orders` | Executar | Bancada: etapas, áreas, confirmação (#1413) | — |
| O.S. do colaborador | Registrar a execução | Tema, grupos e orientação (#1413) | iniciar e concluir (decisão) |
| `/people` | Cuidar da equipe | Disponibilidade, jornada, cadastro, acesso, histórico (#1414) | vincular login a cadastro |
| `/inventory` | Garantir disponibilidade | Reposição, vitrine, movimentos (#1415) | histórico por produto |
| `/service-catalog` | Vitrine de serviços | Preservada | frente E |
| `/pos` | Vender no balcão | Venda, Caixa, Supervisão (#1416) | — |
| `/sales-orders` | Acompanhar o pedido | Jornada e totais da carteira (#1417) | entrega ao cliente |
| `/customers`, `/appointments`, `/calendar`, `/purchases`, `/picking` | — | Preservadas (frente H não iniciada) | próxima rodada |

## Correções funcionais

- Alertas e Caixa em risco mostravam o corte da consulta como se fosse o total.
- "Concluir" encerrava a O.S. na hora, travava o checklist e podia gerar cobrança. Agora confirma e avisa das tarefas pendentes.
- Equipe dizia "Disponível" para quem apenas não tem ausência registrada, e "Contato não informado" para todos.
- Apagar o e-mail de uma pessoa parecia salvar e mantinha o antigo.
- Estoque pedia o identificador técnico da O.S. e contava indicadores só da página aberta.
- Pedidos de venda contavam indicadores só da página aberta.
- O PDV perdia o carrinho ao sair, sem aviso.

## Decisões pendentes

- **D4, Agenda e Calendário. Proposta:** uma entrada "Agenda" no Menu, com alternância Lista / Calendário no topo. As duas telas e as duas URLs continuam, e os links atuais funcionam. Muda só o Menu e o cabeçalho. Não implementada.
- **D5 e D6 (Lote 1):** aprovação visual da Atividade e posição do Criar.
- **Valor vencido:** Caixa em risco soma o valor original das cobranças, sem descontar pagamento parcial nem separar moedas.
- **Colaborador:** permitir que ele inicie e conclua a própria O.S. Hoje a API só aceita ADMIN, MANAGER e STAFF.
- **Convite:** aceitar um convite cria sempre um cadastro novo na equipe; falta poder vincular a uma pessoa existente.

## Depende de backend

- Depósitos e transferências: não existem no modelo; há um endereço por produto.
- Movimentos de estoque por produto, paginados e com origem (compra, venda, devolução, contagem).
- Reservas de todo o estoque com a origem; hoje só por O.S.
- Situação do cadastro na leitura de reposição: produtos inativos entram no radar.
- Entrega ao cliente, busca por cliente e período em pedidos de venda.

## Testes

- Local: suíte do Web com executor reduzido, sem falha nova em relação à `main`, por PR e nas sete juntas. As 44 falhas e 17 arquivos não executados existem também na `main` e vêm de pacotes ausentes no ambiente. Os testes da API não rodaram localmente.
- GitHub Actions: bateria completa em cada PR.
- Visual: 390 px e 1280 px, claro e escuro, sem rolagem horizontal.
- **Não validado:** uso com API real, leitor de tela, aparelho físico, tema legado em imagem.
- **Teste instável:** `whatsapp-public-webhook-tenant-postgres` compara eventos de todas as empresas e falhou às 10:05:01 em uma PR só de Web. Duas tarefas da API rodam a cada 5 minutos e registram eventos; é a causa provável, não confirmada. Vale isolar o teste.

## Ponto de retomada

1. Revisar e integrar na ordem da tabela.
2. Decidir D4 e os demais itens pendentes.
3. Frente E: `/service-catalog` como vitrine de serviços.
4. Frente H: Clientes, Agenda, Compras e Expedição.
5. Frente I: estados e formulários compartilhados, Criar universal e Busca Universal. A trilha de etapas existe em três versões (Orçamentos, O.S., Vendas); unificar depois das integrações.
6. PR de API para os movimentos de estoque.

O Lote 3 (financeiro) não foi iniciado.

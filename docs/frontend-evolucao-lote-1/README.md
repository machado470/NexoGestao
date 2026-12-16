# Evolução do front-end — Lote 1 (15/12/2026)

Base: `main` em `f83f82c` (PR #1408 já integrada). Só front-end: nenhuma mudança de API, BFF, banco, Luma, planos, Stripe, enforcement ou Railway. Sem merge sem aprovação do William.

As imagens desta pasta são os componentes reais com o CSS real, renderizados no Chromium com **dados fictícios** e bibliotecas de interface simuladas (Radix, Lucide, tRPC). Não são capturas da homologação.

## Vínculos quebrados confirmados e corrigidos

| Origem | O que enviava | O que acontecia | Agora |
|---|---|---|---|
| Dashboard e alertas → Financeiro | `?status=overdue`, `?view=paid` | ignorado, abria a carteira inteira | abre filtrado |
| Dashboard e alertas → O.S. | `?status=open`, `?status=attention` | ignorado; valia o último filtro lembrado | abre filtrado e limpa a busca lembrada |
| Alertas → Agenda | `?status=pending-confirmation` | ignorado | filtra agendados ainda sem confirmação |
| Pessoas → Agenda e O.S. | `?personId=` | ignorado | filtra pelo responsável |
| Calendário → Clientes | `?id=` | Clientes lê `customerId` | corrigido |
| Governança → Timeline | `?module=governance` | ignorado | filtra se a fonte trouxer o módulo; senão, avisa |
| Pessoas → Timeline | `?personId=` | ignorado | avisa que ainda não há filtro por pessoa |
| Menu → favoritos | estado do layout | perdidos a cada troca de rota | guardados por empresa e usuário, no navegador |
| Cockpit operacional | — | rota sem nenhum link | no menu, só ADMIN |

## Matriz de rotas

Estado: **Evoluída** = alterada neste lote; **Vínculo** = só correção funcional; **Preservada** = sem alteração na página.

| Rota | Tarefa principal | Estado | Próximo passo |
|---|---|---|---|
| `/executive-dashboard` | Ver a operação | Preservada (V5) | contagem dos alertas (D1) |
| `/luma` | Perguntar | Nova: monta o card existente | — |
| `/activity` | Agir no que está pendente | Nova | aprovação visual |
| `/customers` | Relacionamento | Vínculo + Criar | V4-02 |
| `/appointments`, `/calendar` | Planejar | Vínculo | unificar os dois acessos (D4) |
| `/service-orders` | Executar | Vínculo + confirmação de descarte | lote 2 |
| `/finances` | Cobrar e receber | Vínculo | lote 3 |
| `/financial-ledger`, `/financial-health` | Conferir / diagnosticar | Preservada | lote 3 |
| `/quotes` | Negociar | Evoluída | filtro por etapa (D2) |
| `/purchases` | Abastecer | Evoluída | calendário de recebimentos |
| `/picking` | Conferir e enviar | Evoluída | — |
| `/inventory` | Disponibilidade | Criar produto pela URL | lote 2 |
| `/service-catalog`, `/pos`, `/sales-orders`, `/commercial-insights`, `/fiscal` | — | Preservada | lotes 2 e 3 |
| `/people` | Equipe | Vínculo + confirmação ao recarregar | lote 2 |
| `/governance`, `/timeline` | Riscos / histórico | Vínculo | lote 4 |
| `/profile` | Identidade | Evoluída | — |
| `/settings`, `/billing`, `/audit`, `/cockpit/operations`, `/whatsapp` | — | Preservada | lote 4 |
| `/login`, `/register`, `/onboarding` | Entrar | Preservada | lote 5 |
| 404 | Voltar | Evoluída (estava em inglês) | — |

## Precisa de decisão do William

- **D1 (P1, dados; API):** `dashboard.alerts` corta a fila em 2 itens por tipo e 6 no total, e `overdueOrders`/`overdueCharges` em 10. O Dashboard mostra esses cortes como contagem ("2 cobranças vencidas" mesmo havendo 40), e "Caixa em risco" soma só as 10 cobranças mais antigas. Correção: a API devolver os totais reais. O Dashboard V5 não foi alterado. A Atividade já mostra "10+" e não conta o que a fonte não conta.
- **D2 (API):** Orçamentos não tem filtro por estado na listagem; indicadores por etapa dependem disso.
- **D3 (API):** a Timeline não tem consulta por pessoa.
- **D4 (visual):** Agenda e Calendário são duas entradas de menu para o mesmo conjunto de dados.
- **D5 (visual):** a Atividade não tinha esboço aprovado (§16.3); esta é a primeira proposta.
- **D6 (visual):** posição do Criar: cabeçalho e Menu, fora da barra e fora do Dashboard; abaixo de 360 px, só no Menu.

## Próximo lote recomendado

1. D1, em PR própria de API, por afetar número financeiro exibido.
2. Lote 2: O.S. como bancada de execução (trilha de etapas), Equipe e Estoque.
3. Lote 3: Conciliação, Saúde Financeira e Fiscal.

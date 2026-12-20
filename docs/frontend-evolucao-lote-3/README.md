# Evolução do front-end — Lote 3: comercial, financeiro, busca e criação (16/12/2026)

Base: `main` em `9f6e530` (Lote 2 integrado). Entrega em uma única PR, a #1419, com commits por domínio. Sem merge sem aprovação do William.

Nada mudou em produção, Railway, Stripe, assinaturas, catálogo comercial, enforcement, flags ou Luma. Não há migração de banco. Nenhuma cobrança, mensagem, compra ou envio real foi feito.

As imagens desta pasta são os componentes reais com o CSS real, renderizados no Chromium com **dados fictícios** e bibliotecas de interface simuladas. Não são capturas da homologação.

## Fechamento do Lote 2

| Item | Resultado em 16/12/2026 |
|---|---|
| PRs #1411 a #1418 | Integradas. `main` em `9f6e530` |
| Código em homologação | API e Web em `3d3258d` (#1417), com `SUCCESS`. Contém todo o código do Lote 2 |
| CI e deploy de `9f6e530` | CI completa verde. API e Web com `SUCCESS`; nenhum erro 5xx desde as 22:00 UTC |
| Readiness | `ready`: PostgreSQL, Prisma, filas no Redis e pub/sub respondendo |
| Erros HTTP 5xx | Só em `/api/notifications/stream`: 29 respostas 503 em um minuto, às 15:31 UTC |

**Defeito encontrado:** cada página monta o próprio layout, e o layout abria uma conexão de notificações nova. Em navegação rápida, a API recusava por limite (429) e o BFF devolvia 503. É anterior ao Lote 2. Corrigido nesta PR.

**Teste instável resolvido:** `whatsapp-public-webhook-tenant-postgres` voltou a falhar às 22:35:01 UTC, em uma das duas execuções do mesmo commit. A contagem ganhou um evento por empresa, criado por tarefa agendada a cada 5 minutos. O teste agora para essas tarefas, como outros do repositório já fazem.

**Risco menor:** na subida de cada deploy, a API passa do limite de 500 linhas de log por segundo e perde algumas dezenas de linhas.

## Páginas evoluídas

| Página | Antes | Agora |
|---|---|---|
| Financeiro | Busca e situação olhavam só as 500 cobranças carregadas | Busca, situação e cliente filtram a carteira inteira no servidor. A janela da cobrança não fecha durante a atualização |
| Compras | Detalhe dentro do cartão; produto escolhido sumia ao mudar a busca; só os primeiros fornecedores; recebimento já vinha preenchido com tudo | Janela da compra, totais por situação, total do formulário, fornecedores com busca e páginas, vínculo de produto com prazo e código. Recebimento começa em branco, com "Chegou tudo". A reposição abre a compra montada |
| Expedição | Envio sem confirmação; sair perdia a conferência | Busca por cliente, produto, SKU ou código de barras; confirmação com total e restante; aviso ao sair |
| Catálogo de serviços | Lista de textos; "Ativos" e "Arquivados" só da página aberta | Vitrine com foto, contagens do catálogo inteiro, duração legível, prévia da foto, edição pela janela |
| Notas fiscais | O.S. por identificador técnico | O.S. e cliente por busca, preenchimento só do que está em branco, lista do que falta e cópia dos dados. Continua dizendo que não emite |
| Saúde financeira | Só o mês escolhido, sem leitura | Mês anterior e próximo, valores do mês anterior e sinais tirados dos números da tela |
| Conciliação | Dez seções empilhadas | Resumo, Conferência, Movimentações e Fechamento. Divergência aparece em qualquer área; as âncoras antigas abrem a área certa |
| Agenda e Calendário | Duas telas sem ligação clara | Alternador Lista / Calendário nas duas, levando o dia e o período |
| Clientes | "Próximo agendamento" mostrava o mais antigo; saldo somava o valor cheio | Próximo compromisso futuro e válido. Saldo oficial quando a carteira carregada o informa |
| Busca universal | Clientes e O.S. | Também cobranças, serviços, produtos, páginas e criação, por tipo. Diz o que não conseguiu consultar |
| Criar universal | Oito ações em uma lista | Onze, em três grupos: entram Serviço, Pessoa e Despesa |

Componentes compartilhados novos: `SearchPicker`, `MonthNavigator`, `AgendaViewSwitch`, `ServiceShowcaseCard` e o cabeçalho de estação do `Workspace`. `OrderPicker` passou a servir a qualquer formulário.

Dashboard V5, Clientes, Agenda e Financeiro V9 não foram reconstruídos. O tema legado mantém a composição anterior, mas recebe as correções de dados e de formulário.

## Auditoria das rotas

**Concluída**: função, estados e mobile tratados nos lotes 1 a 3 ou aprovados antes. **Parcial**: funciona, com lacuna conhecida. **Pendente**: ainda sem a evolução do Plano Mestre. Nenhum estado substitui o QA autenticado do §16.7.

| Rota | Estado | Lacuna ou próximo passo |
|---|---|---|
| `/executive-dashboard` | Concluída | Valor vencido: original ou saldo (decisão) |
| `/customers` | Parcial | Saldo e último serviço dependem dos registros carregados; falta resumo por cliente na API |
| `/appointments`, `/calendar` | Parcial | D4: uma entrada só no Menu |
| `/quotes` | Concluída | — |
| `/service-orders` | Concluída | — |
| O.S. do colaborador | Parcial | Iniciar e concluir (decisão) |
| `/service-catalog` | Concluída | — |
| `/inventory` | Parcial | Movimentos por produto, com origem (API) |
| `/purchases` | Parcial | Editar e desativar fornecedor não existe na API |
| `/picking` | Parcial | Fila com 50 pedidos; entrega ao cliente não existe na API |
| `/sales-orders` | Parcial | Busca por cliente e período (API) |
| `/pos` | Concluída | — |
| `/finances` | Concluída | — |
| `/financial-ledger` | Concluída | — |
| `/financial-health` | Parcial | Tendência de vários meses precisa de série na API |
| `/fiscal` | Parcial | Editar ou excluir preparação não existe na API; emissão depende de provedor |
| `/commercial-insights` | Pendente | Lote 4 |
| `/people` | Parcial | Convite ligado a cadastro existente (decisão) |
| `/governance`, `/audit`, `/cockpit/operations` | Pendente | Lote 4 |
| `/timeline` | Parcial | Agrupamento por assunto |
| `/whatsapp` | Pendente | Preservada; revisar com a capacidade real |
| `/luma` | Fora do escopo | Segue o §15 |
| `/activity` | Parcial | D5: aprovação visual |
| `/settings`, `/billing`, `/onboarding` | Pendente | Lote 4 |
| `/profile`, 404 | Concluída | — |
| Login, cadastro, recuperação, convite, confirmação | Pendente | Lote 4 |
| Aprovação de orçamento e aceite de serviço (públicas) | Pendente | Conferir em celular real |
| Laboratório da Luma, catálogo comercial e diagnóstico (administração) | Fora do escopo | — |

Leitura do Plano Mestre: §1, Fase 03, §13, §16 e as fases de produto, com consulta parcial ao §10.2 e ao §14. Os registros de execução de §10.5, §11, §12 e §15 foram consultados só onde tocam estas páginas. O documento **não** foi lido integralmente.

## Testes

- **Novos:** stream compartilhado, filtros da carteira na API, total da compra, busca na fila, sinais de saúde, preparo fiscal, áreas da conciliação, destinos e grupos da busca, grupos do Criar, próximo agendamento e saldo.
- **Local:** suíte do Web com executor reduzido, sem falha nova em relação à `main`. Há falhas e arquivos não executados por pacotes ausentes no ambiente, iguais na `main`.
- **GitHub Actions:** bateria completa (testes, build, lint, typecheck, integração) na PR #1419. O resultado que vale é o do último commit dela.
- **Visual:** 390 px e 1280 px, claro e escuro, sem rolagem horizontal.

**Não validado:** uso autenticado na homologação, API real com dados representativos, aparelho físico, leitor de tela, tema legado em imagem e o Calendário em imagem.

## Riscos

| Risco | Contenção |
|---|---|
| Web nova com API antiga: filtro por cliente no Financeiro pode dar 400 | API antes da Web ou junto. Em retorno, Web primeiro |
| A busca universal faz até cinco leituras por termo | Espera a digitação; áreas extras só com dois caracteres; recusa ou falha de uma não derruba as outras |
| Conexão de notificações fica aberta por 3 s após sair de uma página | Fecha na hora ao sair da conta; nunca passa de um usuário ou empresa para outro |
| Vitrine carrega fotos | Até 64 KB cada, só perto da tela |
| Recebimento em branco muda o hábito de quem confirmava tudo | "Chegou tudo" preenche em um toque |

## Decisões pendentes

1. **D4:** deixar só "Agenda" no Menu. O alternador já está nas telas; o Menu não mudou.
2. **D5 e D6:** visual da Atividade e posição do Criar.
3. **Colaborador:** poder iniciar e concluir a própria O.S.
4. **Convite:** ligar o novo acesso a uma pessoa já cadastrada.
5. **Caixa em risco:** descontar pagamentos parciais.

## Ponto de retomada

1. Revisar a #1419 e fazer o QA do [plano de validação e promoção](PLANO_VALIDACAO_E_PROMOCAO.md).
2. Responder às decisões acima.
3. Lote 4: Indicadores, Governança, Auditoria, Cockpit, Configurações, Planos, Onboarding e telas de entrada.

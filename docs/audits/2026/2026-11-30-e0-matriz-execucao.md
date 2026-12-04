---
status: current
owner: nexogestao
last_reviewed: 2026-12-02
scope: "E0 do Plano Mestre v2.1 §10 — baseline executada, matriz ECOM-01–22 e primeiro lote E1/E3"
---

# E0 — Baseline executada, matriz de execução e primeiro lote (30/11/2026)

Base: `main` em `110d4e6` (PR #1245). Branch de trabalho: `claude/nexogestao-plano-mestre-v2-j88nvq`.
Ambiente: contêiner isolado, PostgreSQL 16 local (porta 55439), Redis local, Stripe/e-mail/WhatsApp
**desativados** (variáveis vazias). Somente empresas e pessoas fictícias. Nada foi implantado.

## 1. Baseline (antes de qualquer alteração)

| Verificação | Comando | Resultado |
|---|---|---|
| Typecheck de todo o monorepo | `pnpm -r typecheck` | OK |
| API — unitários/contrato | `jest --testPathIgnorePatterns test/integration/` | 213 suítes, 1893 testes OK (71 PostgreSQL pulados sem variável) |
| API — suítes PostgreSQL isoladas (11) | `*_TEST_DATABASE_URL=… jest postgres.spec` | 11 suítes, 71 testes OK |
| Web — Vitest | `pnpm --filter ./apps/web test` | 152 arquivos, 1467 testes OK |
| Migrations | `prisma migrate deploy` em banco vazio | 99 migrations aplicadas, sem drift |
| Dependências de produção | `pnpm audit --prod` | Nenhuma vulnerabilidade conhecida |

## 2. Auditoria de segurança dirigida (E0)

| Item | Evidência | Classificação |
|---|---|---|
| Isolamento por organização no Commerce | `orgId` vem do token (`@Org()`); todas as consultas filtram `orgId`; FKs compostas `(id, orgId)` | Comprovado localmente |
| Payload com `orgId` forjado | API real respondeu "Payload com organização inválida…"; DTOs com `forbidNonWhitelisted` | Comprovado localmente |
| Acesso sem token / papéis | 401 sem token; MANAGER/STAFF/VIEWER recebem 403 no Commerce (API) e FORBIDDEN no BFF antes de chamar a API | Comprovado (testes) |
| Busca por `id` sem `orgId` (IDOR) | Varredura em `apps/api/src`: ocorrências em referrals, expenses, launches, webhooks, catálogo e orçamentos são precedidas de `findFirst({ id, orgId })`/lock na mesma operação; `sendPaymentReminderWhatsApp` sem `orgId` só é chamado por jobs internos com cobrança já carregada | Sem achado explorável |
| Estoque não negativo e reserva ≤ saldo | `CHECK ("reservedQuantity" >= 0 AND "reservedQuantity" <= "onHand")` existente | Comprovado |
| Suíte real de isolamento | `test:tenant:isolation` (canonical-operational-workflow) com PG/Redis locais | 1/1 OK |

Achado corrigido neste lote (preventivo): com a generalização de reservas, os endpoints de O.S.
(`/commerce/reservations/:id/release|consume`) passariam a alcançar reservas de pedidos de venda.
Agora filtram `serviceOrderId IS NOT NULL` e respondem 404 — coberto por teste PostgreSQL.

## 3. Matriz ECOM-01–22 (atualizada em 02/12/2026, após os lotes até a §35: histórico das despesas recorrentes, moedas no resultado mensal, inventário de permissões e proposta ADR 0007)

Estados: **Existente** (código e testes no repositório), **Parcial**, **Novo neste lote**, **Pendente** (não iniciado), **Bloqueado** (depende de decisão/fornecedor).

| ID | Estado | Evidência / próxima ação | Depende de |
|---|---|---|---|
| ECOM-01 Catálogo | Parcial — **hierarquia de categorias em 01/12** | SIMPLE/PARENT/VARIANT/KIT/RAW_MATERIAL, SKU único por empresa; edição com versão e auditoria (§14); categorias e embalagem (§20); marca e formulário completo (§21); **categorias hierárquicas** com até 5 níveis, sem ciclos (inclusive sob concorrência), caminho completo e filtro com subcategorias (§23). Faltam imagens, colunas configuráveis e modo básico/avançado | — |
| ECOM-02 Conteúdo/variações | Parcial — **herança da ficha técnica em 01/12** | Atributos de variação, geração de combinações, CSV com prévia (§12); conteúdo comercial em texto simples e ficha técnica ordenada (§23); **ficha efetiva da variação herdando do pai, com sobrescrita por nome canônico e restauração, sem cópia de dados** (§24). Faltam imagens, publicação em canais e conteúdo por canal | ECOM-09 |
| ECOM-03 Kits/insumos | Parcial — **composição versionada em 01/12** | Kits com disponibilidade virtual, baixa idempotente e reserva atômica dos componentes; custo pela composição (§22); **composição alterável com revisões imutáveis, cada venda presa à revisão que reservou (cancelamento, envio, devolução, separação e edição de pedido pela revisão vendida) e custo histórico pela revisão vigente na data** (§24). Faltam kit montado e kits aninhados (só SIMPLE como componente) | — |
| ECOM-04 Estoque | Parcial — **contagem e avariados novos em 01/12** | Vendável (`onHand`) × avariado (`damagedQuantity`) na mesma autoridade, contagem com concorrência otimista, marcar/recuperar/baixar avariados, ajustes auditáveis que nunca descobrem reservas (§9). Faltam depósitos, transferências, trânsito/quarentena e contagem cega em lote | ADR de depósitos |
| ECOM-05 Compras/fornecedores | **Parcial — novo em 30/11** | Fornecedores, vínculo SKU × fornecedor, ordem de compra, recebimento parcial idempotente com NF-e única (§6). Faltam aprovações, conferência por XML importado e contas a pagar | ADR de contas a pagar |
| ECOM-06 Custos/preços | Parcial — **histórico de preço novo em 01/12** | Custo da venda preserva a margem; custo médio ponderado; histórico de custo (§15) e **histórico de preço** com vigência, guardas no banco e consulta por data (§22). Faltam promoções/agendamento, preço por canal, impostos recuperáveis e atualização em massa | ECOM-09 (canais), contador (impostos) |
| ECOM-07 Pedidos de venda | Parcial — **edição de pedido aberto em 01/12** | Ver §4; expedição parcial (§13); **edição segura** com prévia, versão, idempotência, reservas ajustadas atomicamente e snapshots preservados (§23). Faltam canais externos e edição após envio | ECOM-09 |
| ECOM-08/09 Anúncios/conectores | Bloqueado | Exige escolha de marketplace piloto, aprovação de API e custos (Plano §10.3 E2) | Decisão do proprietário |
| ECOM-10 Fiscal | Parcial / Bloqueado | FiscalDraft (preparação, `emissionAvailable: false`). Emissão real proibida sem provedor homologado | Contador/provedor |
| ECOM-11 Logística | Parcial — **estimativa de pacote em 01/12** | Fila de separação, conferência por código de barras/SKU, envios parciais com transportadora e rastreio sobre as reservas existentes (§13); estimativa de peso/volume/maior lado por pedido a partir do cadastro (§20). Faltam cotação/integração com transportadoras, etiquetas, prazo de despacho e prova de entrega | ECOM-09 / fornecedor de frete |
| ECOM-12 Pós-venda | Parcial | Devolução parcial/total de pedido expedido, vendável x avariado, kit devolve componentes, crédito sugerido (§7); **avariado devolvido agora entra no saldo de avariados (§9)**. Faltam troca, reembolso integrado e documento fiscal de devolução | ECOM-10 |
| ECOM-13 Financeiro/conciliação | Parcial — **auditoria E2E em 02/12** | `Charge.salesOrderId` (§5); recebidos do PDV por origem (§27); **razão único de recebimentos (cobranças, estornos e PDV) gravado na mesma transação dos documentos, backfill verificado, conciliação paralela que libera a troca dos KPIs e liquidação manual de Pix/cartão com taxas** (§28). **Auditoria ponta a ponta (§29): conciliação também por forma de pagamento e moeda, receita mensal no fuso da empresa, PDV no painel executivo e no total gasto pelo cliente, migração com histórico e rollback ensaiados.** **Estabilização (§30): painel executivo, total gasto, Financeiro e resultado mensal leem a autoridade escolhida (documentos ou razão) com conciliação paralela; semana no fuso da empresa; moedas nunca somadas; monitor do razão com alertas auditados; checklist de homologação e produção.** **Relatórios (§31): CSV do razão e das liquidações para o contador (auditado, à prova de fórmulas, conferido com o líquido do razão), alertas configuráveis de liquidação atrasada e reembolso pendente.** **Automação (§32): relatórios financeiros agendados (diário/semanal/mensal no fuso da empresa) e alertas imediatos do monitor do razão pela Outbox, com destinatários e preferências por canal, entregues por notificação interna (e-mail desligado); diagnósticos operacionais leem a autoridade de recebimentos (divergência de conciliação, liquidações atrasadas, reembolsos pendentes); proposta ADR 0006 sobre taxas no resultado mensal (AUD-22, aguarda decisão).** **§33: taxas do razão pela data da liquidação com anulação como lançamento inverso (meses passados estáveis; CSV do contador reproduz o mês); sinais financeiros só para ADMIN/MANAGER; consequências da opção B medidas na ADR 0006.** **§34: ADR 0006 aceita (opção B) — resultado mensal ganha taxas pela data da liquidação e "resultado depois de taxas" como indicador principal, preservando o anterior; painel e governança sem valores financeiros para quem não lê o Financeiro.** **§35: despesa recorrente encerrada preserva os meses anteriores (`endedAt`); despesas em outra moeda fora do resultado (R2); ferramenta de fotografia/comparação de meses para homologação; chargeback (R4) e fechamento mensal propostos na ADR 0007, sem alteração de regra.** **§36: contestações do Stripe registradas sem efeito contábil; relatório de lançamentos retroativos; auditoria de despesas; saúde financeira ao lado do resultado oficial; estorno integral marcado no alerta; recorrentes antigas medidas (G1–G5 seguem com decisão pendente na ADR 0007).** **§37: contratos e simulações somente leitura das decisões 1–5 da ADR 0007 (chargeback C, fechamento B, bloqueio de fuso, estorno integral, recuperação auditada das recorrentes antigas) com análise de impacto; nenhuma regra ativada.** **§38: proposta definitiva da ADR 0007 (decisões 1–5, 1b, 1c, 2b) com robustez validada; contrato de fechamento corrigido para fechamentos sucessivos.** Faltam parcelas, repasses de canal e conciliação automática com extratos de adquirentes (exige integração externa) | ECOM-09, decisão sobre adquirente |
| ECOM-14 Monitor ao vivo | **Parcial — novo em 01/12** | Monitor do dia sobre pedidos internos (§8): KPIs, hoje × ontem no mesmo horário, série por hora, top 5. Faltam metas, filtros por canal/status, modo TV e alertas; visitantes/conversão dependem de canal | ECOM-09 |
| ECOM-15 Curva ABC | Parcial — **visão hierárquica em 01/12** | Por produto, cliente (§18) e categoria (§20) com categoria gravada na venda (§21); margem só com custo conhecido (§23); **visão em árvore opcional pela hierarquia atual, com próprio × consolidado e conciliação** (§24). Faltam dimensões canal e anúncio | ECOM-09 |
| ECOM-16 Dashboard comercial | Parcial — **prévia nova em 01/12** | `/commercial-insights`: registradas × expedidas × recebidas × devolvidas por suas próprias datas, série diária real, estoque vendável × avariado, ABC (§10). Integração ao `/executive-dashboard` aguarda aprovação visual; faltam canal/UF, metas, funil CRM, drill-down e exportação | Aprovação do proprietário |
| ECOM-17 Analítica/publicidade | Bloqueado | Depende de APIs de canal | ECOM-09 |
| ECOM-18 Rentabilidade/reposição | Parcial — **estoque parado novo em 01/12** | Reposição explicável (§11) e **estoque parado** com classes parado / sem vendas / recém-cadastrado, valor imobilizado com custo conhecido, filtros, CSV e regras exibidas (§22). Faltam margem de contribuição por SKU/canal com taxas, frete e publicidade | ECOM-09 |
| ECOM-19 WMS/lotes | Parcial — **endereço físico novo em 01/12** | Endereço por SKU e rota de separação ordenada (§16), sem depósitos. Faltam lotes, validade, séries, FEFO, múltiplos endereços por SKU e depósitos | ADR de depósitos, segmento |
| ECOM-20 PDV/CRM | Parcial — **auditado em 02/12** | Caixa por operador e venda presencial (§25); cliente opcional, comprovante não fiscal e venda do PDV sem cobrança (§26); **ADR 0005 aceita (opção C) — fase 1: reembolsos compensatórios ligados à devolução, estornos de lançamento de caixa, conciliação manual de Pix/cartão e recebimentos do PDV no Financeiro por origem** (§27). ADR 0005 fase 2 concluída (§28). Auditoria §29: devolução em partes credita exatamente o pago (arredondamento), compras do PDV no total gasto e no painel. §30: recebimentos do PDV lidos pela mesma autoridade financeira (com conciliação paralela) no painel e no total gasto. **§31: relatório de caixa por operador e período (reembolsos, estornos de suprimento/sangria e diferenças de fechamento, por moeda, conferido com o razão) com CSV.** **§32: reembolsos do PDV pendentes de confirmação aparecem nos diagnósticos operacionais e no relatório agendado.** Faltam conciliação automática com adquirente, comissões, CRM, NFC-e, TEF e modo offline | ECOM-10 (NFC-e) |
| ECOM-21 Saúde das integrações | Parcial — **painel da Outbox novo em 01/12** | Painel somente leitura da Outbox da empresa no Cockpit Operacional (§19): situações, interrompidos, atrasados, tentativas, último sucesso, filtros e erros sanitizados. Falta painel por conector externo (não há conectores comerciais ativos) | ECOM-09 |
| ECOM-22 Governança | Transversal | Aplicado em todos os lotes: isolamento, papéis, idempotência, concorrência, atomicidade, migrações aditivas e validadas do zero. **§34: aliases `OPERADOR`/`FINANCEIRO` removidos do `RolesGuard` (papéis só canônicos); autoridade única de leitura financeira (`FINANCE_READER_ROLES` = ADMIN/MANAGER). §35: inventário automático das 287 rotas (papéis canônicos, guardas, rotas financeiras só ADMIN/MANAGER, snapshot); relatórios executivos sem CONTRACTOR. §36: inventário passa a ler todos os controladores (402 rotas); linha do tempo sem valores financeiros fora de ADMIN/MANAGER (G6). §37: workspace, resumo operacional e risco do cliente e OS sem valores fora de ADMIN/MANAGER (G7); risco do cliente sem CONTRACTOR e 404 entre empresas; procedimentos financeiros do BFF com guarda de papel; contrato BFF × inventário (AUD-39); Sentry minimizado (AUD-35). §38: matriz de acesso por classe de dado (P1–P6, proposta com contratos e testes); `POST /exceptions` só ADMIN; demonstração só em empresa sem movimento** | — |

Planos comerciais (E1 "quatro planos"): estrutura **existente** — `PlanName` FREE/STARTER/PRO/BUSINESS e
`default-plan-definitions.ts` (R$ 0/99/199/399). Os preços propostos no Plano §Fase 05 (R$ 129,90/249,90/449,90)
**não foram aplicados**: dependem de aprovação formal do proprietário.

## 4. Lote entregue — ECOM-07 Pedidos de venda + ECOM-15 Curva ABC

**Modelo (migração aditiva `20261130120000_sales_orders`):** `SalesOrder`, `SalesOrderLine`;
`StockReservation.serviceOrderId` passa a opcional com `salesOrderId` e `CHECK` de origem única;
`StockMovement.salesOrderId` opcional. Reservas de O.S. existentes e o gatilho
`release_stock_on_order_close` não mudam. CHECKs de totais (`total = subtotal − desconto + frete`,
desconto ≤ subtotal), linhas (`total = qtd × preço`) e coerência situação/datas.

**Regras:** pedido nasce `OPEN` e reserva o estoque de forma atômica (kit reserva componentes; falta
de qualquer item não reserva nada); totais calculados no servidor; locks em ordem estável de
produto; `entryKey` idempotente com verificação de conteúdo (reenvio igual devolve o mesmo pedido,
conteúdo diferente → 409). Expedição consome cada reserva exatamente uma vez e gera `StockMovement OUT`;
cancelamento libera exatamente uma vez; pedido expedido não é cancelável (devolução = ECOM-12).

**Curva ABC:** pedidos `FULFILLED` no mês civil da empresa, apenas na moeda atual (pedidos em outra
moeda são contados e informados). Receita = valor bruto das linhas, sem frete e sem rateio do
desconto do pedido; margem = (preço − custo registrado na venda) × quantidade. O item que cruza a
fronteira fica na classe anterior; empates por chave; zero/negativo fora do total, sem classe.

**Interface:** `/sales-orders` (ADMIN via `inventory:manage`, igual à API), navegação lateral, mobile e
workspace de Estoque.

### Evidências

| Teste | Resultado |
|---|---|
| `sales-orders.postgres.spec.ts` (9 cenários: papéis, isolamento, idempotência concorrente, valores inválidos, **última unidade com duas vendas concorrentes + reserva de O.S. → 1 alocação**, kit atômico, endpoints de O.S. bloqueados, expedição/cancelamento concorrentes exatamente uma vez, ABC) | 9/9, repetido 5× sem falha |
| `abc-curve.spec.ts` (fronteira, empates, zero/negativo/NaN, limites) | 5/5 |
| Suítes Commerce pré-existentes após a mudança | 48/48 |
| API completa com PostgreSQL | 226 suítes, 1978 testes OK |
| BFF `commerce.test.ts` (papéis, campos forjados, UUID, respostas inválidas, codificação ABC) | 12/12 |
| Web completo | 152 arquivos, 1472 testes OK |
| Fluxo real navegador → BFF → API (390px): criar pedido; tentar 999 unidades | Pedido criado e 2 un. reservadas; excesso recusado com "Estoque disponível insuficiente para DISJUNTOR-32. Nenhuma reserva foi feita." |
| Responsividade 320/390/768/1024/1440/1920 × claro/escuro | Rolagem horizontal 0 px nas 12 combinações; nenhum erro de console ([JSON](evidencias-ecom07/responsividade.json)) |

Capturas (dados fictícios): [desktop claro](evidencias-ecom07/sales-orders-light-1440.jpg),
[desktop escuro](evidencias-ecom07/sales-orders-dark-1440.jpg),
[mobile claro](evidencias-ecom07/sales-orders-light-390.jpg),
[mobile escuro](evidencias-ecom07/sales-orders-dark-390.jpg),
[detalhe](evidencias-ecom07/sales-orders-detail-1440.jpg),
[criação](evidencias-ecom07/sales-orders-create-390.jpg),
[conflito de estoque](evidencias-ecom07/sales-orders-conflict-390.jpg).

Correção feita durante a validação visual: em 390px os nomes de produto na curva ABC eram truncados;
o valor passou para a linha de baixo no mobile. Campos dos itens do pedido ganharam rótulos visíveis.

### Rollback

Reverter os commits do lote. Para o banco: a migração é aditiva; para desfazer, remover os `CHECK`
novos, `DROP TABLE "SalesOrderLine", "SalesOrder"`, remover as colunas `salesOrderId` e restaurar
`NOT NULL` em `StockReservation.serviceOrderId` **somente se não houver reservas de pedidos** (liberar
antes). Não executar em produção sem backup e autorização.

### Limitações conhecidas (não declaradas como entregues)

- Não há expedição parcial, devolução nem canal externo; parcelamento e taxas de canal ainda não existem.
- ABC apenas por produto e sem exportação; sem cache/read model (consulta direta, adequada ao volume atual).
- Aprovação visual do proprietário pendente (Plano §Fase 03).

## 5. Lote ECOM-13 — Cobrança a partir do pedido de venda

Reutiliza a autoridade financeira existente (`FinanceService.createCharge`): idempotência, timeline
`CHARGE_CREATED` e outbox na mesma transação. Nenhum pagamento é processado; Stripe permanece desativado.

**Migração aditiva `20261130130000_sales_order_charge`:** `Charge.salesOrderId` opcional com FK composta
`(salesOrderId, orgId)`, `CHECK` de origem única (O.S. **ou** pedido) e índice único parcial
`Charge_one_active_per_sales_order` (no máximo uma cobrança não cancelada por pedido).

**Regras:** cliente obrigatório; valor e moeda = total e moeda do pedido (não vêm do cliente HTTP);
pedido cancelado não é cobrado; o pedido é bloqueado (`FOR UPDATE`) na admissão para serializar
pedidos concorrentes; a chave de idempotência é prefixada por organização e pedido porque
`Charge.idempotencyKey` é única globalmente; pedido com cobrança ativa só pode ser cancelado depois de
cancelar a cobrança no Financeiro; após cancelar a cobrança, uma nova pode ser gerada.

`createCharge` ganhou os parâmetros opcionais `salesOrderId` e `currency`; chamadas existentes não mudam.

| Evidência | Resultado |
|---|---|
| PostgreSQL: papéis, isolamento, cliente obrigatório, pedido cancelado, mesma chave ×2 + duas chaves diferentes em paralelo → 1 cobrança, valor 2.700 com frete, 1 evento outbox, bloqueio de cancelamento, nova cobrança após cancelar, índice parcial recusa inserção direta | 10/10 na suíte, repetido 3× |
| API completa / integração real (36 suítes) | 1979 testes OK / 247 testes OK |
| Fluxo navegador (390px, tema escuro): gerar cobrança com vencimento | Cobrança pendente exibida, link para Financeiro, 0 px de rolagem horizontal, sem erros de console ([captura](evidencias-ecom07/sales-orders-charged-390.jpg), [modal](evidencias-ecom07/sales-orders-charge-modal-390.jpg)) |
| Banco após o fluxo | `Charge` 6480 BRL PENDING com `salesOrderId`; 1 `TimelineEvent` e 1 `OperationalOutboxEvent` `CHARGE_CREATED` |

Nota de ambiente: a suíte `manual-runs-scope-postgres` falha se `NODE_ENV=development` ou
`EXECUTION_MODE_DEFAULT=manual` estiverem exportados (reproduzido também na `main`); com o ambiente de
teste padrão passa 7/7. Não é regressão; recomenda-se documentar essa dependência no guia de testes.

## 6. Lote ECOM-05 — Fornecedores, compras e recebimento parcial (30/11/2026)

Branch `claude/plano-mestre-ecom05-ecom12`, a partir da `main` `2a7f6fa` (PR #1246).

**Migração aditiva `20261201090000_purchases`:** `Supplier` (CPF/CNPJ único por empresa quando informado),
`SupplierProduct` (vários fornecedores por SKU, código do fornecedor, prazo, último custo), `PurchaseOrder`,
`PurchaseOrderLine`, `PurchaseReceipt`, `PurchaseReceiptLine`; `StockMovement.purchaseReceiptId`.
CHECKs: `quantityReceived <= quantityOrdered`, totais coerentes, chave NF-e com 44 dígitos, situação × datas e
origem única da movimentação.

**Regras:** a ordem de compra não altera estoque; somente o recebimento gera `StockMovement IN`. Recebimento:
ordem bloqueada (`FOR UPDATE`), incremento condicional por linha (concorrência nunca excede o pedido), produtos
bloqueados em ordem estável, `entryKey` idempotente com verificação de conteúdo, NF-e única por empresa (o mesmo
XML não duplica entrada nem custo), falha em uma linha não grava nada. O custo do produto passa a ser a **média
ponderada** (cálculo em BigInt, arredondamento meio para cima); vendas anteriores mantêm o custo registrado.
Cancelamento apenas de ordem sem recebimento.

**Decisão registrada:** o recebimento registra o valor recebido, mas **não** cria `Expense` nem cobrança: não existe
modelo de contas a pagar e lançar compra de mercadoria como despesa misturaria ativo (estoque) com resultado.
Contas a pagar exigem ADR e aprovação (pendência ECOM-05/13).

## 7. Lote ECOM-12 — Devoluções de pedidos expedidos (30/11/2026)

**Migração aditiva `20261201100000_sales_returns`:** `SalesReturn`, `SalesReturnLine` (condição `SELLABLE`/`DAMAGED`),
`SalesOrderLine.returnedQuantity` com `CHECK <= quantity`, `StockMovement.salesReturnId` com origem única.

**Regras:** somente pedidos expedidos; pedido bloqueado; incremento condicional por linha (concorrência nunca devolve
além do vendido); `entryKey` idempotente com verificação de conteúdo. Apenas unidades **vendáveis** voltam ao
estoque (kit devolve os componentes da composição, que é imutável); avariadas ficam registradas sem entrada até
existir estoque de avariados (ECOM-04). **Crédito sugerido** = preço × quantidade com rateio proporcional do
desconto, arredondado para baixo (nunca restitui mais do que o cobrado; frete não é rateado). Não há movimentação
financeira automática: o reembolso segue o fluxo existente do Financeiro. A curva ABC passa a abater devoluções no
mês da venda (cenário QA 9 da §10.4).

### Evidências dos lotes ECOM-01/12

| Teste | Resultado |
|---|---|
| `purchases.postgres.spec.ts` (papéis, documento único, isolamento, replay, NF-e repetida, **3 recebimentos concorrentes pelo mesmo saldo → 1**, atomicidade multi-item, média ponderada, último custo, guarda do banco) | 5/5, repetido 5× |
| `sales-returns.postgres.spec.ts` (situação, papéis, isolamento, condição inválida, replay concorrente, vendável × avariado, kit, **corrida pela última unidade devolvível → 1**, excesso atômico, guarda do banco, ABC líquida) | 4/4, repetido 5× |
| Commerce completo | 8 suítes, 58 testes |
| API completa com PostgreSQL | 228 suítes, 1988 testes |
| Web | 152 arquivos, 1478 testes (BFF commerce 18) |
| Typecheck monorepo, build, `prisma:check`, drift (3 bancos) | OK, drift 0 |
| Integração real (PG + Redis), banco limpo, servidores locais parados | 36 suítes, 247 testes, 0 falhas |
| Navegador → BFF → API, empresa fictícia: recebimento com NF-e inválida (mensagem local), NF-e já usada (409, nada gravado), recebimento parcial válido; devolução 2 vendáveis + 1 avariado | Saldos e custos conferidos: TOMADA 40 → 50 com custo médio R$ 15,20; CABO +2 (avariado não volta); crédito R$ 56,70 |
| Responsividade `/purchases` 320–1920 × claro/escuro | 0 px de rolagem horizontal nas 12 combinações ([JSON](evidencias-ecom05-12/responsividade.json)) |

Capturas (dados fictícios): [compras desktop claro](evidencias-ecom05-12/purchases-light-1440.jpg),
[desktop escuro](evidencias-ecom05-12/purchases-dark-1440.jpg), [mobile claro](evidencias-ecom05-12/purchases-light-390.jpg),
[mobile escuro](evidencias-ecom05-12/purchases-dark-390.jpg), [NF-e duplicada](evidencias-ecom05-12/purchases-receipt-duplicate-nfe-390.jpg),
[modal de devolução](evidencias-ecom05-12/sales-return-modal-390.jpg), [devolução registrada](evidencias-ecom05-12/sales-return-done-390.jpg).

Notas de ambiente para quem repetir os testes: (1) não exportar `NODE_ENV=development` nem
`EXECUTION_MODE_DEFAULT=manual` ao rodar a integração; (2) não manter uma API local ligada no mesmo Redis durante a
integração — ela consome jobs da fila e a suíte `whatsapp-public-webhook-tenant` falha por concorrência (reproduzido
e confirmado: 3/3 com os servidores parados).

**Rollback:** reverter os commits; as migrações são aditivas. Para desfazer no banco, remover CHECKs e colunas
novas e as tabelas `SalesReturn*`, `PurchaseReceipt*`, `PurchaseOrder*`, `SupplierProduct`, `Supplier` — somente
após avaliar movimentações de estoque já originadas por recebimentos/devoluções (não apagar histórico em produção).

**Pendências não declaradas como entregues:** contas a pagar, aprovação de compras, importação de XML, troca,
estoque de avariados, reembolso integrado, documento fiscal de devolução, aprovação visual do proprietário e homologação.

## 8. Lote ECOM-14 — Monitor de vendas do dia (01/12/2026)

`GET /commerce/sales-monitor` (ADMIN) e seção "Vendas de hoje" em `/sales-orders`, sem migração.

**Definição explícita das métricas:** origem = pedidos de venda internos **não cancelados**, pela data de
registro, no dia civil da empresa (`zonedDayBounds`, com horário de verão) até o instante da consulta, somente na
moeda atual (pedidos em outra moeda são contados à parte). Faturamento = total do pedido (itens − desconto + frete).
Ticket médio = faturamento ÷ pedidos, `null` sem pedidos. Comparação = ontem **até o mesmo horário**; variação
calculada na API e `null` sem base. Devoluções do dia aparecem separadas, sem abatimento (o abatimento líquido
fica na curva ABC). Visitantes, cliques e conversão são declarados indisponíveis nesta origem.

**Visual:** barras hoje × ontem por hora com eixo único, legenda, tooltip no hover e no foco do teclado, rótulo
acessível por hora e tabela. Cores validadas pelo validador de paleta: claro `#d0621a`/`#3f6fc4` sobre `#f8fbff`,
escuro `#e8772e`/`#6f9be8` sobre `#1c2432` — todos os checks aprovados (CVD ΔE ≥ 24, contraste ≥ 3:1).

| Evidência | Resultado |
|---|---|
| `sales-monitor.postgres.spec.ts` (hora local em dia de mudança de horário, resumo vazio sem ticket inventado, variação sem base, agregação até agora, cancelado/outra moeda/pedido futuro excluídos, ontem até o mesmo horário, top 5, devoluções, isolamento, dia vazio) | 5/5 |
| BFF (papel, série de 24 horas obrigatória) | 19 testes no arquivo commerce |
| API completa / Web completo / typecheck / build | 229 suítes, 1993 testes / 152 arquivos, 1479 testes / OK / OK |
| Integração real (PG + Redis), banco limpo | 36 suítes, 247 testes, 0 falhas |
| Navegador, 320–1920 × claro/escuro | 0 px de rolagem horizontal nas 12 combinações; tooltip visível por teclado; sem erros de console ([JSON](evidencias-ecom05-12/responsividade-monitor.json)) |

Capturas: [desktop claro](evidencias-ecom05-12/monitor-light-1440.jpg), [desktop escuro](evidencias-ecom05-12/monitor-dark-1440.jpg),
[mobile claro](evidencias-ecom05-12/monitor-light-390.jpg), [mobile escuro](evidencias-ecom05-12/monitor-dark-390.jpg).

## 9. Lote ECOM-04 — Contagem, avariados e ajustes (01/12/2026)

**Migração aditiva `20261201120000_stock_adjustments`:** `InventoryProduct.damagedQuantity` (CHECK ≥ 0),
`StockMovement.bucket` (`SELLABLE`/`DAMAGED`) e `stockAdjustmentId` (CHECK de origem única), `StockAdjustment`
(com `requestHash` SHA-256 do conteúdo) e `StockAdjustmentLine` (saldo anterior e novo, CHECK de diferença).

**Uma só autoridade de estoque:** `onHand` continua sendo o saldo **vendável** e todas as regras existentes
(`disponível = onHand − reservedQuantity`, CHECK `reserved ≤ onHand`) permanecem. Avariados ficam em
`damagedQuantity`, fora de `onHand`: nunca entram em reserva, venda ou kit. Toda alteração gera `StockMovement`
com o saldo afetado.

**Regras:** contagem informa o saldo visto (concorrência otimista) e é recusada se o estoque mudou; nenhuma contagem
ou marcação deixa reservas sem cobertura; marcar avaria usa somente unidades livres; recuperar e baixar limitam-se ao
saldo avariado; ajuste é tudo-ou-nada; `entryKey` + `requestHash` tornam o reenvio idempotente, inclusive quando a
segunda tentativa esperou o lock da primeira (corrigido durante o teste de concorrência). ECOM-12 passa a lançar o
item devolvido avariado no saldo de avariados.

| Evidência | Resultado |
|---|---|
| `stock-adjustments.postgres.spec.ts`: papéis, 401, isolamento, kit/produto de outra empresa recusados, contagem abaixo do reservado (409), saldo desatualizado (409), **replay concorrente → 1 ajuste e 1 movimento**, mesma chave com outro conteúdo (409), **duas contagens concorrentes → 1**, contagem sem diferença sem linhas, **atomicidade multi-item**, avaria limitada às livres, **avariado não reservável**, **baixas concorrentes → 1**, recuperação, contagem de avariados, CHECKs do banco | 3 cenários, 5/5 execuções |
| `sales-returns.postgres.spec.ts` atualizado: avariado devolvido entra em `damagedQuantity` com movimento `DAMAGED` | 4/4 |
| Navegador (390px): contagem abaixo do reservado bloqueada com mensagem; contagem válida; marcação de 3 avariados | CABO 32 → 29 vendável e 1 → 4 avariado; par de movimentos −3 vendável / +3 avariado no histórico |
| `/inventory` 320–1920 × claro/escuro | 0 px de rolagem horizontal ([JSON](evidencias-ecom04-16/responsividade-inventory.json)) |

## 10. Lote ECOM-16 — Indicadores comerciais (prévia para aprovação, 01/12/2026)

`GET /commerce/insights?month=AAAA-MM` e página `/commercial-insights`, sem migração. **Não altera o
`/executive-dashboard`**, cuja evolução depende de protótipo e aprovação do proprietário (Plano §Fase 03).

**Cada indicador tem sua própria data e nunca é somado aos outros:** registradas (não canceladas, `createdAt`),
canceladas (`canceledAt`), expedidas (`fulfilledAt`), recebidas (`Payment.paidAt` somente de cobranças originadas de
pedidos de venda — cobranças de serviço e assinatura ficam fora — com estornos à parte), devolvidas (`SalesReturn.createdAt`,
vendável × avariado, crédito sugerido) e compras recebidas. Estoque é fotografia atual ao custo, vendável e avariado
separados (matéria-prima em milésimos). ABC reutilizada, líquida de devoluções. Dias futuros do mês vêm `null`;
mês sem dados mostra estado vazio explícito, sem barras de zero. Paleta das séries é a mesma validada no ECOM-14.

| Evidência | Resultado |
|---|---|
| `commercial-insights.postgres.spec.ts`: virada de mês no fuso local, pedido registrado em outubro e expedido em novembro, pagamento de cobrança de serviço excluído, estorno, devolução, outra moeda, compras, dias futuros `null`, valor de matéria-prima, ABC líquida, isolamento, mês inválido | 6/6, repetido 3× |
| Conferência manual no navegador com empresa fictícia | Registradas R$ 567,40 (3 pedidos), canceladas R$ 37,80, expedidas R$ 497,60 (22 un.), recebidas R$ 428,60, devolvidas R$ 56,70 (2 vendáveis, 1 avariada), avariado ao custo R$ 36,00 |
| `/commercial-insights` 320–1920 × claro/escuro | 0 px de rolagem horizontal; tooltip por hover e teclado; sem erros de console ([JSON](evidencias-ecom04-16/responsividade-insights.json)) |

### Validação completa após os lotes ECOM-04/16

| Verificação | Resultado |
|---|---|
| `pnpm -r typecheck`, `pnpm build`, `prisma:check` | OK |
| Migrações: 103 aplicadas do zero em banco limpo, `migrate status` atualizado, drift 0 (3 bancos) e migrações × schema 0 | OK |
| API (unitários + 15 suítes PostgreSQL) | 231 suítes, 2002 testes |
| Web | 152 arquivos, 1481 testes |
| Integração real (PG + Redis), APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |

Números finais após ECOM-18 estão na §11.

Capturas (dados fictícios): indicadores [desktop claro](evidencias-ecom04-16/insights-light-1440.jpg),
[desktop escuro](evidencias-ecom04-16/insights-dark-1440.jpg), [mobile claro](evidencias-ecom04-16/insights-light-390.jpg),
[mobile escuro](evidencias-ecom04-16/insights-dark-390.jpg), [mês sem dados](evidencias-ecom04-16/insights-empty-month-1920.jpg);
estoque [desktop claro](evidencias-ecom04-16/inventory-light-1440.jpg), [desktop escuro](evidencias-ecom04-16/inventory-dark-1440.jpg),
[mobile claro](evidencias-ecom04-16/inventory-light-390.jpg), [mobile escuro](evidencias-ecom04-16/inventory-dark-390.jpg),
[contagem abaixo do reservado](evidencias-ecom04-16/inventory-count-reserved-390.jpg).

**Para a aprovação visual do proprietário:** conferir `/commercial-insights` (hierarquia dos quatro cartões, textos de
definição, gráfico diário e cartões de estoque/ABC) e decidir se e como os componentes entram no `/executive-dashboard`.

**Rollback:** reverter os commits; a migração ECOM-04 é aditiva. Antes de remover `damagedQuantity` em um banco com
uso, reconciliar avariados existentes (não descartar histórico de movimentações).

## 11. Lote ECOM-18 — Sugestão de reposição explicável (01/12/2026)

`GET /commerce/restock?windowDays=&reviewDays=` e seção "Sugestão de reposição" em `/purchases`, somente leitura e
sem migração. **Nenhuma compra é criada automaticamente** (o contrato fixa `automaticPurchases: false`).

**Definições:** demanda = saídas vendáveis por pedidos de venda, O.S. e retiradas de kit dentro da janela, menos
devoluções vendáveis; ajustes manuais, contagens, avariados e consumo fora da janela não contam. Disponível =
vendável − reservado. Prazo = menor prazo entre fornecedores **ativos** do SKU (ausente é declarado e considerado
0 dia). Compras abertas (aguardando ou parcialmente recebidas) são descontadas; canceladas não.
`sugerido = max(0, ⌈média diária × (prazo + revisão)⌉ + mínimo − disponível − em compra aberta)`. Cada item devolve
as entradas e o cálculo em texto (separador decimal pt-BR) e uma situação: ruptura, cobertura menor que o prazo,
abaixo do mínimo, suficiente ou sem consumo.

| Evidência | Resultado |
|---|---|
| `restock.postgres.spec.ts`: fórmula, classificação, prazo ausente, separador decimal, origens excluídas da demanda (manual, ajuste, avariado, fora da janela), fornecedor inativo ignorado, compra cancelada ignorada, janela curta, isolamento, parâmetros inválidos | 5/5 |
| Conferência com dados fictícios | Sem necessidade real, a seção informa "Nenhum produto precisa de reposição" (nada inventado). Após uma venda fictícia expedida: DISJUNTOR 37 un./30 dias, disponível 3, prazo 10 → sugerido 23 (conferido à mão) |
| `/purchases` 320–1920 × claro/escuro | 0 px de rolagem horizontal; sem erros de console ([JSON](evidencias-ecom04-16/responsividade-restock.json)) |

Capturas: [desktop claro](evidencias-ecom04-16/restock-light-1440.jpg), [desktop escuro](evidencias-ecom04-16/restock-dark-1440.jpg),
[mobile claro](evidencias-ecom04-16/restock-light-390.jpg), [mobile escuro](evidencias-ecom04-16/restock-dark-390.jpg).

### Validação final da branch (após o último commit de código)

| Verificação | Resultado |
|---|---|
| `pnpm -r typecheck`, `pnpm build`, `prisma:check` | OK |
| 103 migrações do zero, `migrate status` atualizado, drift 0, migrações × schema 0 | OK |
| API (unitários + 16 suítes PostgreSQL) | 232 suítes, 2007 testes |
| Web | 152 arquivos, 1482 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |

## 12. Lote ECOM-02 — Variações por atributos e importação/exportação CSV (01/12/2026)

Branch `claude/plano-mestre-ecom02-ecom11`, a partir da `main` `a11ad4f` (PR #1247).

**Migração aditiva `20261202090000_product_variants_import`:** `InventoryProduct.attributes` (objeto JSON, permitido
somente em variações por CHECK) e `ProductImport` (entryKey + hash do arquivo, contagens com CHECK).

**Importação (somente produtos novos, nunca saldos):** prévia obrigatória sem gravação, com as mesmas regras do cadastro
manual e erro por linha (SKU inválido ou repetido, pai inexistente, kit/matéria-prima fora do escopo, dinheiro e mínimo
inválidos, SKU existente com outros dados). Colunas desconhecidas — inclusive tentativas de importar saldo — são
recusadas; limites de 500 linhas e 256 KB. A aplicação exige o hash da prévia (o arquivo aplicado é o revisado), é
tudo-ou-nada, serializada por empresa (`pg_advisory_xact_lock`) e idempotente por `entryKey`. Não existe hoje limite
de produtos por plano; quando for aprovado, a importação deve usar a mesma verificação no servidor.

**Exportação:** mesmo formato da importação (pais antes das variações) com saldos apenas informativos; células que
começam com `=`, `+`, `-` ou `@` são neutralizadas contra injeção de fórmulas em planilhas.

**Variações:** combinações de até 3 eixos e 100 itens, SKUs determinísticos (`PAI-VALOR-VALOR`), idempotente pelos
atributos (gerar de novo cria só o que falta), atômica quando um SKU gerado já existe com outro significado; estoque
inicial zero.

| Evidência | Resultado |
|---|---|
| `product-catalog.postgres.spec.ts`: parser (aspas, aspas escapadas, BOM, CRLF, delimitador), dinheiro, injeção, combinações, papéis, prévia sem escrita com 8 tipos de erro, coluna de saldo recusada, limite de linhas, rejeição total, arquivo diferente da prévia (409), **replay concorrente → 1 importação**, reimportação sem alteração, isolamento, exportação, **geração concorrente sem duplicar**, SKU conflitante sem criar nada, CHECK de atributos | 9/9, repetido 5× |
| Navegador: arquivo com 3 erros (botão bloqueado), arquivo válido (4 criados), exportação baixada no mesmo formato, geração 3 × 2 = 6 variações | Conferido |
| `/inventory` 320–1920 × claro/escuro | 0 px de rolagem horizontal ([JSON](evidencias-ecom02-11/responsividade-catalog.json)) |

## 13. Lote ECOM-11 — Fila de separação e envios parciais (01/12/2026)

**Migração aditiva `20261202100000_shipments`:** `Shipment` (entryKey + hash, transportadora e rastreio opcionais),
`ShipmentLine`, `SalesOrderLine.shippedQuantity`, `StockMovement.shipmentId`. Backfill: linhas de pedidos já expedidos
recebem `shippedQuantity = quantity` (validado em banco com dados). CHECKs `returned ≤ shipped ≤ quantity` e origem
da movimentação.

**Mesma autoridade de estoque:** um único caminho de envio; "Expedir pedido" passa a ser "enviar o restante" pelo mesmo
código. O envio consome exatamente a parte enviada das reservas existentes — quando parcial, a reserva é dividida (o
pedaço consumido ganha registro próprio e o restante continua reservado), de modo que **a soma das reservas ativas é
sempre igual ao `reservedQuantity` do produto** (verificado em todos os passos do teste). Kits consomem componentes.
Cancelamento é recusado após qualquer envio; devoluções ficam limitadas às unidades enviadas, inclusive em pedidos
ainda abertos.

**Métricas:** "expedidas" em ECOM-16 mantém a definição documentada (pedidos concluídos por `fulfilledAt`); "envios"
é uma métrica separada por `shippedAt`. A curva ABC continua sobre pedidos concluídos.

| Evidência | Resultado |
|---|---|
| `shipments.postgres.spec.ts`: papéis, isolamento, linhas inválidas/duplicadas/forjadas, **replay concorrente → 1 envio**, mesma chave com outro conteúdo (409), **atomicidade multi-item**, **3 envios concorrentes pelo mesmo saldo → 1**, kit parcial, invariante reservas = reservado após cada passo, fila com código de barras, cancelamento recusado, devolução limitada ao enviado, **envio do restante concorrente**, CHECK e métrica de envios (4 envios, 7 un.) | 4 cenários, 5/5 execuções |
| Suítes existentes (pedidos, devoluções, indicadores) após a mudança do caminho de expedição | 14 suítes, 90 testes |
| Navegador (390px, escuro): duas leituras do código de barras, código desconhecido anunciado, envio parcial com transportadora e rastreio | INTERRUPTOR 20 → 18 vendável e 1 ainda reservado; detalhe mostra 2 de 3 enviadas, rastreio e sem botão de cancelar |
| `/picking` 320–1920 × claro/escuro | 0 px de rolagem horizontal ([JSON](evidencias-ecom02-11/responsividade-picking.json)) |

Capturas (dados fictícios): [importação com erros](evidencias-ecom02-11/import-errors-390.jpg),
[gerar variações](evidencias-ecom02-11/variants-modal-390.jpg), [estoque desktop claro](evidencias-ecom02-11/catalog-light-1440.jpg),
[estoque desktop escuro](evidencias-ecom02-11/catalog-dark-1440.jpg), [separação com leitura](evidencias-ecom02-11/picking-scan-dark-390.jpg),
[pedido parcial](evidencias-ecom02-11/order-partial-dark-390.jpg), [separação desktop claro](evidencias-ecom02-11/picking-light-1440.jpg),
[separação desktop escuro](evidencias-ecom02-11/picking-dark-1440.jpg).

### Validação após ECOM-02/11 (números finais da branch na §14)

| Verificação | Resultado |
|---|---|
| `pnpm -r typecheck`, `pnpm build`, `prisma:check` | OK |
| 105 migrações do zero, `migrate status` atualizado, drift 0 (3 bancos), migrações × schema 0 | OK |
| API (unitários + 18 suítes PostgreSQL) | 234 suítes, 2020 testes |
| Web | 152 arquivos, 1484 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |

**Rollback:** reverter os commits; migrações aditivas. Antes de remover `shippedQuantity`/`Shipment` em banco com uso,
reconciliar reservas divididas e movimentações de envio (não apagar histórico).

## 14. Lote ECOM-01 — Edição de produto e situação ativa/inativa (01/12/2026)

**Migração aditiva `20261202120000_product_status_version`:** `InventoryProduct.active` (padrão `true`) e `version`
(CHECK ≥ 0), índice por empresa e situação. Produtos existentes permanecem ativos.

**Regras:** `POST /commerce/products/:id/edit` altera somente nome, código de barras, mínimo, custo, preço e situação;
SKU, tipo, produto pai e saldos são imutáveis (campos extras recusados pelo contrato) e as regras por tipo são as do
cadastro. Concorrência otimista por `version` (o segundo editor recebe 409 sem gravar); edição sem mudança não
altera versão. Cada alteração grava o `AuditEvent` **existente** (`INVENTORY_PRODUCT_UPDATED`, antes/depois) na mesma
transação. Inativação é recusada com unidades reservadas, compra aberta a receber ou variações ativas. Inativos ficam
fora de novas vendas, compras, reservas de O.S., kits e geração de variações; contagens e ajustes continuam possíveis.

| Evidência | Resultado |
|---|---|
| `product-catalog.postgres.spec.ts` (+2 cenários): contrato recusa SKU/saldo, papéis, isolamento, **dois editores na mesma versão → 1**, auditoria antes/depois, edição sem mudança, regras do pai, bloqueios de inativação (reserva, variações ativas), **portões em venda, compra e reserva de O.S.**, reativação | 11/11, repetido 3× |
| Suíte Commerce completa | 14 suítes, 92 testes |
| Navegador: inativar produto com reserva (recusado com motivo), editar preço e inativar outro (selo "Inativo"), seletor de novo pedido sem o inativo | Conferido; `AuditEvent` com `saleCents 650→750` e `active true→false` |
| `/inventory` 320–1920 × claro/escuro | 0 px de rolagem horizontal ([JSON](evidencias-ecom02-11/responsividade-edit.json)) |

Capturas: [inativação recusada](evidencias-ecom02-11/edit-refused-390.jpg), [produto inativo](evidencias-ecom02-11/edit-inactive-390.jpg),
[estoque desktop escuro](evidencias-ecom02-11/edit-inventory-dark-1440.jpg).

### Validação final da branch (após o último commit de código)

| Verificação | Resultado |
|---|---|
| `pnpm -r typecheck`, `pnpm build`, `prisma:check` | OK |
| 106 migrações do zero, `migrate status` atualizado, drift 0 (3 bancos), migrações × schema 0 | OK |
| API (unitários + 18 suítes PostgreSQL) | 234 suítes, 2022 testes |
| Web | 152 arquivos, 1485 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |

## 15. Lote ECOM-06 — Histórico de custo com vigência (01/12/2026)

Branch `claude/plano-mestre-ecom06-ecom19`, a partir da `main` `24e009c` (PR #1248).

**Migração aditiva `20261203090000_product_cost_history`:** `ProductCostRevision` (sequência monotônica, origem
`BASELINE`/`CREATED`/`IMPORTED`/`RECEIPT`/`MANUAL_EDIT`, custo anterior, recebimento vinculado, autor, motivo e vigência).
Baseline honesto para os produtos existentes — "custo vigente na ativação do histórico" — sem inventar valores
passados (14 revisões no banco local com dados).

**Guardas no banco:** revisões não podem ser alteradas (trigger); uma *constraint trigger* adiada recusa no commit
qualquer mudança de `costCents` cuja última revisão não corresponda ao custo atual — nenhum caminho de código, atual ou
futuro, consegue mudar custo sem histórico (comprovado com `UPDATE` direto recusado).

**Integração nos cinco pontos que gravam custo:** cadastro (mesma transação da revisão), importação CSV, geração de
variações, edição manual (ECOM-01) e recebimento (custo médio ponderado com o recebimento vinculado e motivo na moeda da
compra). Sem revisão quando o custo não muda. `GET /commerce/products/:id/costs?at=` devolve o histórico com rótulos e o
custo vigente em uma data (`null` antes do início do histórico). **Margens históricas preservadas:** as vendas usam o custo
gravado na linha; o teste mostra venda anterior com 1000 e posterior com 1500 após o recebimento.

| Evidência | Resultado |
|---|---|
| `cost-history.postgres.spec.ts`: `costAt` (vigência e desempate), cadeia criação → recebimento → edição com custo anterior encadeado, replay de cadastro sem revisão, recebimento com mesmo custo sem revisão, margens de vendas antes/depois, **3 recebimentos concorrentes com cadeia consistente**, guardas do banco (custo sem revisão, edição de revisão, recebimento sem vínculo), endpoint (papéis, isolamento, kit não rastreado, data inválida) | 5/5, repetido 5× |
| Navegador | Histórico do CABO-PP: baseline R$ 9,00 → R$ 11,92 → R$ 12,24 com fornecedor e motivo |

## 16. Lote ECOM-19 — Endereço físico por SKU e rota de separação (01/12/2026)

**Migração aditiva `20261203100000_product_bin_location`:** `InventoryProduct.binLocation` com CHECK de formato
(`A-03-02`, maiúsculas, até 32) e de tipo (simples, variação, matéria-prima) e índice por empresa. **Não cria depósitos.**
Durante a geração, uma primeira versão da migração foi criada sem a coluna (erro na edição do schema) e falhou nos bancos
locais sem aplicar nada; foi marcada como revertida com `prisma migrate resolve --rolled-back`, corrigida e reaplicada —
nenhuma migração pendente ou falha ficou registrada.

**Regras:** endereço editado pelo fluxo do ECOM-01 (versão e auditoria), normalizado e limpo por valor vazio; coluna
`endereco` na importação (validada, recusada em pai) e na exportação (que deixou de colocar aspas desnecessárias em
valores com vírgula). A fila de separação ganha `pickingRoute`: itens físicos a coletar por endereço em ordem natural
(A-2 antes de A-10), kits expandidos em componentes, quantidades agregadas, itens sem endereço ao final.

| Evidência | Resultado |
|---|---|
| `bin-location.postgres.spec.ts`: normalização, ordem natural, expansão/agregação, edição com auditoria, formato/tipo inválidos, limpeza, isolamento, CHECK do banco, importação/exportação e rota | 5/5, repetido 8× |
| Teste intermitente encontrado e corrigido | componentes do kit vinham na ordem do UUID; agora pelo SKU do componente (correção no produto, não no teste) |
| Navegador | Rota "A-2-03 FITA-ISOL → B-01-01 INTERRUPTOR"; endereço no cartão do Estoque |
| `/inventory` e `/picking` 320–1920 × claro/escuro | 0 px de rolagem horizontal nas 24 combinações ([JSON](evidencias-ecom06-19/responsividade.json)) |

Capturas: [histórico de custo](evidencias-ecom06-19/cost-history-dark-390.jpg), [rota mobile](evidencias-ecom06-19/picking-route-dark-390.jpg),
[rota desktop claro](evidencias-ecom06-19/picking-route-light-1440.jpg), [rota desktop escuro](evidencias-ecom06-19/picking-route-dark-1440.jpg).

### Validação final da branch (após o último commit de código)

| Verificação | Resultado |
|---|---|
| `pnpm -r typecheck`, `pnpm build`, `prisma:check` | OK |
| 108 migrações do zero, `migrate status` atualizado, drift 0 (3 bancos), migrações × schema 0, nenhuma migração pendente | OK |
| API (unitários + 20 suítes PostgreSQL) | 236 suítes, 2032 testes |
| Web | 152 arquivos, 1487 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |

**Rollback:** reverter os commits; migrações aditivas. Para remover o histórico de custo é preciso apagar antes a
constraint trigger e as funções; não descartar revisões em banco com uso.

## 17. Exportação CSV da curva ABC (ECOM-15, 01/12/2026)

`GET /commerce/sales-orders/abc/export` (ADMIN) e botão "Exportar CSV" na seção Curva ABC, sem migração. Mesmo
cálculo da tela (mês civil, métrica, limites, devoluções abatidas); colunas posição, classe, SKU, produto, quantidade e
faturamento líquidos, margem e percentuais; fórmulas neutralizadas como na exportação de produtos. O botão aparece
somente quando há linhas (mês sem vendas expedidas mostra o estado vazio) e exibe erro se a exportação falhar — a
primeira versão falhava em silêncio e foi corrigida antes do commit. O BFF valida o nome de arquivo devolvido.

| Evidência | Resultado |
|---|---|
| `sales-orders.postgres.spec.ts` (cenário ABC ampliado): cabeçalho, linha conferida `1;A;ULTIMA;ULTIMA;1;50,00;20,00;50,00;50,00`, papéis, isolamento | 10/10 |
| BFF: papel, filtros, nome de arquivo malicioso recusado | OK |
| Navegador: mês 2026-11 exportado (`1;A;DISJUNTOR-32;…;2216,30;1032,30;76,69;76,69`) | Conferido; 0 px de rolagem em 12 combinações ([JSON](evidencias-ecom06-19/responsividade-abc-export.json)) |

Validação após este último commit de código: typecheck, build, 108 migrações sem drift, API 236 suítes/2032 testes,
Web 152 arquivos/1488 testes, integração real 36 suítes/247 testes.

## 18. Curva ABC por cliente (ECOM-15, 01/12/2026)

Seletor "Classificar: Produtos | Clientes" na seção Curva ABC. Reutiliza `classifyAbc` (mesma política 80/15/5
configurável, mesmo mês civil no fuso da empresa, mesma moeda, devoluções abatidas, custo histórico gravado na linha
do pedido). Pedidos sem cliente formam a linha **"Vendas sem cliente identificado"**, exibida e exportada à parte e
**sem classe** — classificá-la distorceria a curva. A resposta traz `reconciliation`: total por cliente identificado
+ sem cliente = total por produto, nas três métricas; a tela mostra "Conferido" ou "Atenção". CSV por dimensão
(`curva-abc-clientes-AAAA-MM-métrica.csv`).

**Achado de desempenho corrigido antes do commit.** A primeira versão agregava em SQL com `l."orgId" = o."orgId"` no
join; com estatísticas desatualizadas o planejador usava só o índice por empresa em cada pedido (≈2,7 s para 6.000
linhas, crescimento quadrático). Um índice extra `(orgId, salesOrderId)` não resolveu. A correção junta as linhas
apenas por `salesOrderId` — o isolamento continua garantido pela FK composta `SalesOrderLine_salesOrderId_orgId_fkey`
(inserção cruzada entre empresas recusada no teste) — e busca os nomes dos clientes depois da agregação: ≈18 ms.
Migração aditiva `20261204090000_sales_order_fulfilled_index` (`SalesOrder(orgId, status, fulfilledAt)`).

| Evidência | Resultado |
|---|---|
| `abc-customer.postgres.spec.ts`: classificação, linha sem cliente, conciliação nas 3 métricas, limites, custo histórico após edição, CSV, papéis, isolamento, 6.000 linhas < 1,5 s | 4/4 |
| BFF: dimensão validada, nome de arquivo `curva-abc-(clientes-)?…` | OK |
| Navegador, mês 2026-11 com dados fictícios: clientes R$ 371,90 + sem cliente R$ 2.518,20 = produtos R$ 2.890,10 | Conferido; 0 px de rolagem em 12 combinações ([JSON](evidencias-ecom15-21/responsividade-abc-customer.json), [claro 1440](evidencias-ecom15-21/abc-customer-light-1440.jpg), [escuro 390](evidencias-ecom15-21/abc-customer-dark-390.jpg)) |

**Limitações:** a FK composta do pedido impede excluir cliente com pedidos, então todo identificador agregado tem
nome; não há agrupamento por documento (dois cadastros do mesmo CPF contam separados) nem por grupo econômico. **Rollback:** reverter os commits `82bcf5c` e `29d245b`; o
índice é aditivo e pode permanecer.

## 19. Saúde da Outbox por empresa (ECOM-21, 01/12/2026)

Reutiliza `OperationalOutboxEvent` e os limites do worker existente (`OUTBOX_LOCK_TIMEOUT_MS`, `OUTBOX_MAX_ATTEMPTS`,
mais `OUTBOX_DELAY_ALERT_MS`, padrão 5 min). A telemetria global de filas (`/internal/operations/*`) continua
bloqueada para administradores de empresa; o painel foi acrescentado ao `TenantOperationsController` já escopado pela
empresa do token, sem painel paralelo:

- `GET v1/operations/outbox` (ADMIN, `orgId` sempre da sessão): totais por situação, **interrompidos** (PROCESSING com
  lock vencido), **atrasados** (PENDING/RETRY disponíveis há mais que o limite), eventos com novas tentativas, maior
  número de tentativas, maior espera, **último processamento bem-sucedido** da empresa, quebra por tipo e lista
  paginada (30 por página).
- Filtros validados: período (padrão 7 dias, máximo 31), tipo (`^[A-Z][A-Z0-9_]{0,79}$`) e situação (inclui as
  derivadas Interrompido/Atrasado); entrada inválida devolve 400.
- **Dados sensíveis:** seleção explícita de campos — payload, chave de idempotência, autor, correlação e dono do lock
  nunca são lidos. `lastError` é sanitizado na leitura pela mesma função do worker (`sanitizeOutboxError`, extraída
  para `outbox-sanitize.ts`), que passou a remover também o token após `Authorization: Bearer` e URLs com credenciais
  por inteiro — antes, nesse formato, o token sobrevivia.
- **Somente leitura:** não há reenvio; o painel informa que novas tentativas são feitas pelo processador existente.
- BFF `operations.tenantOutbox` (adminProcedure) com contrato de saída estrito que recusa payload, idempotencyKey,
  lockedBy, orgId ou `readOnly: false`. Seção "Fila de eventos (Outbox)" no Cockpit Operacional (`/cockpit/operations`).

| Evidência | Resultado |
|---|---|
| `tenant-outbox-health.postgres.spec.ts`: contagens, interrompido × lock recente, atrasado × aguardando, último sucesso fora do período, quebra por tipo, ausência de payload/identificadores, erros redigidos, filtros e 400, papéis (5 recusados), isolamento por empresa | 5/5 |
| `tenant-operations.controller.spec.ts`: `orgId` falsificado ignorado | OK |
| BFF `operational-outbox.contract.test.ts` e `OutboxHealthSection.test.ts` | 14 + 3 testes |
| API real + navegador com 5 eventos fictícios (removidos depois; worker desligado durante a captura para estados estáveis): sem vazamento de token, e-mail, URL ou dono do lock; filtro "Processamento interrompido" | Conferido; 0 px de rolagem em 12 combinações ([JSON](evidencias-ecom15-21/responsividade-outbox.json), [claro 1440](evidencias-ecom15-21/outbox-light-1440.jpg), [escuro 390](evidencias-ecom15-21/outbox-dark-390.jpg), [filtro](evidencias-ecom15-21/outbox-filter-stalled-390.jpg)) |

**Limitações:** as consultas usam o índice `(orgId, status, availableAt)`; para volumes muito grandes de eventos por
empresa pode valer um índice `(orgId, createdAt)` — não criado sem medição. Sem painel por conector externo (nenhum
ativo) nem alertas ativos. Erros gravados antes da correção do sanitizador são redigidos na leitura.
**Rollback:** reverter `5c70937` e `2256a8a`; sem migração.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build API e Web | OK |
| 109 migrações aplicadas do zero; drift em banco novo, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 242 suítes, 2065 testes |
| Web | 154 arquivos, 1503 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 20. Categorias, embalagem e ABC por categoria (ECOM-01/11/15, 01/12/2026)

Branch `claude/plano-mestre-catalog-categories-dimensions` sobre a `main` `7bc4244` (PR #1250). Migração aditiva
`20261205090000_product_categories_dimensions`.

**ECOM-01 — categorias.** `ProductCategory` plana por empresa (sem hierarquia nesta versão), reutilizando os padrões
do catálogo: `@Roles("ADMIN")`, versão para concorrência otimista, auditoria `PRODUCT_CATEGORY_CREATED/UPDATED` na
mesma transação. O nome normalizado (sem acento, maiúsculas, espaços simples) é único por empresa, então "Material
Elétrico" e "material eletrico" não coexistem; a criação repetida com o mesmo nome devolve a mesma categoria
(idempotente, inclusive sob concorrência). Sem exclusão: inativar preserva o histórico e bloqueia novas atribuições.
`InventoryProduct.categoryId` usa FK composta `(categoryId, orgId)` — atribuir categoria de outra empresa é recusado
pela API (404) e pelo banco. Atribuição na edição (auditada, com versão), na criação e na importação CSV (coluna
`categoria` pelo nome; a importação nunca cria categorias). Variação sem categoria própria herda a do pai nos
relatórios.

**ECOM-01/11 — embalagem.** Peso bruto embalado em gramas e medidas da embalagem em milímetros, inteiros, com CHECKs
no banco: 1 g a 1 t, 1 mm a 10 m e **dimensões todas ou nenhuma**. Pai (não é expedido) e matéria-prima (não é
vendida) não têm dados de envio. A tela usa kg e cm e converte; o CSV usa `peso_g`, `comprimento_mm`, `largura_mm`,
`altura_mm`. **Achado corrigido antes do commit:** a primeira versão do CHECK de dimensões aceitava medidas parciais,
porque `NULL BETWEEN …` resulta em NULL e um CHECK com NULL é aceito; o teste que grava direto no banco expôs o erro e
a condição passou a exigir `IS NOT NULL` explícito (migração ainda não publicada, corrigida no próprio arquivo).

**ECOM-11 — estimativa de pacote.** A fila de separação devolve `packageEstimate` das unidades pendentes: peso,
volume somado dos itens, maior lado, itens sem dados e `complete`. Kit sem embalagem própria usa os componentes.
Nada é inventado: sem dados, peso e volume ficam nulos ("—") e os SKUs faltantes são listados. Nenhuma transportadora
é chamada; é a base para cotação futura.

**ECOM-15 — ABC por categoria.** `dimension=category` no mesmo `classifyAbc` (limites, mês, moeda, devoluções e custo
histórico preservados). Agregação em SQL com o mesmo cuidado do §18 (join por chave primária, nomes após a
agregação). "Produtos sem categoria" é uma linha à parte, sem classe; a conciliação prova categorias + sem categoria =
total por produto nas três métricas. CSV `curva-abc-categorias-AAAA-MM-métrica.csv`.

| Evidência | Resultado |
|---|---|
| `catalog-categories.postgres.spec.ts`: normalização, validação de embalagem, estimativa (kits, faltantes, sem dados); criação idempotente e concorrente, duplicata por acento, renomear/inativar com versão, auditoria, papéis (3 recusados), isolamento e FK composta; edição/criação com categoria e embalagem, CHECKs gravando direto no banco; CSV de importação/exportação; ABC por categoria com herança do pai, linha sem categoria, limites configuráveis e conciliação nas 3 métricas; estimativa na fila de separação | 9/9 |
| BFF (`commerce.test.ts`): papéis, campos encaminhados sem `orgId`, limites, nome de arquivo e contrato da estimativa; `productPhysical.test.ts` (kg/cm ↔ g/mm) | 6 testes novos |
| Navegador com dados fictícios: duplicata "material eletrico" recusada; dimensões parciais bloqueadas no formulário; cartão "Material elétrico · 120 g · 9 × 1,8 × 7,5 cm"; ABC de novembro: Material elétrico R$ 2.840,60 + sem categoria R$ 49,50 = R$ 2.890,10 (mesmo total por produto do §18); pedido com itens sem dados lista FITA-ISOL e INTERRUPTOR | Conferido; 0 px de rolagem em 36 combinações (ABC, separação e edição × 6 larguras × 2 temas) ([JSON](evidencias-categorias-dimensoes/responsividade-catalogo-categorias.json), [categorias](evidencias-categorias-dimensoes/categorias-modal-390.jpg), [embalagem](evidencias-categorias-dimensoes/product-edit-embalagem-390.jpg), [ABC escuro](evidencias-categorias-dimensoes/abc-category-dark-1440.jpg), [separação](evidencias-categorias-dimensoes/picking-estimate-light-1440.jpg), [dados faltantes](evidencias-categorias-dimensoes/picking-estimate-incompleto-390.jpg)) |

**Limitações:** a curva usa a categoria **atual** do produto (não há foto da categoria na linha do pedido); recategorizar
muda meses passados — documentado na própria tela. Categorias sem hierarquia e sem marca. O formulário de "Novo
produto" ainda não tem os campos (a API e a importação aceitam; na tela, use Editar após criar). O volume é a soma dos
itens, sem a caixa; não há cotação de frete nem cubagem por transportadora.
**Rollback:** reverter os commits do lote; a migração é aditiva (colunas anuláveis e tabela nova). Para desfazer no
banco: remover a FK e as colunas de `InventoryProduct` e a tabela `ProductCategory`.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build | OK |
| 110 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 243 suítes, 2074 testes |
| Web | 155 arquivos, 1509 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 21. Categoria histórica na venda, marca e formulário de novo produto (ECOM-15/01, 01/12/2026)

Branch `claude/plano-mestre-catalog-form-brand` sobre a `main` `3b1cef1` (PR #1251). Migrações aditivas
`20261206090000_sales_line_category_snapshot` e `20261206100000_product_brand`.

**ECOM-15 — categoria gravada na venda, preservando o histórico comercial.** `SalesOrderLine` ganha `categoryId` (FK
composta com a empresa) e `categoryCaptured`. Um trigger `BEFORE INSERT` grava a categoria vigente do produto (a
variação sem categoria herda a do pai) em **qualquer** caminho de criação da linha e ignora o valor enviado pela
aplicação; um trigger de `UPDATE` torna o registro imutável (envio e devolução continuam atualizando a linha).
**Não há preenchimento retroativo:** as linhas existentes ficam com `categoryCaptured = false`, porque a categoria de
hoje pode não ser a da época, e um CHECK impede linha sem registro com categoria. Assim, três situações nunca se
confundem na curva:

| Situação | Como aparece |
|---|---|
| Venda nova de produto com categoria | Na categoria gravada na data da venda, mesmo que o produto seja recategorizado depois |
| Venda nova de produto sem categoria | Linha própria "Vendas sem categoria na data da venda", sem classe |
| Venda antiga, sem registro (`categoryCaptured = false`) | `legacyPolicy=current` (padrão): atribuída à categoria atual e exibida como **estimada** em cada linha ("Inclui R$ X de vendas antigas estimadas"); se o produto não tem categoria hoje, vai para "Vendas antigas sem registro de categoria". `legacyPolicy=separate`: todas as vendas antigas ficam nessa linha própria |

A conciliação (categorias + sem categoria + vendas antigas = total por produto) vale nas três métricas e nas duas
políticas; o CSV ganha a coluna `faturamento_estimado_categoria_atual` e as duas linhas sem classe.

**ECOM-01 — marca.** `ProductBrand` com as mesmas regras das categorias por meio de um serviço base compartilhado
(nome único sem acento/caixa, criação idempotente inclusive concorrente, versão, auditoria
`PRODUCT_BRAND_CREATED/UPDATED`, sem exclusão, FK composta `(brandId, orgId)`), atribuída na criação, na edição auditada
e no CSV (coluna `marca` pelo nome; a importação nunca cria marcas). Botão "Marcas" no Estoque.

**ECOM-01 — formulário "Novo produto".** Categoria e marca (somente ativas) e embalagem em kg/cm, opcionais, com as
mesmas regras da edição.

**Achados corrigidos durante a validação:**
1. Com todas as vendas do mês em "vendas antigas" (política separada), a tela dizia "Sem vendas expedidas neste mês";
   a regra foi extraída em `abcHasSales()` e testada.
2. Defeito anterior ao lote: o `pattern` do SKU no formulário (`[A-Za-z0-9._-]`) é inválido com a flag `v` usada
   pelos navegadores, que ignoravam a validação e registravam erro no console; o hífen foi escapado (`dd6d61f`).
3. O build do Nest compila as specs e falhou ao somar linhas de relatórios com tipos inferidos diferentes; o relatório
   passou a ter o tipo explícito `AbcReportRow` (`73cbaf9`).

| Evidência | Resultado |
|---|---|
| `category-snapshot.postgres.spec.ts` (fluxo real: recebimento → venda → expedição): gravação com herança do pai, venda nova sem categoria ≠ venda antiga, imutabilidade, valor enviado pela aplicação ignorado, CHECK de linha antiga, recategorização sem alterar o passado, políticas `current`/`separate`, conciliação nas 3 métricas, CSV, isolamento | 4/4 |
| `product-brands.postgres.spec.ts`: idempotência concorrente, duplicata por acento, versão, auditoria, papéis, isolamento e FK composta, criação/edição/CSV | 3/3 |
| `catalog-categories.postgres.spec.ts` e `bin-location.postgres.spec.ts` ajustados às novas colunas | 9/9 e OK |
| BFF (`commerce.test.ts`) e `abcHasSales.test.ts` | 3 testes novos |
| Navegador com dados fictícios em `nexo_dev` (as 10 linhas existentes ficaram sem registro, como esperado): novembro (só vendas antigas) — Material elétrico R$ 2.840,60 estimado + vendas antigas sem categoria R$ 49,50; em linha separada, R$ 2.890,10 todo na linha de vendas antigas; dezembro (vendas novas pelo fluxo real) — Material elétrico R$ 37,80 + "Vendas sem categoria na data da venda" R$ 29,70; todos conferidos. Produto criado pelo formulário com categoria, marca e embalagem | 0 px de rolagem em 24 combinações, sem erros de console ([JSON](evidencias-historico-categoria-marca/responsividade-historico-marca.json), [novembro estimado](evidencias-historico-categoria-marca/abc-historico-2026-11-current-390.jpg), [novembro separado](evidencias-historico-categoria-marca/abc-historico-2026-11-separate-390.jpg), [dezembro](evidencias-historico-categoria-marca/abc-historico-2026-12-current-390.jpg), [escuro 1440](evidencias-historico-categoria-marca/abc-legacy-dark-1440.jpg), [novo produto](evidencias-historico-categoria-marca/novo-produto-390.jpg), [marcas](evidencias-historico-categoria-marca/marcas-modal-390.jpg)) |

**Limitações:** o registro grava o **identificador** da categoria; renomear a categoria muda o nome exibido no passado
(a categoria continua a mesma). Vendas antigas só podem ser estimadas ou isoladas — não há como recuperar a categoria
da época. Kits continuam sem campos de categoria/marca/embalagem no formulário de criação (editáveis depois). Sem
curva ABC por marca.
**Rollback:** reverter os commits do lote. No banco: remover os triggers `SalesOrderLine_capture_category` e
`SalesOrderLine_category_immutable` e suas funções, o CHECK e as colunas de `SalesOrderLine`; a coluna `brandId` e a
tabela `ProductBrand`. Os registros gravados nas vendas novas se perdem nesse caso — avaliar antes de reverter em
banco com uso.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build (Nest compila também as specs) | OK |
| 112 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 245 suítes, 2081 testes |
| Web | 156 arquivos, 1512 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 22. Custo de kits, histórico de preços e estoque parado (ECOM-03/06/18, 01/12/2026)

Branch `claude/plano-mestre-kit-cost-price-history-stock-aging` sobre a `main` `030933f` (PR #1252). Migração aditiva
`20261207090000_product_price_history`. ECOM-03 e ECOM-18 não têm migração.

### ECOM-03 — custo calculado dos kits

**Decisão arquitetural: custo do kit derivado, não armazenado.** A composição é fixa após a criação (não há endpoint de
alteração), então a única mudança possível de custo vem dos componentes — já registrada pela autoridade de custos
(`costCents` + histórico do §15). O custo vigente é calculado em **uma única consulta** (instantâneo consistente dos
custos dos componentes) e o custo em uma data, pelas revisões dos componentes. Armazenar exigiria recalcular kits em
todos os caminhos que mudam custo de componente, com risco de divergência.

**Fórmula:** custo do kit = Σ quantidade × custo unitário do componente (centavos inteiros × quantidades inteiras:
exato, sem arredondamento próprio; o arredondamento é só o do custo médio do componente no recebimento).

**Custo zero × desconhecido** (pela autoridade de custos): o custo é **conhecido** quando foi informado alguma vez —
cadastro, importação, edição ou recebimento, mesmo que zero — ou quando o baseline registrou valor maior que zero. Um
produto cujo único registro é um baseline 0 (o padrão antigo, nunca informado) ou sem registro tem custo
**desconhecido**. Componente desconhecido aparece como "—", o kit fica **incompleto** (total só da parte conhecida) e a
margem não é calculada.

**Defeito corrigido:** a linha de venda de kit gravava `unitCostCents = 0` (o `costCents` do kit), com margem igual ao
preço nos relatórios. Agora grava o custo da composição na data da venda; vendas antigas não são alteradas. Venda é
recusada quando o custo do kit não cabe na coluna da linha.

`GET /commerce/products/:id/kit-cost[?at=]` (ADMIN, empresa do token); resumo `kitCost` na lista de produtos. Tela:
custo no cartão do kit e modal "Composição e custo" com composição, custo individual, total e margem.

### ECOM-06 — histórico de preços com vigência

`ProductPriceRevision` somente inserção, no padrão do histórico de custo: preço anterior, novo, origem
(`BASELINE`/`CREATED`/`IMPORTED`/`VARIANTS`/`MANUAL_EDIT`), responsável e motivo. **Baseline honesto** ("preço vigente
na ativação do histórico") para simples, variações e kits; antes dele a consulta devolve "sem registro".

**Guardas no banco:** trigger impede alterar revisões; *constraint trigger* adiada recusa no commit qualquer mudança de
`saleCents` sem revisão correspondente; a **vigência é carimbada pelo banco** no momento da gravação (`effectiveAt =
createdAt = CURRENT_TIMESTAMP`, valor enviado pela aplicação ignorado) — sem revisões retroativas nem agendadas.

**Integração nos 5 caminhos** que gravam preço: cadastro, criação de kit (que passou a registrar o responsável),
importação, geração de variações e edição (mesma transação da auditoria e com versão otimista). Sem revisão quando o
preço não muda; replays idempotentes não duplicam. Vendas mantêm o preço praticado (`unitPriceCents` da linha).

`GET /commerce/products/:id/prices[?at=]` (ADMIN, empresa do token). Tela: seção "Histórico de preços" na edição do
produto, com consulta do preço vigente em uma data.

### ECOM-18 — estoque parado

`GET /commerce/stock-aging` e `/stock-aging/export` (ADMIN). Regras, exibidas na tela em "Como calculamos":

| Tema | Tratamento |
|---|---|
| Venda válida | Item de pedido de venda com unidades enviadas e não devolvidas (`enviado − devolvido > 0`); data = último envio do item, ou `fulfilledAt` em pedidos anteriores aos registros de envio. Venda totalmente devolvida não conta |
| Kits | Sem estoque próprio: a venda do kit conta para os componentes; kits não aparecem na lista (sem dupla contagem) |
| Variações | Avaliadas individualmente; categoria e marca herdadas do pai quando ausentes |
| Disponível | Vendável − reservado; produtos sem saldo disponível ficam fora da lista e são contados no resumo |
| Avariados | Fora da quantidade e do valor |
| Última entrada | Entrada no saldo vendável que não seja devolução nem ajuste de contagem |
| Valor imobilizado | Disponível × custo, só com custo conhecido (regra do ECOM-03); o resumo informa quantos ficaram fora |
| Classes | **Parado**: vendeu, mas não no período; **sem vendas registradas**: cadastrado antes do período e nunca vendido; **recém-cadastrado**: cadastrado no período e sem venda — nunca tratado como parado, listado por último; **com venda no período**: fora da lista |

Filtros: 30/60/90/180 dias, categoria, marca, situação (ativos/inativos/todos); ordenação por tempo sem venda ou
capital imobilizado; CSV. Tela: seção "Estoque parado" em Indicadores, com os blocos e o padrão visual da página.
Consumo em ordens de serviço e saídas avulsas de kit **não** contam como venda (análise comercial).

### Evidências

| Evidência | Resultado |
|---|---|
| `kit-cost.postgres.spec.ts`: soma exata e limite; zero × desconhecido (criado com 0, baseline 0, sem histórico, baseline > 0); composição/total/margem; kit incompleto; lista; papéis, isolamento, só kits; recebimentos com média ponderada (inclusive valor ímpar); venda antiga preserva custo; custo em data passada; **vendas concorrentes com recebimentos** (cada venda corresponde a um par de custos efetivamente gravado); venda recusada por limite | 6/6, repetido 3× |
| `price-history.postgres.spec.ts`: `priceAt`; cadastro/kit/importação/variações com replays; pai sem preço; edição encadeada com auditoria; vendas com preço histórico; **3 edições concorrentes na mesma versão** (1 vence, 2 recebem 409, cadeia consistente); guardas do banco (alteração sem revisão, edição de revisão, data retroativa ignorada); endpoint (papéis, isolamento, "sem registro" antes do início) | 6/6, repetido 3× |
| `stock-aging.postgres.spec.ts`: classes e dias; devolução total ignorada; venda via kit; reservado; avariado; variação herdando categoria; inativo; envio parcial; entrada avariada ignorada; outra empresa vendendo o mesmo SKU; filtros, ordenação; CSV; papéis; validação | 5/5, repetido 3× |
| BFF (`commerce.test.ts`) e `StockAgingSection.test.ts` | 4 testes novos |
| Navegador (`nexo_dev`): kit criado pelo fluxo real — 2 × R$ 12,24 + 1 × R$ 3,00 + 3 × R$ 15,00 = R$ 72,48, margem R$ 17,42 sobre R$ 89,90; preço alterado pelo formulário (R$ 34,90 → R$ 31,90) com "sem registro" para 01/01/2020; estoque parado em 90 dias com **fixture temporária identificada** (2 produtos e 1 venda retroativos, removidos após a captura): parado 120 dias com R$ 534,00 imobilizados, sem vendas com custo desconhecido ("—", fora da soma), recém-cadastrado separado | 0 px de rolagem em 36 combinações, sem erros de console ([JSON](evidencias-kit-custo-preco-estoque-parado/responsividade-kit-preco-estoque.json), [kit](evidencias-kit-custo-preco-estoque-parado/kit-custo-390.jpg), [preço](evidencias-kit-custo-preco-estoque-parado/preco-historico-390.jpg), [estoque parado escuro](evidencias-kit-custo-preco-estoque-parado/estoque-parado-dark-1440.jpg), [claro 390](evidencias-kit-custo-preco-estoque-parado/estoque-parado-light-390.jpg)) |

**Limitações:** kits aninhados e alteração de composição seguem fora do escopo; o custo desconhecido de componente entra
como zero na linha de venda (como já ocorre com produto simples de custo desconhecido), sinalizado só na consulta do
kit. Sem promoções, agendamento ou preço por canal. O estoque parado não considera consumo em O.S. nem saídas avulsas de
kit como venda, não tem histórico de saldo (usa o saldo atual) e "recém-cadastrado" usa a data de cadastro (não a da
primeira entrada).
**Rollback:** reverter os commits. ECOM-03 e ECOM-18 não têm migração. Para o ECOM-06, remover a *constraint trigger*
`InventoryProduct_price_history` e as funções/triggers antes de descartar `ProductPriceRevision` e o enum; não descartar
revisões em banco com uso.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build (Nest compila também as specs) | OK |
| 113 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 248 suítes, 2098 testes |
| Web | 157 arquivos, 1516 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 23. Integridade de margens, edição de pedidos, hierarquia de categorias e conteúdo (01/12/2026)

Branch `claude/plano-mestre-order-edit-category-tree-product-content` sobre a `main` `a9a6143` (PR #1253). Migrações
aditivas: `20261208090000_sales_line_cost_known`, `20261208100000_sales_order_edit`,
`20261208110000_product_category_tree`, `20261208120000_product_content_sheet`.

### Correção prioritária — integridade das margens

**Problema (§22):** custo desconhecido entrava como zero na linha de venda e a margem aparecia como preço − 0.
**Política adotada:**

| Tema | Regra |
|---|---|
| Custo conhecido | Função SQL única `nexo_product_cost_known`: custo atual positivo **ou** custo informado alguma vez (qualquer origem que não seja o baseline). A mesma regra passou a ser usada pelo custo de kits (ECOM-03) e pelo estoque parado (ECOM-18) |
| Registro na venda | `SalesOrderLine.unitCostKnown`, gravado por trigger no INSERT em qualquer caminho (valor da aplicação ignorado). Simples/variação pela regra acima; **kit só se todos os componentes forem conhecidos** |
| Histórico | `unitCostCents` e `unitCostKnown` imutáveis após a venda (trigger de UPDATE) |
| Registros antigos | Indicador marcado **só com evidência**: custo gravado positivo, ou custo informado antes da criação do pedido; linhas de kit antigas com custo 0 (o defeito corrigido no ECOM-03) ficam desconhecidas. **Nenhum valor financeiro foi alterado** e nenhum custo foi preenchido retroativamente |
| Consumidores | Curva ABC (produto, cliente, categoria): margem soma só linhas conhecidas; cada linha informa `marginComplete` e o faturamento sem custo conhecido; resumo `margin` no relatório; CSV com `margem_completa` e `faturamento_custo_desconhecido` ao final (colunas antigas no mesmo lugar). Indicadores comerciais usam só faturamento (sem impacto). Faturamento e quantidade continuam com todas as linhas |
| Conciliação | Entre dimensões, compara quantidade, faturamento, margem conhecida e faturamento sem custo conhecido |
| Tela | Aviso "Margem incompleta" no relatório e por linha; na métrica Margem, linha sem custo conhecido aparece sem classe |

### ECOM-07 — edição segura de pedidos abertos

`POST /commerce/sales-orders/:id/edit/preview` (sem gravação) e `/:id/edit`, sobre a autoridade existente de pedidos e
reservas. **Elegibilidade:** somente aberto, sem envio e sem cobrança ativa; concluído e cancelado recusados (não existe
documento fiscal ligado a pedido de venda, então não há documento a proteger). **Concorrência:** versão otimista no
pedido + lock da linha do pedido; chave de idempotência por edição (`SalesOrderEdit`, que também guarda o resumo) e
auditoria `SALES_ORDER_UPDATED` na mesma transação. **Estoque:** diferença por produto de estoque (kits expandidos),
aumento só com disponibilidade (UPDATE condicional), redução libera peças rastreáveis (a mais recente primeiro, com
divisão quando parcial); nenhuma movimentação — estoque só baixa no envio; ordem estável de bloqueio.
**Política de snapshot:** item mantido conserva custo, indicador de custo conhecido e categoria da venda original, mesmo
com nova quantidade ou preço; item novo registra o estado atual (triggers); substituir = remover + incluir.
Tela: "Editar pedido" em duas etapas, com revisão de itens, reservas e valores antes de confirmar.

### ECOM-01 — hierarquia de categorias

`ProductCategory.parentId` opcional com FK composta. **Banco:** CHECK contra autorreferência (com `parentId` NULL o CHECK
é verdadeiro por definição — categoria principal); trigger impede ciclos e mais de 5 níveis, inclusive ao mover uma
subárvore. **Inativação:** não inativa com subcategorias ativas e não ativa sob categoria inativa. **Concorrência:**
mudanças na árvore serializadas por lock transacional por empresa; **achado corrigido antes do commit:** com o lock
pedido só pelo trigger, a verificação da FK de um movimento esperava a linha bloqueada por outro movimento que esperava
o lock — *deadlock* exposto pelo teste de movimentos concorrentes; o serviço agora obtém o lock antes de qualquer lock
de linha. Normalização, idempotência (mesmo nome e mesmo pai), versão e auditoria preservadas; nomes seguem únicos na
empresa (o CSV pelo nome continua compatível); IDs existentes intactos; lista em ordem de árvore com caminho completo.
Filtro do catálogo inclui subcategorias e variações que herdam a categoria do pai. **Curva ABC:** visão analítica pela
categoria gravada na venda, sem consolidação — filhas nunca são somadas nas mães (sem dupla contagem).

### ECOM-02 — conteúdo e ficha técnica

Descrição curta (280), completa (5000), informações complementares (2000), título SEO (70) e descrição SEO (160), com
CHECKs no banco (NULL = não informado). **Texto simples:** a API recusa marcação HTML, endereços de script e caracteres
de controle, e a tela sempre exibe como texto. **Ficha técnica:** lista ordenada `{nome, valor, unidade?}` em JSONB (CHECK
de 1 a 50 itens), nomes únicos sem acento/caixa, separada dos atributos de variação — numa variação, repetir o nome de um
eixo (ex.: Cor) é recusado. Criação, edição auditada (ordem conta como alteração) e CSV com colunas ao final e formato
`Nome: valor [unidade] | ...`; arquivos antigos continuam válidos. **Achado corrigido antes do commit:** o `jsonb`
reordena as chaves dos objetos e a comparação por texto via diferença onde não havia — quebrava a idempotência do
cadastro e a linha "sem alteração" da importação; a comparação passou a ser canônica. Tela: seções recolhíveis
"Conteúdo comercial", "Ficha técnica" e "Embalagem para envio" (formulário progressivo) na edição e no novo produto.

### Achados da validação visual

- Edição de pedido: `parseMoneyInputToCents` trata "0,00" como inválido, então todo pedido sem desconto mostrava
  "Desconto inválido" na revisão (e preço zero era recusado) — corrigido com `moneyOrZero` (`0f9d1b3`).

### Evidências

| Evidência | Resultado |
|---|---|
| `margin-integrity.postgres.spec.ts`: zero informado × desconhecido, kit completo × parcial, indicador forjado ignorado, custo imutável, margem só conhecida (kit parcial não vira 4200), reconciliação nas 3 dimensões × 3 métricas, CSV, devoluções, registro antigo sem evidência, isolamento | 5/5 |
| `order-edit.postgres.spec.ts`: prévia sem escrita, aplicação com snapshots preservados (custo do cabo subiu e o item mantido conservou 400), reservas por componente, auditoria, idempotência, versão obsoleta, falta de estoque com rollback completo, produto inativo, desconto inválido, **edições concorrentes (1 vence)**, bloqueios por envio/cobrança/concluído/cancelado, papéis, isolamento | 6/6 |
| `category-tree.postgres.spec.ts`: hierarquia com caminho, idempotência, autorreferência, ciclos, 5 níveis (inclusive subárvore), **movimentos concorrentes formando ciclo (3 rodadas)**, inativação com descendentes, filtro do catálogo, ABC sem dupla contagem, isolamento, marcas planas | 7/7 |
| `product-content.postgres.spec.ts`: regras de texto e ficha, CSV ida e volta, criação idempotente, edição auditada e reordenação, variação × atributo, importação/exportação compatível, CHECKs, isolamento | 8/8 |
| Suítes das quatro frentes repetidas | 26/26 em 3 execuções |
| BFF e utilitários (`commerce.test.ts`, `SalesOrderEditor.test.ts`, `ProductContentFields.test.ts`) | 9 testes novos |
| Navegador (`nexo_dev`, fixture temporária identificada para custo desconhecido, removida após a captura): venda real com R$ 49,80 sem custo conhecido fica fora da margem (antes seria R$ 49,80 de margem) e o relatório mostra "Margem conhecida R$ 40,68"; pedido editado (quantidade +1 e item incluído) com revisão de reservas e total R$ 114,60 → R$ 149,40; subcategoria "Material elétrico › Cabos e fios"; HTML recusado na descrição; ficha técnica reordenada | 0 px de rolagem em 48 combinações, sem erros de console ([JSON](evidencias-order-edit-category-tree-product-content/responsividade-lote23.json), [revisão do pedido](evidencias-order-edit-category-tree-product-content/pedido-revisao-390.jpg), [categorias](evidencias-order-edit-category-tree-product-content/categorias-hierarquia-390.jpg), [ficha técnica](evidencias-order-edit-category-tree-product-content/ficha-tecnica-dark-1440.jpg), [margem](evidencias-order-edit-category-tree-product-content/margem-metrica-light-1440.jpg)) |

**Limitações:** margens de vendas antigas sem evidência de custo ficam fora da margem (não são estimadas); edição de
pedido não é permitida após o primeiro envio nem com cobrança ativa; categorias com nome único na empresa (dois "Cabos"
em ramos diferentes não coexistem) e sem consolidação hierárquica na curva ABC; ficha técnica não herda automaticamente
do pai para as variações na exibição; sem imagens, publicação em canais ou conteúdo por canal.
**Rollback (sem perda indevida):** reverter os commits. No banco, na ordem inversa: remover CHECKs e colunas de conteúdo
(dados de conteúdo se perdem — exportar o CSV antes); remover trigger/função da árvore, CHECK, FK e `parentId` (achatar a
hierarquia mantém as categorias e os produtos); remover `SalesOrderEdit` e `SalesOrder.version` (perde-se só o histórico
de edições; os pedidos editados permanecem como estão); remover triggers/função de custo conhecido e `unitCostKnown`
(as margens voltam a somar todas as linhas — os custos gravados nunca foram alterados).

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build (Nest compila também as specs) | OK |
| 117 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 252 suítes, 2124 testes |
| Web | 159 arquivos, 1526 testes |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 24. Composição versionada de kits, ABC hierárquica e herança da ficha técnica (01/12/2026)

Branch `claude/plano-mestre-kit-revisions-abc-tree-spec-inheritance` sobre a `main` `910bf75` (PR #1254). Migração
aditiva: `20261209090000_kit_composition_revisions` (118 no total).

### ECOM-03 — composição versionada dos kits

| Tema | Regra |
|---|---|
| Histórico | `KitCompositionRevision` (versão, origem `BASELINE`/`CREATED`/`EDIT`, motivo, responsável, vigência) + `KitCompositionRevisionComponent` (componente, quantidade). Vigência e criação **carimbadas pelo banco**; UPDATE recusado por trigger nas duas tabelas; componentes só podem ser gravados na transação que criou a revisão (revisão fechada). Uma revisão vigente por kit = a de maior versão (`@@unique(kitId, version)`) |
| Baseline | Só a partir de evidência: a composição atual de cada kit existente vira a revisão 1 (`BASELINE`). Até este lote a composição era imutável (não havia edição), então ela é a composição usada em todas as vendas anteriores — linhas antigas de kit apontam para essa revisão. Nenhuma composição inventada |
| Composição atual | `InventoryKitComponent` continua sendo a composição materializada; uma **constraint trigger diferida** verifica, no commit, que ela é idêntica à última revisão (qualquer escrita fora do serviço é recusada) |
| Operações | Linha de venda de kit grava `kitRevisionId` por trigger (a revisão informada pela aplicação precisa ser a vigente; linha não-kit com revisão é recusada; campo imutável). Reserva, cancelamento (libera exatamente as peças reservadas), expedição parcial, devolução, fila de separação, estimativa de pacote, edição de pedido e estoque parado usam **a revisão registrada na venda** |
| Edição de pedido | Item de kit mantido conserva a revisão original (aviso explícito na revisão do pedido); kit incluído usa a revisão vigente; para trocar de composição, remover e incluir o kit |
| Concorrência | Venda e edição de pedido travam o kit (`FOR SHARE`) e validam a revisão; alteração de composição trava o kit (`FOR UPDATE`) e exige a versão vista; idempotência por `entryKey` + hash da requisição; auditoria `KIT_COMPOSITION_UPDATED` na mesma transação |
| Custo | Continua derivado (sem autoridade paralela): custo da venda pela revisão registrada; custo histórico pela revisão vigente na data + custo dos componentes na data; antes da existência do kit, `existed=false` (nada estimado); zero ≠ desconhecido e kit com componente desconhecido segue sem margem completa |
| Restrições | Somente componentes `SIMPLE` ativos da mesma empresa (trigger + serviço), sem o próprio kit, sem kits aninhados; inativos já presentes podem permanecer |

Tela "Editar composição" no card do kit: composição vigente, histórico de revisões, alteração (incluir, remover,
quantidade, motivo) com revisão antes/depois — mudanças por componente, custo conhecido, completude, kits montáveis
estimados, avisos de custo desconhecido — e confirmação explícita.

### ECOM-15 — consolidação hierárquica da curva ABC

`categoryView=tree` (somente com `dimension=category`; a visão analítica continua padrão e inalterada). Cada venda
continua na categoria gravada na linha (`categoryId`/`categoryCaptured`; vendas antigas conforme `legacyPolicy`
current/separate, sem confundir antigas sem registro com novas sem categoria). A árvore **apenas soma** os valores
próprios pela **hierarquia atual** — declarado na tela, na resposta e no CSV como não histórico. Cada nó traz valor
próprio e consolidado (quantidade, faturamento, margem conhecida, linhas e faturamento sem custo conhecido, parcela
estimada) e **pedidos distintos** por subárvore. `classifyAbc` só nas categorias principais (conjuntos mutuamente
exclusivos). Conciliação: principais + sem categoria + antigas = total por produtos nas três métricas, e soma dos
próprios = consolidado das principais (`hierarchyMatches`). CSV próprio (`curva-abc-categorias-arvore-*`, coluna `visao`,
nível, categoria-pai, situação ativa/inativa); CSV analítico sem mudança de contrato. Tela: seletor Analítica/Árvore,
expandir/recolher, nível, próprio × consolidado, inativas sinalizadas.

### ECOM-02 — herança da ficha técnica

Ficha efetiva calculada na leitura (`GET products/:id/technical-sheet`): a ficha do pai é a base, na ordem do pai; item
da variação com o mesmo nome canônico (sem acento/caixa, espaços simples) **substitui no lugar** (sobrescrito, com o valor
herdado exibido); itens só da variação vêm ao final; itens do pai com nome de atributo da variação não aparecem
(listados à parte). Nada do pai é copiado; o JSONB existente e a comparação canônica permanecem. Sobrescrever e restaurar
são edições da **ficha própria** pela edição de produto existente (versão otimista, auditoria) — restaurar = remover a
sobrescrita, e mudanças no pai valem para variações sem sobrescrita. SKUs, atributos e combinações não mudam. CSV
inalterado (só itens próprios).

### Achados da validação

- Histórico do kit repetia o texto da origem no motivo da revisão de baseline ("Composição vigente na ativação do
  histórico · Composição vigente na ativação do histórico") — corrigido na exibição (`fa3ad49`).
- Testes antigos de custo de kit esperavam componentes desconhecidos para uma data anterior à criação do kit; com o
  histórico, a resposta correta passou a ser "kit inexistente na data" (`existed=false`).

### Evidências

| Evidência | Resultado |
|---|---|
| `kit-revisions.postgres.spec.ts`: prévia sem escrita; alteração atômica, auditada e idempotente (replay, chave com outro corpo, versão obsoleta, sem mudança); reservas anteriores intactas e novas pela revisão nova; cancelamento libera exatamente a revisão 1; expedição parcial e devolução pela revisão vendida; edição de pedido mantém a revisão e avisa; **edições concorrentes (1 vence) e vendas concorrentes com reservas sempre iguais à revisão registrada**; custo por data; guardas do banco (UPDATE, revisão fechada, divergência, revisão forjada, linha não-kit, troca de revisão); rollback com inativo/outra empresa/próprio kit; papéis e isolamento | 8/8 |
| `abc-tree.spec.ts` + `abc-tree.postgres.spec.ts`: 5 níveis, categoria inativa, devolução, custo desconhecido, pedidos distintos, reorganização da árvore, ciclo corrompido, legado current/separate, conciliação nas 3 métricas, CSV árvore × analítico, isolamento | 3/3 + 5/5 |
| `technical-sheet.postgres.spec.ts`: herança, sobrescrita por nome canônico, ordem e unidades, mudança no pai, restaurar, eixo da variação, CSV só próprio, papéis e isolamento | 6/6 |
| Suítes novas repetidas | 22/22 em 3 execuções |
| BFF e utilitários (`commerce.test.ts`, `KitCompositionEditor.test.ts`, `AbcCategoryTree.test.ts`, `ProductContentFields.test.ts`) | 9 testes novos |
| Navegador (`nexo_dev`, dados fictícios): KIT-INSTALACAO com CABO-PP 2 → 3 (custo conhecido R$ 72,48 → R$ 84,72; kits montáveis 12 → 10) gerando a revisão 2; LAMPADA com ficha Base/Vida útil/Potência e LAMPADA-9W-BRANCA herdando Base, sobrescrevendo Vida útil (25000 → 15000 h) e ocultando Potência (atributo da variação); ABC de 11/2026 em árvore: Material elétrico próprio R$ 2.235,80 + Cabos e fios R$ 604,80 = consolidado R$ 2.840,60, conferido com o total por produtos R$ 2.890,10 | 0 px de rolagem em 48 combinações (4 telas × 6 larguras × 2 temas), sem erros de console ([JSON](evidencias-kit-revisions-abc-tree-spec-inheritance/responsividade-lote24.json), [revisão do kit](evidencias-kit-revisions-abc-tree-spec-inheritance/kit-revisao-1280.jpg), [histórico](evidencias-kit-revisions-abc-tree-spec-inheritance/kit-historico-light-390.jpg), [ABC em árvore](evidencias-kit-revisions-abc-tree-spec-inheritance/abc-arvore-dark-390.jpg), [ficha efetiva](evidencias-kit-revisions-abc-tree-spec-inheritance/ficha-efetiva-1280.jpg)) |

**Limitações:** kit montado (estoque próprio de kit) e kits aninhados continuam fora; retirada avulsa de kit ("Saída do
kit") usa a composição vigente, registrada imediatamente em movimentos; a consolidação usa a hierarquia de hoje (não
existe histórico de hierarquia — reorganizações mudam o consolidado, nunca o valor próprio); a contagem de pedidos da
visão analítica por categoria continua somando as partes registrada e estimada; a ficha técnica não é exibida a
clientes (não há vitrine) e a herança não se aplica a kits; sem imagens e sem publicação em canais.
**Rollback (sem perda indevida):** reverter os commits de código. **Não** apagar revisões em bancos em uso: elas são o
registro de qual composição cada venda reservou, expediu e devolveu. Rollback de banco, se indispensável: remover as
constraint triggers de consistência e os triggers de captura/imutabilidade da linha, mantendo as tabelas de revisão e a
coluna `kitRevisionId` como histórico somente leitura — o código anterior volta a usar `InventoryKitComponent` e
ignora as revisões. Antes disso, conferir que nenhum pedido aberto usa revisão diferente da vigente (consulta por
`kitRevisionId` ≠ última revisão), pois o código anterior liberaria/expediria pela composição atual. Visão em árvore e
herança da ficha não gravam dados (nada a desfazer no banco).

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| Typecheck API e Web, `prisma:check`, build | OK |
| 118 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 256 suítes, 2146 testes (antes 252/2124) |
| Web | 161 arquivos, 1535 testes (antes 1526) |
| Integração real, APIs locais desligadas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas (igual) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 25. PDV nativo: caixa por operador e venda presencial (ECOM-20, 01/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `cfe0b9b` (PR #1255). Migração aditiva:
`20261210090000_pos_cash_register` (119 no total).

### Decisões

| Tema | Regra |
|---|---|
| Autoridade | A venda presencial **é um pedido de venda** (`channel = 'POS'`, `cashSessionId`) criado pela mesma rotina dos demais pedidos — reserva, baixa por envio, kits pela revisão vigente, custo/indicador de custo conhecido/categoria gravados na linha. Nenhum estoque paralelo |
| Atomicidade | Pedido, reservas, envio (saída de estoque) e pagamentos na **mesma transação**; constraint trigger diferida exige no commit pedido `FULFILLED` e soma dos pagamentos = total. CHECK: canal POS ⇔ sessão informada |
| Caixa | `CashRegisterSession` com uma sessão aberta por operador (índice parcial), fundo de troco, `openedAt`/`closedAt` carimbados pelo banco, fechamento com esperado, contado e diferença (CHECK `diferença = contado − esperado`); o banco recalcula o esperado (`nexo_cash_expected`) e recusa valor divergente; sessão fechada é imutável |
| Lançamentos | `CashMovement` (suprimento/sangria) e `PosPayment` imutáveis e aceitos só com a sessão aberta (trigger com `FOR SHARE` na sessão); sangria nunca torna a gaveta negativa (lock da sessão no serviço + verificação no banco) |
| Pagamentos | Dinheiro (com valor recebido e troco calculado), Pix, cartão, transferência, outro; uma linha de dinheiro por venda; troco só em dinheiro (CHECK) |
| Concorrência | Venda trava a sessão em modo compartilhado; fechamento trava exclusivo — venda concorrente com o fechamento entra no esperado ou é recusada com 409, nunca fica fora da conta (teste) |
| Idempotência | Abertura, lançamento e venda por chave + conteúdo (a venda confere itens e pagamentos no replay); fechamento repetido com a mesma contagem devolve o relatório |
| Fechamento cego | Operador vê quantidade e total vendido, mas não o esperado na gaveta antes de contar; após fechar, recebe o relatório completo |
| Papéis | ADMIN, MANAGER e STAFF operam o próprio caixa; preço manual e desconto só ADMIN/MANAGER; lista de sessões, relatório de qualquer sessão e fechamento de caixa de outro operador só ADMIN/MANAGER; VIEWER sem acesso. BFF com `rolesProcedure` e permissões `pos:operate`/`pos:supervise` |
| Financeiro | Os recebimentos ficam registrados no caixa (`PosPayment`) e o pedido aparece em pedidos, indicadores e curva ABC. **Não** geram `Charge`/`Payment`: a cobrança exige cliente e um pagamento único igual ao valor — integrar venda anônima e multiforma ao financeiro exige ADR (documentado como bloqueio) |

Tela `/pos` (menu "PDV (caixa)"): abertura com fundo de troco; busca por código de barras/SKU/nome com inclusão direta
quando há correspondência exata; carrinho com quantidades e alerta de disponibilidade; desconto apenas para supervisor;
pagamentos múltiplos com "Restante", valor recebido e troco; finalização com chave de idempotência; suprimento/sangria;
fechamento com confirmação e relatório; lista de sessões com diferença e relatório (supervisor).

### Achados da validação

- Triggers PL/pgSQL compartilhados entre tabelas referenciavam campos inexistentes na outra tabela (o PL/pgSQL avalia a
  expressão inteira) e a comparação do enum de situação falhava — separados por tabela e comparação por texto, antes do
  commit (pego pelos testes).
- Erros das guardas do banco chegavam como 500; passaram a 409 com mensagem própria (teste de corrida venda × fechamento).
- Botão "Buscar" do PDV tinha o mesmo nome acessível da busca global — renomeado para "Buscar produto" (`fix(web)`).
- Na primeira execução completa da API uma suíte falhou ao iniciar enquanto o build da Nest rodava em paralelo; a
  execução seguinte, isolada, passou integralmente (257 suítes).

### Evidências

| Evidência | Resultado |
|---|---|
| `pos.postgres.spec.ts`: abertura única e idempotente, moeda, visão cega × supervisor; venda atômica com kit, dinheiro + Pix e troco; replay; replay com outros pagamentos; soma ≠ total, falta de estoque, troco em Pix, recebido menor, preço/desconto por STAFF — nada gravado; desconto por gerente; suprimento/sangria com **sangrias concorrentes (1 vence)** e idempotência; guardas do banco (imutabilidade, pedido POS sem pagamento, canal sem sessão, pagamento de outra venda, CHECK de troco); fechamento com esperado/diferença, replay, recusa de venda e lançamento após o fechamento, fechamento forjado; **fechamento concorrente com vendas**; papéis, posse, isolamento por empresa, busca por código de barras, devolução e curva ABC sobre a venda do PDV | 7/7 (3 execuções) |
| BFF (`pos.test.ts`) e utilitários (`posCart.test.ts`) | 7 testes novos |
| Navegador (`nexo_dev`, operadora fictícia STAFF criada e removida após a captura): abertura com R$ 100,00; venda CABO-PP + FITA-ISOL = R$ 28,80 em dinheiro com R$ 100,00 recebidos (troco R$ 71,20); sangria R$ 20,00; fechamento cego com R$ 150,00 contados → esperado R$ 108,80, sobra R$ 41,20; administrador vê a sessão e o relatório | 0 px de rolagem em 36 combinações (3 telas × 6 larguras × 2 temas), sem erros de console ([JSON](evidencias-pdv-caixa/responsividade-lote25.json), [venda](evidencias-pdv-caixa/pos-venda-1280.jpg), [fechamento](evidencias-pdv-caixa/pos-fechamento-1280.jpg), [sessões](evidencias-pdv-caixa/pos-sessoes-1280.jpg), [PDV 390 escuro](evidencias-pdv-caixa/pos-dark-390.jpg)) |

**Limitações:** sem NFC-e, TEF/maquininha e modo offline; recebimentos do PDV fora de `Charge`/`Payment` (sem conciliação
financeira, contas a receber ou relatório financeiro); sem estorno/cancelamento de venda no caixa (a devolução
existente devolve o estoque, mas o reembolso não é lançado no caixa); sem seleção de cliente na tela (a API aceita);
sem comissões, metas por operador, impressão de comprovante e CRM; uma sessão por operador, sem conceito de terminal.
**Rollback (sem perda indevida):** reverter os commits. **Não** apagar sessões, lançamentos e pagamentos em bancos em uso —
são o registro do dinheiro recebido. Se indispensável no banco: remover as constraint triggers e triggers do PDV e o
CHECK de canal, mantendo as tabelas e `cashSessionId` como histórico somente leitura; os pedidos POS continuam pedidos
expedidos comuns (estoque e relatórios intactos).

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, Web `check`, `prisma:check`, `pnpm build` | OK |
| 119 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 257 suítes, 2153 testes (antes 256/2146) |
| Web | 163 arquivos, 1542 testes (antes 1535) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas (igual) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 26. Consolidação do PDV: cliente opcional, comprovante não fiscal e ADR financeira (ECOM-20, 01/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `197196e` (PR #1256). Migração aditiva:
`20261211090000_pos_no_duplicate_charge` (120 no total; somente uma guarda, nenhum dado alterado).

### Entregas

| Tema | Regra |
|---|---|
| Cliente opcional | Busca no PDV (`GET pos/customers`) só de clientes **ativos da empresa**, a partir de 2 caracteres, por nome ou telefone, devolvendo **apenas nome e final do telefone** (nunca e-mail ou documento). A venda aceita `customerId` opcional: inativo → 400, de outra empresa → 404; a chave da venda continua conferindo o cliente (replay com outro cliente → 409) |
| Comprovante não fiscal | `GET pos/sales/:id/receipt` montado **só com dados gravados** (itens e devoluções da linha, subtotal, desconto, pagamentos, valor recebido e troco, operador, cliente, data), número `PDV-XXXXXXXX` e aviso "Documento sem valor fiscal"; somente pedidos do canal POS; operador vê os da própria sessão, supervisor qualquer; leitura pura (reimpressão não grava nada) |
| Impressão | Tela com "Imprimir comprovante" após a venda e por venda no relatório da sessão; CSS de impressão para bobina de 80 mm com a cópia impressa em portal fora do diálogo |
| Autoridade financeira única | Venda do PDV já recebida no caixa **nunca** recebe cobrança: recusada no serviço de cobrança de pedido (ECOM-13) e por trigger em `Charge` (inserção ou troca de `salesOrderId`); a tela de pedidos não oferece "Gerar cobrança" para pedidos do PDV. Pedidos de outros canais seguem iguais |
| ADR 0005 (proposta) | [Integração financeira do PDV](../../architecture/adr/0005-pos-financial-integration.md): venda anônima, múltiplas formas, conciliação, reembolsos e estornos de caixa, invariantes contra duplicidade de receita, pagamento e estoque; recomendação "razão de recebimentos em duas fases". **Mudanças na arquitetura financeira continuam bloqueadas até a aprovação** |

### Correção de datas dos registros

As seções §6 a §25 e os lotes do §10.5 do Plano Mestre traziam datas posteriores ao dia real (02/12 a 10/12/2026). As
datas foram corrigidas pelo histórico do Git (data UTC do commit que registrou cada seção):

| Seções | Commit de registro | Data registrada antes | Data corrigida |
|---|---|---|---|
| §6–§7 (ECOM-05/12) | `688c5c9` 30/11 23:59 UTC | 01/12 | 30/11/2026 |
| §8–§11 (ECOM-14/04/16/18) | `80832c2`–`20f9bfa` 01/12 00:09–01:02 UTC | 01/12 | 01/12/2026 (sem mudança) |
| §12–§14 | `ea81771`, `ad0dae6` 01/12 01:42–01:53 UTC | 02/12 | 01/12/2026 |
| §15–§17 | `189cb65`, `f9d50f3` 01/12 04:01–04:10 UTC | 03/12 | 01/12/2026 |
| §18–§19 | `9b29222` 01/12 04:42 UTC | 04/12 | 01/12/2026 |
| §20 | `5381fa2` 01/12 10:30 UTC | 05/12 | 01/12/2026 |
| §21 | `aed34ed` 01/12 11:49 UTC | 06/12 | 01/12/2026 |
| §22 | `520823c` 01/12 14:42 UTC | 07/12 | 01/12/2026 |
| §23 | `8525ca6` 01/12 16:22 UTC | 08/12 | 01/12/2026 |
| §24 | `191b1df` 01/12 17:15 UTC | 09/12 | 01/12/2026 |
| §25 | `52748a8` 01/12 20:10 UTC | 10/12 | 01/12/2026 |

Mesma correção nas marcações "novo em dd/12" da matriz e nos "Lote de dd/12/2026" do Plano Mestre. As datas do
cronograma do Plano (semanas planejadas, ex.: 30/11–13/12) são previsões e foram mantidas. **Os nomes das pastas de
migração (`20261202…` a `20261211…`) não foram alterados**: são identificadores de ordem já registrados em
`_prisma_migrations` dos bancos; renomeá-los quebraria o histórico aplicado. Eles não representam a data de criação.
Novas migrações continuam numeradas após a última para preservar a ordem.

### Achados da validação

- Impressão (mídia `print` emulada): dentro do diálogo, transformações e overflow deslocavam e cortavam o comprovante;
  a cópia impressa passou a ser um portal no `body` e o restante da página é ocultado (`fix(web)`).
- Integração real: na primeira execução, a limpeza da suíte `privacy-exports-postgres` falhou por FK de
  `TimelineEvent` (corrida com gravação assíncrona de timeline, código não alterado neste lote); a suíte passou 3 vezes
  isolada e a execução completa seguinte passou (36/36).

### Evidências

| Evidência | Resultado |
|---|---|
| `pos.postgres.spec.ts` (+3): busca com dados mínimos, mínimo de 2 caracteres, inativos e outra empresa fora, VIEWER 403; venda com cliente, replay com outro cliente 409, inativo 400, outra empresa 404; comprovante com itens, pagamentos e troco, reimpressão sem escrita, posse (outro operador 404, gerente vê), isolamento, somente canal POS; cobrança de venda do PDV recusada no serviço e no banco (inserção e troca de vínculo), cobrança de pedido interno preservada | 10/10 (3 execuções, com `sales-orders`: 20/20) |
| BFF (`pos.test.ts`) e utilitários (`PosReceipt.test.ts`) | 3 testes novos |
| Navegador (`nexo_dev`, operadora fictícia STAFF criada e removida após a captura): venda R$ 18,90 em dinheiro (recebido R$ 50,00, troco R$ 31,10) para "Cliente Fictício Ltda"; comprovante PDV-XXXXXXXX com operador, cliente, itens, pagamentos e aviso não fiscal; impressão emulada com o restante da página oculto e comprovante em 302 px (≈ 80 mm) a partir do topo; relatório da sessão com vendas e comprovante por venda (administrador) | 0 px de rolagem em 36 combinações (3 telas × 6 larguras × 2 temas), sem erros de console ([JSON](evidencias-pdv-cliente-comprovante/responsividade-lote26.json), [cliente](evidencias-pdv-cliente-comprovante/pos-cliente-dark-390.jpg), [comprovante](evidencias-pdv-cliente-comprovante/pos-comprovante-light-1440.jpg), [impressão](evidencias-pdv-cliente-comprovante/pos-comprovante-impressao.jpg)) |

**Limitações:** sem cadastro rápido de cliente no PDV; comprovante sem dados fiscais da empresa (CNPJ/endereço) e sem
contador sequencial próprio (número derivado do pedido); recebimentos do PDV ainda fora do Financeiro, sem reembolso e
sem estorno de caixa (ADR 0005 pendente); sem NFC-e, TEF e modo offline.
**Rollback (sem perda indevida):** reverter os commits; a guarda é removida com
`DROP TRIGGER "Charge_refuses_pos_sales_order" ON "Charge"; DROP FUNCTION "charge_refuses_pos_sales_order"();` — sem
dados a desfazer (nenhum registro foi alterado). Cliente e comprovante não criam estruturas novas.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 120 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 257 suítes, 2156 testes (antes 257/2153) |
| Web | 164 arquivos, 1545 testes (antes 1542) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas (na segunda execução; ver achados) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 27. ADR 0005 fase 1: reembolsos compensatórios, estornos de caixa e recebidos do PDV no Financeiro (01/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `bd437ee` (PR #1257). ADR 0005 **aceita** pelo
proprietário (opção C em duas fases); somente a **fase 1** foi implementada. Migração aditiva:
`20261212090000_pos_refunds_cash_reversals` (121 no total).

### Entregas

| Tema | Regra |
|---|---|
| Composição no Finance (somente leitura) | Recebidos do PDV = pagamentos (dinheiro já líquido de troco) − reembolsos **confirmados** (pela data de confirmação); pendentes informados e **não** deduzidos. `/finance/overview` ganha `posReceipts`, `receivedByOrigin` e `totalReceivedAmountCents`; `/finance/charges/revenue-by-month` ganha `pos*` e `totalNetAmountCents` (campos existentes continuam só de cobranças); `/expenses/monthly-result` passa a somar cobranças + PDV com `revenueByOrigin`. Nada é escrito em `Charge`/`Payment`/`PaymentRefund`; venda do PDV nunca tem cobrança (guarda do §26), logo sem dupla contagem |
| Reembolso compensatório | `PosRefund` sempre ligado a uma devolução registrada (rotina existente de devoluções — estoque inalterado; supervisores registram devolução de venda do PDV pela tela do caixa). Limites: soma por devolução ≤ valor devolvido; soma por forma ≤ pago naquela forma; serviço + trigger com lock da venda (concorrência: 1 vence). Idempotente por chave + conteúdo; auditado |
| Dinheiro | Exige sessão de caixa **aberta** da empresa; confirmado na hora; reduz o esperado (nunca negativo); fechamento com o esperado recalculado pelo banco |
| Pix/cartão/transferência/outro | `PENDING_CONFIRMATION` até **confirmação manual** (com referência) ou cancelamento (com motivo), uma única vez; corrida confirmar × cancelar: um vence |
| Estorno de lançamento de caixa | `CashMovement` `REVERSAL` que referencia suprimento/sangria da mesma sessão aberta, mesmo valor, uma única vez (único no banco), sem deixar a gaveta negativa; estorno de estorno recusado; nada editado/apagado |
| Papéis | Reembolsos, confirmações, cancelamentos, estornos e registro de devolução pelo PDV: **somente ADMIN/MANAGER** (API e BFF); STAFF e VIEWER 403; outra empresa 404 |
| Tela | Relatório da sessão: "Devolução e reembolso" por venda (devolução → reembolso com máximo calculado e caixa aberto para dinheiro) e "Estornar" por lançamento; seção "Reembolsos aguardando confirmação"; resumo do caixa com estornos e reembolsos; Financeiro: "Recebidos por origem" (total e mês) |

### Investigação separada — falha intermitente em `privacy-exports-postgres`

O `DELETE` da `Organization` na limpeza falhava por `TimelineEvent_orgId_fkey` (o Prisma apontava a linha do
`deleteMany` de `TimelineEvent`, mas o log do PostgreSQL mostrou o `DELETE FROM "Organization"`). Um evento
`EXECUTION_EVENT` era gravado ~20 ms antes, depois da limpeza da timeline: o `ExecutionScheduler` (cron a cada 10 s, ciclo
global sobre todas as empresas) continuava um ciclo já iniciado após `app.close()`. **Correção** (commit próprio
`fix(execution)`): o agendador registra o ciclo em andamento, não inicia novos durante o desligamento e o aguarda em
`onModuleDestroy` (limite de 30 s com aviso) — comportamento normal inalterado. Duas organizações órfãs deixadas em
`integ_clean` pela falha anterior foram removidas. Depois: integração completa 2 vezes (36/36) e a suíte isolada 5 vezes
(16/16).

### Achados da validação

- Carteira do Financeiro respondia 500 no BFF para qualquer empresa com cobrança gerada de pedido de venda (ECOM-13):
  o contrato estrito não conhecia `salesOrderId` (defeito anterior a este lote, exposto pela validação visual) —
  campo aceito, com teste de contrato (`fix(web)`).
- Após registrar reembolso, a fila de pendentes e os totais não se atualizavam — consultas dependentes invalidadas
  (`fix(web)`).
- O gatilho do banco roda antes dos CHECKs: um reembolso em dinheiro sem sessão é recusado pelo gatilho (limite) ou
  pelo CHECK — em ambos os casos nada é gravado (teste ajustado para não depender da ordem).

### Evidências

| Evidência | Resultado |
|---|---|
| `pos-refunds.postgres.spec.ts`: papéis (STAFF/VIEWER 403, outra empresa 404); devolução pela rotina existente (estoque +2); limites por forma e por devolução, dinheiro sem sessão, sessão em forma não dinheiro, forma inválida; **reembolsos em dinheiro concorrentes (1 vence)** e esperado do caixa reduzido; idempotência e chave com outros dados; devolução de outra venda; fila de pendentes; confirmação idempotente; **confirmar × cancelar concorrentes (1 vence)**; imutabilidade no banco; estornos de suprimento e sangria (esperado), replay, único, estorno de estorno, valor divergente recusado no banco; fechamento com esperado = 10.000 e diferença 0 após venda, reembolso e estornos; reembolso/estorno após fechamento 409; composição no Finance e no resultado mensal por origem, pendente informado e não deduzido, nada escrito em `Charge`/`Payment`, isolamento | 6/6 (3 execuções; com `pos.postgres`: 16/16) |
| `execution.scheduler.spec.ts` (desligamento gracioso) | 3/3 |
| BFF (`pos.test.ts`, `finance.received-by-origin.test.ts`, contrato da carteira) e utilitários (`PosRefunds.test.ts`) | 6 testes novos |
| Conciliação no `nexo_dev` (dados fictícios): recebido PDV R$ 236,70 − reembolsos confirmados R$ 151,20 = R$ 85,50 (igual à tela); 0 cobranças em pedidos do PDV; 0 reembolsos acima da devolução ou do pago na forma; 0 sessões fechadas com esperado divergente do recalculado | OK |
| Navegador (`nexo_dev`, operadora fictícia STAFF criada e removida): venda R$ 37,80 (dinheiro + Pix), devolução de 2 unidades, reembolso em dinheiro do caixa aberto (confirmado) e Pix pendente, confirmação manual com referência, estorno de suprimento, "Recebidos por origem" com cobranças R$ 428,60 + PDV R$ 85,50 = R$ 514,10 | 0 px de rolagem em 36 combinações (3 telas × 6 larguras × 2 temas), sem erros de console ([JSON](evidencias-pdv-reembolsos-estornos/responsividade-lote27.json), [reembolso](evidencias-pdv-reembolsos-estornos/reembolso-1280.jpg), [caixa com estorno](evidencias-pdv-reembolsos-estornos/caixa-estorno-1280.jpg), [pendentes](evidencias-pdv-reembolsos-estornos/pendentes-1280.jpg), [Financeiro](evidencias-pdv-reembolsos-estornos/financeiro-origem-light-1440.jpg)) |

**Limitações:** conciliação de Pix/cartão manual (sem extrato/adquirente — fase 2); recebidos por mês usam o mês UTC,
como o relatório existente; reembolso em dinheiro sai de qualquer caixa aberto escolhido pelo supervisor (o operador vê
no fechamento); sem estorno de pagamento de venda (correção é devolução + reembolso); sem razão único de recebimentos,
taxas e repasses (fase 2); sem NFC-e, TEF e modo offline.
**Rollback (sem perda indevida):** reverter os commits de código. **Não** apagar reembolsos e estornos em bancos em uso —
são o registro do dinheiro devolvido. Se indispensável no banco: remover o trigger `PosRefund_guard`, restaurar
`cash_movement_guard` e `nexo_cash_expected` da migração `20261210090000` (o esperado de sessões futuras deixaria de
considerar reembolsos e estornos — só faça sem sessões abertas), mantendo `PosRefund` e a coluna `reversesMovementId`
como histórico somente leitura. A composição no Finance é só leitura: reverter o código basta.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 121 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 259 suítes, 2165 testes (antes 257/2156) |
| Web | 166 arquivos, 1551 testes (antes 1545) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas — 2 execuções completas; `privacy-exports` 5/5 isolada |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 28. ADR 0005 fase 2: razão único de recebimentos, conciliação paralela e liquidação manual (01/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `9b87cc4` (PR #1258). Fase 2 autorizada pelo
proprietário. Migração aditiva: `20261213090000_financial_receipts_ledger` (122 no total), com backfill.

### Entregas

| Tema | Regra |
|---|---|
| Entradas imutáveis | `FinancialReceiptEntry`, uma por documento de origem (único por empresa, tipo e id): pagamento de cobrança, estorno e reversão de estorno de cobrança, pagamento do PDV e reembolso confirmado do PDV. Valor positivo; o tipo dá o sinal; moeda, forma e data do fato. UPDATE recusado; inserção só com documento verificado na mesma empresa (valor, data, forma, moeda) |
| Integração transacional | Gravação por trigger na **mesma transação** do documento — cobre `payCharge`, Stripe, pagamentos manuais, venda e reembolso do PDV sem alterar os serviços. Venda recusada (pagamentos ≠ total) e reembolso cancelado/pendente não deixam entrada; replay idempotente não duplica |
| Documentos preservados | Contratos de `Charge`/`Payment`/`PaymentRefund` mantidos; só os campos que o razão registra ficaram imutáveis no banco (nenhum código os alterava; observações e referências continuam editáveis). Caixa e estoque inalterados |
| Backfill verificado | `nexo_ledger_backfill(org?)`: somente documentos com vínculos válidos na mesma empresa, valor positivo e moeda de 3 letras; idempotente (NOT EXISTS por origem); executado na migração e reexecutável com segurança |
| Conciliação paralela | Documentos (regra atual dos KPIs) × razão por origem, no histórico e por mês (fuso da empresa); verificações por documento: sem entrada (5 tipos), entrada sem documento correspondente, venda do PDV com cobrança; totais por moeda. `MATCHED` só sem nenhuma diferença |
| Troca dos KPIs | Fonte por empresa (`LEGACY` padrão). `LEDGER` só por ADMIN e só com conciliação integral `MATCHED` (instantâneo guardado, auditoria `LEDGER_KPI_SOURCE_CHANGED`); **divergência recusa a troca, devolve o relatório e audita `LEDGER_KPI_SWITCH_BLOCKED`**; volta para `LEGACY` a qualquer momento (rollback sem perda). Visão geral, receita por mês e resultado mensal informam `kpiSource` |
| Liquidação manual | `ReceiptSettlement` para Pix/cartão/transferência/outro: bruto = recebido, taxa (0 ≤ taxa ≤ bruto), líquido = bruto − taxa, data do crédito (não antes do recebimento, não no futuro), referência do extrato; uma ativa por recebimento (índice parcial, corrida: 1 vence); anulação única com motivo e nova liquidação; idempotente; ADMIN/MANAGER |
| Relatório | Por origem e moeda: vendas brutas (PDV: total das vendas; cobranças: quitado), recebido, reembolsos (estornos − reversões), líquido, taxas, líquido após taxas, liquidado e pendente de liquidação |
| Tela | `/financial-ledger` "Razão e conciliação" (finance:read): resumo do mês, conciliação com escopo (histórico/mês), troca da fonte dos KPIs (ADMIN, com confirmação), fila de liquidação e anulação; "Recebidos por origem" mostra a fonte |

### Conciliação dos bancos locais (antes de qualquer troca)

| Banco | Empresas | Conciliadas | Divergentes | Entradas do backfill |
|---|---|---|---|---|
| `nexo_dev` | 1 | 1 | 0 | 21 (1 pagamento de cobrança, 12 pagamentos e 8 reembolsos do PDV) |
| `postgres` (testes) | 40 | 40 | 0 | 18 (9 pagamentos, 6 estornos, 3 reversões) |
| `integ_clean` | 0 (limpo) | — | — | 0 |

Sem divergências: a troca dos KPIs ficou liberada e foi exercitada no `nexo_dev` (fonte `LEDGER`), com os mesmos valores
exibidos (R$ 428,60 em cobranças + R$ 85,50 do PDV). O bloqueio por divergência foi validado no teste (pagamento
histórico sem entrada → `DIVERGED`, troca recusada com o relatório; backfill verificado resolve). Relatório em
[conciliacao-bancos-locais.json](evidencias-razao-recebimentos/conciliacao-bancos-locais.json).

### Achados da validação

- `payment-refunds-postgres.integration.spec.ts` retroagia `paidAt` de um pagamento já registrado por UPDATE direto —
  operação que nenhum código faz e que agora o banco recusa (o razão a registrou). O fixture passou a criar o pagamento
  já com a data do mês anterior; a verificação do teste não mudou (commit `test(integration)` próprio).
- Conciliação no celular: tabela com rolagem interna e contagens quebradas — cartões empilhados (`fix(web)`).

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-ledger.postgres.spec.ts`: entrada por documento na mesma transação (cobrança, estorno, reversão, PDV dinheiro/Pix, reembolso em dinheiro, Pix pendente → confirmado; cancelado sem entrada); replay sem duplicar; venda recusada sem entrada; imutabilidade, unicidade, entrada forjada e de outra empresa recusadas; campos do pagamento/estorno imutáveis; conciliação MATCHED → pagamento histórico sem entrada → DIVERGED com amostra → troca recusada e auditada → backfill (1, depois 0) → MATCHED no mês e no histórico; troca só por ADMIN, idempotente, **valores idênticos** em visão geral, resultado mensal e série mensal nos dois modos, volta ao legado; liquidação (dinheiro recusado, taxa acima do bruto, data anterior, STAFF 403, **liquidações concorrentes 1 vence**, imutável, anulação idempotente, nova liquidação, replay e chave com outros dados); relatório com bruto/recebido/reembolsos/taxas/líquido/pendente; isolamento | 6/6 (3 execuções; com `pos*`: 22/22) |
| BFF (`ledger.test.ts`) e utilitários (`FinancialLedgerPage.test.ts`) | 9 testes novos |
| Navegador (`nexo_dev`, dados fictícios): conciliado (cobranças R$ 428,60; PDV R$ 236,70 − R$ 151,20), troca para o razão, liquidação Pix de R$ 18,90 com taxa R$ 0,57 (líquido R$ 18,33), resumo do PDV: bruto R$ 236,70, líquido R$ 85,50, taxas R$ 0,57, líquido após taxas R$ 84,93, 3 aguardando liquidação | 0 px de rolagem em 36 combinações (3 telas × 6 larguras × 2 temas), sem erros de console ([JSON](evidencias-razao-recebimentos/responsividade-lote28.json), [conciliação](evidencias-razao-recebimentos/conciliacao-light-390.jpg), [resumo](evidencias-razao-recebimentos/resumo-1280.jpg), [liquidação](evidencias-razao-recebimentos/liquidar-1280.jpg)) |

**Limitações:** sem conciliação automática com extratos/repasses (exigiria integração externa); taxas só em recebimentos
(estornos não liquidam); dashboard executivo e total gasto por cliente continuam pelos documentos (fora da troca);
receita por mês do Financeiro segue em mês UTC (como antes), relatório do razão em mês do fuso da empresa.
**Rollback (sem perda indevida):** 1) imediato: voltar a fonte dos KPIs para `LEGACY` pela tela/API (o razão continua
sendo gravado). 2) Reverter o código. 3) Banco, se indispensável: remover os triggers de gravação
(`Payment_ledger_record`, `PaymentRefund_ledger_record`, `PosPayment_ledger_record`, `PosRefund_ledger_record`) e as guardas
de campos (`Payment_ledger_fields_guard`, `PaymentRefund_ledger_fields_guard`), mantendo `FinancialReceiptEntry`,
`ReceiptSettlement` e `FinancialLedgerSetting` como histórico somente leitura. **Não** apagar entradas nem liquidações em
bancos em uso. Para reativar, recriar os triggers e rodar `nexo_ledger_backfill()` (idempotente) seguido da conciliação.

### Validação final do lote (01/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 122 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| API (PostgreSQL 55439) | 260 suítes, 2171 testes (antes 259/2165) |
| Web | 168 arquivos, 1559 testes (antes 1551) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (após o ajuste do fixture) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 29. Auditoria financeira ponta a ponta e endurecimento (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `2a9f657` (PR #1260). Sem migração nova (122 no total).
Relatório completo, com classificação P0–P3, evidências, riscos e critérios de prontidão:
[2026-12-02-auditoria-financeira-e2e.md](2026-12-02-auditoria-financeira-e2e.md).

### Resultado

| Severidade | Encontrados | Corrigidos | Abertos |
|---|---|---|---|
| P0 | 0 | — | 0 |
| P1 | 1 | 1 | 0 |
| P2 | 6 | 6 | 0 |
| P3 (riscos documentados) | 6 | — | 6 |

### Correções (todas com teste de regressão)

| ID | Sev. | Correção |
|---|---|---|
| D6 | P1 | Centro do cliente voltava "Não foi possível carregar" para qualquer cliente com cobrança: o contrato estrito do BFF não conhecia `Charge.salesOrderId` (desde ECOM-13) |
| D1 | P2 | Devolução unidade a unidade creditava R$ 9,96 de R$ 9,98 pagos: crédito acumulado por linha e resíduo do desconto na última devolução |
| D2 | P2 | Receita por mês (documentos, razão e PDV) agrupada no fuso da empresa, não em UTC |
| D3 | P2 | Total gasto pelo cliente inclui compras no PDV (recebido − reembolsos confirmados) |
| D4 | P2 | Painel executivo inclui o PDV; gráfico de 12 meses por data de pagamento/estorno no fuso da empresa |
| D5 | P2 | "Recebidos por origem" usa o mês corrente da empresa (API), não o mês UTC do BFF |
| D7 | P2 | Conciliação compara também por forma de pagamento e moeda (erros que se compensam bloqueiam a troca dos KPIs); a tela lista as divergências |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-audit.postgres.spec.ts`: O.S., pedido de venda, venda anônima no PDV com desconto e pagamento misto, devoluções em partes, reembolsos (dinheiro da sessão aberta, cartão pendente → confirmado), excesso recusado, estorno de suprimento, fechamento de caixa, liquidação com e sem taxa, conciliação por empresa/moeda/forma/período, troca dos KPIs com valores idênticos (inclusive após a troca), fuso, total gasto e painel, concorrência, replays e isolamento entre empresas | 8/8 (3 execuções) |
| Migração com histórico (banco isolado: dados do `nexo_dev` + 24 meses fictícios, 240 pagamentos, 40 estornos, 10 reversões) | 311 entradas de backfill, MATCHED no histórico e nos 25 meses ([JSON](evidencias-auditoria-financeira/conciliacao-mensal.json)) |
| Rollback e reativação ([rollback](evidencias-auditoria-financeira/rollback-razao.sql), [reativação](evidencias-auditoria-financeira/reativar-razao.sql)) | Pagamento durante o rollback → DIVERGED e troca bloqueada; reativação completa 1 entrada → MATCHED; guardas ativas; backfill repetido 0 ([ciclo](evidencias-auditoria-financeira/ciclo-rollback.json)) |
| Navegador (`nexo_dev`): painel executivo, Financeiro, razão, PDV e centro do cliente | 60 combinações (5 telas × 6 larguras × 2 temas): 0 px de rolagem horizontal, tema correto, sem erros de console após a correção D6. Painel "Recebido na semana" R$ 514,10 = Financeiro (R$ 428,60 cobranças + R$ 85,50 PDV); total gasto do cliente R$ 485,30 = R$ 428,60 + R$ 56,70 do PDV (conferido em SQL) ([valores](evidencias-auditoria-financeira/valores-exibidos-lote29.json), [responsividade](evidencias-auditoria-financeira/responsividade-lote29.json), [cliente](evidencias-auditoria-financeira/cliente-dark-1440.jpg), [painel](evidencias-auditoria-financeira/painel-executivo-light-390.jpg)) |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 122 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação (agora também por forma e moeda) dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 261 suítes, 2179 testes (antes 260/2171) |
| Web | 168 arquivos, 1562 testes (antes 1559) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

## 30. Estabilização financeira e preparação para produção (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `8ea207c` (PR #1261). Plano Mestre V2.2. Sem migração
nova (122 no total). Checklist: [2026-12-02-checklist-homologacao-producao-financeiro.md](2026-12-02-checklist-homologacao-producao-financeiro.md).

### Riscos da auditoria §29

| ID | Situação | Como |
|---|---|---|
| R1 | Resolvido | Semana do painel começa no domingo 00:00 do fuso da empresa (`weekStartsIn`/`zonedMidnight`, seguros no horário de verão); a semana anterior comparável usa a mesma regra |
| R2 | Resolvido | Só a moeda da empresa (`Organization.currency`) é somada no painel, total gasto, visão geral, estatísticas de cobrança, receita por mês e resultado mensal; outras moedas vêm em `otherCurrencies`, sem conversão, e a tela avisa |
| R3 | Dependência externa | Conciliação automática com extratos/repasses de adquirentes — integração, credenciais e decisão do proprietário |
| R4 | Dependência externa | Taxas de estorno/chargeback — com a integração de adquirente |
| R5 | Resolvido | Autoridade financeira única (`receipts-authority`): lê a fonte escolhida em `kpiSource`, lê a outra em paralelo e informa `reconciled`; divergência gera sinal `PARALLEL_DIVERGENCE`, nunca troca automática |
| R6 | Preservado | Pedido faturado e não pago muda o monitor comercial, não os recebimentos (teste em PostgreSQL real) |

### Entregas

| Item | Detalhe |
|---|---|
| Autoridade financeira | Documentos (pagamentos, estornos e reversões de cobrança; pagamentos e reembolsos confirmados do PDV) ou razão, por origem e moeda, para período, cliente ou mês no fuso da empresa |
| Painel executivo | Recebido na semana, comparação, receita paga, parcela do PDV e gráfico de 12 meses pela autoridade; novo campo `financialAuthority` (fonte, moeda, `reconciled`, outras moedas). **`paidRevenueInCents` passa a ser recebido líquido** (antes: valor das cobranças PAID) |
| Total gasto pelo cliente | Líquido pela autoridade; campo `spending` com fonte, moeda, `reconciled` e outras moedas |
| Financeiro e resultado mensal | Visão geral, receita por mês, estatísticas e resultado mensal na moeda da empresa, com `currency`, `otherCurrencies` e `reconciled` |
| Monitor do razão | `GET /finance/ledger/monitor` (ADMIN/MANAGER) e `POST /finance/ledger/monitor/check` (ADMIN): 8 gatilhos de gravação/guarda, conciliação completa e sinais de falha (`RECORDING_REJECTED`, `IMMUTABLE_VIOLATION`, `PARALLEL_DIVERGENCE`); agendamento a cada 30 min (`DISABLE_LEDGER_MONITOR_SCHEDULE`); `AuditEvent` `LEDGER_MONITOR_ALERT`/`LEDGER_MONITOR_RESOLVED` só na mudança de estado; nunca troca a fonte |
| Falhas de gravação | O filtro de exceções classifica os erros dos gatilhos do razão e conta por empresa, sem expor o texto na resposta |
| Web | Seção "Monitoramento do razão" (com "Verificar agora" só para ADMIN), aviso de divergência/outras moedas no painel e em "Recebidos por origem"; contratos do BFF aceitam os novos campos (antes recusariam) |
| Documentação | Checklist de homologação/produção, relatório §29 (R1–R6), ADR 0005 |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-stabilization.postgres.spec.ts` (PostgreSQL real): semana no fuso, moeda separada, R6, valores idênticos entre documentos e razão (painel, gráfico, total gasto, visão geral, série mensal) com `reconciled = true`, gatilho desativado → alerta auditado → divergência sinalizada sem troca → reativação + backfill → resolvido, histórico preservado | 5/5 |
| Ciclo com os scripts versionados em banco isolado (122 migrações do zero) | `rollback-razao.sql` → `RECORDING_DISABLED` (2 de 8 gatilhos) e alerta; pagamento sem entrada → troca bloqueada; `reativar-razao.sql` → OK e resolvido; 2 transições auditadas ([JSON](evidencias-auditoria-financeira/ciclo-monitor-lote30.json)) |
| Testes unitários | Autoridade (moedas, divergência, mês no fuso), semanas/horário de verão, classificação de falhas, monitor (estados, auditoria, opt-out), filtro de exceções, painel, cliente, resultado mensal; Web: contratos, roteador do monitor, avisos |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 122 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 265 suítes, 2202 testes (antes 261/2179) |
| Web | 169 arquivos, 1567 testes (antes 168/1562) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (Redis local ativo; sem ele as suítes de fila esperam até o tempo limite) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |
| Navegador (`nexo_dev`, KPIs no razão): painel, Financeiro, razão, PDV e centro do cliente, 320–1920 px, claro/escuro | 60 combinações, 0 px de rolagem, tema correto, sem erros de console; valores iguais aos da §29 (painel R$ 514,10, total gasto R$ 485,30); monitor "Tudo certo", 8 de 8 gatilhos ([responsividade](evidencias-auditoria-financeira/responsividade-lote30.json), [monitor](evidencias-auditoria-financeira/monitor-razao-light-1440-lote30.jpg), [celular escuro](evidencias-auditoria-financeira/monitor-razao-dark-390-lote30.jpg)) |

Resíduo conhecido (fora de R1): a janela "hoje" dos alertas do painel (`fetchAlerts`) ainda usa o fuso do servidor — **corrigido na §31**.

## 31. Relatórios financeiros e consolidação operacional (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `250be3c` (PR #1262). Plano Mestre V2.2. Uma migração nova
(`20261214090000_financial_alert_settings`, 123 no total). Checklist atualizado:
[2026-12-02-checklist-homologacao-producao-financeiro.md](2026-12-02-checklist-homologacao-producao-financeiro.md) (seção 9).

### Entregas

| Item | Detalhe |
|---|---|
| CSV do razão de recebimentos | `GET /finance/ledger/exports/entries` (ADMIN/MANAGER): mês **ou** intervalo de datas locais (até 366 dias), filtro de origem; uma linha por entrada, data no fuso da empresa, natureza, forma, moeda, valor decimal e **valor em centavos com sinal** (reembolsos/estornos negativos), situação da liquidação ativa (taxa, líquido, referência), IDs de documento. Soma da coluna = líquido recebido do resumo do razão |
| CSV das liquidações | `GET /finance/ledger/exports/settlements`: por data de liquidação, ativas e anuladas (motivo e data da anulação), bruto/taxa/líquido |
| Segurança e volume | `csvCell` neutraliza células iniciadas por `= + @ -` ou tab/CR/LF; números negativos ficam numéricos; UTF-8 com BOM e CRLF; leitura em lotes por chave `(occurredAt, id)` (2.000), limite de 50.000 linhas verificado **antes** de ler (400 acima disso); `AuditEvent` `FINANCIAL_LEDGER_EXPORTED` com escopo e número de linhas |
| Alertas configuráveis | `GET /finance/ledger/alerts` (ADMIN/MANAGER) e `POST /finance/ledger/alerts/settings` (ADMIN): recebimentos Pix/cartão/transferência sem liquidação ativa há mais de N dias (padrão 7) e reembolsos do PDV `PENDING_CONFIRMATION` há mais de M dias (padrão 3), contagem e valor por moeda, 20 mais antigos; limites em `FinancialAlertSetting` (CHECK 1–365 no banco), mudança auditada com antes/depois (`FINANCIAL_ALERT_SETTINGS_CHANGED`) |
| Relatório de caixa | `GET /commerce/pos/reports/cash` e `/cash/export` (ADMIN/MANAGER): sessões abertas no período local (até 92 dias), filtro por operador, totais por moeda, por operador e por sessão (paginado, 50): vendas, recebido por forma, troco, suprimentos, sangrias, **estornos de movimento**, **reembolsos em dinheiro da gaveta**, reembolsos das vendas (confirmados/pendentes/cancelados), esperado/contado/**diferença de fechamento**, esperado atual das sessões abertas; conferência com o razão (`ledgerCheck`); CSV auditado (`CASH_REPORT_EXPORTED`, até 5.000 sessões) |
| Alertas diários do painel | `fetchAlerts` usa o dia do fuso da empresa (`dayBoundsIn`, seguro no horário de verão) — resíduo da §30 resolvido |
| Web | "Razão e conciliação": seção de alertas (limites editáveis só por ADMIN) e "Arquivos para o contador"; PDV (supervisores): "Relatório de caixa por operador" com período, operador, paginação e CSV. BFF valida nomes de arquivo por expressão regular e fecha os contratos |
| Autoridade, moedas e histórico | Os relatórios só **leem** documentos e razão; nenhum valor é convertido entre moedas; nenhuma escrita em registros financeiros (a única tabela nova guarda limites de alerta) |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-reports.postgres.spec.ts` (PostgreSQL real, HTTP): permissões (STAFF/VIEWER 403, limites só ADMIN), isolamento entre empresas, CSV conferido com o resumo do razão, sinal dos reembolsos, hora local, guarda de fórmula, lotes de 2 = mesmo arquivo, período inválido/longo, liquidações ativas e anuladas, alertas (padrão e reconfigurado, CHECK do banco, auditoria), relatório de caixa (valores, operador, página 2, isolamento, CSV `98.5`/`98`/`-0.5`), imutabilidade e conciliação MATCHED | 7/7 |
| Ensaio de homologação sintético em banco isolado (123 migrações do zero, 30.000 pagamentos + 60 sessões de PDV fictícios; [script](evidencias-auditoria-financeira/homologacao-sintetica-lote31.js), [JSON](evidencias-auditoria-financeira/homologacao-sintetica-lote31.json)) | CSV de 30.000 linhas (7,7 MB) em ~3 s, soma = líquido do razão (R$ 13.557.150,00), arquivo idêntico com lotes de 777, 0 células de fórmula sem guarda; liquidações 280 ativas + 20 anuladas; período > 366 dias → 400; outra empresa vê só as suas 500; alertas em ~20 ms (18.116 atrasados = contagem direta no banco); caixa: 60 sessões em 2 páginas, 6 operadores, diferença −R$ 7,90 em 41 sessões (= esperado), pagamentos do PDV = razão; entradas e liquidações inalteradas, conciliação MATCHED; 3 + 1 + 1 exportações/alterações auditadas |
| Navegador (`nexo_dev`): alertas, exportações e relatório de caixa, 320/390/1440 px, claro/escuro | 0 px de rolagem horizontal, sem erros; downloads com nome da API e BOM ([responsividade](evidencias-auditoria-financeira/responsividade-lote31.json), [alertas](evidencias-auditoria-financeira/razao-alertas-light-1440-lote31.jpg), [caixa](evidencias-auditoria-financeira/pdv-relatorio-caixa-light-1440-lote31.jpg), [caixa celular escuro](evidencias-auditoria-financeira/pdv-relatorio-caixa-dark-390-lote31.jpg)) |
| Testes unitários | `decimal`, limite de linhas sem leitura, arquivo vazio, `dayBoundsIn` (dias de 23 h/25 h), `localDateRange`, `localDateTime`, janela "hoje" do painel em Asia/Tokyo; Web: contratos, roteadores (papéis, encaminhamento, nomes de arquivo), validação de período e limites |

Também corrigido: o JSON de evidência `ciclo-monitor-lote30.json` começava com uma linha de log e não era JSON válido.

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 123 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 267 suítes, 2216 testes (antes 265/2202) |
| Web | 170 arquivos, 1573 testes (antes 169/1567) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (Redis local ativo) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

Implantação em homologação e ativação em produção **continuam bloqueadas** até aprovação explícita do proprietário.

## 32. Automação financeira e consolidação dos diagnósticos (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `9d07fc2` (PR #1263). Plano Mestre V2.2. Uma migração nova
(`20261216090000_financial_report_schedule`, **124** no total). Checklist atualizado:
[2026-12-02-checklist-homologacao-producao-financeiro.md](2026-12-02-checklist-homologacao-producao-financeiro.md) (seção 10).
Proposta contábil: [ADR 0006](../../architecture/adr/0006-fees-in-monthly-financial-result.md) (AUD-22, **proposta**, nenhuma regra alterada).

### Entregas

| Item | Detalhe |
|---|---|
| Agenda de relatórios (AUD-24) | `FinancialReportSchedule` por empresa: desligada por padrão; DIÁRIO/SEMANAL (dia da semana)/MENSAL (dia 1–28), hora local, conteúdo (resumo, alertas, diagnósticos), "não enviar se não houver movimento"; CHECK no banco. `GET/PUT /finance/ledger/report-schedule` (ver: ADMIN/MANAGER; alterar: ADMIN), `POST …/preview`, `GET …/runs`; mudança auditada (`FINANCIAL_REPORT_SCHEDULE_CHANGED`, antes/depois) |
| Destinatários e preferências | `FinancialReportRecipient` (até 20): só ADMIN/MANAGER **ativos da mesma empresa** (serviço + trigger no banco); por pessoa: no app, e-mail, alertas imediatos do razão. Reverificado na entrega (desativado → `NOT_ELIGIBLE`) |
| Infraestrutura existente | Agendador (`@Cron` a cada 10 min) só **enfileira** na `OperationalOutboxEvent` (chave `financial-report:<período>`, `skipDuplicates`); o `OutboxWorker` existente entrega a um **consumidor interno** registrado (`OutboxHandlerRegistry`) — tipos internos nunca vão para webhooks; tentativas, espera exponencial e falha definitiva da Outbox valem sem mudança. Entrega por `NotificationsService` (idempotente por `eventKey`), tipo `FINANCIAL_REPORT`/`FINANCIAL_LEDGER_ALERT`, rota `/financial-ledger` |
| Idempotência e congelamento | Uma `FinancialReportRun` por empresa e período (único), conteúdo **congelado** na primeira tentativa (reenvio igual mesmo que entrem pagamentos depois); `FinancialReportDelivery` única por execução, pessoa e canal; notificação com `eventKey` por execução e pessoa. Ativar não envia períodos passados (`activeSince`) |
| Períodos no fuso | Diário = dia local anterior; semanal = 7 dias locais até o dia do envio; mensal = mês anterior; horário de verão seguro (`zonedAt`/`localParts`) |
| Alertas imediatos | Transição do monitor do razão (§30) enfileira, na mesma transação do `AuditEvent`, um evento só se alguém optou por alertas imediatos |
| E-mail | Porta `FinancialReportMailer` com implementação **desligada** (`DisabledFinancialReportMailer`): preferência de e-mail registra `EMAIL_DISABLED`; nada sai do sistema |
| Privacidade | Mensagens só com totais, contagens e códigos; sem nome, e-mail ou documento de cliente; erros da Outbox saneados |
| Diagnósticos (AUD-33) | `FinancialDiagnosticsService` lê a autoridade canônica (monitor do razão, conciliação, alertas): gravação desligada (crítico), conciliação divergente (crítico se KPIs já leem o razão), falhas de gravação, liquidações atrasadas e reembolsos do PDV pendentes, por moeda. Entram em `/internal/operational-diagnostics` e nos sinais operacionais (próxima ação com rota `/financial-ledger` ou `/pos`); cache de 60 s; falha vira um único achado `FINANCIAL_DIAGNOSTICS_UNAVAILABLE` sem derrubar o diagnóstico |
| Web | "Razão e conciliação" → "Relatórios agendados": frequência/dia/hora, conteúdo, destinatários com canais (e-mail marcado como desligado neste ambiente), prévia, últimas execuções e itens pendentes da Outbox; edição só ADMIN |
| Taxas no resultado (AUD-22) | ADR 0006 **proposta**: opções A–D com exemplo numérico; recomendação B (linha aditiva pela data da liquidação, anulação como lançamento inverso); achado: anular liquidação muda as taxas de um mês passado no resumo do razão. Nada implementado |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-automation.postgres.spec.ts` (PostgreSQL real, HTTP, `OutboxWorker` real com webhook que falha se chamado) | 8/8: permissões (STAFF 403, só ADMIN altera), validações e trigger/CHECK do banco, sem envio retroativo, 5 enfileiramentos concorrentes → 1 evento, falha na 1ª tentativa → RETRY e entrega na 2ª com conteúdo congelado, limites no fuso (São Paulo) e moedas separadas, entregas por canal (e-mail `EMAIL_DISABLED`), privacidade, 3 entregas concorrentes idempotentes, desativado → `NOT_ELIGIBLE`, agenda desligada, outra empresa isolada, alertas imediatos só para quem optou, diagnósticos/sinais (crítico sob LEDGER, cache, isolamento, indisponível), entradas e liquidações inalteradas e MATCHED |
| Testes unitários | Próximo envio/período (diário, semanal, mensal, horário de verão em Nova York, Tóquio × São Paulo, fuso inválido), mensagem determinística, roteamento da Outbox (interno, sem webhook; erro saneado), monitor enfileira só com opt-in; Web: contratos, papéis do BFF, descrição da agenda |
| Navegador (`nexo_dev`): seção "Relatório financeiro automático" com prévia, 320/390/1440 px, claro/escuro | 0 px de rolagem horizontal, sem erros; prévia "Relatório financeiro semanal — 23/11/2026 a 29/11/2026" pela fonte razão ([responsividade](evidencias-auditoria-financeira/responsividade-lote32.json), [desktop claro](evidencias-auditoria-financeira/razao-relatorio-automatico-light-1440-lote32.jpg), [celular escuro](evidencias-auditoria-financeira/razao-relatorio-automatico-dark-390-lote32.jpg)) |

Observação pré-existente (não alterada): `/internal/operational-signals` declara `@Roles('ADMIN','OPERADOR','FINANCEIRO')`, mas
`OPERADOR`/`FINANCEIRO` não existem em `UserRole`; na prática só ADMIN acessa. Corrigir exige decisão de quem deve ver os sinais. **Correção (§33): a observação estava errada — o `RolesGuard` traduz os aliases para MANAGER/STAFF/VIEWER, que acessavam e viam sinais financeiros; corrigido na §33.**

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 124 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 269 suítes, 2234 testes (antes 267/2216) |
| Web | 171 arquivos, 1577 testes (antes 170/1573) |
| `packages/common` | 5 testes (rota `/financial-ledger` aceita nas notificações) |
| Integração real, APIs locais paradas antes, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (Redis local ativo) |
| Segurança: dependências, `src/auth` | 12 + 167 testes |

Envio de e-mail externo continua desligado. Implantação em homologação e ativação em produção **continuam bloqueadas** até aprovação explícita do proprietário.

## 33. Taxas anuladas no razão, permissões dos sinais operacionais e revisão da ADR 0006 (03/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `07a5eff` (PR #1264). Plano Mestre V2.2. **Sem migração**
(124 no total). PRs abertas consultadas: nenhuma toca finanças, razão, saúde ou papéis. Checklist:
[seção 11](2026-12-02-checklist-homologacao-producao-financeiro.md) (critérios C1–C8 e roteiro 11.1–11.11).

### Entregas

| Item | Detalhe |
|---|---|
| Taxas anuladas no resumo do razão | Antes: o resumo somava só liquidações ATIVAS pela data da liquidação, então anular hoje uma liquidação de novembro **mudava as taxas de novembro**. Agora: taxas do mês = liquidações com data no mês (qualquer situação) − liquidações **anuladas no mês** (`voidedAt`, gravado pelo banco). Campos aditivos `settlementFeesCents`, `voidedFeesCents`, `voidedSettlementsCount`, `feesBasis: SETTLEMENT_DATE_WITH_VOID_REVERSAL`; `feesCents`/`settledNetCents` podem ser negativos num mês só com anulações. Sem mês = liquidações ativas (igual a antes). `pendingSettlement*` continua sendo o estado atual |
| Arquivo de liquidações do contador | Linhas e colunas anteriores preservadas; duas colunas no fim (efeito com sinal na taxa e no líquido do período) e uma linha "Anulação de liquidação de outro período" por anulação feita no período de liquidação de outro período; soma da coluna = taxas do resumo |
| Tela do razão | Com anulações no mês mostra "Taxas das liquidações do mês", "Taxas de liquidações anuladas no mês" e "Taxas líquidas do mês" (sinal correto quando negativo); contrato do BFF aceita valores negativos e os campos novos (opcionais) |
| `/internal/operational-signals` | O §32 registrou "só ADMIN acessa" — **incorreto**: o `RolesGuard` traduz `OPERADOR`→MANAGER/STAFF e `FINANCEIRO`→VIEWER, então ADMIN/MANAGER/STAFF/VIEWER acessavam e **STAFF/VIEWER viam sinais financeiros com valores** (cobranças vencidas e, desde a §32, razão/liquidações/reembolsos), embora `/finance/*` seja só ADMIN/MANAGER. Agora: papéis explícitos ADMIN/MANAGER/STAFF/VIEWER (mesmo conjunto efetivo; CONTRACTOR sem acesso); sinais financeiros (`area`/`source` FINANCE, cobrança, entidades do razão, reembolso do PDV) só para ADMIN/MANAGER, também na próxima ação; empresa só da sessão (`ActiveUserGuard` confere usuário ativo na empresa) |
| ADR 0006 | Revisada: achado 3 corrigido no razão; consequências práticas da opção B (B1–B10) medidas em ensaio; o que a implementação exigiria. **Resultado mensal inalterado (sem taxas) até aprovação** |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-fees-signals.postgres.spec.ts` (PostgreSQL real; controlador real com `RolesGuard`/`ActiveUserGuard`) | 3/3: liquidação às 23:30 locais do último dia (São Paulo) conta no mês anterior; anulação hoje não muda o mês anterior e vira −R$ 2,50 no mês atual; nova liquidação +R$ 3,00; todos os períodos = ativas; CSV de cada mês soma igual ao resumo; resultado mensal sem taxas e igual; registros preservados, MATCHED, outra empresa vazia; sinais: ADMIN/MANAGER com sinais financeiros, STAFF/VIEWER sem nenhum (nem valores nem rota financeira), CONTRACTOR/`OPERADOR`/`FINANCEIRO`/inativo/sessão de outra empresa 403, sem sessão 401, `?orgId=` ignorado |
| Testes unitários | Escopo financeiro dos sinais (lista, total e próxima ação); controlador com papéis explícitos e escopo por papel; razão §28 com os campos novos; BFF aceita taxa negativa, API antiga sem campos novos e recusa `feesBasis` desconhecido |
| Ensaio sintético em banco isolado (124 migrações do zero; 6.000 recebimentos Pix/cartão fictícios set–nov, 600 anulações e 250 novas liquidações hoje; [script](evidencias-auditoria-financeira/homologacao-sintetica-lote33.js), [JSON](evidencias-auditoria-financeira/homologacao-sintetica-lote33.json)) | Set–nov **idênticos** antes/depois (pela fórmula antiga cairiam R$ 1.367,34, R$ 1.488,53 e R$ 1.612,44); Δ dezembro = −R$ 3.077,21 = novas − anuladas; dezembro negativo (−R$ 2.643,51) exibido corretamente; CSV = resumo nos 4 meses (600 linhas de anulação de outro período em dezembro); todos os períodos = ativas; entradas inalteradas; MATCHED; outra empresa inalterada; resumo 7–15 ms, CSV < 0,7 s |
| Regressão nos bancos locais (`postgres`, `nexo_dev`, `integ_clean`) | Nenhum mês muda (não há anulações entre meses); conciliação 41/41 MATCHED |

### Riscos e limitações

- Mês com taxa negativa é esperado (lançamento inverso); quem lê só `feesCents` precisa saber disso (documentado na definição e na tela).
- O CSV de liquidações ganhou colunas no fim e linhas novas de anulação: planilhas que somam a coluna "Taxa" de todas as
  linhas passam a contar a anulação também como positiva — usar a coluna de efeito (documentado no checklist).
- `/dashboard/*` e `/governance/*` ainda usam os aliases `OPERADOR`/`FINANCEIRO` (fora do escopo pedido); recomendado revisar no §34.
- Consulta das anulações por `voidedAt` sem índice próprio: medido sem impacto no volume do ensaio; reavaliar acima de ~100 mil liquidações por empresa.

| Navegador (cópia descartável de `nexo_dev` com a liquidação anulada): resumo do mês, 320/390/1440 px, claro/escuro | "Taxas das liquidações do mês − R$ 0,57", "anuladas no mês + R$ 0,57", "Taxas líquidas do mês R$ 0,00"; 0 px de rolagem horizontal, sem erros ([responsividade](evidencias-auditoria-financeira/responsividade-lote33.json), [desktop claro](evidencias-auditoria-financeira/razao-taxas-anuladas-light-1440-lote33.jpg), [celular escuro](evidencias-auditoria-financeira/razao-taxas-anuladas-dark-390-lote33.jpg)) |

### Validação final do lote (03/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `pnpm check` (web), `prisma:check`, `pnpm build` | OK |
| 124 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 270 suítes, 2239 testes (antes 269/2234) |
| Web | 171 arquivos, 1578 testes (antes 171/1577) |
| `packages/common` | 5 testes |
| Integração real, APIs locais paradas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (Redis local ativo) |
| Segurança: dependências, `src/auth`, controladores de saúde/telemetria | 12 + 167 + suíte `src/health` (75) |

Recomendação para o §34: decisão do proprietário sobre a ADR 0006 (B recomendada; se aprovada, campos aditivos no
resultado mensal lendo o cálculo do razão); revisar os aliases `OPERADOR`/`FINANCEIRO` em `/dashboard/*` e
`/governance/*` com o mesmo critério de dados financeiros por papel; executar o roteiro da seção 11 em homologação após
aprovação. Implantação em homologação e ativação em produção **continuam bloqueadas** até aprovação explícita.

## 34. Permissões do painel e da governança, aliases de papéis e ADR 0006 opção B (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `40a817c` (PR #1265). Plano Mestre V2.2. **Sem migração**
(124 no total). PRs abertas consultadas: nenhuma toca painel, governança, papéis, despesas ou razão. **Decisão do
proprietário (§34): ADR 0006 opção B** — taxas pela data da liquidação; resultado depois de taxas como indicador
principal, preservando o anterior; anulação como lançamento inverso no mês da anulação; estornos/chargebacks e
fechamento contábil formal ficam para etapas futuras. Checklist: [seção 12](2026-12-02-checklist-homologacao-producao-financeiro.md).

### Auditoria de permissões (achados)

| # | Rota | Antes | Problema | Agora |
|---|---|---|---|---|
| P1 | `GET /dashboard/metrics` | ADMIN/MANAGER/STAFF/VIEWER (via aliases) | STAFF e VIEWER recebiam receita, pendências, recebidos e `financialAuthority` (a tela escondia, a API enviava) | Mesmos papéis explícitos; para quem não lê o Financeiro a API devolve os valores e contagens financeiros como `null`, sem `financialAuthority`, com `financialDataRestricted: true` |
| P2 | `GET /dashboard/alerts` | idem | Cobranças vencidas, clientes com pendência e O.S. concluídas sem cobrança com valores; itens de cobrança na fila | Blocos financeiros `null` e itens de cobrança/valor removidos da fila para STAFF/VIEWER |
| P3 | `GET /dashboard/history` | `includeFinance` por `FINANCEIRO` (papel inexistente) | Regra dependia do alias | `includeFinance` = ADMIN/MANAGER |
| P4 | `GET /dashboard/revenue`, `growth`, `service-orders-status`, `charges-status` | ADMIN | Sem conferência de usuário ativo | ADMIN + `ActiveUserGuard` |
| P5 | `GET /governance/summary`, `runs`, `latest`, `auto-score` | **só JWT** | CONTRACTOR e usuário inativo liam a governança; `runs` sem limite máximo | ADMIN/MANAGER/VIEWER + usuário ativo da empresa; `limit` 1–100 |
| P6 | `GET /governance/operational-state` | só JWT | idem | ADMIN/MANAGER/STAFF/VIEWER + usuário ativo |
| P7 | `POST` de ação da governança | STAFF podia disparar lembrete de cobrança | `/finance/charges/:id/remind` exige ADMIN/MANAGER | Ações de cobrança exigem ADMIN/MANAGER (403 com mensagem); usuário ativo |
| P8 | `GET /analytics/saas-funnel` | `('ADMIN','FINANCEIRO')` = ADMIN + VIEWER | Dependia do alias | `('ADMIN','VIEWER')` explícito (mesmo conjunto; só contagens) |
| P9 | `RolesGuard` | `OPERADOR`→MANAGER/STAFF, `FINANCEIRO`→VIEWER | Um papel exigido como alias ampliava o acesso de forma invisível (origem do erro do §32) | Aliases removidos; só ADMIN/MANAGER/STAFF/VIEWER/CONTRACTOR. Ocorrências restantes: specs que exigem 403 para tokens com esses nomes e `Person.role` (cargo em texto livre, não é papel de acesso) |

### Entregas

| Item | Detalhe |
|---|---|
| Autoridade de leitura financeira | `auth/finance-roles.ts` (`FINANCE_READER_ROLES` = ADMIN/MANAGER, `canReadFinance`) reutilizado por painel, governança e sinais operacionais |
| Redação no painel | `dashboard/financial-redaction.ts`; contrato do BFF aceita os campos `null` e `financialDataRestricted` |
| ADR 0006 B — cálculo único | `common/finance/settlement-fees.ts`: liquidações (+) pela data da liquidação e anulações (−) pelo `voidedAt`, por origem e moeda; o resumo do razão e o resultado mensal leem a mesma função |
| ADR 0006 B — resultado mensal | `GET /expenses/monthly-result` ganha `feesMonth`, `feesBreakdown` (liquidadas/anuladas no mês), `feesByOrigin` (cobranças/PDV), `feesOtherCurrencies` (à parte, sem conversão), `feesBasis` e **`netMonthlyResultAfterFees`**; `netMonthlyResult` e os demais campos inalterados; mesma autoridade financeira e moeda da empresa; rota ADMIN com usuário ativo |
| Tela | "Resultado do mês" no topo da tela do razão (ADMIN): **resultado depois de taxas** em destaque e o antes de taxas ao lado; composição recebido − reembolsos − despesas − taxas (liquidadas e anuladas no mês); aviso quando as anulações superam as taxas; taxas em outras moedas à parte. BFF valida o contrato e só ADMIN chama |
| Painel executivo e Financeiro | Sem mudança de números (B9) |

### Evidências

| Evidência | Resultado |
|---|---|
| `monthly-result-fees.postgres.spec.ts` (PostgreSQL real; controlador real com `RolesGuard`/`ActiveUserGuard`) | 4/4: taxa de recebimento de dois meses atrás entra no mês da liquidação (B4); resultado depois = antes − taxas; igual ao resumo do razão; anular hoje não muda o mês passado e deixa o atual com taxa −R$ 25,00 (resultado depois > antes); nova liquidação −25 + 12; USD à parte; outra empresa zerada; só ADMIN ativo da empresa (MANAGER/STAFF/VIEWER/`OPERADOR`/`FINANCEIRO`/inativo/usuário de outra empresa 403, sem sessão 401); MATCHED |
| `financial-fees-signals.postgres.spec.ts` (§33, atualizado) | Resultado mensal do mês anterior: antes R$ 100,00, taxa R$ 2,50, depois R$ 97,50 (= resumo do razão); mês atual: taxa líquida R$ 0,50 (3,00 − 2,50) |
| Permissões (unitários) | `dashboard.controller`, `governance-read.controller`, `governance-action.controller` (novo), `roles.guard`, `organization-display-preferences`: 109 testes; painel por papel (valores só para ADMIN/MANAGER), CONTRACTOR e aliases 403, governança com usuário inativo/CONTRACTOR recusados |
| Web | `monthly-result-fees.test.ts` (novo): ADMIN recebe o contrato validado; MANAGER/STAFF/VIEWER/CONTRACTOR/`OPERADOR`/`FINANCEIRO` recusados sem chamar a API; mês inválido e resposta sem os campos B recusados; taxa negativa aceita; sinal exibido. `dashboard-executive-truth.test.ts`: contrato com valores redigidos |
| Ensaio sintético em banco isolado (124 migrações do zero; 4.500 recebimentos BRL + 150 USD set–nov, despesas fictícias, 450 anulações e 180 novas liquidações hoje; [script](evidencias-auditoria-financeira/homologacao-sintetica-lote34.js), [JSON](evidencias-auditoria-financeira/homologacao-sintetica-lote34.json)) | Nos 4 meses: taxas do resultado = resumo do razão (BRL), depois = antes − taxas, USD à parte; set–nov **idênticos** após as anulações; resultado antes de taxas inalterado em todos os meses; Δ dezembro = −R$ 2.388,73 = novas − anuladas (exato); dezembro com taxa negativa (−R$ 1.807,37); outra empresa inalterada; MATCHED; resultado mensal em 12–29 ms |
| Navegador (cópia descartável de `nexo_dev`, liquidação anulada e refeita no mês, STAFF fictício; [script](evidencias-auditoria-financeira/verificacao-navegador-lote34.js), [JSON](evidencias-auditoria-financeira/verificacao-navegador-lote34.json)) | ADMIN: "Resultado depois de taxas R$ 74,02" e "antes de taxas R$ 85,50" (= 85,50 − 11,48), 320/390/1440 px, claro/escuro, 0 px de rolagem horizontal, sem erros ([celular escuro](evidencias-auditoria-financeira/resultado-mes-depois-de-taxas-dark-390-lote34.png), [desktop claro](evidencias-auditoria-financeira/resultado-mes-depois-de-taxas-light-1440-lote34.png)). STAFF: painel sem nenhum valor em R$ ([tela](evidencias-auditoria-financeira/painel-staff-sem-valores-lote34.png)); na API, métricas e alertas com valores `null` e `financialDataRestricted: true`, resultado mensal e resumo da governança 403; ADMIN 200 com valores |

### Riscos e limitações

- Taxa do mês **depende da liquidação manual** (B5): mês sem conferência de extrato mostra taxa 0; a tela remete a "Aguardando liquidação".
- Regime de caixa (B4): a taxa cai no mês da liquidação, não da venda; margem por venda exige opção C/D (não aprovadas).
- Mês com taxa negativa (anulações > novas taxas) é esperado e explicado na tela.
- Estornos/chargebacks e fechamento contábil formal: **fora** (decisão do proprietário); taxas de chargeback não existem no sistema.
- Integrações que dependiam dos aliases `OPERADOR`/`FINANCEIRO` como **papel exigido** deixam de ganhar acesso: nenhuma rota os exige mais; tokens com esses nomes de papel recebem 403 (como CONTRACTOR).
- STAFF/VIEWER deixam de receber valores financeiros do painel pela API; a tela já os escondia, então a experiência não muda.

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `pnpm check` (web), `prisma:check`, `pnpm build` | OK |
| 124 migrações aplicadas do zero; drift em banco novo, `postgres`, `integ_clean` e `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 272 suítes, 2262 testes (antes 270/2239) |
| Web | 172 arquivos, 1589 testes (antes 171/1578) |
| `packages/common` | 5 testes |
| Integração real, APIs locais paradas, sem `NODE_ENV`/`EXECUTION_MODE_DEFAULT` | 36 suítes, 247 testes, 0 falhas em 2 execuções (Redis local ativo) |
| Segurança: dependências, `src/auth`, `src/health` | 12 + 166 + 80 (`src/auth` perdeu 1 teste que afirmava a ampliação pelos aliases, substituído por testes que exigem 403) |

Recomendação para o §35: executar em homologação o roteiro das seções 11 e 12 do checklist (após aprovação de
implantação); índice parcial em `ReceiptSettlement(orgId, voidedAt)` só se o volume passar de ~100 mil liquidações por
empresa; decidir o escopo de estornos/chargebacks (R4) e de fechamento de mês formal; revisar o consumo da API por
integrações externas que usassem tokens com papéis `OPERADOR`/`FINANCEIRO`. Implantação em homologação e ativação em
produção **continuam bloqueadas** até aprovação explícita.


## 35. Histórico das despesas recorrentes, moedas no resultado mensal, permissões e proposta de chargeback/fechamento (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` sobre a `main` `e5fd413` (PR #1266). Plano Mestre V2.2. **Uma migração
aditiva** (`20261218090000_expense_recurring_ended_at`, 125 no total). Nenhuma decisão contábil nova: chargeback (R4) e
fechamento mensal ficam como **proposta** na [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md).
Checklist: [seção 13](2026-12-02-checklist-homologacao-producao-financeiro.md) (procedimento consolidado das seções 11–13).

### Lacunas revistas

| # | Lacuna | Estado |
|---|---|---|
| F1 | Arquivar/desativar despesa recorrente a tirava de **todos** os meses (passados inclusive): resultado de meses encerrados mudava | **Corrigido**: `Expense.endedAt` gravado uma vez (idempotente, concorrente); a despesa conta até o mês do encerramento; reativar encerrada → 409; mesma regra na saúde financeira (`expense-period.ts`) |
| F2 | Despesas em outra moeda somadas ao resultado em BRL (violava R2, §30) | **Corrigido**: fora dos totais, em `expensesOtherCurrencies` (resultado) e `otherCurrencies` (resumo); aviso na tela do razão |
| F3 | `/reports/executive`, `/reports/executive-report`, `/reports/metrics` só com JWT (CONTRACTOR lia) | **Corrigido**: ADMIN/MANAGER/VIEWER + usuário ativo, como a governança (§34) |
| F4 | Sem verificação automática de papéis por rota após a remoção dos aliases | **Corrigido**: inventário das 287 rotas por reflexão (`permissions-inventory.ts`) com regras e snapshot |
| F5 | Homologação sem forma objetiva de provar que meses encerrados não mudaram | **Corrigido**: `scripts/financial-month-snapshot.js` (somente leitura; `snapshot`/`compare --allow`) |
| G1–G6 | Chargeback ignorado; meses encerrados reescritos por lançamentos retroativos; saúde financeira como terceiro cálculo; estorno integral sem liquidação continua pendente; recorrentes arquivadas antes da §35 sem `endedAt`; linha do tempo com valores para todos os papéis | **Proposta** (ADR 0007): medidas, opções e 6 decisões para o proprietário |

### Compatibilidade da remoção dos aliases `OPERADOR`/`FINANCEIRO`

O enum `UserRole` nunca teve esses valores; o papel do token é conferido com o banco a cada requisição
(`validatePersistedSession`: papel diferente → sessão recusada); nenhum código fora de testes os referencia (só
comentários); o web só normaliza papéis canônicos. O inventário confirma: nenhuma rota exige papel fora de
ADMIN/MANAGER/STAFF/VIEWER/CONTRACTOR. Integrações externas com token de papel inexistente já não autenticavam.

### Evidências

| Evidência | Resultado |
|---|---|
| `expense-history.postgres.spec.ts` (PostgreSQL real) | 5/5: arquivar mantém meses passados e o atual, tira o seguinte, idempotente; saúde financeira igual; desativação concorrente grava `endedAt` uma vez; reativação 409; legado inativo sem `endedAt` segue fora; USD à parte; outra empresa → 404. Com a regra antiga: 4/5 falham |
| `permissions-inventory.spec.ts` + snapshot | 7/7; mutação (STAFF no resultado mensal) derruba 2 testes |
| `financial-month-snapshot.spec.ts` | 3/3 (meses, bloqueio, `--allow`, fuso) |
| Ensaio sintético em banco descartável (125 migrações do zero; [script](evidencias-auditoria-financeira/homologacao-sintetica-lote35.js), [JSON](evidencias-auditoria-financeira/homologacao-sintetica-lote35.json)) | `ok: true`, MATCHED. V1 estorno, V2 anulação, V3 arquivamento: meses encerrados **iguais**; V4 USD: só o campo à parte; V5–V11 (lançamentos retroativos, edição de recorrente, fuso) mudam meses encerrados — base da ADR 0007; G4 medido |
| Comparação histórica `main` × lote ([script](evidencias-auditoria-financeira/comparacao-historica-main-x-lote35.js), [JSON](evidencias-auditoria-financeira/comparacao-historica-main-x-lote35.json)) | 492 empresa-mês (12 meses, todos os bancos locais): única diferença = 3 empresas de teste com despesa de USD 5,00 antes somada ao BRL em 2026-11 (correção R2). **Mudança histórica intencional, reversível se o proprietário discordar** |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, `prisma:check`, `pnpm build` | OK |
| 125 migrações do zero; drift em banco novo, `postgres`, `integ_clean`, `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | `nexo_dev` 1/1 e `postgres` 40/40 MATCHED |
| API (PostgreSQL 55439) | 275 suítes, 2277 testes, 1 snapshot (antes 272/2262) |
| Web | 172 arquivos, 1590 testes (antes 1589) |
| Integração real (2 execuções) | 36 suítes, 247 testes, 0 falhas |
| Segurança: dependências, `src/auth` + `src/health`, `packages/common` | 12 + 253 + 5 |

### Riscos e limitações

- Recorrentes arquivadas antes desta versão continuam fora de todos os meses (G5) — preencher `endedAt` é decisão do proprietário.
- Editar o valor de uma recorrente ainda altera todos os meses (V11); o caminho seguro é encerrar e cadastrar outra.
- Lançamentos retroativos seguem aceitos (V5–V9): só detectáveis pela comparação de fotografias até a decisão de fechamento.
- Chargebacks continuam fora do sistema (G1).

Recomendação para o §36: decisões da ADR 0007 (chargeback B já implementável sem efeito contábil; fechamento B; G3–G6);
executar o procedimento da seção 13 em homologação após aprovação. Implantação em homologação e ativação em produção
**continuam bloqueadas** até aprovação explícita.

## 36. Lacunas G1–G6 da ADR 0007: correções seguras e decisões pendentes (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` recriada sobre a `main` `78b82aa` (PR #1267 mergeada). Plano Mestre V2.2.
**Uma migração aditiva** (`20261219090000_payment_disputes`, 126 no total). A [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md)
**continua proposta**: só foi implementado o que não depende de decisão contábil ou comercial; **nenhum número de resultado
mudou** (fotografias antes/depois idênticas). Checklist: [seção 14](2026-12-02-checklist-homologacao-producao-financeiro.md).

### Lacunas

| # | Lacuna | Feito na §36 | Pendente (decisão do proprietário) |
|---|---|---|---|
| G1 | Chargeback/contestação ignorado | Webhook `charge.dispute.created/updated/closed/funds_withdrawn/funds_reinstated` grava `PaymentDispute` (estado lido do Stripe, não do corpo do evento; `orgId` pelos metadados do PaymentIntent; 503 se o pagamento local ainda não existe → o Stripe reenvia). Uma linha por contestação (`providerDisputeId` único; pagamento bloqueado `FOR UPDATE`; P2002 → nova tentativa), encerrada nunca reabre, eventos repetidos sem efeito; auditoria e linha do tempo (`accountingEffect: false`); card "Contestações abertas" nos alertas do razão (ADMIN/MANAGER, por moeda). **Sem efeito** em resultado, razão, conciliação, taxas ou CSV | Opção C (perda no mês da perda), tarifa, reversão quando ganha; assinar os eventos no Stripe (modo teste) na homologação |
| G2 | Lançamentos retroativos e troca de fuso reescrevem meses encerrados | Edição, arquivamento e exclusão de despesa: auditoria antes/depois na mesma transação, linha bloqueada (`EXPENSE_UPDATED/ARCHIVED/DELETED`). Relatório somente leitura `GET /finance/ledger/retroactive-changes?month=` + seção na tela do razão: recebimentos/estornos com data anterior ao mês do registro, liquidações com crédito em mês anterior, despesas criadas/editadas/excluídas com efeito anterior, troca de fuso (todos os meses) | Fechamento (A/B/C), bloqueio de fuso, prazo e responsável |
| G3 | Saúde financeira como terceiro cálculo | `/commerce/financial-health` mantém os próprios números e devolve `officialResult` (mesma função do resultado mensal) e `differences` com a causa de cada campo; tela mostra "Resultado oficial do mês" | Unificar (ler só a autoridade) ou rotular como visão operacional |
| G4 | Estorno integral sem liquidação segue "aguardando liquidação" | Alerta mostra `refundedCents`, marca `fullyRefunded` e conta `fullyRefundedCount`; contagem e valores do alerta **inalterados** | Se o estorno integral encerra a pendência |
| G5 | Recorrentes arquivadas antes da §35 sem `endedAt` | Resultado mensal informa `legacyArchivedRecurring` (quantidade, valor na moeda da empresa, outras moedas); script somente leitura `apps/api/scripts/legacy-recurring-expenses.js` simula preencher com `updatedAt` por mês e moeda. Nada é gravado | Preencher (com qual data) ou manter |
| G6 | Linha do tempo com valores para todos os papéis | **Resolvido** pela regra já decidida na §34: `/timeline*` e `/persons/:id/timeline` removem `amountCents` dos metadados para quem não está em `FINANCE_READER_ROLES` e marcam `financialDataRestricted`; contrato do BFF aceita o marcador | — |
| G7 (novo) | `GET /customers/:id/workspace` devolve a STAFF/VIEWER cobranças com valores, total gasto e metadados brutos da linha do tempo | Só registrado (muda a tela que a equipe usa) | Esconder valores do cliente para STAFF/VIEWER |

### Inventário de permissões corrigido

O inventário da §35 só lia `*.controller.ts` e perdia controladores declarados em outros arquivos (`financial-reports.ts`,
`commerce/pos.ts` etc.): **287 → 402 rotas**. As 115 novas no inventário já existiam e foram revistas: rotas financeiras só
ADMIN/MANAGER; as abertas a STAFF/VIEWER/CONTRACTOR são PDV, catálogo de serviços/orçamentos/ordens e checklist/evidências
(conforme o desenho); 4 rotas públicas por token (aprovação de orçamento e aceite de serviço) adicionadas à lista pública.
Nenhuma rota mudou de papel.

### Evidências

| Evidência | Resultado |
|---|---|
| `adr0007-gaps.postgres.spec.ts` (PostgreSQL real) | 6/6: G1 idempotência, 4 entregas concorrentes → 1 linha e 1 auditoria, fluxo de estados, sem reabertura, recusas (outra empresa, moeda, valor), **sem efeito contábil** (resultado, razão, estornos e conciliação iguais); G4 contagem 4 / `fullyRefundedCount` 1; G2 cadeia de auditoria sob 3 edições concorrentes e relatório retroativo (14 itens, isolamento, fuso); G3 diferenças com causa; G5 contagem, script e linha intocada. Mutações (reabrir contestação; duplicar item do relatório) derrubam os testes |
| `payments-disputes.webhook.spec.ts` | 8/8: roteamento, nenhuma chamada contábil, pagamento fora do tenant ignorado, 503 propagado, assinatura |
| `timeline-finance-redaction.spec.ts` + contrato do BFF | ADMIN/MANAGER com valores; STAFF/VIEWER/CONTRACTOR/papel vazio/aliases sem |
| Fotografias antes/depois ([script](evidencias-auditoria-financeira/fotografias-antes-depois-lote36.js), [JSON](evidencias-auditoria-financeira/fotografias-antes-depois-lote36.json)) | `main` 78b82aa × branch: **533 empresa-mês** (13 meses, 2025-12..2026-12, 41 empresas em `postgres`/`nexo_dev`), **0 diferenças**; conciliação 41/41 MATCHED |
| Ensaios sintéticos em banco descartável (126 migrações do zero) | Lotes 33, 34 e 35: `ok: true` |
| Bancos locais: recorrentes antigas (G5) | 0 em todos os bancos (script) |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, web `pnpm check`, `pnpm build` | OK |
| 126 migrações do zero; drift em banco novo, `postgres`, `integ_clean`, `nexo_dev` | Sem drift |
| Conciliação dos bancos locais | 41/41 MATCHED |
| API (PostgreSQL 55439) | 278 suítes, 2300 testes, 1 snapshot (antes 275/2277) |
| Web | 172 arquivos, 1594 testes (antes 1590) |
| Integração real (2 execuções) | 36 suítes, 247 testes, 0 falhas (nas duas) |
| Segurança: `src/auth` + `src/health`, `packages/common` | 25 suítes/253 testes + 5 |

### Riscos e limitações

- Contestações só aparecem depois de assinar `charge.dispute.*` no Stripe; perda ainda **não** reduz o resultado (decisão 1).
- O relatório retroativo detecta, não impede: meses encerrados continuam alteráveis até a decisão de fechamento.
- Edições de despesa anteriores à §36 não têm antes/depois na auditoria (o relatório usa o estado atual para criações).
- G7 segue expondo valores do cliente a STAFF/VIEWER.

Recomendação para o §37: decisões 1–5 e 7 da ADR 0007 (critérios de aprovação na própria ADR); seção 14 do checklist em
homologação após aprovação. Implantação em homologação e ativação em produção **continuam bloqueadas** até aprovação explícita.

## 37. Exposição financeira entre papéis (G7), preparação técnica da ADR 0007 e AUD-35/39 (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` recriada sobre a `main` `25caf71` (PR #1268 mergeada). Plano Mestre V2.2.
**Nenhuma migração nova** (126 no total). A [ADR 0007](../../architecture/adr/0007-chargebacks-and-monthly-closing.md)
**continua proposta**: as regras foram preparadas como funções puras e simulações somente leitura (`ADR0007_RULES_ACTIVE = false`);
nada no resultado, razão, conciliação ou CSV as lê. **Nenhum número de resultado mudou** (fotografias antes/depois idênticas).
Checklist: [seção 15](2026-12-02-checklist-homologacao-producao-financeiro.md).

### 1. Segurança: auditoria das 402 rotas (respostas aninhadas, exportações, metadados, BFF e consultas indiretas)

Critério: regra já aprovada na §34 (`FINANCE_READER_ROLES` = ADMIN/MANAGER; "STAFF, VIEWER e CONTRACTOR nunca recebem
valores em telas compartilhadas; listas de cobranças são dado financeiro"). Valores são devolvidos como `null` (a chave
permanece) com `financialDataRestricted: true`; contagens e estados continuam visíveis (ver P1).

| # | Achado | Correção |
|---|---|---|
| F1 (G7, AUD-36) | `GET /customers/:id/workspace` devolvia a STAFF/VIEWER cobranças com valores, total gasto, gastos por mês e metadados brutos da linha do tempo | Para quem não lê o Financeiro: `charges: []`, `totalSpentCents: null`, sem `spending`, metadados sem `*Cents`; marcador `financialDataRestricted` |
| F2 | Resumo operacional de clientes (`/customers/operational-summary` e `…/page`) expunha `factors.overdueAmountCents` e valor/limite do fator `HIGH_OVERDUE_AMOUNT` | Valores redigidos para quem não lê o Financeiro |
| F3 | `GET /risk/customers/:id` só exigia JWT (CONTRACTOR lia) e expunha o valor em atraso; cliente de outra empresa respondia **500** | Papéis ADMIN/MANAGER/STAFF/VIEWER, valor redigido fora de ADMIN/MANAGER, outra empresa → **404** |
| F4 | `GET /service-orders` e `/service-orders/:id` expunham `financialSummary.chargeAmountCents` | Redigido fora de ADMIN/MANAGER |
| F5 | Tela de clientes (desktop) calculava "Saldo pendente" em R$ a partir das cobranças | Mostra "Financeiro indisponível" quando o workspace vem restrito |
| F6 (defesa em profundidade) | Procedimentos `finance.*`, `expenses.*`, `launches.*` e `ledger.*` do BFF dependiam só da API para recusar papéis | `financeReaderProcedure` (ADMIN/MANAGER) recusa os demais **antes** de chamar a API |

Sem achado (verificados): busca global (usa o token do usuário e herda a redação), notificações de relatórios financeiros
(só destinatários ADMIN/MANAGER), relatórios executivos (sem valores), exportações CSV (rotas só ADMIN/MANAGER), isolamento
entre empresas (workspace, OS e risco de outra empresa → 404).

**Pendências de permissão que dependem do proprietário (nada alterado):**

| # | Pendência | Observação |
|---|---|---|
| P1 | Contagens e estados de cobranças continuam visíveis a STAFF/VIEWER (cobranças vencidas, fator `OVERDUE_CHARGES`, `chargeStatus`/`hasCharge` da OS, presença do fator de valor alto, ação "FINANCES") | O painel já zera contagens: decidir se a regra vale também para contagens |
| P2 | Preços de OS e orçamentos (`amountCents`) visíveis a STAFF/VIEWER | Dado comercial usado pela equipe de campo |
| P3 | `/timeline*` e `/persons/:id/timeline` só exigem JWT: CONTRACTOR lê a linha do tempo da empresa (já sem valores) | Restringir papéis muda a tela de terceiros |
| P4 | `/risk/people/:id`, `/people/:id/overview`, `/persons/:id/risk-history`, `/exceptions/person/:id`, `/corrective-actions/person/:id` só exigem JWT | Risco de pessoas visível a CONTRACTOR |
| P5 | `/billing/*` e `/subscriptions/*` só exigem JWT | Todos os papéis veem o plano |
| P6 | Notificações financeiras antigas continuam legíveis após rebaixar o papel do usuário | Política de retenção/visibilidade |

### 2. ADR 0007: preparação técnica sem ativação

Módulo `apps/api/src/finance/adr0007-proposals.ts` (puro/somente leitura) com os contratos das opções recomendadas:

| Decisão | Contrato | Testes |
|---|---|---|
| 1. Chargeback (C) | `chargebackEntries`: perda `-(valor+tarifa)` no mês da perda (fuso da empresa); `won` posterior gera reversão `+valor` auditável; uma perda por vez, eventos repetidos sem efeito; `simulateChargebacks` lê o histórico auditado da §36 | Unitários + PostgreSQL: needs_response → lost → lost repetido → won; resultado e conciliação inalterados; outra empresa isolada |
| 2. Fechamento (B) | `closingView`: meses fechados mostram a fotografia congelada; diferenças vão como ajuste identificado (`fromMonth`, `deltas`) para o 1º mês aberto; total do período preservado; mês fechado sem fotografia → erro | Recebimento manual retroativo, despesa retroativa e edição via `expenses.update` batem com as origens do relatório retroativo da §36 |
| 2b. Fuso | `timezoneChangeDecision`: recusa troca de fuso depois do 1º mês fechado (contrato, não ligado) | Unitário |
| 3. Autoridade única | Medida com `differences` da saúde financeira (§36) | Impacto abaixo |
| 4. Estorno integral | `fullRefundClosesPending` + `simulateFullRefundRule` (por moeda) | PostgreSQL: 2 pendentes, 1 encerraria (3000) |
| 5. Recorrentes antigas | `scripts/legacy-recurring-expenses.js`: relatório com `fingerprint`; `apply` só com o fingerprint aprovado, transação com `FOR UPDATE`, `updateMany` condicional (`endedAt: null`), auditoria `EXPENSE_ENDED_AT_RECOVERED` (antes/depois); CLI exige `LEGACY_RECURRING_APPLY_APPROVED=yes` | Fingerprint errado recusado; 2 aplicações concorrentes → [0, 2] e 2 auditorias; reexecução `alreadyApplied`; impacto por mês igual ao relatório; outra empresa intocada |

Análise de impacto ([script](evidencias-auditoria-financeira/impacto-adr0007-lote37.js), [JSON](evidencias-auditoria-financeira/impacto-adr0007-lote37.json)), 2025-12..2026-12, somente leitura:

| Banco | Chargeback | Fuso/retroativos | Autoridade única | Estorno integral | Recorrentes antigas |
|---|---|---|---|---|---|
| `postgres` (40 empresas) | 0 | 0 | 0/520 empresa-mês com diferença | 0 | 0 |
| `nexo_dev` (1) | 0 | 0 | 1/13 (recebido, estornado, resultado) | 0 | 0 |
| `integ_clean` | — | — | — | — | — |
| `homolog36` (sintético) | 0 | 3 edições auditadas | 20/78 (resultado 20, despesas 8) | 1 | 0 |

### 3. Continuidade AUD/ECOM (frentes desbloqueadas)

| Item | Feito |
|---|---|
| AUD-35 | `beforeSend`/`beforeSendTransaction` do Sentry passam por `sanitizeSentryEvent`: sem corpo, cookies, env e cabeçalhos de credencial/assinatura/IP; URLs e query sem valores sensíveis, tokens opacos e texto de busca; `user` só com `id`/`orgId` (e-mail não é mais enviado); `extra`/`contexts`/breadcrumbs sem dados pessoais e valores; `sendDefaultPii: false` |
| AUD-39 | Teste de contrato: todas as chamadas do BFF à API (100+) existem no inventário revisado; as financeiras vão só a rotas ADMIN/MANAGER |
| AUD-36/38 | F1–F6 acima, com testes de regressão |
| ECOM | Itens abertos dependem de integração externa (adquirentes, NFC-e, TEF, transportadoras, marketplaces) ou de decisão do proprietário: sem frente desbloqueada além das acima |

### Evidências

| Evidência | Resultado |
|---|---|
| `financial-exposure.postgres.spec.ts` (PostgreSQL real, controladores reais) | 5/5: ADMIN/MANAGER com valores; STAFF/VIEWER/CONTRACTOR/papel vazio/aliases sem nenhum `*Cents` numérico em workspace, resumo, risco, OS e linha do tempo; outra empresa → 404. Mutação (remover a redação do workspace) derruba 2 testes |
| `financial-redaction.spec.ts`, inventário (8/8, 402 rotas, nova regra para `/customers/*` e `/risk/customers/*`) | OK |
| Web `bff-finance-access.test.ts` (8) e contratos do cliente | AUD-39; procedimentos financeiros recusam 6 papéis com FORBIDDEN sem chamar a API |
| `adr0007-proposals.spec.ts` (8) e `.postgres.spec.ts` (6, 3 execuções estáveis) | OK |
| `sentry-sanitize.spec.ts` + `sentry.service.spec.ts` | 5/5 |
| Fotografias antes/depois ([JSON](evidencias-auditoria-financeira/fotografias-antes-depois-lote37.json)) | `main` 25caf71 × branch: **533 empresa-mês, 0 diferenças**; conciliação 41/41 MATCHED |
| Ensaios sintéticos 33–35 (bancos descartáveis, 126 migrações do zero) | `ok: true` |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, web `pnpm check`, `pnpm build` | OK |
| Prisma: `validate`, 126 migrações, `migrate status` e drift em `integ_clean`/`nexo_dev` | Válido, atualizado, sem drift |
| API (PostgreSQL 55439) | 283 suítes, 2326 testes (antes 278/2300) |
| Web | 173 arquivos, 1606 testes (antes 172/1594) |
| Integração real (2 execuções) | 36 suítes, 247 testes, 0 falhas |
| Segurança: `src/auth` + `src/health` + Sentry; `packages/common` | 29 suítes/268 testes; 5 |

### Riscos e limitações

- A redação é por papel no momento da requisição; P1–P6 seguem abertos até decisão.
- STAFF/VIEWER deixam de ver cobranças e total gasto na aba do cliente (mudança visível, prevista na regra da §34).
- As simulações da ADR 0007 usam os dados locais fictícios; os números de homologação podem diferir.

Próximo lote recomendado (§38): decisões 1–5 da ADR 0007 e P1–P6; seções 14–15 do checklist em homologação após aprovação.
Implantação em homologação e ativação em produção **continuam bloqueadas** até aprovação explícita.

## 38. Matriz de acesso P1–P6, proposta definitiva da ADR 0007 e prontidão para lançamento (02/12/2026)

Branch `claude/nexogestao-plano-mestre-v2-j88nvq` recriada sobre a `main` `8844db0` (PR #1269 mergeada). Plano Mestre V2.2.
**Nenhuma migração nova** (126). **Nenhum número de resultado mudou**: fotografias `main` × branch em 611 meses por empresa,
agora incluindo o banco sintético `homolog36`, com 0 diferenças e 47/47 MATCHED. Checklist: [seção 16](2026-12-02-checklist-homologacao-producao-financeiro.md) e
[checklist do primeiro cliente pagante](2026-12-02-checklist-lancamento-primeiro-cliente.md).

### 1. Permissões P1–P6 (proposta, nada alterado)

Detalhe e evidências: [matriz de acesso por papel](2026-12-02-matriz-acesso-por-papel.md).

O dado foi dividido em quatro classes:

| Classe | Quem lê |
|---|---|
| Financeiro (regra em vigor) | ADMIN/MANAGER |
| Comercial | ADMIN/MANAGER/STAFF |
| Operacional | ADMIN/MANAGER/STAFF/VIEWER; CONTRACTOR só o trabalho atribuído |
| Administrativo | Leitura ADMIN/MANAGER; escrita ADMIN |

Contratos em `auth/access-matrix-proposals.ts` (`ACCESS_PROPOSALS_ACTIVE = false`, nenhum import em produção). Eles
reutilizam `redactAmounts` (§37) e a categoria "finance" das notificações, sem regra duplicada.

| # | Hoje (medido) | Recomendado |
|---|---|---|
| P1 | STAFF/VIEWER recebem contagens de cobranças, fatores e ação "FINANCES", estado da cobrança da O.S. | Sem contagens/estados; score, estado e prioridade agregados ficam |
| P2 | VIEWER recebe preços de O.S. e orçamentos | VIEWER sem preços |
| P3 | CONTRACTOR lê a linha do tempo da empresa | ADMIN/MANAGER/STAFF/VIEWER |
| P4 | Qualquer papel lê risco, exceções e ações corretivas de pessoas | ADMIN/MANAGER |
| P5 | Qualquer papel lê o detalhe da assinatura (referências do provedor) | ADMIN/MANAGER; estado e limites seguem para todos |
| P6 | Notificação financeira continua visível após rebaixamento | Filtro pelo papel atual, sem apagar |

### 2. ADR 0007: proposta definitiva (continua proposta, `ADR0007_RULES_ACTIVE = false`)

As cinco decisões foram consolidadas com recomendação, alternativas, risco de não decidir e plano de ativação. Entraram
duas subdecisões novas: 1c (contestação de pagamento já estornado) e 2b (fuso).

O §38 reutilizou as simulações do §37 e acrescentou só o que faltava:
- reprocessamento;
- falha parcial com rollback;
- reversões sucessivas;
- dois fechamentos seguidos sobre números reais.

**Achado corrigido no contrato:** o fechamento B relatava de novo, a cada fechamento, mudanças já absorvidas (pares de
ajustes falsos). A correção usa a linha de base `sourcesAtLastClose` e o novo `closeThrough`. Um teste de mutação mostra que a versão do §37 falha.

### 3. Prontidão para lançamento

Todas as pendências do Plano foram classificadas em implementadas, dependentes de aprovação, de homologação, de
integração externa, bloqueadoras (B1–B8) e pós-lançamento, no
[checklist do primeiro cliente pagante](2026-12-02-checklist-lancamento-primeiro-cliente.md).

Correções desbloqueadas, cada uma sustentada por evidência:

| Correção | Motivo |
|---|---|
| `POST /exceptions` só ADMIN | VIEWER/CONTRACTOR criavam pausa da governança; a rota canônica é ADMIN |
| Demonstração só em empresa sem movimento financeiro, uma vez, segura com cliques simultâneos (AUD-02, parcial) | A demo grava uma cobrança paga no resultado do mês |
| Aviso de e-mail não enviado sem o endereço no log (AUD-05/13) | O endereço é dado pessoal |

### Evidências

| Evidência | Resultado |
|---|---|
| `access-matrix-proposals.spec.ts` (10) e `.postgres.spec.ts` (4) | Matriz coerente com o inventário real; contratos P1/P2/P6; situação atual medida nos controladores reais; isolamento das rotas de pessoas; `POST /exceptions` só ADMIN |
| `adr0007-proposals.spec.ts` (11) e `.postgres.spec.ts` (9) | Robustez da seção "§38" da ADR; 3 execuções estáveis |
| `demo.service.postgres.spec.ts` (3) | Recusa com movimento; 3 cliques simultâneos geram 1 demo; falha antes da gravação libera; falha parcial bloqueia; outras empresas independentes |
| `auth-email-log-privacy.spec.ts` (1) | Log sem o endereço |
| Fotografias ([JSON](evidencias-auditoria-financeira/fotografias-antes-depois-lote38.json)) | 611 meses por empresa, 0 diferenças, 47/47 MATCHED |
| Ensaios sintéticos 33–35 (bancos descartáveis, 126 migrações do zero) | `ok: true` |

### Validação final do lote (02/12/2026)

| Verificação | Resultado |
|---|---|
| `pnpm lint`, `pnpm -r typecheck`, web `pnpm check`, `pnpm build` | OK |
| Prisma: `validate`, 126 migrações, `migrate status` e drift em `postgres`/`integ_clean`/`nexo_dev` | Válido, atualizado, sem drift |
| API (PostgreSQL 55439) | 287 suítes, 2350 testes, 1 snapshot (antes 283/2326) |
| Web | 173 arquivos, 1606 testes |
| Integração real (2 execuções) | 36 suítes, 247 testes, 0 falhas |
| Segurança (`src/auth` + `src/health` + Sentry); `packages/common` | 32 suítes/283 testes; 5 |

### Riscos e limitações

- P1–P6 e as decisões da ADR 0007 continuam pendentes; a medição de "hoje" mostra a exposição atual de cada item.
- A trava da demonstração não resolve a demo dentro da empresa real nem o envio de WhatsApp para número de formato real (decisão D3).
- Os bloqueadores B1–B8 dependem de decisão, ambiente e fornecedor; nenhum deles se resolve com código desta branch.

Próximo lote recomendado (§39): implementar as decisões aprovadas (D1, D2, D3) com fotografia de homologação; preparar o
ambiente de homologação (D5: e-mail, Stripe em modo teste, Sentry, backup) e executar as seções 13–16 do checklist.

## 39. Lote de validação B1, B2, B3 e B6 (02/12/2026)

**Base e escopo.** Branch `codex/plano-mestre-v2-2-lote39`, `main` `6a9968e` (#1270 / §38). Trabalho restrito a testes, CI e registro de execução. Sem alteração de esquema, alteração de permissões em produção, ativação de ADR 0007/P1-P6, provedor real, pagamento real, banco de produção, merge ou deploy.

### Implementado

| Frente | Alteração / prova planejada na CI |
|---|---|
| B1 — convite | Integração em PostgreSQL real com `EmailService` real e `fetch` substituído por resposta simulada; extrai o token do e-mail gerado e conclui ativação/criação única da pessoa. |
| B1 — verificação/recuperação | Testes `auth-email-delivery.spec.ts` extraem os tokens dos links entregues pelo provedor simulado e exercitam `verifyEmail` e `resetPassword`, conferindo o hash persistido, expiração, limpeza do token e incremento de sessão. |
| B2 — backup/restauração | CI adiciona `scripts/run-phase24-backup-restore-drill.sh`, que cria seu próprio projeto Docker/PostgreSQL, verifica hash, restaura o dump, valida relações e escrita no schema e remove volumes no encerramento. |
| B2 — readiness/monitor/rollback | Novo percurso E2E consulta `/health/readiness`, confere o monitor do razão e a conciliação MATCHED, troca os KPIs para LEDGER e volta a LEGACY em organização fictícia, garantindo que a quantidade de entradas imutáveis não mudou. CI adiciona `financial-stabilization.postgres.spec.ts` num banco PostgreSQL `stabilization_test` descartável para desligamento/reativação de gatilho, alerta, backfill e resolução; mantém também a recuperação PostgreSQL/Redis da fase 2.3C e o smoke de Compose com integrações externas desativadas. |
| B3 — demonstração isolada | Reusa `demo.service.postgres.spec.ts` existente, que testa recusa com movimento financeiro, concorrência, falha parcial e independência entre organizações. Não foi criada demonstração em organização real; organização de demonstração do produto continua pendente. |
| B6 — jornada financeira | E2E conecta cliente, catálogo, orçamento aceito, conversão idempotente em uma única O.S., agendamento associado, conclusão, cobrança de R$ 150,00, baixa manual de teste, replay com a mesma chave, uma entrada no razão, moeda BRL, saldo zero e reconciliação/monitor sem divergências. |
| UX essencial | Inspeção de código do onboarding existente: breakpoints responsivos e contrato de tema presentes. Revisão visual real em desktop/mobile e aceite do proprietário permanecem pendentes. |

### Evidências e validação

| Verificação | Resultado nesta execução |
|---|---|
| `git diff --check` | Sem apontamentos antes da publicação; repetir após o commit. |
| Lint, typecheck, build, Prisma, testes unitários, integração e segurança locais | Não executados: esta cópia isolada no Windows não contém pnpm/Corepack nem dependências instaladas. |
| CI da PR #1271 | Aprovada no commit `ffe34a5f`. Backup/restauração, Prisma (migrações e drift), isolamento e jornada E2E, recuperação PostgreSQL/Redis, rollback e monitor do razão, suítes completas, segurança, lint, typecheck e build concluíram com sucesso. [Execução da CI](https://github.com/machado470/NexoGestao/actions/runs/47024301316). |
| Migrações/histórico financeiro | Sem migração nova e sem acesso ou escrita fora da base descartável criada pela CI. |
| Documentos de lançamento/acesso/ADR 0005-0007 | Restrições mantidas. ADR 0007 e P1-P6 continuam propostas desligadas; checklist de homologação não foi declarado concluído. |

### Bloqueadores e continuidade

1. PR #1271 integrada à `main` em `a4383055` em 03/12/2026. [Validação do Compose descartável](https://github.com/machado470/NexoGestao/actions/runs/47024301332) aprovada.
2. Concluir rollback de release e alerta observado em ambiente de homologação descartável; os testes de recuperação/rollback de KPI não substituem a homologação controlada do checklist.
3. Executar o [roteiro de demonstração isolada](2026-12-03-roteiro-demonstracao-isolada.md) e registrar as evidências da jornada e da revisão visual.
4. Fazer revisão visual das telas essenciais e onboarding em desktop e celular, claro e escuro, com aprovação do proprietário.
5. Manter sem ativação as decisões D1-D6, ADR 0007 e propostas P1-P6, até aprovação própria.

# Financeiro Premium V9 — referência de produto aprovada
Data: 13/12/2026. Estado: desenvolvimento incremental; protótipo aprovado, implementação parcial.

## Direção
Uma central de comando integrada, com Geral, Operações, Saúde financeira e Conciliação. Preservar o layout global, os temas/tokens do Nexo, responsividade e acessibilidade. As três áreas atuais devem continuar com suas responsabilidades, URLs, permissões RBAC e direitos comerciais; a carteira de OS permanece Gestão de serviços (FI-1). Não montar consultas de áreas não autorizadas. Sem dados fictícios na aplicação real.

## Entregas
1. Integração inicial: navegação interna comum nas três rotas existentes, sem alterar cálculos, endpoints, permissões ou deep links. Evoluir depois para uma entrada global única sem perder acessos autorizados. A primeira alteração desta branch limita-se à navegação interna.
2. Integridade: inventariar fontes de indicadores, distinguir faturamento, recebimento bruto/líquido, liquidação, disponibilidade e resultado. Corrigir contrato de pagamentos parciais entre UI/API; validar moeda, centavos, concorrência, idempotência, estornos e cancelamento. Não confundir ausência de dado com zero. Confirmar regras de chargeback e fechamento da ADR 0007 antes de ativar.
3. Central: Geral com dados oficiais e links investigáveis, ações rápidas e agenda; Operações com cobranças, recebimentos, despesas e histórico; Saúde com resultados, categorias e relatórios; Conciliação com razão, liquidações, divergências, evidências e auditoria. Reutilizar as páginas e contratos existentes. Preferências de apresentação por usuário/organização conforme decisão de produto.
4. Expansão: contas a pagar (parcial, parcelas e recorrência), contas/carteiras e transferências atômicas sem efeito em receita/despesa; fluxo de caixa temporal por conta/moeda e cenários explicitamente estimados. Integração compras/fornecedores; centros de custo e lucratividade por produto/serviço. Distinguir caixa e competência com datas de reconhecimento reais; obrigações futuras não são automaticamente despesas de dezembro. Não apresentar resultado gerencial como DRE contábil ou saldo bancário. Taxas e calendário reais, sem fixar 2% do protótipo.
5. Controle: investigar divergências mesmo com liquidação parcial; evidência, resolução, histórico; fechamento com snapshot, escopo, aprovação e reabertura autorizada, critérios contábeis aprovados. Estornos e ajustes com autorização do servidor e justificativa auditável. Luma com diagnóstico fundamentado e ações supervisionadas.

## Critérios transversais de aceite
- A mesma operação não duplica recebimento/despesa; transferência conserva saldo total por moeda.
- Pagamentos parciais e estornos reconciliam saldo pendente, razão e disponibilidade sem duplicidade; validar falha, retries, concorrência e isolamento.
- Respeitar RBAC, Nexo Modular, isolamento por organização, moeda e fuso. Não alterar preços, contratos, Stripe, serviços ou flags comerciais.
- Preservar URLs, links de OS/cliente/cobrança, histórico, mobile e desktop. Nenhum valor fictício em produção.
- Testes unitários, integração PostgreSQL, testes web/RBAC/rotas, CI, revisão e verificação autenticada em homologação. Produção permanece manual e sujeita à aprovação.
- Esta PR não entrega os itens 2–5 nem comprova a execução dos testes. Decisões contábeis e validação funcional ainda pendentes.

## Lote 1 — consolidação visual e dados oficiais
Base: merge da PR #1393 (`be1b403`). Uma única PR para a evolução das três áreas. A visão geral permanece na rota `/finances`, junto das operações, para preservar URLs, RBAC, catálogo comercial e deep links. Recebimentos por origem passam a compartilhar o ciclo de atualização da carteira; indicadores mensais e históricos são distinguidos; falha da carteira não deve ocultar as outras consultas. Comparações gráficas usam exclusivamente os valores dos contratos existentes, com a moeda registrada e sem inventar série histórica. Saúde e conciliação recebem apresentação consistente e navegação mais compacta. Novos testes cobrem a escala e os estados do resumo. Sem alterar backend, cálculos oficiais, Stripe, flags, migrações ou infraestrutura. Pendente: CI e revisão, validação autenticada mobile/desktop em homologação. Contas, transferências, projeção, competência e fechamento da V9 dependem dos contratos reais e seguem para lote posterior.


## Lote 2 — operação, rastreabilidade e preparação para conferência
Base: merge da PR #1394 (`c523d1d`). Entrega agrupada nos contratos existentes:
- Carteira paginada com agenda de vencimentos oficiais das cobranças abertas no recorte carregado, sem recalcular atraso ou prometer cobertura integral do fluxo de caixa.
- Razão com paginação, origem e todos os tipos de lançamento, links para cobrança quando o módulo Gestão de serviços está disponível, e ações de liquidação apenas para entradas elegíveis.
- Conferência mensal informativa: conciliação do mês, alertas globais de liquidações/reembolsos/contestações e alterações retroativas. Ausência de resposta não equivale a zero. Não certifica nem encerra o período.
- Data de crédito no fuso confirmado da organização, sem conversão fixa UTC; atualização de consultas dependentes após liquidação/anulação.
- Comparações monetárias por moeda, sem rotular agregados sem denominação como BRL. Mensagem de pagamento integral compatível com o contrato real.

### Limites encontrados na auditoria do backend (não ativados)
- `FinanceService.payCharge` exige `amountCents === charge.amountCents`, muda o estado para PAID e usa a proteção de versão e idempotência. Pagamentos parciais exigem revisão do contrato transacional, estado, índices/constraints, estornos, Stripe, outbox e testes de concorrência; não habilitar apenas na UI.
- `FinancialReceiptEntry` e `ReceiptSettlement` registram recebimentos e liquidações; não representam saldo bancário. A liquidação ativa é integral; não simular liquidação parcial.
- `Expense` representa despesas registradas; não confundir com obrigação a pagar, baixa ou movimentação em conta. `CashRegisterSession`/`CashMovement` são caixa do PDV. Não há modelos dedicados de conta financeira e obrigação a pagar identificados no schema revisado.
- Contas, transferências e contas a pagar devem compartilhar escrituração coerente, por organização/moeda, com saldo inicial explícito, lançamentos compensatórios, idempotência, atomicidade e isolamento. Não migrar saldos inferidos.
- Fluxo de caixa e competência exigem datas, eventos de reconhecimento e obrigações próprios. Saúde Financeira permanece visão operacional e mostra o resultado oficial existente; não é DRE.
- ADR 0007 continua proposta: opções de fechamento, tratamento retroativo, chargeback e demais decisões pendentes. Nenhuma alteração na política contábil, nenhuma ativação de fechamento.

Próxima frente estrutural: especificar e testar contratos e persistência de contas/obrigações/transferências e pagamentos parciais, com revisão da matriz de permissões e das decisões contábeis. Aceite do lote atual: CI, auditoria comercial, revisão de segurança, validação autenticada em homologação. Não houve migração, alteração da API, merge ou deploy nesta entrega.


## Lote 3 — fundação transacional de tesouraria (inativa)
Base: merge da PR #1395 (`b37ffd2`). Migração aditiva `20270101090000_treasury_v9_foundation`. Nenhum saldo histórico inferido; nenhuma alteração nos documentos ou razão de recebimentos.
- `TreasuryAccount`: conta com moeda, saldo inicial explícito e evento de criação auditado; sem edição de saldo.
- `TreasuryPayable`: obrigação com vencimento civil explícito; parcelas positivas que conservam o total em centavos, cadastro atômico e replay por chave.
- `TreasuryMovement`: transferência como um único registro com origem/destino e baixa de obrigação como saída da conta. FKs compostas garantem mesma organização/moeda; CHECKs garantem formato e valores; triggers recusam UPDATE. Não há API de exclusão; retenção e exclusão administrativa precisam de decisão antes de ativação.
- `TreasuryService`: serviço interno não registrado no módulo, sem rotas HTTP/BFF ou tela ativa. Verifica usuário ADMIN/MANAGER ativo da organização, serializa escritas por trava da organização no PostgreSQL, confere saldo disponível e saldo da obrigação, registra auditoria na mesma transação e rejeita reutilização divergente da chave. A proteção de saldo/concorrência depende do serviço como único escritor; antes de ativar, validar escopo CLS, política comercial, RBAC, retenção, guardas e todos os canais de escrita.
- Baixa parcial de conta a pagar suportada no serviço; **pagamento parcial de cobrança a receber continua fora deste lote**. Não alterar FinanceService.payCharge, Stripe, outbox ou a semântica de charge PAID.
- Não integrar automaticamente Expense, PDV, ReceiptSettlement ou resultados oficiais: os eventos de reconhecimento, vínculo a compras, compensação/estorno, depósito de recebimentos e prevenção de dupla contagem precisam de contrato aprovado. Saldo da tesouraria não é saldo conciliado do banco.
- Testes unitários e integração PostgreSQL escritos: centavos, datas civis, replay, concorrência, saldo insuficiente, baixa parcial, isolamento, constraints, imutabilidade de UPDATE e rollback de falha de auditoria. Execução ainda não comprovada; exigir CI, prisma drift, migração em banco descartável, revisão e homologação antes de liberar rotas.
- Próximo lote: integrar a tesouraria à autoridade financeira existente e ao front-end com contratos e direitos comerciais reais, completar pagamentos parciais de recebíveis e reversões, preservar o resultado oficial. Fluxo de caixa/competência e encerramento formal seguem dependentes da definição de eventos e ADR 0007.

Esta entrega deixa uma fundação persistente/testável, não uma tesouraria disponível ao usuário. Nenhuma implantação manual, serviço Railway novo, credencial, mudança de flags ou produção.


## Lote 4 — integração de consulta da tesouraria, API e web
Base: PR #1397 (`65244cf`). A estrutura de tesouraria passa a ser consultável por ADMIN/MANAGER no Financeiro existente, sem criar outro módulo.
- `GET /finance/treasury/overview`: leitura paginada (20 por seção) de contas, obrigações e movimentações, com saldo derivado, referências e vencimentos civis. A sessão determina a organização; o serviço revalida o usuário ativo e o papel. Trava transacional da organização mantém a consistência com as escritas do serviço. Sem chaves de idempotência, hashes, identificadores de atores ou de organização na resposta.
- API usa os guardas JWT, papéis e estado operacional, e as rotas se enquadram na área comercial `financeiro`. BFF usa `financeReaderProcedure`, contratos Zod estritos e não encaminha escritas. Inventário de permissões atualizado para revisão.
- Seção Tesouraria dentro de `/finances`: consulta sob demanda, abas Contas / A pagar / Extrato, paginação independente, valores por moeda, saldos iniciais explícitos, parcelas e referências, estados de erro/vazio. Sem montar consulta ao abrir o Financeiro; sem alterar totais existentes. Não representa saldo conciliado nem resultado contábil.
- Os DTOs de criação, parcelamento, transferência e baixa estão preparados, mas os quatro POSTs recusam execução no servidor incondicionalmente. Resposta e BFF exigem `writesEnabled: false`. Nenhum formulário de escrita ativo. Esta decisão é deliberada até validar compensações, retenção, autorização comercial transacional, integração com recebimentos/despesas e regras de ativação. Nenhuma variável ou flag de produção foi criada ou alterada.
- Testes escritos para inventário de permissões, papéis, escopo, bloqueio das quatro escritas, contratos BFF, renderização e leitura PostgreSQL com movimentos e saldos reais; execução depende de CI.
- Não inclui nova migração, pagamento parcial de recebíveis, estornos compensatórios, projeções, competência ou encerramento. A próxima entrega deve resolver essas lacunas estruturais antes de oferecer operações de escrita ao cliente.

Aceite: CI completo e revisão; confirmar a migração do Lote 3 e validar consulta em homologação após merge autorizado. Sem deploy manual, alteração de produção, Stripe ou infraestrutura.


## Lote 5 — reversões compensatórias e preparação operacional
Base: PR #1398 (`b7e3e52`). Migração aditiva `20270102090000_treasury_v9_reversals`.
- `TreasuryReversal` referencia a movimentação original por FK composta (id, organização, moeda), com uma única reversão por original, chave de replay por organização, justificativa, comprovante, ator e data. O original não é alterado; UPDATE da reversão é proibido. Exclusão administrativa/retention permanece pendente; não há API de exclusão.
- `TreasuryService.reverseMovement` revalida ADMIN ativo da organização dentro da mesma transação serializada das operações. Exige motivo de 10–200 caracteres e referência, usa o valor e as contas originais, impede replay divergente, estorno duplo, saldo insuficiente de destino e reabertura excessiva de obrigação. Auditoria e compensação são atômicas.
- Reversão integral de transferência neutraliza as duas pernas e conserva saldo agregado por moeda; reversão integral de uma baixa parcial devolve seu efeito ao saldo da conta e da obrigação. Não estorna uma fração de um lançamento, não movimenta dinheiro real nem solicita reembolso externo.
- Saldos atuais e overview consideram os eventos de compensação; extrato conserva original e mostra motivo, comprovante e data do evento. Campos de reversão são opcionais no contrato de leitura para preservar registros não revertidos.
- DTO e POST `/finance/treasury/reversals` preparados, restritos a ADMIN e incondicionalmente bloqueados juntamente com as outras escritas. BFF continua somente leitura. Não se oferece formulário ativo nem se altera o estado de ativação, Stripe, catálogo, flags ou produção.
- Testes escritos: idempotência, concorrência, rollback de auditoria, insuficiência de fundos, papéis, FK de organização/moeda, preservação do original, reabertura de obrigação, contratos e renderização. A execução pelo CI e a migração em banco descartável ainda precisam ser confirmadas.
- Antes de ativar: contrato de retenção e proteção contra exclusão indevida, garantia de escritor único/concorrência, integração comercial transacional, eventos de entrada/saída e vínculo com Expense/recebimentos/PDV sem dupla contagem, critérios de validação do comprovante, autorização e homologação autenticada. Formulários e ações reais de escrita serão conectados somente com esses critérios satisfeitos. Pagamento parcial de cobrança a receber, fluxo de caixa, competência e fechamento formal continuam pendentes; ADR 0007 não foi alterada.

Sem merge, deploy manual, criação de serviços ou operação monetária externa.


## Lote 6 — preparação operacional de ponta a ponta, ainda inativa
Base: PR #1399 (`3697335`). Sem nova migração.
- Os cinco POSTs de tesouraria passam a ter implementação real conectada ao serviço e à identidade autenticada: criação de conta, criação de obrigações parceladas, transferência, baixa de obrigação e reversão integral. Retornam somente identificadores dos registros. Guardas, escopo por organização/moeda e ADMIN exclusivo para estorno permanecem. A chave de liberação versionada do servidor continua false; nenhuma requisição, variável de ambiente ou preferência de tenant pode ativá-la.
- Serviço recebe callbacks opcionais de admissão comercial: trava do medidor antes da trava de organização para minimizar inversão de locks; verificação comercial dentro da mesma transação somente para novo evento, após replay e validações. Sem alterar a política ou cobrança atual. O BFF tem cinco mutations tipadas, valida entradas/saídas, preserva RBAC e possui bloqueio versionado independente. O contrato de overview rejeita upstream habilitado prematuramente.
- Editor responsivo da V9 conectado às mutations: conta, obrigação com datas explícitas das parcelas, transferência, baixa e estorno. Valor decimal convertido exatamente em centavos, moeda explícita, confirmação de evidência, referência e justificativa, chave de idempotência preservada enquanto o formulário permanece montado. Sem reenvio automático. Editor oculto enquanto a versão ou o servidor não autorizarem escrita. Consulta permanece funcional.
- Testes escritos de bloqueio em API/BFF/UI, validação monetária, admissão/replay e rollback em PostgreSQL. CI e homologação pendentes.

### Critérios restantes antes de liberar
1. O medidor `finance_critical_actions` atualmente conta Charge e Payment, não tesouraria; chamar a admissão é preparação, não medição completa das novas operações. Definir quais eventos consomem limite, se estornos corretivos ficam isentos e como contabilizar sem duplicar eventos já existentes. Não modificar catálogo, preços ou contratos sem decisão.
2. Integração das entradas: uma liquidação ativa contém gross/fee/net e pode ser anulada; não creditar valor bruto nem contar novamente como receita. Projetar vínculo único por fonte e evento, compensação de anulação, reembolso e chargeback, corte temporal do saldo inicial, moeda e evidência. Dinheiro/PDV tem fonte distinta. Nenhuma entrada de tesouraria automática ou avulsa criada neste lote.
3. Integração das saídas: Expense é registro de despesa, não baixa de conta. Vincular obrigação/baixa a evento oficial sem reconhecer a mesma despesa duas vezes; definir momento de reconhecimento e recorrência. Nenhuma gravação em Expense ou indicadores oficiais feita neste lote.
4. Retenção e proteção contra exclusões, cancelamento/correção de contas e obrigações, garantia de escritor único, comportamento após expiração de acesso, limites de autorização e recuperação de tentativas incertas após navegação/reload precisam ser definidos/testados. O editor atual limita seleção aos registros paginados consultados e mantém a chave apenas em memória; antes da abertura, implementar recuperação persistente da tentativa e testar interação real mobile/desktop.
5. Validar migração do Lote 5 em homologação, CI completo, revisão Codex e jornadas autenticadas de autorização/negação/rollback. Abertura das escritas exige revisão conjunta dos dois gates e autorização explícita; não basta alterar um booleano.

Sem alteração de produção, sem nova flag de ambiente, sem deploy manual, sem alteração de Stripe ou integração bancária. Pagamentos parciais de cobranças a receber, fluxo de caixa, competência e encerramento formal permanecem pendentes.


## Lote 7 — origens financeiras e vinculação interna, ainda inativa
Base: PR #1400 (`aa0fa42`). Migração aditiva `20270103090000_treasury_v9_sources`; nenhum backfill.
- `TreasuryReceiptCredit`: vínculo único com um recebimento oficial e sua liquidação, usando o valor líquido verificado, conta da mesma organização/moeda e data posterior ao corte de abertura. Não cria Payment, Expense, nova receita ou novo recebimento. Não aceita valor fornecido pelo cliente. Dinheiro em caixa, recebimentos sem liquidação e documentos com ajustes de reembolso exigem conferência separada.
- `TreasuryReceiptCompensation`: evento separado, integral, restrito a ADMIN, condicionado à anulação da liquidação e evidência independente da devolução de fundos. A anulação sozinha não altera saldo da tesouraria. Rejeita saldo insuficiente, replay divergente e compensação duplicada. O original permanece no histórico. Uma segunda liquidação do mesmo recebimento não pode ser creditada automaticamente, mesmo após compensação.
- `TreasuryExpenseLink`: vínculo documental de uma despesa avulsa ativa, com moeda/valor explicitamente iguais, a uma obrigação de parcela única já existente. Não cria despesa ou pagamento, não debita a conta e não muda reconhecimento contábil. Alterações posteriores na despesa são sinalizadas; recorrências, parcelamentos de despesas, compras, cancelamento e reatribuição exigem contrato posterior.
- Créditos e compensações entram apenas no saldo interno da tesouraria; não entram novamente nos KPIs oficiais. FK composta e unicidade por fonte, organização e moeda, trava de organização e de documento (NOWAIT), validação de ator, replay e auditoria na transação; triggers recusam UPDATE. Nenhuma escrita nova é exposta por HTTP/BFF. O gate existente permanece false na API e web.
- `GET /finance/treasury/sources`: consulta separada paginada e protegida por ADMIN/MANAGER, escopo da sessão, com recebimentos/PDV, liquidação bruta/taxas/líquida, origem documental, vínculo, compensação e avisos de reembolso; despesas avulsas/recorrentes, vínculo e divergências posteriores. Interface responsiva sob demanda, contratos Zod estritos e estados de erro/vazio.
- Testes escritos: fonte oficial real, valor líquido, corte temporal, replay, isolamento, anulação e compensação, preservação do razão, reembolso, vínculo de despesa e alteração posterior, RBAC/BFF e renderização. Executar CI, migração e drift em banco descartável, revisão Codex e homologação antes de considerar a entrega validada.

### Limites e próximos critérios
Não automatiza créditos bancários, importação de caixa PDV, reembolsos/chargebacks, segunda liquidação após compensação ou saídas avulsas. Não resolve reconhecimento de despesas recorrentes/parceladas, encerramento contábil ou pagamentos parciais de cobranças. O aviso de ajustes por documento é conservador e a leitura não garante confirmação bancária; alterações posteriores nas fontes exigem conferência. Estudar proteção de exclusão/retenção, bloqueio de novas movimentações quando a fonte entra em conflito, concorrência entre provedores/razão e tesouraria, recuperação persistente de idempotência, correções de vínculos e medição comercial antes de liberar. Os vínculos restringem exclusão das fontes referenciadas; validar ciclo de vida de tenant e reversão operacional antes da ativação. Sem alteração de Stripe, preços, catálogo, política comercial, variáveis, produção ou deploy manual.


## Lote 8 — fluxo de caixa e navegação centralizada
Base dependente do Lote 7, PR #1401 (`4bc6966`). Sem nova migração.
- Uma única entrada Financeiro no menu principal desktop/mobile; Geral e operações, Saúde Financeira e Conciliação são navegação interna abaixo do cabeçalho da respectiva página. Preservados URLs, deep links, guardas RBAC e direitos comerciais. A rota ativa continua destacando Financeiro no menu. Cabeçalho de operações conserva Nova cobrança conforme permissões.
- `GET /finance/treasury/cash-flow` é somente leitura, protegido pelo mesmo escopo ADMIN/MANAGER e organização autenticada. Filtros de moeda, conta, histórico de 30/90/180 dias e horizonte de 30/60/90 dias no fuso oficial. A consulta usa eventos originais e compensações por data de registro, sem reescrever o passado. Saldos iniciais não são receita; transferências internas ficam fora do consolidado e aparecem no recorte individual.
- Cenário conservador: saldo interno registrado menos obrigações vencidas e a vencer no horizonte, descontando pagamentos efetivos e restaurando baixas estornadas. Sem conta cadastrada, saldo/projeção indisponíveis, não zero. Projeção por conta não é calculada porque as obrigações ainda não possuem alocação antecipada.
- Cenário bruto de recebimento integral é hipotético, somente quando a carteira de cobranças autorizada estiver completa, atualizada e consistente na página consultada. Não pressupõe entrada bancária efetiva, nem soma recebíveis ao saldo oficial. Carteira incompleta, moeda/vencimento/valor inválidos ou dados duplicados tornam a hipótese indisponível; não estima por extrapolação.
- UI responsiva sob demanda, filtros, comparação de entradas/saídas, histórico diário, vencimentos e dois cenários; filtro individual limitado às primeiras 100 contas da moeda, consolidado inclui todas. Sem escrita, integração bancária, previsão probabilística, taxas futuras, competência ou encerramento.
- Testes adicionados para escopo, transferências, estorno, crédito/compensação, projeção, contratos e navegação. CI, revisão Codex e validação visual autenticada pendentes. Lote 8 depende do merge e da migração do Lote 7.

Gates de escrita continuam false. Sem alteração de Stripe, catálogo, preços, infraestrutura, produção ou deploy manual.

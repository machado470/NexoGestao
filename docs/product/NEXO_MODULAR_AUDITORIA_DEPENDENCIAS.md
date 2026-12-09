# Nexo Modular — auditoria das dependências entre módulos (Lote E, tratada no Lote F, 09/12/2026)

> Análise estática. Prova: `apps/web/server/commercial-module-dependencies.audit.test.ts`. Uma dependência nova, ou uma da lista que deixe de existir, faz o teste falhar. **Lote F:** todas as dependências foram tratadas por desacoplamento (§5); o teste exige o gate do módulo de destino em cada arquivo que faz a chamada cruzada.

## 1. Método

Para cada rota de módulo do catálogo v3 (rascunho), a auditoria segue a cadeia abaixo. Não existe um segundo mapa de módulos:

1. rota do web (`App.tsx`) → página;
2. só os componentes e hooks que a página usa de fato;
3. chamadas `trpc.*` → procedimento do BFF → rota da API (analisador do contrato BFF → API, C8);
4. área comercial da rota (`classifyRoutePath`, a mesma regra do MOD-03a).

Uma área de **outro módulo**, fora de `requires` (direto ou indireto), é uma dependência não declarada. Com as restrições ligadas (MOD-03b), a chamada seria recusada para quem não tem o módulo de destino.

**Garantias do teste:**
- toda rota de módulo tem tela ou é apelido de outra;
- todo procedimento usado chega a uma rota da API classificada.

## 2. Resultado da auditoria (Lote E)

> Situação original, mantida como registro. O tratamento aplicado está na §5.

| Tela (módulo) | Consulta | Tratamento proposto | Planos da v3 afetados |
|---|---|---|---|
| `/appointments`, `/calendar` e `/service-orders` (Gestão de serviços) | Gestão de equipe: `people.assignees` e `people.operationalSummary` (responsável e carga) | **Reclassificar como Core** a leitura de responsáveis | **FREE**: sem isso, o FREE não atribui OS nem agendamento, que são funcionalidades críticas |
| `/service-orders` (Gestão de serviços) | Estoque: materiais da OS (reserva e baixa) | **Degradar**: sem Estoque, a seção de materiais some e a OS continua | **FREE** |
| `/quotes` (CRM) | Gestão de serviços: catálogo de serviços | **Declarar** `requires` na próxima versão do catálogo | nenhum padrão; só o plano personalizado |
| `/finances` (Financeiro) | Gestão de serviços: cobranças (FI-1) | **Declarar** `requires` | nenhum padrão; só o plano personalizado |
| `/whatsapp` (WhatsApp) | Gestão de serviços: agendamentos, OS e cobranças do cliente | **Declarar** `requires` | nenhum padrão; só o plano personalizado |
| `/commercial-insights` (Inteligência empresarial) | Estoque: envelhecimento de estoque | **Decidir**: declarar Estoque como requisito ou ocultar a seção | nenhum padrão; só o plano personalizado |

**Declaradas e coerentes:** Compras → Estoque e Vendas e PDV → Estoque.

## 3. Consequências para o plano (Lote E; superadas pela §5)

1. **Pré-requisitos do MOD-03b (bloqueado):**
   - reclassificar a leitura de responsáveis (`/people/assignees` e o resumo operacional) como Core;
   - degradar a seção de materiais da OS sem Estoque.

   Sem os dois, ligar as restrições quebraria a OS e a agenda no FREE.
2. **Próxima versão do catálogo (sem gravar nem publicar):**
   - acrescentar a Gestão de serviços como requisito de CRM, Financeiro e WhatsApp, por causa do plano personalizado;
   - decidir o Estoque na Inteligência empresarial.

   A v3 continua só em código, e a mudança entra junto com a autorização de gravar a versão.
3. **Plano personalizado:** hoje o configurador deixa contratar WhatsApp, Financeiro ou CRM sem Gestão de serviços, e a tela desses módulos depende dela. A jornada só pede proposta (não contrata), então não há impacto real até a contratação modular existir.

## 4. Limites da análise

- Conta só chamadas `trpc.*` alcançáveis pela página. Uma chamada montada dinamicamente não aparece.
- Componentes compartilhados por várias telas, como a barra superior e o layout, ficam fora porque não são importados pelas páginas. A sessão (`session.me`) é Core.
- Em arquivos com várias páginas (`CommercePages.tsx`), entram só a função da página e as declarações que ela usa.

## 5. Tratamento aplicado (Lote F, 09/12/2026)

O proprietário pediu para priorizar o **desacoplamento**. Nenhuma dependência virou `requires`, e a v3 continua só em código.

**Mecanismo.** `useModuleAvailable(moduleId)` (`apps/web/client/src/lib/commercial-module-gate.tsx`):
- decide se uma seção pode consultar a API de outro módulo;
- usa o mesmo interruptor da navegação (MOD-06a). Com `COMMERCIAL_NAVIGATION_HIDES_ITEMS` desligado (hoje), ou com a API sem aplicar restrições, todo módulo fica disponível e **nada muda para os clientes**;
- falha aberta: sem direitos lidos, o módulo conta como disponível;
- os direitos vêm da leitura que o layout já faz (`billing.entitlements`), por contexto. Não há uma segunda chamada.

| Tela (módulo) | Destino | Tratamento aplicado | Sem o módulo de destino |
|---|---|---|---|
| `/appointments`, `/calendar` e `/service-orders` | Gestão de equipe | **CO-1:** `GET /people/assignees` (id e nome) passa ao Core. O resumo operacional **degrada** | A atribuição de responsável continua. O aviso de carga some, e o calendário mostra um aviso no lugar da capacidade da equipe |
| `/service-orders` | Estoque | **Degradar** | A seção de materiais some e não consulta a API. Criar, executar, concluir e cobrar a OS continuam |
| `/quotes` (CRM) | Gestão de serviços | **Degradar** | A busca no catálogo dá lugar a um aviso. Os itens já incluídos continuam editáveis |
| `/finances` (Financeiro) | Gestão de serviços | **Degradar** | A carteira de cobranças dá lugar a um aviso com o caminho `/billing`. Resumo, origem dos recebimentos e fila continuam |
| `/whatsapp` | Gestão de serviços | **Degradar** | O contexto do cliente (agendamentos, OS e cobranças) fica vazio. A conversa continua |
| `/commercial-insights` | Estoque | **Degradar** | O envelhecimento de estoque some. Os demais indicadores continuam |

**CO-1 (rota de API).** Só a área comercial de `GET /people/assignees` muda. Papéis (ADMIN, MANAGER, STAFF e VIEWER), guardas e resposta continuam os mesmos, e o CRUD de `/people` segue restrito a ADMIN, na Gestão de equipe. Os testes provam três coisas:
- a diferença sobre todas as rotas reais é só essa;
- o direito efetivo por papel (`moduleRoleAccess`) é idêntico em todos os módulos;
- a rota nunca recebe guarda de módulo.

**OS sem Estoque (API).** O módulo de OS não importa nada de `commerce`, e o fluxo da OS até o recebimento só usa Gestão de serviços e Core (`service-orders-without-stock.spec.ts`). As reservas apontam para a OS, nunca o contrário.

**Impacto nos planos da v3.** O FREE perde só seções degradáveis:
- aviso de carga;
- capacidade da equipe;
- materiais da OS.

Nenhuma chamada fica sem gate. Os pré-requisitos da §3.1 para o MOD-03b estão atendidos. **O MOD-03b e o MOD-06b continuam bloqueados até a validação do O1.**

**Pontos para decisão do proprietário (não bloqueiam):**
- no plano personalizado, um CRM sem Gestão de serviços não cria orçamento com itens novos, porque o orçamento usa o catálogo. Declarar o requisito na próxima versão do catálogo continua possível;
- um Financeiro sem Gestão de serviços mostra só resumo e fila.

## 6. Auditoria completa (Lote G, 09/12/2026)

### 6.1 Gates comerciais e dependências

**Achado.** A auditoria dos Lotes E e F cobria só as telas dos módulos. Estendida às telas do Nexo Core e ao layout comum, ela encontrou **nove chamadas a módulos sem degradação**. Com o MOD-03b, essas chamadas quebrariam o Core de um plano sem esses módulos.

| Tela do Core | Consulta | Correção |
|---|---|---|
| `/customers` | Agendamentos, OS e cobranças do cliente, e criação de agendamento e de OS (Gestão de serviços); aviso de carga (Gestão de equipe) | Gate: cadastro e ficha continuam, e essas seções ficam indisponíveis |
| `/profile` | Contexto operacional (Gestão de equipe) | Gate: aviso no lugar do resumo |
| `/audit` | Nomes da equipe (Gestão de equipe) | Gate: autores continuam pelos eventos e pelo resumo |
| Layout (busca global) | OS na busca (Gestão de serviços) | **BFF:** uma recusa (403) às OS devolve lista vazia, e os clientes continuam. Outros erros propagam. Isso também corrige a busca de papéis sem acesso às OS |

**Garantia.** `commercial-module-dependencies.audit.test.ts` agora cobre as telas de módulos, as telas do Core e o layout:
- toda chamada a outro módulo precisa de gate no arquivo ou na página;
- ou de degradação no BFF, conferida no código do roteador;
- uma chamada nova sem tratamento faz o teste falhar.

### 6.2 Segurança das mudanças de plano

| Verificação | Resultado |
|---|---|
| Troca de plano reabre o acesso integral? | Não. A política é herdada (Lote F), testado em PostgreSQL real. |
| Troca de plano desfaz um rollback? | Não. O legado é herdado (Lote G). |
| Corrida entre troca de plano e troca de política | Serializada pela trava da assinatura. Os dois sentidos foram testados em PostgreSQL real e provados por mutação. |
| Snapshots | Só acréscimo e imutáveis. `UPDATE` e `DELETE` direto são recusados. |
| Exclusão de assinatura apagaria o histórico | Nenhum código de produção apaga `Subscription`. Teste estático. |
| Política desconhecida ou malformada | Nunca restringe. **Corrigido no Lote G:** chaves herdadas do protótipo (`constructor`, `__proto__`) eram tratadas como conhecidas. |
| Isolamento multi-tenant | A troca de política e a herança só leem a própria organização. Testado. |
| RBAC | CO-1 sem mudança de papel. O direito efetivo por papel é idêntico (Lote F). |

### 6.3 Pontos que continuam para o MOD-03b

- A guarda HTTP por módulo ainda não existe. Ela deve usar `commercialGuardApplies` e `commercialEnforcementMode`, nunca uma segunda regra.
- O web deve passar a receber o modo por organização da API (`shadow` ou `enforce`) quando a guarda existir. Hoje usa `enforcement.active`, sempre `false`.
- Roteiro completo: `docs/product/NEXO_MODULAR_ATIVACAO_GRADUAL.md`.

## 7. Auditoria do Lote H (09/12/2026): API, BFF, navegação, URL, permissões

| Camada | Verificação | Resultado |
|---|---|---|
| API | Toda rota do inventário tem decisão comercial | Sim: nenhuma não classificada; só rotas autenticadas de módulo consultam direitos, e nenhuma com estágio `off`. |
| API | Legado em `enforce` simulado | Zero recusas em todas as rotas e planos. |
| API | Business modular em `enforce` simulado | Só recusa rotas de módulo indisponível. |
| API | Exigências extras | Apontam para rotas reais e autenticadas (`POST /finance/charges/:chargeId/remind` → WhatsApp). |
| Permissões | Ordem RBAC → comercial | A guarda é interceptor (depois das guardas) e não aparece em `@UseGuards`: só recusa o que o RBAC permitiu. |
| BFF | Recusa comercial | `upstreamCode` + `commercialDenial` sanitizado; recusa de papel e detalhes forjados não vazam. Busca global degrada (Lote G). |
| Navegação ⇔ URL ⇔ seções | Mesma regra nos três | Testado sobre todas as rotas do `App.tsx` com tudo ligado (simulação). |
| URL direta | Apelidos | **Corrigido:** `/launches` (apelido de `/finances` fora do `includes`) caía no Core por URL direta; agora herda o Financeiro. |
| Dependências entre módulos | Transições de plano | Upgrade monótono; downgrade só perde rotas dos módulos que saem; dependências obrigatórias entram com o módulo avulso; revogação de Financeiro não afeta a cobrança da OS (FI-1). |

Pendência registrada para a integração: os envios de WhatsApp sem rota HTTP precisam da verificação no ponto de envio (`NEXO_MODULAR_MODO_SOMBRA.md` §6).

## 8. Auditoria do Lote I (09/12/2026): fluxos assíncronos, WhatsApp e cobertura

| Verificação | Resultado |
|---|---|
| Agendadores e filas classificados | 13 de 13 (`COMMERCIAL_ASYNC_FLOWS`); um novo faz o teste falhar. |
| Criação de mensagem de saída | Só em `WhatsAppService.enqueueMessage` (ponto `whatsapp.outbound`). |
| Envio ao provedor | Só despacho de mensagens já admitidas (processador e recuperação), com claim que exige assinatura válida. |
| Origens de envio de WhatsApp | 9 arquivos inventariados (`WHATSAPP_OUTBOUND_ORIGINS`); uma nova faz o teste falhar. |
| Lacunas achadas | **Agenda de relatório financeiro** e **motor de governança** continuariam rodando sem o módulo: ganharam pontos próprios (preparados, não ligados). |
| Cobertura por módulo | Todo módulo vendável tem rotas na API; todo módulo tem medição de uso ou motivo registrado. |
| Cobertura por plano e política | Toda combinação plano × política × módulo tem decisão determinística, em v2 e v3; legado sempre permitido; módulo da composição sempre permitido. |
| Organizações | Decisão de uma nunca usa direitos de outra. |
| Rollback | Política legada ou estágio `off` liberam guarda HTTP, pontos assíncronos e web ao mesmo tempo. |

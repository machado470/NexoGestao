# Nexo Modular — auditoria das dependências entre módulos (Lote E, 09/12/2026)

> Análise estática, sem efeito em tempo de execução. Prova: `apps/web/server/commercial-module-dependencies.audit.test.ts`. Uma dependência nova, ou uma da lista que deixe de existir, faz o teste falhar.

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

## 2. Resultado

| Tela (módulo) | Consulta | Tratamento proposto | Planos da v3 afetados |
|---|---|---|---|
| `/appointments`, `/calendar` e `/service-orders` (Gestão de serviços) | Gestão de equipe: `people.assignees` e `people.operationalSummary` (responsável e carga) | **Reclassificar como Core** a leitura de responsáveis | **FREE**: sem isso, o FREE não atribui OS nem agendamento, que são funcionalidades críticas |
| `/service-orders` (Gestão de serviços) | Estoque: materiais da OS (reserva e baixa) | **Degradar**: sem Estoque, a seção de materiais some e a OS continua | **FREE** |
| `/quotes` (CRM) | Gestão de serviços: catálogo de serviços | **Declarar** `requires` na próxima versão do catálogo | nenhum padrão; só o plano personalizado |
| `/finances` (Financeiro) | Gestão de serviços: cobranças (FI-1) | **Declarar** `requires` | nenhum padrão; só o plano personalizado |
| `/whatsapp` (WhatsApp) | Gestão de serviços: agendamentos, OS e cobranças do cliente | **Declarar** `requires` | nenhum padrão; só o plano personalizado |
| `/commercial-insights` (Inteligência empresarial) | Estoque: envelhecimento de estoque | **Decidir**: declarar Estoque como requisito ou ocultar a seção | nenhum padrão; só o plano personalizado |

**Declaradas e coerentes:** Compras → Estoque e Vendas e PDV → Estoque.

## 3. Consequências para o plano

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

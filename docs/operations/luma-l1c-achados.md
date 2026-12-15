# Achados registrados durante a L1-C da Luma (fora do escopo da Luma)

Registro separado, sem correção nesta PR (decisão do proprietário, 15/12/2026). Cada item precisa
de decisão própria e de um lote próprio. A Luma não depende de nenhum deles: o catálogo de
capacidades recusa, por teste, as rotas do item 1 como fonte.

## 1. Autorização da Timeline e do Risco de pessoas

**O que foi visto no código (`main` em `ade052b`):**

- `TimelineController` (`/timeline`, `/timeline/customers/:customerId`,
  `/timeline/service-orders/:serviceOrderId`) usa só `@UseGuards(JwtAuthGuard)`, sem `@Roles`.
  Os dados são escopados pela organização da sessão (`@Org()`), e os valores financeiros são
  redigidos para quem não lê o Financeiro (`redactTimelineFinance(..., canReadFinance(role))`).
- `RiskController` `GET /risk/people/:personId` tem `RolesGuard` mas nenhum `@Roles`, e o
  `RolesGuard` deixa passar rota sem papel exigido. A rota devolve
  `RiskService.getPersonRiskExplanation` (organização da sessão).
- A explicação de risco de pessoa "oficial", `GET /risk/explain/person/:personId`
  (`RiskExplainabilityController`), exige ADMIN ou MANAGER.
- O `JwtAuthGuard` recusa CONTRACTOR em toda rota cujo `@Roles` não o inclua (`jwt-auth.guard.ts`),
  inclusive nas rotas sem `@Roles`. O acesso efetivo dessas rotas é, portanto, ADMIN, MANAGER,
  STAFF e VIEWER da mesma organização.

**Correção de um registro anterior:** o documento "Luma Native — arquitetura e proposta da L1-C"
dizia que essas rotas alcançavam CONTRACTOR. O código atual recusa CONTRACTOR no `JwtAuthGuard`.
O achado que resta é só de papel: STAFF e VIEWER leem o risco de pessoas por
`/risk/people/:personId`, enquanto a rota equivalente de explicação exige ADMIN ou MANAGER.

**Relação com o que já existe:** os dois casos já estão na matriz de acesso pendente de decisão
(`apps/api/src/auth/access-matrix-proposals.ts`, §38), itens **P3** (linha do tempo,
recomendado ADMIN/MANAGER/STAFF/VIEWER) e **P4** (risco de pessoas, recomendado ADMIN/MANAGER).
A coluna "hoje" da matriz lista CONTRACTOR, o que diverge do `JwtAuthGuard` atual. Vale conferir
essa coluna quando a matriz for decidida.

**Risco:** baixo para isolamento entre empresas, porque todas as rotas são escopadas pela sessão.
É moderado para papel, porque STAFF e VIEWER podem ler o risco de pessoas da equipe.

**Sugestão (para decisão, não aplicada):** decidir P3 e P4 da §38. Até lá, a Luma não usa essas rotas.

## 2. Readiness da homologação: Stripe `missing` com `STRIPE_SECRET_KEY` presente

**O que foi visto (homologação, 15/12/2026, somente leitura):**
- `GET /v1/health/readiness` devolve `integrations.stripe: "missing"`.
- A variável `STRIPE_SECRET_KEY` existe no serviço `api` (só o nome foi lido, pelo conector do Railway).

**Explicação provável no código:** `HealthController.optionalIntegrations()` só considera o Stripe
`configured` quando há CINCO variáveis:
- `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`;
- `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PRO` e `STRIPE_PRICE_BUSINESS`.

Se qualquer uma faltar, o resultado é `missing`, mesmo com a chave secreta presente.

**O que falta confirmar (somente leitura, sem expor valores):** quais das cinco variáveis existem
na `api` da homologação. Se faltar só um preço, a cobrança do plano correspondente falharia. Se
faltar o segredo do webhook, os eventos do Stripe seriam recusados.

**Sem relação com a Luma.** Não foi alterado nada.

## 3. Coluna "hoje" da matriz de acesso (§38) desatualizada para CONTRACTOR

Já descrita no item 1: `access-matrix-proposals.ts` marca `today: ALL` (com CONTRACTOR) para
P3 e P4, mas o `JwtAuthGuard` atual recusa CONTRACTOR nessas rotas. A divergência é só
documental, sem efeito em execução (o módulo não é importado em produção).

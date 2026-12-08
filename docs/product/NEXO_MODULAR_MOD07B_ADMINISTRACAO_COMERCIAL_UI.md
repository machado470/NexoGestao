# Nexo Modular — MOD-07b: interface administrativa do catálogo comercial

**Data:** 08/12/2026 (BRT)
**Base:** `main` em `980937a` (merge da PR #1318), homologada: deploys `bc3fde10…` (web) e `d4afb591…` (api) com `SUCCESS`.
**Migração:** nenhuma. **Mudança na API:** nenhuma. **Publicação:** continua desligada por padrão (`COMMERCIAL_CATALOG_PUBLISHING_ENABLED` ausente).

## 1. Dependências conferidas

| Dependência | Situação |
|---|---|
| MOD-07a (API `/admin/commercial/catalog`) | Na `main` desde a #1313, homologado. Contrato lido do controlador e do serviço; nenhuma rota nova foi necessária. |
| `PlatformAdminGuard` (allowlist `PLATFORM_ADMIN_USER_IDS`, negação por padrão) | Na `main`. Decide o acesso a todas as rotas usadas pela tela. |
| BFF (`nexoFetch`, `unwrapNexoApiResponse`, mapeamento de erros 400/403/404/409) | Reaproveitado sem mudança. |
| Padrão de tela de plataforma (`/admin/ip-diagnostic`) | Mesma proteção: `lazyProtectedPage(..., { requiredRoles: ["ADMIN"] })`, com a API decidindo. |
| Design system (`app-system`, `internal-page-system`, `ConfirmDialog`, `ui/*`) | Reaproveitado; nenhum componente visual novo. |

## 2. O que a tela faz (`/admin/commercial-catalog`)

| Função | Fonte |
|---|---|
| Catálogo vigente, origem (banco ou semente), início da vigência, liberação de publicação | `GET /admin/commercial/catalog` |
| Lista de versões com estado, **integridade** (hash e estrutura conferidos pela API), vigência e hash | mesma rota |
| Detalhe da versão: datas, hash completo, notas, número de módulos e adicionais | `GET versions/:version` |
| **Comparação de preços** com o catálogo vigente (aumento, redução, definido, removido, diferença em R$) | `priceChanges` da mesma rota |
| **Histórico de preço** por item (Core, módulo, adicional), com a versão de origem | `GET price-history/:itemKind/:itemKey` |
| **Publicar** (proposta íntegra) e **retirar** (proposta ou publicada) | `POST versions/:version/publish` e `/retire` |

### Fluxo controlado de publicação e retirada

1. Com a publicação desligada na API, a tela mostra **somente leitura**: as opções, o motivo, a vigência e o botão ficam desabilitados, com a explicação.
2. Com a publicação liberada, a ação só fica disponível quando a API a aceitaria (publicar: só `PROPOSAL` íntegra; retirar: `PROPOSAL` ou `PUBLISHED`).
3. O operador informa o **motivo** (10–500 caracteres, normalizado como na API) e, para publicar, o **início da vigência** (não no passado).
4. Uma **confirmação** explica o efeito e o que não muda (assinaturas, preços dos planos e Stripe).
5. A decisão envia o **hash da versão revisada**. Se o conteúdo mudou, a API responde 409 e nada é gravado. A tela mostra a mensagem e pede para recarregar.
6. Recusas da API aparecem com o texto dela: 403 (publicação desligada ou acesso), 409 (hash ou vigência em conflito) e 400 (validação).

## 3. Segurança

- **A tela não decide acesso.** `requiredRoles: ["ADMIN"]` só esconde a tela de quem não é ADMIN. Um ADMIN de organização vê "Acesso negado", porque a API devolve 403 (`PlatformAdminGuard`).
- A rota **não aparece no menu** das organizações.
- O BFF não envia `orgId` e não aceita campos além de versão, hash, motivo e vigência. Valida as entradas antes de chamar a API: a versão não aceita `/` nem `..`, o hash precisa ter 64 caracteres hexadecimais, o motivo e a data têm os mesmos limites da API.
- **Saídas estritas:** da definição da versão chegam ao navegador só preços e disponibilidade. Composição D5, rotas e descrições ficam no servidor. Uma definição ilegível vira `null`, e um payload fora do contrato vira erro.
- Nada no web altera preços, assinaturas, a Stripe ou variáveis. A liberação da publicação continua sendo decisão do proprietário no ambiente.

## 4. Testes (08/12/2026)

| Camada | Arquivo | Cobertura |
|---|---|---|
| BFF | `server/commercial-catalog-admin.test.ts` (11) | Caminhos e métodos, sessão sem `orgId`, saída estrita (sem composição D5 nem campos internos), definição ilegível → `null`, corpo das decisões só com hash, motivo normalizado e vigência. Entradas inválidas recusadas **antes** da API (motivo curto ou longo, hash, versão com caminho, data, item). ADMIN de organização (403) → `FORBIDDEN` em leitura e decisão. 403 por publicação desligada, 409 e 400 com a mensagem da API. Payload fora do contrato → erro. Sem sessão → nenhuma chamada. |
| Web (lógica, tela e rota) | `client/src/pages/CommercialCatalogAdminPage.test.tsx` (16) | Publicação desligada bloqueia tudo, em todo estado. Regras de publicar e retirar por estado e integridade. Validação de motivo e vigência igual à da API. Confirmação, classificação de erros e de preços, formato BRL. **Acessibilidade:** legenda e cabeçalhos das tabelas, região rolável nomeada, rótulos ligados aos campos, `legend`, `aria-pressed`, `role="note"`/`alert`. **Responsividade:** tabela rolável dentro da própria região e botão de largura total no celular. Rota protegida, fora do menu, sem `fetch` direto. |
| Contrato BFF → API | `server/bff-api-routes.contract.test.ts` | As quatro rotas novas resolvidas contra os controladores da API (rota, método, acesso, campos do corpo). |
| Visual (Playwright, CSS compilado) | captura em 375 px e 1280 px | Em 375 px a página não tem rolagem horizontal (`scrollWidth` = 375). As tabelas rolam dentro da própria região. Corrigidos durante a verificação: um texto `sr-only` escapava da região rolável e quebras ruins na versão, nos selos e no nome da variável. |
| API (sem mudança) | `src/commercial`, inventário de permissões, catálogo | 69 testes unitários aprovados. Integração real em PostgreSQL (6 suítes comerciais: catálogo, direitos, medidor, assinatura, isolamento do relatório de impacto e da visão da plataforma): **47 aprovados**. |
| Suítes completas do web | vitest | **1.653 aprovados** (179 arquivos), `typecheck`, lint do Operating System e `build`. |

## 5. Fora deste lote

- Criar ou editar propostas pela interface. Propostas continuam entrando por migração ou serviço revisado em PR. A edição exige decisão do proprietário.
- Liberar `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` em qualquer ambiente.
- MOD-03b e MOD-06b continuam bloqueados até o relatório de impacto ser validado e as decisões D4 e D5 serem tomadas.

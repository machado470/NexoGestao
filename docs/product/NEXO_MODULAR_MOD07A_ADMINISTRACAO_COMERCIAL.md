# Nexo Modular — MOD-07a: administração comercial do catálogo (backend)

**Data:** 08/12/2026 (BRT)
**Base:** `main` em `e84109a` (MOD-01, MOD-02a e MOD-02b mergeados: PRs #1310, #1311 e #1312).
**Migração:** nenhuma. Usa as tabelas da `20261221090000` (MOD-02b) e `AuditEvent`.

## 1. Por que este lote agora

| Lote | Depende de | Situação em 08/12/2026 |
|---|---|---|
| MOD-03 | MOD-02b **estabilizado e homologado** + conferência de preços | **Bloqueado.** A homologação ainda roda `74ae48c`, sem o MOD-02b. A conferência de preços (`pnpm commercial:verify-prices`) depende do MOD-02b na homologação e das credenciais do proprietário. |
| MOD-04, 05, 06, 09, 10 | MOD-03 (e MOD-08) | Bloqueados em cadeia. |
| MOD-11 | MOD-02a + D5 validada | Bloqueado: D5 (`planComposition`) está `validated: false`. |
| MOD-08 | MOD-01 | Desbloqueado, mas depende de custos reais e decisões de preço do proprietário. Não é implementação de código. |
| **MOD-07** | **MOD-02b** (mergeado) | **Desbloqueado.** O MOD-02b deixou publicar e retirar no serviço, sem superfície administrativa ("ficam no serviço, para a administração comercial do MOD-07"). |

O MOD-07 foi dividido para seguir a regra de lotes pequenos:

- **MOD-07a** (este): API administrativa da plataforma, com publicação controlada e auditada;
- **MOD-07b** (próximo): tela de administração comercial no web/BFF sobre esta API.

## 2. O que foi implementado

### Rotas (todas restritas à plataforma)

`AdminCommercialCatalogController`, em `/admin/commercial/catalog`. Guardas: `JwtAuthGuard`, `ActiveUserGuard`, `RolesGuard('ADMIN')` e `PlatformAdminGuard`. O acesso exige sessão válida de um ADMIN ativo cujo id está em `PLATFORM_ADMIN_USER_IDS`; a lista vazia bloqueia todos. Um ADMIN de organização recebe 403.

| Rota | O que faz |
|---|---|
| `GET /admin/commercial/catalog` | Catálogo vigente (versão, estado, origem `database`/`code`, vigência), se a publicação está liberada no ambiente e todas as versões com a integridade (hash, versão e estrutura) conferida. Linhas adulteradas aparecem marcadas, não somem. |
| `GET /admin/commercial/catalog/versions/:version` | Definição completa, histórico de preços da versão e **diferenças de preço** frente ao catálogo vigente (item, valor atual e valor proposto). É o material de revisão antes de publicar. |
| `GET /admin/commercial/catalog/price-history/:itemKind/:itemKey` | Histórico de um item (`PLAN`, `CORE`, `MODULE`, `ADDON`), sem ids internos. |
| `POST /admin/commercial/catalog/versions/:version/publish` | Publica uma proposta. Corpo: `contentHash`, `reason` (10–500 caracteres) e `effectiveFrom` (ISO 8601). |
| `POST /admin/commercial/catalog/versions/:version/retire` | Retira uma versão. Corpo: `contentHash` e `reason`. |

### Publicação controlada

1. **Desligada por padrão.** Publicar e retirar só funcionam com `COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true` no ambiente. A variável é lida a cada pedido, e qualquer outro valor mantém a publicação bloqueada (403). A liberação em cada ambiente é decisão do proprietário. Este lote **não** a liga em lugar nenhum.
2. **Confirma o conteúdo revisado.** O operador envia o `contentHash` da versão que revisou. Se não bater com o persistido, nada é gravado (409).
3. **Sem retroatividade.** A vigência não pode começar no passado (tolerância de 60 s para diferença de relógio).
4. **Motivo obrigatório e autoria pela sessão.** `orgId`, usuário e pessoa vêm da sessão autenticada. O corpo não aceita campos extras (`forbidNonWhitelisted`).
5. **Auditoria atômica.** A decisão vira um `AuditEvent` (`COMMERCIAL_CATALOG_PUBLISHED` ou `COMMERCIAL_CATALOG_RETIRED`) **na mesma transação** da mudança de estado. Se a auditoria falhar, a publicação é desfeita. O evento fica na organização do operador e guarda:
   - `entityType = CommercialCatalogVersion`;
   - o motivo, em `context`;
   - em `metadata`: versão, hash, vigência, versão substituída ou estado anterior, e `scope: "platform"`.
6. As garantias do banco do MOD-02b continuam valendo: imutabilidade fora de rascunho, transições válidas, advisory lock e índice parcial de uma única publicação em aberto.

### Fora do escopo

- Nenhuma alteração em `Plan`, `Subscription`, preços da Stripe ou direitos efetivos (MOD-03).
- Nenhuma rota para criar ou editar propostas. Propostas novas continuam entrando por migração ou serviço revisado em PR. A edição pela interface entra com o MOD-07b, se o proprietário aprovar.
- Nenhuma variável alterada em ambiente algum. Nenhum catálogo publicado.

## 3. Testes

| Arquivo | Cobertura |
|---|---|
| `src/commercial/admin-commercial-catalog.controller.spec.ts` (HTTP, JWT real) | Acesso só do operador da plataforma (ADMIN de organização, MANAGER e anônimo recusados; lista vazia bloqueia). Publicação desligada por padrão e com valores diferentes de `true`. Publicação e retirada com autoria da sessão. Corpo com autoria forjada recusado. Hash, motivo e vigência validados. Vigência no passado recusada. Tipo de item validado. Sem ids internos no histórico. |
| `src/common/commercial/commercial-catalog.service.spec.ts` | Auditoria gravada na transação com os metadados. Hash divergente não grava nada. Retirar duas vezes não duplica o registro. Uso interno sem decisão não audita. Listagem com integridade. Detalhe com diferenças de preço. 404. `diffCatalogPrices`. |
| `test/integration/commercial-catalog-postgres.integration.spec.ts` (PostgreSQL real) | Hash divergente não muda o estado. **Falha ao auditar desfaz a publicação.** Publicação e retirada geram os dois eventos com autor, motivo e metadados. |
| `src/auth/permissions-inventory.spec.ts` | As 5 rotas novas no inventário revisado e nova regra: toda rota `/admin/commercial/catalog` exige JWT, `ActiveUserGuard`, `PlatformAdminGuard` e ADMIN. |

Resultados locais em 08/12/2026:

- suíte unitária completa da API: 2.096 testes aprovados (280 ignorados, 0 falhas);
- integração do catálogo em PostgreSQL 16 real, com as migrações aplicadas: 7 aprovados;
- `pnpm typecheck` da API sem erros.

## 4. Riscos e retorno

| Risco | Mitigação |
|---|---|
| Publicação acidental em produção | Desligada por padrão; exige allowlist da plataforma, hash revisado e motivo. Produção não recebe deploy automático. |
| Publicar preços ainda não validados (MOD-08) | A publicação continua bloqueada até o proprietário ligar a variável. Os valores seguem como **proposta**. |
| Auditoria sem a organização "da plataforma" | O evento fica na organização do operador, com `scope: "platform"`. Uma trilha dedicada da plataforma pode vir depois, sem migração neste lote. |

**Retorno:** reverter o commit. Não há migração nem dados novos além dos eventos de auditoria de decisões efetivamente tomadas.

## 5. Próximos passos

1. **Merge autorizado deste lote** → deploy automático na homologação com Wait for CI (validação em `docs/operations/railway-deploy-policy.md` §4). Com isso, o MOD-02b chega à homologação.
2. Na homologação, o proprietário executa `pnpm commercial:verify-prices` (somente leitura) e confere os preços persistidos e os da Stripe de teste. Isso libera o **MOD-03**.
3. **MOD-07b:** tela de administração comercial (somente operadores da plataforma) sobre estas rotas. Implementada: `docs/product/NEXO_MODULAR_MOD07B_ADMINISTRACAO_COMERCIAL_UI.md`.
4. **MOD-08:** auditoria econômica com custos reais, pelo proprietário.

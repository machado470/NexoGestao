# Procedimento: `PLATFORM_ADMIN_USER_IDS` somente na homologação

**Situação:** preparado em 08/12/2026, **não executado**. Executar depende de aprovação explícita do proprietário, e quem executa é ele. O agente não altera variáveis.

**Objetivo:** liberar **um** operador da plataforma na homologação, para:
1. validar a tela autenticada `/admin/commercial-catalog` (MOD-07b) em somente leitura;
2. executar o relatório de impacto pela rota `GET /v1/admin/commercial/entitlements/impact/summary` (opção O2 da matriz D4/D5).

**Fora do escopo:** produção, `COMMERCIAL_CATALOG_PUBLISHING_ENABLED`, preços, Stripe, assinaturas, outros serviços e outras variáveis.

## 1. Alvo exato

| Campo | Valor |
|---|---|
| Projeto Railway | `NexoGestao-homologacao-stripe` (`598bd00d-391e-43db-9b63-87fdf4ba057d`) |
| Ambiente | `homologacao` (`0fc45621-e49d-412b-a292-100c4f5f4985`) |
| Serviço | `api` (`fe996969-700c-4c2f-9755-fb8952125c16`), domínio `api-homologacao-286fd5b8.up.railway.app` |
| Variável | `PLATFORM_ADMIN_USER_IDS` |
| Valor | **um único** id de usuário: o do proprietário **na homologação** (UUID). Sem e-mail, sem lista, sem curinga. |

**Nunca** no projeto de produção (`brilliant-kindness`, ambiente `10455d4b-…`). Nunca no serviço `web`, que não lê essa variável.

## 2. Como a API usa a variável (código na `main`)

- `platformAdminUserIds()` lê a variável **a cada requisição** e separa os ids por vírgula ou espaço.
- Acesso só com as três condições ao mesmo tempo:
  - sessão válida (`JwtAuthGuard`);
  - usuário ativo com papel `ADMIN` na própria organização (`ActiveUserGuard`, `RolesGuard`);
  - id presente na lista (`PlatformAdminGuard`).
- **Lista vazia ou ausente bloqueia todos** (estado atual).
- `@PlatformCrossTenantRead()` confere a lista de novo e libera **só leituras** entre organizações; escritas continuam presas à organização da sessão.
- Publicar ou retirar versões do catálogo continua bloqueado sem `COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true`, que **não** faz parte deste procedimento.

### 2.1 O que a allowlist libera: leitura **e escrita**

A variável não libera só leitura. Todas as rotas protegidas por `PlatformAdminGuard` ficam acessíveis ao id listado (inventário da `main` em `7947536`):

| Rota | Tipo | Efeito | Outra trava além da allowlist |
|---|---|---|---|
| `GET /v1/admin/platform-access` | leitura | Confirma o acesso de plataforma. | — |
| `GET /v1/admin/commercial/catalog`, `versions/:version`, `price-history/:itemKind/:itemKey` | leitura | Tela MOD-07b. | — |
| `GET /v1/admin/commercial/tenants`, `tenants/:orgId/entitlements`, `entitlements/impact`, `entitlements/impact/summary` | leitura entre organizações | Visão comercial e relatório de impacto. | `@PlatformCrossTenantRead` libera só leituras. |
| `POST /v1/admin/commercial/catalog/versions/:version/publish` e `/retire` | **escrita** | Publica ou retira uma versão do catálogo. | **`COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true`** (ausente: 403), hash revisado e motivo auditado. |
| `PATCH /v1/admin/commercial/tenants/:orgId/features/:featureKey` | **escrita** | Grava override de capacidade ou de módulo (`TenantFeatureOverride`). | **Nenhuma** além da allowlist e do papel. |
| `POST /v1/plans` | **escrita** | Cria um plano no catálogo global, **com preço** (`priceCents`). | **Nenhuma** além da allowlist e do papel. |

Nenhuma tela nem procedimento do BFF chama as duas últimas rotas; só uma chamada direta à API as alcança. Mesmo assim, **o acesso aprovado inclui essas escritas**. A decisão deve considerar isso.

**Regra deste procedimento:** usar **somente** as rotas de leitura e as validações da seção 5. **Proibido** chamar `PATCH .../features/...`, `POST /v1/plans`, `publish` ou `retire`: elas alteram overrides, planos e preços, fora do que foi autorizado.

**Observação para revisão posterior (sem mudança agora):** o `PATCH .../features/...` roda sob o escopo do tenant do `PrismaService`, que prende as escritas à organização da sessão (§4.2 do MOD-03a). Por isso, a gravação pode cair na organização do operador e não na `:orgId` pedida. Convém confirmar com um teste de integração e tratar numa PR própria, junto com a decisão de exigir uma trava extra (por exemplo, a mesma liberação de ambiente do catálogo) para as escritas da plataforma.

## 3. Pré-verificação (antes de alterar)

1. Confirmar no painel do Railway que o projeto aberto é `NexoGestao-homologacao-stripe` e o ambiente é `homologacao`.
2. Confirmar que a variável **não existe** hoje no serviço `api`: a lista de variáveis não mostra `PLATFORM_ADMIN_USER_IDS`.
3. Obter o próprio id **na homologação**:
   1. entrar em `https://web-homologacao-9ab00b54.up.railway.app` com a conta do proprietário, um ADMIN ativo;
   2. abrir as ferramentas do navegador, aba Rede, e recarregar a página;
   3. na resposta de `session.me` (ou `auth.me`), copiar o campo `id` do usuário (UUID).

   Não usar o id da produção: são bancos diferentes.
4. Conferir a linha de base, com a mesma sessão. Esperado: **403** (allowlist vazia) em:
   - `/admin/ip-diagnostic`, que mostra "Acesso negado";
   - `/admin/commercial-catalog`, que mostra "Acesso negado".

## 4. Execução (pelo proprietário, quando aprovar)

1. Railway → projeto `NexoGestao-homologacao-stripe` → ambiente `homologacao` → serviço `api` → **Variables**.
2. **New Variable**: nome `PLATFORM_ADMIN_USER_IDS`, valor = o UUID do passo 3.3, sem aspas nem espaços extras.
3. Revisar as mudanças pendentes. Deve aparecer **apenas** essa variável, **apenas** no serviço `api`.
4. Aplicar (Deploy). A mudança de variável gera **um redeploy da API da homologação**, com o mesmo commit da `main` em vigor. A produção não é afetada (sem gatilho, em `e84109a`).
5. Aguardar o deploy da `api` em `SUCCESS` e `GET /v1/health/readiness` respondendo 200.

## 5. Validação depois da mudança

| # | Verificação | Esperado |
|---|---|---|
| V1 | `/admin/ip-diagnostic` com a sessão do proprietário | Diagnóstico autorizado. |
| V2 | `/admin/commercial-catalog` no desktop e no celular | Tela carregada. Selo "Publicação desativada". Versões, integridade, comparação de preços e histórico visíveis. **Formulário de decisão desabilitado.** |
| V3 | Na tela, **não** clicar em publicar ou retirar | Os controles já estão desabilitados; a API recusaria com 403. |
| V4 | Relatório de impacto: `GET /v1/admin/commercial/entitlements/impact/summary` com a sessão (ou pelo script, opção O1) | JSON com totais por plano e módulo, sem nomes. Nenhuma escrita: contagens de assinaturas, snapshots e overrides iguais antes e depois. |
| V5 | Outro usuário ADMIN da homologação, de outra organização (se houver) | **403** em `/admin/commercial-catalog` e nas rotas de impacto. |
| V6 | Produção | Sem deploy novo; API e web em `e84109a`; nenhuma variável alterada. |

O agente pode conferir V6, os deploys e as respostas sem sessão. V1 a V5 exigem a sessão do proprietário.

## 6. Segurança

- **Um id só**, do proprietário, só na homologação. Cada operador a mais exige nova aprovação.
- A variável não é segredo, mas **não** deve ir para o repositório, para issues ou para o chat; registre apenas que foi configurada.
- Não liga publicação de catálogo nem aplicação de direitos.
- **A allowlist também libera duas escritas sem outra trava** (seção 2.1): override de capacidade ou módulo e criação de plano com preço. O procedimento **proíbe** usá-las. Se o proprietário quiser eliminar esse risco antes de configurar a variável, a alternativa é a opção **O1** (`railway ssh`), que não libera nenhuma rota.
- A homologação usa Stripe de **teste**; nenhuma rota liberada chama a Stripe.
- Reavaliar ou remover a variável depois da validação, se não houver uso contínuo.

## 7. Reversão

1. Railway → mesmo serviço `api` da homologação → **Variables** → remover `PLATFORM_ADMIN_USER_IDS` (ou deixar o valor vazio).
2. Aplicar. A API da homologação faz redeploy.
3. Conferir: `/admin/commercial-catalog` e `/admin/ip-diagnostic` voltam a "Acesso negado" (403); a lista vazia bloqueia todos.

Não há dados a desfazer se a regra da seção 2.1 for seguida: só rotas de leitura são usadas.

## 8. Registro

Depois de executar, registrar no Plano Mestre §12.5:
- data e hora;
- id do deploy da `api`;
- resultado de V1 a V6;
- números agregados do relatório (sem nomes);
- quando a variável foi removida, se removida.

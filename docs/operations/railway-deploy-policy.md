---
status: current
owner: nexogestao
last_reviewed: 2026-12-08
source_of_truth: true
---

# Railway: política de deploy e configuração validada

Fonte de verdade para **quando** cada ambiente do Railway recebe deploy. Como construir e configurar os serviços continua em `docs/operations/deployment.md`.

## 1. Política permanente (aprovada em 08/12/2026)

| Ambiente | Serviços | Deploy | Condição |
|---|---|---|---|
| **Homologação** | `api`, `web` | **Automático** a cada push na `main` | **Wait for CI** ligado: o deploy espera todos os workflows do GitHub Actions do commit e é pulado se algum falhar. |
| **Produção** | `@nexogestao/api`, `@nexogestao/web` | **Manual** | Só com aprovação explícita do proprietário, depois de a mesma versão estar homologada. Sem gatilho de branch. |

Regras:

1. Toda mudança chega primeiro à homologação. Produção só recebe um commit que já passou pela homologação.
2. Produção não tem gatilho de deploy. Reativar o deploy automático em produção é mudança desta política e exige decisão do proprietário registrada aqui.
3. O deploy manual de produção é feito pelo proprietário, ou por quem ele autorizar para aquela versão, com o commit homologado. Antes: backup e plano de retorno (`docs/operations/production-runbook.md`), migrations revisadas e conferência dos workflows do commit.
4. Os quatro serviços ficam ligados ao repositório `machado470/NexoGestao`, branch `main`.
5. Nenhum agente ou automação cria serviços, projetos ou ambientes, nem altera variáveis, bancos ou volumes como parte de deploy.

## 2. Como funciona no Railway (causa do problema de 08/12/2026)

No Railway, o deploy automático e o **Wait for CI** não são opções soltas do serviço. Os dois vivem num **gatilho de deploy** (`DeploymentTrigger`), que liga serviço, ambiente, repositório e branch:

- **existe gatilho** → deploy automático ligado;
- **`checkSuites: true` no gatilho** → Wait for CI ligado;
- **sem gatilho** → deploy automático desligado, e o Wait for CI **não tem onde ser salvo**.

**Problema:** no painel, o Wait for CI "não permanecia habilitado" na homologação.

**Causa:** em 08/12/2026, nenhum dos quatro serviços tinha gatilho. Em produção isso era o desejado. Na homologação, o deploy automático estava desligado, e a opção Wait for CI ficava sem gatilho para ser gravada. Não havia alterações pendentes de aplicação no painel em nenhum dos dois ambientes. As permissões do app do GitHub não eram a causa.

**Correção:** criação do gatilho, pela API do Railway (`deploymentTriggerCreate`), só nos dois serviços da homologação. Valores: branch `main`, provedor `github`, repositório `machado470/NexoGestao` e `checkSuites: true`. Produção não foi alterada, e nenhum deploy foi disparado.

**Diagnóstico futuro:** se o Wait for CI "sumir" de novo, confira primeiro se o gatilho existe. O deploy automático desligado no painel remove o gatilho e, com ele, o Wait for CI. Ao religar o deploy automático, ligue o Wait for CI outra vez e confira.

## 3. Configuração validada em 08/12/2026

Lida pela API GraphQL do Railway depois da correção, numa consulta nova. O estado ficou persistido, sem alterações pendentes nos dois ambientes.

| Ambiente (projeto) | Serviço | Repositório / branch | Gatilho | Deploy automático | Wait for CI |
|---|---|---|---|---|---|
| Produção (`brilliant-kindness`, ambiente `production`) | `@nexogestao/api` | `machado470/NexoGestao` / `main` | nenhum | desligado | não se aplica |
| Produção | `@nexogestao/web` | `machado470/NexoGestao` / `main` | nenhum | desligado | não se aplica |
| Homologação (`NexoGestao-homologacao-stripe`, ambiente `homologacao`) | `api` | `machado470/NexoGestao` / `main` | `cef3f7fa-9239-4ba5-b57b-0df620018b86` | **ligado** | **ligado** (`checkSuites: true`) |
| Homologação | `web` | `machado470/NexoGestao` / `main` | `172418fb-fb58-4572-9972-17a1477523dc` | **ligado** | **ligado** (`checkSuites: true`) |

O Railway reconhece **4 workflows** que rodam em push na `main` (`validCheckSuites: 4`):

- `ci`;
- `api-docker`;
- `pages`;
- `Production Compose validation`.

No commit `e84109a`, os quatro concluíram com sucesso. Checks de outros apps (Netlify, Vercel, Claude) são ignorados pelo Railway.

### Versões em execução em 08/12/2026

| Ambiente | Commit | Deploy | Observação |
|---|---|---|---|
| Produção (api e web) | `e84109a` | 07/12/2026 16:21 UTC, `SUCCESS` | Deploy automático feito **antes** da remoção do gatilho de produção. Inclui MOD-02a/02b e a migração `20261221090000`. |
| Homologação (api e web) | `74ae48c` | 06/12/2026 14:03 UTC, `SUCCESS` | **Atrás da produção**: não tem MOD-02a/02b. O próximo merge na `main` a atualiza. |

Isso inverteu a ordem prevista: o MOD-02b chegou à produção sem passar pela homologação. O próximo merge autorizado na `main` corrige a ordem e também valida o deploy automático com Wait for CI (seção 4).

### Observações sem ação nesta etapa

- Os quatro serviços estão com `railwayConfigFile` vazio. Dockerfile, comandos e healthcheck vêm da configuração do ambiente no Railway, não de `apps/*/railway.json` (que `deployment.md` recomenda). O Dockerfile e o caminho do healthcheck coincidem. Os comandos de start e pre-deploy usam caminhos absolutos (`/app/...`, `pnpm --dir /app ...`), e o `healthcheckTimeout` dos arquivos não aparece na configuração do ambiente. Unificar é decisão à parte.
- Na produção, os serviços têm watch paths (`/apps/api/**` e `/apps/web/**`). Na homologação, não têm: qualquer commit na `main` reconstrói os dois.

## 4. Validação do deploy automático (próximo merge autorizado)

Depois do próximo merge na `main`:

1. Os workflows do commit começam. Na homologação, os deploys de `api` e `web` aparecem como `WAITING` enquanto o CI roda.
2. Com os quatro workflows verdes, os dois deploys seguem para `BUILDING` → `DEPLOYING` → `SUCCESS`, com o commit do merge. Se algum workflow falhar, os deploys são pulados (`SKIPPED`), e isso também comprova que a espera funciona.
3. A API da homologação aplica as migrações pendentes no pre-deploy (`20261221090000`, do MOD-02b).
4. Produção **não** recebe deploy: o último deploy continua sendo o de `e84109a`.
5. Registre no Plano Mestre (§12.5) os ids dos deploys, os horários e o resultado.

Consulta somente leitura para conferir (API GraphQL do Railway, token de conta fora do Git):

```graphql
query ($p: String!, $e: String!, $s: String!) {
  deploymentTriggers(projectId: $p, environmentId: $e, serviceId: $s) {
    edges { node { id branch checkSuites validCheckSuites repository } }
  }
  deployments(first: 3, input: { serviceId: $s, environmentId: $e }) {
    edges { node { id status createdAt meta } }
  }
}
```

### Resultado da primeira validação (08/12/2026, merge da #1313, `10558ac`)

| Etapa | Evidência |
|---|---|
| Workflows | `pages` 02:52:54, `api-docker` 02:54:04, `Production Compose validation` 02:55:30, `ci` 03:01:24 UTC, todos `success`. |
| Homologação web | `13d368e2-8f46-40bf-83bb-1a52cf82ebcb`: `WAITING` às 02:52:07, `SUCCESS` às 03:02:36. |
| Homologação api | `69f4525c-8daa-414e-b126-d513dc6c5127`: `WAITING` às 02:52:07, `SUCCESS` às 03:03:02. Pre-deploy aplicou `20261221090000_commercial_catalog_persistence`. |
| Produção | Sem deploy novo; continua em `e84109a`. |

### Validações seguintes

| Merge | Workflows (UTC) | Homologação | Produção |
|---|---|---|---|
| #1314 (`3a0dbef`) | `ci` às 03:23:40, os quatro `success` | web `21373596…` 03:24:12, api `05aa2cfc…` 03:25:01, `SUCCESS` | sem deploy, `e84109a` |
| #1315 (`8a74095`) | `pages` 03:41:43, `api-docker` 03:43:21, `Production Compose validation` 03:44:18, `ci` 03:50:50, todos `success` | `WAITING` desde 03:40:51; web `968710c4…` 03:51:30, api `81f3eb9f…` 03:52:18, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1316 (`b1a488d`) | `pages` 09:46:32, `api-docker` 09:48:10, `Production Compose validation` 09:49:19, `ci` 09:55:58, todos `success` | web `fe65625c…` 09:57:06, api `c24f393b…` 09:57:35, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1317 (`ada9768`) | `pages` 10:12:55, `api-docker` 10:14:31, `Production Compose validation` 10:15:36, `ci` 10:19:49, todos `success` | web `9a38ba8a…` 10:20:30, api `bc73b083…` 10:21:36, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1318 (`980937a`) | `pages` 15:28:38, `api-docker` 15:29:40, `Production Compose validation` 15:31:32, `ci` 15:35:35, todos `success` | web `bc3fde10…` 15:36:20, api `d4afb591…` 15:37:09, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1319 (`7947536`) | `pages` 16:18:45, `api-docker` 16:20:15, `Production Compose validation` 16:21:50, `ci` 16:27:51, todos `success` | web `fd4b3270…` 16:28:27, api `3bffc4f5…` 16:29:35, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1320 (`a5e5bcd`) | `pages` 20:08:15, `api-docker` 20:09:33, `Production Compose validation` 20:11:08, `ci` 20:17:32, todos `success` | web `f7a6812f…` 20:18:18, api `0482799f…` 20:19:10, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1321 (`dce22e3`) | `pages` 20:23:10, `api-docker` 20:24:40, `Production Compose validation` 20:25:51, `ci` 20:31:42, todos `success` | `WAITING` desde 20:22:14; web `d44d1e65…` 20:32:23, api `8c3963cc…` 20:33:09, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1322 (`293dc57`) | `pages`, `api-docker` e `Production Compose validation` `success`; **`ci` `failure`** 22:35:14 (teste instável de DLQ, sem relação com a mudança, que era só documentação) | `SKIPPED` às 22:35:18 (Wait for CI); homologação continua em `dce22e3` | sem deploy e sem gatilho, `e84109a` |
| #1323 (`b999f4f`) | `pages` 22:51:51, `api-docker` 22:53:20, `Production Compose validation` 22:54:30, `ci` 23:01:47, todos `success` | `WAITING` desde 22:50:55; web `bb15403d…` 23:02:24, api `23f4aa0b…` 23:03:22, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1324, #1325, #1326 (`d018cdb`) | `pages` 23:35:49, `api-docker` 23:37:14, `Production Compose validation` 23:38:42, `ci` 23:44:45, todos `success` | `WAITING` desde 23:34:52; web `a95ad991…` 23:45:24, api `7d385bf1…` 23:46:10, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1327, #1328 (`5b023c1`) | `pages` 00:09:42, `api-docker` 00:11:21, `Production Compose validation` 00:12:49, `ci` 00:19:08, todos `success` | web `1603d9d6…` 00:19:47, api `001959d7…` 00:20:37, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1329, #1330, #1331 (`4b7f012`) | `pages` 00:59:41, `api-docker` 01:01:08, `Production Compose validation` 01:02:17, `ci` 01:09:23, todos `success` | web `550baf4b…` 01:10:11, api `797c199b…` 01:10:46, `SUCCESS` (deploys de `cab13b5` e `6c6956c` `REMOVED`, substituídos) | sem deploy e sem gatilho, `e84109a` |
| #1332 (`510a164`) | `pages` 01:26:31, `api-docker` 01:27:53, `Production Compose validation` 01:29:18, `ci` 01:34:58, todos `success` | web `c3d4af90…` 01:35:40, api `62946a7c…` 01:36:23, `SUCCESS` | sem deploy e sem gatilho, `e84109a` |
| #1333 (`55ccf34`) | `pages` 01:51:54, `api-docker` 01:53:09, `Production Compose validation` 01:54:50, `ci` 01:58:50, todos `success` | web `27571067…` 01:59:30, api `976ef71d…` 02:00:20, `SUCCESS` (deploys de `510a164` `REMOVED`) | sem deploy e sem gatilho, `e84109a` |
| #1334 (`1a3c8e9`) | `pages` 10:41:45, `api-docker` 10:42:47, `Production Compose validation` 10:44:22, `ci` 10:48:53, todos `success` | web `f729027b…` 10:49:31, api `576a6411…` 10:50:12, `SUCCESS` (deploys de `55ccf34` `REMOVED`) | sem deploy e sem gatilho, `e84109a` |
| #1335 (`6614d28`) | `pages` 15:13:04, `api-docker` 15:14:37, `Production Compose validation` 15:16:06, `ci` 15:22:40, todos `success` | web `895e34d2…` 15:23:20, api `3134a076…` 15:24:05, `SUCCESS` (deploys de `1a3c8e9` `REMOVED`) | sem deploy e sem gatilho, `e84109a` |
| #1336 (`6766df7`) | `pages` 15:49:16, `api-docker` 15:50:54, `Production Compose validation` 15:52:25, `ci` 15:57:53, todos `success` | web `a148dcd5…` 15:58:46, api `67b306c0…` 15:59:38, `SUCCESS` (deploys de `6614d28` `REMOVED`); `preDeploy` aplicou `20261222090000_commercial_snapshot_policy_inheritance` às 15:59:19 | sem deploy e sem gatilho, `e84109a` |
| #1337 (`1af5d20`) | `pages` 16:24:31, `api-docker` 16:26:02, `Production Compose validation` 16:27:41, `ci` 16:31:45, todos `success` | web `edfed8ed…` 16:32:36, api `767a0c9a…` 16:33:20, `SUCCESS`; `preDeploy` aplicou `20261223090000_commercial_policy_change_function` às 16:32:48 | sem deploy e sem gatilho, `e84109a` |
| #1338 (`77cf392`) | `pages` 19:02:49, `api-docker` 19:04:38, `Production Compose validation` 19:05:56, `ci` 19:10:32, todos `success` | web `5f744ddb…` 19:11:46, api `58a29285…` 19:12:48, `SUCCESS`; `preDeploy` sem migrações pendentes | sem deploy e sem gatilho, `e84109a` |
| #1339 (`9d7543f`) | `pages` 19:47:03, `api-docker` 19:48:15, `Production Compose validation` 19:50:03, `ci` 19:56:11, todos `success` | `WAITING` desde 19:46:17; web `a518fe8e…` 19:56:47, api `925417c7…` 19:57:41, `SUCCESS`; `preDeploy` sem migrações pendentes (130 encontradas); `/v1/health` 200, `/v1/health/readiness` `ready` (banco, Prisma e fila ok), `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |
| #1340 (`eb04df5`) | `pages` 20:23:56, `api-docker` 20:25:04, `Production Compose validation` 20:26:33, `ci` 20:34:01, todos `success` | `WAITING` desde 20:23:06; web `8597de43…` e api `22e674d6…` `SUCCESS` (api iniciada 20:35:25, depois do `ci`); `preDeploy` sem migrações pendentes (130 encontradas); `/v1/health` 200, `/v1/health/readiness` `ready` (banco, Prisma e fila ok), `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |
| #1341 (`d0291f7`) | `pages` 21:02:22, `api-docker` 21:03:48, `Production Compose validation` 21:04:52, `ci` 21:10:22, todos `success` | web `774389d7…` e api `e04f5ab1…` em `d0291f7f`, `SUCCESS` (criados 21:01:33); `preDeploy` sem migrações pendentes (130 encontradas); `/v1/health` 200, `/v1/health/readiness` `ready`, `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |
| #1342 (`40c26dc`) | `pages` 22:00:29, `api-docker` 22:01:57, `Production Compose validation` 22:03:19, `ci` 22:08:09, todos `success` | web `7add7008…` (22:08:48) e api `c2063c7e…` (22:09:45) em `40c26dc7`, `SUCCESS`, depois do `ci`; `preDeploy` sem migrações pendentes (130 encontradas); `/v1/health` 200, `/v1/health/readiness` `ready` (banco, Prisma e fila ok), `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |
| #1343 (`855a5eb`) | `pages` 22:38:04, `api-docker` 22:39:39, `Production Compose validation` 22:41:16, `ci` 22:47:42, todos `success` | web `eaa4b9a8…` e api `de1f9c48…` (22:49:03) em `855a5eb`, `SUCCESS`, depois do `ci`; `/v1/health`, `/v1/health/readiness` e `/v1/health/liveness` 200; nenhum log do `EnforcementJob` (agendador não registrado, Lote N) | sem deploy e sem gatilho, `e84109a` |
| #1344 (`d64868f`) | `pages` 23:02:45, `api-docker` 23:04:18, `Production Compose validation` 23:05:40, `ci` 23:10:42, todos `success` | deploys criados às 23:01:58 e mantidos em `WAITING` até o `ci`; web `1a9f6dae…` (23:11:29) e api `2a467996…` (23:12:07) em `d64868f`, `SUCCESS`; `preDeploy` sem migrações pendentes (130 encontradas); `/v1/health`, `/v1/health/readiness` e `/v1/health/liveness` 200; nenhum erro, nenhum log de trava | sem deploy e sem gatilho, `e84109a` |
| #1345 (`2896573`) | `pages` 02:09:18, `api-docker` 02:11:07, `Production Compose validation` 02:12:22, `ci` 02:19:56, todos `success` | api `ef3118f4…` (02:21:18) e web em `2896573`, `SUCCESS`, depois do `ci`; `/v1/health`, `/v1/health/readiness` e `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |
| #1346 (`2615347`) | `pages` 02:58:31, `api-docker` 02:59:34, `Production Compose validation` 03:01:25, `ci` 03:05:44, todos `success` | deploys criados às 02:57:47; api `61b3c72d…` e web `5bf1b45e…` em `2615347`, `SUCCESS`, depois do `ci`; `/v1/health`, `/v1/health/readiness` e `/v1/health/liveness` 200 | sem deploy e sem gatilho, `e84109a` |

## 5. O que não fazer

- Não criar serviços, projetos ou ambientes no Railway para contornar o gatilho.
- Não religar o deploy automático em produção para "testar".
- Não disparar deploy manual na homologação para simular o automático: a validação é o merge.
- Não registrar tokens, URLs de banco ou chaves neste repositório.

## Estágio comercial e deploy de produção (Lote O, 10/12/2026)

Homologação e produção recebem o mesmo código, e o deploy de produção é manual. O estágio comercial pedido no código (`COMMERCIAL_ENFORCEMENT_STAGE_CODE`) **só vale nos ambientes autorizados em código**, conferidos pelo nome e pelo id do ambiente da Railway (`COMMERCIAL_STAGE_ENVIRONMENTS`): `shadow` só na `homologacao`, `enforce` em nenhum. Num deploy de produção de um commit posterior à I-4, a API sobe normalmente com o estágio efetivo `off` e registra no boot `{"event":"commercial.stage","requested":"shadow","effective":"off","environment":"production","blocked":"environment_not_allowed"}`. Levar qualquer estágio à produção exige uma mudança revisada dessa lista, e o teste `commercial-stage-environment.spec.ts` recusa a produção em qualquer estágio. Antes de um deploy manual de produção, conferir nos logs do boot da homologação a linha `commercial.stage` do mesmo commit.


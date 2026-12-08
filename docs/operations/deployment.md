---
status: review
owner: nexogestao
last_reviewed: 2026-09-06
source_of_truth: true
supersedes:
  - docs/DEPLOYMENT_GUIDE.md
---

# Deployment

Os artefatos executáveis atualmente versionados são `Dockerfile`, `infra/api.Dockerfile`, `docker-compose.staging.yml`, `docker-compose.prod.yml`, `railway.json` e os scripts em `dev/`. Eles prevalecem sobre instruções históricas.

## Gates mínimos antes de promover

```bash
pnpm ci:preflight
pnpm prisma:check
```

Migrations canônicas devem ser aplicadas com `pnpm prisma:migrate:deploy`; não editar migrations já promovidas. Backups e rollback devem ser planejados antes de qualquer alteração de dados.

## Estado da documentação

Este documento permanece em **review**: há mais de um alvo de implantação versionado (Compose e Railway), e a autoridade operacional de produção ainda precisa ser definida. Até essa decisão, valide variáveis contra os arquivos `.env.*.example` e o artefato do ambiente escolhido, sem inferir valores de documentos arquivados.

## Base Compose reproduzível

### GitHub Pages e acesso à plataforma

O workflow `pages` publica somente o frontend estático, com
`VITE_BASE=/NexoGestao/` e `VITE_STATIC_HOSTING=true`. Nesse build, as rotas de
autenticação informam que o acesso está indisponível, sem montar formulários,
enviar credenciais ou consultar sessões em uma API inexistente. Preferências
de cookies são salvas no navegador.

Login, cadastro e recuperação de senha exigem uma implantação do web/BFF e
da API com seus serviços de dados. O cliente tRPC chama `/api/trpc` na mesma
origem do web/BFF; apontar uma variável para a API Nest diretamente não
substitui esse serviço. O destino e a URL pública da implantação completa
ainda precisam ser definidos. O build normal mantém a autenticação real.

### Railway: quando cada ambiente recebe deploy

A política de deploy é definida em `docs/operations/railway-deploy-policy.md`, aprovada em 08/12/2026:

- homologação com deploy automático na `main` e Wait for CI;
- produção com deploy manual, mediante aprovação do proprietário.

Esse documento também registra a configuração validada dos quatro serviços e por que o Wait for CI depende do gatilho de deploy.

### Railway: API e web/BFF no mesmo projeto

Os serviços detectados pelo Railway precisam de configurações separadas. Em
**Settings**, mantenha **Root Directory** em `/` nos dois serviços: o lockfile,
as migrations e o pacote comum ficam na raiz do monorepo. Em **Config as Code**,
configure **Railway Config File** assim:

| Serviço | Arquivo de configuração |
| --- | --- |
| API | `/apps/api/railway.json` |
| Web/BFF | `/apps/web/railway.json` |

Esses arquivos selecionam `Dockerfile.railway` próprios, sem secret mounts,
e substituem os comandos de inicialização detectados automaticamente. Os
Dockerfiles de Compose preservam seus mounts opcionais de CA para ambientes
com proxy. Nenhum build desativa a validação TLS.

A imagem Railway da API mantém o Prisma CLI para executar
`pnpm prisma:migrate:deploy` como **pre-deploy**, com `DATABASE_URL` disponível.
O startup apenas espera o banco e valida o schema; não aplica migrations nem
seeds. A imagem web compila a aplicação completa em `/`, com
`VITE_STATIC_HOSTING=false`, e serve o BFF na mesma origem. A API adapta `PORT`
para `API_PORT`, e o web usa `PORT` quando `WEB_PORT` não estiver definido.

Antes de publicar, conecte os serviços ao Postgres e a um serviço Redis do
mesmo projeto, por referências de variáveis do Railway. Na API, configure
`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, as variáveis de produção/integradores
de `.env.prod.example` e a URL pública do web em `APP_URL`, `FRONTEND_URL` e
`CORS_ORIGINS`. O contrato atual exige uma chave Stripe em produção; uma chave
fictícia não configura a integração. Configure verificação e envio de e-mail
antes de habilitar o cadastro público com verificação obrigatória.

No web, configure `NEXO_API_URL` para a URL da API acessível pelo BFF e
`JWT_SECRET` por referência à API. Defina as URLs públicas coerentemente e gere
o domínio HTTPS do serviço web. A configuração de build não fornece variáveis
secretas nem cria os serviços de dados. Chaves reais ficam somente no Railway.
O GitHub Pages continua sendo uma publicação estática separada.

### Rate limiting da API (C7.1)

Por padrão os contadores de rate limit ficam na memória de cada processo da
API: com N réplicas o limite efetivo é multiplicado por N e zera a cada
deploy. Com `THROTTLE_STORAGE=redis` a API usa o mesmo Redis de `REDIS_URL`
(nenhum serviço novo), em uma conexão extra duplicada da conexão das filas,
com timeout curto e sem fila offline. As chaves usam o prefixo
`nexogestao:<NODE_ENV>:throttle:v1:`, contêm apenas hashes SHA-256 e sempre têm
TTL. Se o Redis não responder, rotas comuns passam a contar por processo
(proteção degradada, não desativada); rotas sensíveis (login, cadastro,
recuperação de senha, convites, pagamentos e checkouts) respondem 503 com
`Retry-After: 5` quando `THROTTLE_REDIS_SENSITIVE_FAILURE=closed` (padrão) ou
contam por processo quando o valor é `local`. Valores desconhecidos impedem o
boot. A API continua sem `trust proxy`: o IP de origem visto por ela é o do BFF.

O CI executa `NEXO_DOCKER_TARGET=railway bash scripts/smoke-production-compose.sh`
em banco/Redis/containers descartáveis, incluindo migrations, readiness e a
chamada de login inválido pelo BFF à API. As credenciais de teste e a chave
Stripe de fixture pertencem somente a essa prova isolada. Ela não comprova
deploy remoto. No ambiente cloud com proxy e espaço VFS limitado, execute a
variante de build no CI; a configuração pode ser verificada localmente com
`NEXO_DOCKER_TARGET=railway bash scripts/smoke-production-compose.sh --config-only`.

### Compose: serviços e imagens

`docker-compose.prod.yml`, `apps/api/Dockerfile.prod`, `apps/web/Dockerfile.prod`
e `infra/nginx/nginx.prod.conf` definem esta base. O `Dockerfile` raiz continua
sendo o alvo de build do workflow legado de imagem da API; não prova deploy.
Node 24 e pnpm 10.30.3 são usados com lockfile imutável. Tags de imagens base
continuam móveis; esta base não promete builds idênticos byte a byte.

A API escuta em 3000 e o web/BFF em 3010. O BFF usa `http://api:3000` na rede
Compose; `VITE_API_URL` é configuração pública de build. As imagens finais
instalam somente dependências de produção e recebem o pacote comum compilado
(API) e o Prisma Client gerado no build. Vite permanece ferramenta de build;
o bundle do BFF em produção serve arquivos estáticos sem importar Vite.

Migrations usam um alvo separado `builder`, com Prisma CLI e schema; a imagem
runtime não gera código, não compila e não aplica migrations/seeds ao iniciar.
O startup falha quando PostgreSQL não responde ou o smoke canônico do banco falha.

### Configuração e TLS

1. Crie fora do Git um arquivo modo `0600` baseado em `.env.prod.example`.
2. Configure `DATABASE_URL` para o serviço `postgres`, usando percent-encoding
   nas credenciais e nome do banco; a senha `POSTGRES_PASSWORD` contém o valor
   original. Configure `REDIS_URL` para `redis` com senha aleatória URL-safe.
3. Configure `DOMAIN` como hostname DNS simples (sem protocolo, porta ou path).
   Providencie `fullchain.pem` e `privkey.pem` no diretório absoluto `TLS_CERT_DIR`.
   O certificado deve cobrir domínio raiz, `app.DOMAIN` e `api.DOMAIN`.
4. `HTTP_BIND`/`HTTPS_BIND` usam loopback por padrão, em 80/443. Portas públicas,
   firewall, DNS e certificados reais dependem do destino ainda não identificado.

Nginx usa o mecanismo de templates da imagem oficial, substituindo apenas
`DOMAIN`. Variáveis nativas como `$host` e `$request_uri` são preservadas.
O perfil `certificates` é opcional e apenas renova certificados já provisionados;
a emissão, a cópia para `TLS_CERT_DIR` e o reload do Nginx são responsabilidade
operacional explícita. Não habilite esse perfil como solução automática de TLS.

### Sequência a revisar para um destino autorizado

Os comandos abaixo são procedimento, não autorização para produção:

```bash
export NEXO_ENV_FILE=/absolute/path/outside/git/compose.env
compose=(docker compose --env-file "$NEXO_ENV_FILE" -f docker-compose.prod.yml)
"${compose[@]}" config --quiet
# config completo contém segredos: revisar somente em terminal protegido.
"${compose[@]}" build api web migrate
"${compose[@]}" up -d --wait postgres redis
# Somente após backup, destino e janela aprovados:
"${compose[@]}" run --rm migrate
"${compose[@]}" up -d --wait api web nginx
"${compose[@]}" exec -T nginx nginx -t
```

Defina um nome de projeto Compose estável para o destino: volumes são isolados
por projeto. Antes de trocar de um deployment existente, inventarie os volumes
reais e fixe o mapeamento; não presuma que novos volumes contêm dados anteriores.
Nunca use `down --volumes` em dados reais. Rollback da aplicação exige conferir
compatibilidade do schema; rollback de dados não é automatizado por esta base.

### Prova descartável e CI

```bash
bash scripts/smoke-production-compose.sh --config-only
bash scripts/smoke-production-compose.sh
```

O segundo comando constrói ambas as imagens e o alvo de migrations, cria projeto,
volumes, portas locais aleatórias e TLS autoassinado exclusivos, aplica migrations
somente nesse banco e valida health, HTML, redirect e módulos runtime. O cleanup
remove somente os recursos desse projeto. Requer Docker Compose v2, Node, curl
e OpenSSL. Em ambiente cloud, `CODEX_PROXY_CERT`, quando disponível, entra como
build secret; TLS permanece verificado. Não executar builds completos se o
armazenamento VFS disponível for insuficiente.

`Production Compose validation` executa essa prova em PRs e na main, sem push de
imagens ou deploy. `Staging deployment status` é manual e falha explicitamente
porque o destino não está configurado. Nenhum desses workflows prova produção.

### Publicação sem WhatsApp

Para publicar sem um provedor contratado, mantenha `NODE_ENV=production` e defina
`WHATSAPP_PROVIDER=disabled` no serviço da API. Esse modo não exige credenciais,
não envia mensagens e recusa webhooks. Novos envios recebem erro
`WHATSAPP_DISABLED` (HTTP 503); mensagens pendentes ficam preservadas, sem consumo
pelos workers ou pelo dispatcher. O readiness crítico continua verificando banco,
Prisma e filas e identifica a integração WhatsApp como `disabled`, nunca como
configurada. As validações obrigatórias do banco não são alteradas.

Depois de contratar e configurar `meta_cloud` ou `zapi`, altere o provider e
publique novamente; mensagens pendentes poderão ser retomadas. Revise essa fila
antes de reativar. Não use `mock` ou `NODE_ENV=development` para produção.

### Publicação sem cobrança online Stripe

Para publicar sem Stripe, mantenha `NODE_ENV=production` e defina
`STRIPE_ENABLED=false` no serviço da API. A opção vale para Billing e Payments,
mesmo se houver chaves antigas no ambiente: nenhum SDK Stripe é inicializado.
Checkout e webhooks Stripe retornam HTTP 503 com `INTEGRATION_DISABLED`, sem
confirmar pagamentos, conceder assinaturas ou simular checkout. Cancelamentos de
assinaturas Stripe também ficam bloqueados, preservando o estado persistido.
Consultas e operações financeiras manuais mantêm suas regras e autorizações.
O readiness identifica Stripe como `disabled`; banco, Prisma e filas continuam
sendo validados normalmente.

Não habilite `BILLING_ENABLE_SIMULATED_CHECKOUT` em produção. Para ativar Stripe
posteriormente, configure as chaves, webhook e preços reais e altere
`STRIPE_ENABLED` para `true` antes de publicar. Sem desativação explícita, a
exigência atual de credenciais de produção permanece intacta.

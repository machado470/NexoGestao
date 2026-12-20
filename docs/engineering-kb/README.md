# Base de conhecimento técnico — Luma Engenharia (L2, fundação)

Plano Mestre §15.9. Documentação viva gerada **do próprio repositório**, sem rede e sem IA.

- `kb.json` — gerado por `node tools/engineering-kb/build.mjs`. Não edite à mão.
- `status.json` — estados acima de "implementado", mantidos por pessoas, sempre com evidência.

## O que entra

| Tipo | Fonte |
|---|---|
| `pacote` | `apps/*/package.json`, `packages/*/package.json` |
| `modulo_api` (+ dependências e controllers) | `apps/api/src/**/*.module.ts` |
| `rota_api` (+ papéis e guardas) | inventário de permissões auditado (`apps/api/src/auth/__snapshots__/permissions-inventory.spec.ts.snap`) |
| `modelo_banco`, `enum_banco`, `migracao` | `prisma/schema.prisma`, `prisma/migrations/` |
| `tela_web` | rotas de `apps/web/client/src/App.tsx` |
| `variavel_ambiente` | leituras de `process.env`/`env.` no código — **só o nome**; nomes de segredo marcados `sensitive` |
| `testes`, `workflow_ci`, `infra` | arquivos de teste, `.github/workflows/`, `railway.json`, Dockerfile, compose |
| `adr` | `docs/architecture/` |
| `plano_mestre` | seções de `docs/product/PLANO_MESTRE_NEXO.md` |

Cada item traz `source.path`, `source.line` e `source.commit` (último commit que mudou a fonte).

## Estados

`planejado` → `implementado` → `implantado` → `habilitado` → `validado`.
O código prova só **implementado**. Implantado/habilitado/validado vêm de `status.json`, com
`evidence` obrigatória e, quando couber, `environment` (homologação ou produção). Entrada sem item
correspondente no código vira divergência `status_sem_item_no_codigo`.

## Divergências

`divergences` lista documentos (fora de `docs/archive/`) que citam arquivos que não existem mais e
estados sem evidência. A primeira geração registrou 108 citações velhas, quase todas em auditorias
antigas — inventário para limpeza, não correção automática.

## Atualização

- Local: `node tools/engineering-kb/build.mjs` e commite junto da mudança.
- CI (`.github/workflows/engineering-kb.yml`): testa as garantias e avisa (sem bloquear) quando a base
  está velha. A comparação ignora os commits, que mudam quando o próprio `kb.json` é commitado.

## Segurança

- Nunca abre `.env*`, chaves, certificados ou arquivos de credencial; nunca grava valores.
- A base é conhecimento técnico **interno**, separado dos dados das empresas. Quando a Luma Engenharia
  for servida a pessoas (lote futuro), o acesso fica restrito aos responsáveis técnicos autorizados
  (administrador da plataforma), nunca a usuários das empresas.

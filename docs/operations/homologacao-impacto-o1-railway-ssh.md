# Relatório de impacto D4/D5 na homologação — opção O1 (`railway ssh`, somente leitura)

> **Situação (09/12/2026, Lote M — preparação da I-4):** o O1 é o **último pré-requisito técnico antes do modo sombra (I-4)**. O script foi reverificado em PostgreSQL local depois das etapas I-1, I-2 e I-3 (`--usage --features --demo --validate`, `valid = true`, `readOnly = true`). Desde o Lote M o relatório traz `commercialStage`, o estágio comercial do próprio build em execução, e a validação **recusa** o relatório se ele não for `off`. Na homologação, **continua não executado**: depende da chave SSH do proprietário (§3). Roteiro curto na §10.

> **Situação (09/12/2026, Lote I):** procedimento preparado e **validado de ponta a ponta em PostgreSQL local** (mesmo script, todas as flags, transação `READ ONLY` comprovada, banco sem alteração); **na homologação continua não executado**. Depois do deploy do Lote I, acrescente `--validate`: a própria saída traz o campo `validation` (§8.2).
> **Situação anterior (Lote D):** procedimento preparado, **não executado**. A execução depende de o proprietário registrar a própria chave SSH na Railway e rodar os comandos na própria máquina. **No Windows, use a seção 9 (PowerShell).**
> Em 09/12/2026 o Claude tentou rodar pela sessão na nuvem: a CLI respondeu `No SSH keys found in your SSH agent or ~/.ssh/`. Registrar uma chave na conta é mudar credenciais, o que o Claude não faz. Também não há computador do proprietário conectado à sessão.
> **Alternativas sem SSH investigadas no Lote D (todas exigem mudança, por isso descartadas):** endpoint administrativo HTTP (exige `PLATFORM_ADMIN_USER_IDS`, variável nova, com redeploy); proxy TCP do Postgres (o banco da homologação não tem `DATABASE_PUBLIC_URL` nem proxy: seria infraestrutura nova); `railway run` na máquina do Claude (o `DATABASE_URL` aponta para a rede interna da Railway e não é alcançável de fora); serviço temporário ou troca do comando de início (alteram serviço). **O SSH com a chave do próprio proprietário é indispensável.**
> Rode a seção 5.3 (`--usage --features`), que inclui tudo o que a 5.1 traz. Depois do merge do Lote D e do deploy automático na homologação, acrescente `--demo` (seção 5.4) na mesma execução.
> Nenhuma credencial, variável, serviço, volume ou banco é criado ou alterado por este procedimento. A produção não é tocada.
> Origem: matriz D4/D5 (`docs/product/NEXO_MODULAR_D4_D5_MATRIZ_DECISAO.md`, §7, opção O1 recomendada).

## 1. O que a O1 faz e por que é a opção recomendada

A O1 abre um shell **no container que já está rodando** no serviço `api` da homologação e executa o script de impacto que já está na imagem:

```
/app/scripts/commercial/entitlements-impact.mjs
```

- **Nada novo é criado.** O script usa o `DATABASE_URL` que o serviço já tem e os serviços compilados da API (`apps/api/dist`). O `Dockerfile.railway` copia o repositório inteiro, então os dois estão na imagem.
- **É só leitura no próprio banco.** O script roda dentro de `prisma.$transaction` e a primeira instrução é `SET TRANSACTION READ ONLY`. Qualquer escrita seria recusada pelo PostgreSQL. O resultado traz `readOnly: true` e `enforcement.active: false`.
- **Não há redeploy.** A conexão SSH não reinicia o serviço nem muda variáveis. O deploy ativo continua o mesmo.
- **Comparação com as outras opções** (§7 da matriz):
  - a O2 (`PLATFORM_ADMIN_USER_IDS`) exige mudar uma variável, o que gera redeploy, e também libera **escritas** de plataforma;
  - a O3 (proxy TCP no Postgres) e a O4 (serviço temporário) criam infraestrutura e foram descartadas.

## 2. Alvo exato (somente homologação)

| Item | Valor |
|---|---|
| Projeto | `NexoGestao-homologacao-stripe` (`598bd00d-391e-43db-9b63-87fdf4ba057d`) |
| Ambiente | `homologacao` (`0fc45621-e49d-412b-a292-100c4f5f4985`) |
| Serviço | `api` (`fe996969-700c-4c2f-9755-fb8952125c16`) |
| **Nunca** | o projeto `brilliant-kindness` (produção) e qualquer outro serviço (`web`, `Postgres`) |

Os comandos abaixo passam o projeto, o ambiente e o serviço de forma **explícita**. Assim não dependem de `railway link` e não há como cair na produção por engano.

## 3. Preparação da chave SSH (feita pelo proprietário)

> Não cole a chave privada, tokens ou códigos 2FA na conversa. A chave é sua: o Claude não cria, não registra e não remove credenciais.

1. **Instale a Railway CLI**, se ainda não tiver (`brew install railway` ou `npm i -g @railway/cli`). Depois confira a versão com `railway --version`.
2. **Faça login com a sua conta** (abre o navegador):

   ```bash
   railway login
   ```

   ```bash
   railway whoami
   ```

   O `railway ssh` **não funciona com token de projeto** (`RAILWAY_TOKEN`). Se essa variável estiver definida no seu terminal, rode `unset RAILWAY_TOKEN` antes.
3. **Gere uma chave só para esta tarefa**, com senha (passphrase):

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/railway_nexo_homolog -C "nexo-homolog-impacto"
   ```

4. **Registre a chave pública na sua conta.** Use chave pessoal; **não** use `--workspace`, para que a chave não valha para o workspace inteiro.

   ```bash
   railway ssh keys add --key ~/.ssh/railway_nexo_homolog.pub --name "nexo-homolog-impacto-2026-12"
   ```

   ```bash
   railway ssh keys
   ```

   A lista deve mostrar a chave com esse nome.

## 4. Pré-verificação (não lê dados de clientes)

Esta etapa confirma o ambiente, o serviço e os arquivos. Se o ambiente impresso **não** for `homologacao`, **pare**.

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'echo "ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME"; test -f /app/scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f /app/apps/api/dist/common/commercial/commercial-entitlements.service.js && echo dist-ok; test -n "$DATABASE_URL" && echo database-url-presente; test -f /app/apps/api/dist/demo/demo-inventory.js && echo demo-ok'
```

Saída esperada (o valor do `DATABASE_URL` **não** é impresso):

```
ambiente=homologacao servico=api
script-ok
dist-ok
database-url-presente
demo-ok
```

- `demo-ok` só aparece depois do merge do Lote D e do deploy automático na homologação. Sem ele, rode a 5.3 sem `--demo`.
- Se faltar `script-ok` ou `dist-ok`, o deploy ativo é anterior ao script. Pare e avise. Não faça redeploy manual.
- Na primeira conexão, a CLI pode pedir para confirmar a chave do host ou escolher a instância. Há uma única réplica.

## 5. Execução

**5.1 Resumo agregado por plano e módulo** (sem nomes e sem ids de organização):

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'cd /app && node scripts/commercial/entitlements-impact.mjs' > impacto-homolog-resumo.json
```

```bash
jq '{readOnly, enforcement, catalog, catalogVersion}' impacto-homolog-resumo.json
```

Confira:
- `readOnly` é `true`;
- `enforcement.active` é `false`;
- `catalog.version` é `2026-12-07.modular-v2`.

**5.2 (Opcional) Lista por organização.** Só id, plano, política e perdas projetadas; sem nomes.

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'cd /app && node scripts/commercial/entitlements-impact.mjs --tenants' > impacto-homolog-organizacoes.json
```

Guarde este arquivo **localmente**. Ele não vai para o repositório nem para PR: ids de organização são internos. O que entra no Plano Mestre é só o agregado.

**5.3 (Depois do merge do Lote B) Uso por módulo e funcionalidades críticas (R6).** Mesma transação `READ ONLY`. Acrescenta as seções `usage` (registros dos últimos 90 dias por módulo e `lossesInUseByModule`) e `featureAccess` (funcionalidades críticas negadas pela composição proposta). O resto do JSON fica igual ao da 5.1.

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features' > impacto-homolog-uso.json
```

Confira que o JSON tem `usage.windowDays` igual a `90` e `featureAccess.basis` igual a `projected_composition`. Só entram no Plano Mestre os agregados.

**5.4 (Depois do merge do Lote D) Empresas de demonstração reaproveitáveis.** Mesma transação `READ ONLY`. Acrescenta a seção `demo`: as empresas que geraram a demonstração oficial (`POST /demo/bootstrap/live`) e, por empresa, só contagens (gestores ativos, OS ativas, cobranças de OS em aberto, pagas e canceladas). Nenhum nome, e-mail ou valor. Pode ir junto com a 5.3, numa execução só:

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate' > impacto-homolog-uso.json
```

Confira `demo.organizations` e `demo.reusable`. Uma empresa com `reusableForServiceOrderJourney: true` tem demonstração concluída, alguém com papel de gestão para entrar e ao menos uma cobrança de OS em aberto: serve para validar a jornada da OS (receber e cancelar pela OS) sem criar empresa ou cobrança nova. Os `orgId` ficam **só no seu computador**; para saber qual das suas contas de teste é a empresa, entre nela na homologação e veja o `orgId` na resposta de `me` (navegador, F12, aba Rede).

**Códigos de saída:**

| Código | Significado | O que fazer |
|---|---|---|
| `0` | Concluído. | Seguir para a seção 6. |
| `1` | Falha na consulta. A mensagem começa com `[impacto] Falha:`. A transação é desfeita; nada foi escrito. | Avisar. |
| `2` | `DATABASE_URL` ausente, API não compilada ou `--demo` antes do deploy do Lote D. | Parar e avisar. |

## 6. Encerramento e segurança (no mesmo dia)

1. **Remova a chave da sua conta.** Pode pedir o código 2FA.

   ```bash
   railway ssh keys remove
   ```

   Escolha `nexo-homolog-impacto-2026-12` e confira com `railway ssh keys`.
2. **Apague a chave local**, se não for reutilizá-la:

   ```bash
   rm ~/.ssh/railway_nexo_homolog ~/.ssh/railway_nexo_homolog.pub
   ```

3. **(Opcional)** Rode `railway logout`.

**Reversão:** não há o que reverter no sistema. O procedimento não grava dados, não muda variáveis e não faz deploy. A única coisa criada é a chave SSH da sua conta, removida no passo 1. Se uma sessão ficar presa, feche o terminal: o container não é afetado.

## 7. Verificações do Claude, antes e depois (somente leitura, pela API da Railway)

- O deploy ativo do `api` e do `web` da homologação é o mesmo antes e depois: mesmo id, sem deploy novo.
- Os **nomes** das variáveis do `api` são os mesmos (sem ler valores).
- A produção (`brilliant-kindness`) continua em `e84109a`, sem deploy novo e sem gatilhos.

## 8. Validação do relatório e registro

Envie o `impacto-homolog-resumo.json`, ou só os campos agregados, na conversa. O Claude então:

1. confere a coerência com a matriz §2 (perdas esperadas FREE 9, STARTER 6, PRO 1, BUSINESS 0 módulos por organização) e com as políticas de transição (`legacy_full_access` etc.);
2. registra o resumo agregado no Plano Mestre §12.5 e na matriz §1, preenchendo o que hoje falta sobre os clientes existentes;
3. aponta divergências como decisão pendente, sem corrigir dados.

### 8.1 Como o Claude lê o relatório com `--usage --features` (Lote C)

| Campo | Pergunta que responde | Como interpretar |
|---|---|---|
| `byPlan.<plano>.lossesByModule` | Quantas organizações perderiam cada módulo pela composição proposta? | Teto do impacto: conta módulos, não uso. Esperado por organização: FREE 9, STARTER 6, PRO 1, BUSINESS 0. |
| `usage.lossesInUseByModule` e `usage.byPlan.<plano>.lossesInUseByModule` | Quem perderia um módulo que **usou nos últimos 90 dias**? | É o impacto real. Cada módulo com contagem maior que zero pede override de legado (M-C) ou ajuste da composição (D5). |
| `usage.lossesInDormantUseByModule` | Quem usou o módulo **antes** da janela e parou? | Clientes sazonais ou que abandonaram o módulo (D4 §5.1). É decisão comercial, não técnica. |
| `usage.tenantsUsingBySource` | De qual tabela vem cada uso? | Confere se o número não vem de uma fonte só (ex.: só `launch`). |
| `featureAccess.byPlan.<plano>.deniedByFeature` | Quais funcionalidades críticas cada plano perderia? | Depois da GV-1 e da FI-1, só `lembrete_cobranca` deve aparecer para FREE e STARTER (depende do WhatsApp). Qualquer outra é regressão. |
| `usage.notMeasured` | O que não foi medido? | Inteligência empresarial, Governança avançada e E-commerce. Para esses, decidir sem dado de uso. |

**Limitações da medição** (Lote C):
1. **Uso é criação de registro.** Telas só de leitura (painel, curva ABC, relatórios) não deixam rastro e ficam sem medida.
2. **Pessoas:** a pessoa do administrador, criada em todo cadastro, fica de fora. Administradores convidados também ficam de fora; o número pode ficar um pouco abaixo do real.
3. **WhatsApp:** só mensagens recebidas ou entregues contam. Configurar o provedor sem enviar nada não conta.
4. **Cobranças avulsas** (sem OS) não contam para nenhum módulo. Não afeta perdas: Gestão de serviços está em todos os planos.
5. **Governança avançada:** as execuções são do agendador, então não há sinal de uso confiável.
6. **Homologação não é produção.** Os dados da homologação são de teste. A decisão de D4/D5 sobre clientes reais pede o mesmo relatório na produção, com autorização própria (nada na produção sem aprovação).

### 8.2 Validação automática (Lote I)

Com `--validate`, o script anexa `validation = { valid, errors, warnings, coverage }` e sai com código 3 se o relatório for inválido. A mesma validação roda fora da Railway, sobre o arquivo salvo, sem banco nem rede:

```bash
node scripts/commercial/validate-impact-report.mjs impacto-homolog-uso.json
```

| Verificação | Erro se |
|---|---|
| Garantias | `readOnly` diferente de `true`; `enforcement.active` diferente de `false`; versões do catálogo divergentes. |
| Totais | Soma por plano diferente do total; organizações com perdas acima do total; perdas por módulo diferentes da soma por plano. |
| Ids | Plano ou módulo desconhecido. |
| R6 | Perdas em uso acima das perdas; uso acima do total de organizações; janela diferente de 90 dias. |
| Privacidade | Qualquer `name`, `email`, telefone, documento ou endereço de e-mail em qualquer seção. |

Os **alertas** (não reprovam) apontam decisões: organizações que perderiam módulos em uso (D4), planos sem organizações no ambiente e ambiente vazio. `coverage` resume organizações por plano e módulos com e sem perdas.

**Prova automatizada:** `apps/api/test/integration/commercial-impact-o1.integration.spec.ts` roda o script como processo separado, em PostgreSQL real, com organizações dos quatro planos e uma piloto modular: saída válida, escrita recusada com 25006 na mesma configuração de transação, contagens do banco iguais antes e depois, e nenhum nome na saída.

**A validação do relatório é a etapa 0 da sequência A1–A7** (`docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`).

O MOD-03b e o MOD-06b continuam bloqueados até três coisas acontecerem:
- o relatório ser validado;
- D4/D5 serem aprovadas formalmente;
- haver autorização explícita para aplicar.

## 9. Windows (PowerShell)

Os mesmos passos das seções 3 a 6, prontos para o PowerShell. Prefira o **PowerShell 7** (`pwsh`): no Windows PowerShell 5.1, o `>` grava em UTF-16 e o JSON fica ilegível para outras ferramentas. Rode um comando por vez.

**9.1 Ferramentas.** O Windows 10/11 já traz o cliente OpenSSH; a CLI da Railway vem pelo npm (Node.js instalado).

```powershell
ssh -V
```

```powershell
npm i -g @railway/cli
```

```powershell
railway --version
```

**9.2 Login com a sua conta** (abre o navegador). O `railway ssh` não funciona com token de projeto; a primeira linha remove o token só desta janela, se existir.

```powershell
Remove-Item Env:RAILWAY_TOKEN -ErrorAction SilentlyContinue
```

```powershell
railway login
```

```powershell
railway whoami
```

**9.3 Chave só para esta tarefa**, com senha (passphrase). Se a pasta `.ssh` não existir, a primeira linha a cria.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.ssh" | Out-Null
```

```powershell
ssh-keygen -t ed25519 -f "$env:USERPROFILE\.ssh\railway_nexo_homolog" -C "nexo-homolog-impacto"
```

**9.4 Registro da chave pública na sua conta** (pessoal, sem `--workspace`):

```powershell
railway ssh keys add --key "$env:USERPROFILE\.ssh\railway_nexo_homolog.pub" --name "nexo-homolog-impacto-2026-12"
```

```powershell
railway ssh keys
```

**9.5 Pré-verificação.** Os comandos dentro de `sh -c '...'` não usam aspas duplas, de propósito: o PowerShell 5.1 as remove ao chamar programas externos. Se o ambiente impresso não for `homologacao`, **pare**.

```powershell
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i "$env:USERPROFILE\.ssh\railway_nexo_homolog" -- sh -c 'echo ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME; test -f /app/scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f /app/apps/api/dist/common/commercial/commercial-entitlements.service.js && echo dist-ok; test ${#DATABASE_URL} -gt 0 && echo database-url-presente; test -f /app/apps/api/dist/demo/demo-inventory.js && echo demo-ok'
```

Saída esperada: `ambiente=homologacao servico=api`, `script-ok`, `dist-ok`, `database-url-presente` e, depois do deploy do Lote D, `demo-ok`.

**9.6 Execução** (uma vez só, `READ ONLY`). Primeiro, faça a janela ler a saída em UTF-8 (sem isso, acentos como em "Gestão" chegam corrompidos):

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
```

Com `demo-ok`:

```powershell
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i "$env:USERPROFILE\.ssh\railway_nexo_homolog" -- sh -c 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate' | Out-File -Encoding utf8 impacto-homolog-uso.json
```

Sem `demo-ok`, rode o mesmo comando sem `--demo`. O código de saída fica em `$LASTEXITCODE` (tabela da seção 5).

**9.7 Conferência** (não depende do `jq`):

```powershell
$r = Get-Content -Raw impacto-homolog-uso.json | ConvertFrom-Json
```

```powershell
$r.readOnly; $r.enforcement.active; $r.catalog.version; $r.usage.windowDays; $r.featureAccess.basis; $r.demo.organizations; $r.demo.reusable
```

Esperado: `True`, `False`, `2026-12-07.modular-v2`, `90`, `projected_composition` e as duas contagens da demonstração. Se o `ConvertFrom-Json` falhar, abra o arquivo: a primeira linha deve começar com `{`. Linhas da CLI antes dela devem ser apagadas antes de enviar.

**9.8 O que enviar na conversa:** o arquivo sem a lista `demo.items` e sem `tenants`, que têm ids internos. Para gerar a versão sem ids:

```powershell
$r.PSObject.Properties.Remove('tenants'); if ($r.demo) { $r.demo.PSObject.Properties.Remove('items') }; $r | ConvertTo-Json -Depth 20 | Out-File -Encoding utf8 impacto-homolog-agregado.json
```

**9.9 Encerramento, no mesmo dia** (seção 6):

```powershell
railway ssh keys remove
```

Escolha `nexo-homolog-impacto-2026-12` e confira com `railway ssh keys`. Depois apague a chave local:

```powershell
Remove-Item "$env:USERPROFILE\.ssh\railway_nexo_homolog", "$env:USERPROFILE\.ssh\railway_nexo_homolog.pub"
```

```powershell
railway logout
```

## 10. Roteiro curto antes da I-4 (Lote M)

Use depois do deploy automático da `main` que contém o Lote M. Cada passo usa os comandos das seções indicadas; nada aqui muda a homologação.

1. **Pré-verificação (§4).** Ambiente `homologacao`, serviço `api`, `script-ok`, `dist-ok`, `demo-ok` e `database-url-presente`.
2. **Execução única (§5.3 com `--demo --validate`).** Gere `impacto-homolog-uso.json` só no seu computador.
3. **Conferência rápida:**

   ```bash
   jq '{readOnly, commercialStage, enforcement, valid: .validation.valid, errors: .validation.errors}' impacto-homolog-uso.json
   ```

   Esperado: `readOnly: true`, `commercialStage: "off"`, `enforcement.active: false`, `valid: true`, `errors: []`. Se `commercialStage` vier ausente, o deploy é anterior ao Lote M: pare e avise.
4. **O que enviar ao Claude:** só os agregados. O filtro deixa de fora `demo.items`, que traz ids de organização (testado sobre o relatório local):

   ```bash
   jq '{generatedAt, readOnly, commercialStage, catalog, tenantCount, tenantsWithProjectedLosses, byPlan, lossesByModule, usage, featureAccess, demo: (.demo | {scope, organizations, reusable}), validation}' impacto-homolog-uso.json
   ```

5. **Encerramento (§6):** remova a chave SSH da conta no mesmo dia.

**Depois do O1:** o modo sombra (I-4) continua exigindo **autorização específica do proprietário**, separada da validação do O1. O estágio só muda por uma nova versão do código (`COMMERCIAL_ENFORCEMENT_STAGE`), nunca por variável.

## 11. Comando exato do O1 para o proprietário (Lote N)

Pré-requisitos: chave da §3 cadastrada (`railway ssh keys` mostra `nexo-homolog-impacto-2026-12`), login com a sua conta (sem `RAILWAY_TOKEN`). Todos os comandos só **leem**: a pré-verificação não abre o banco, e o relatório roda numa transação `READ ONLY`. A saída fica só no seu computador.

### 11.1 Pré-verificação (ambiente, serviço, commit e estágio)

A linha remota vai **entre aspas simples, como um único argumento**, sem `sh -c` e sem aspas duplas dentro. Motivo: versões antigas da CLI da Railway juntam os argumentos com espaços antes de enviá-los (a atual cita cada um), e o PowerShell 5.1 remove aspas duplas internas ao chamar programas. Com um argumento só, o comando chega igual nas duas versões e nos dois terminais (testado localmente com `sh -c` sobre o repositório).

Bash (Linux, macOS, Git Bash):

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- 'echo ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME commit=$RAILWAY_GIT_COMMIT_SHA; cd /app && printf estagio= && sed -n s/^exports.COMMERCIAL_ENFORCEMENT_STAGE_CODE.=.//p apps/api/dist/common/commercial/commercial-entitlements.js; test ${#DATABASE_URL} -gt 0 && echo database-url-presente; test -f scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f apps/api/dist/demo/demo-inventory.js && echo demo-ok; grep -q aggregatesOnly scripts/commercial/entitlements-impact.mjs && echo agregados-ok || echo agregados-ausente'
```

PowerShell (Windows):

```powershell
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i "$env:USERPROFILE\.ssh\railway_nexo_homolog" -- 'echo ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME commit=$RAILWAY_GIT_COMMIT_SHA; cd /app && printf estagio= && sed -n s/^exports.COMMERCIAL_ENFORCEMENT_STAGE_CODE.=.//p apps/api/dist/common/commercial/commercial-entitlements.js; test ${#DATABASE_URL} -gt 0 && echo database-url-presente; test -f scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f apps/api/dist/demo/demo-inventory.js && echo demo-ok; grep -q aggregatesOnly scripts/commercial/entitlements-impact.mjs && echo agregados-ok || echo agregados-ausente'
```

Esperado, nesta ordem: `ambiente=homologacao servico=api commit=<sha da main em vigor>` (hoje `d64868f…`; depois do merge do Lote N, o commit dele), `estagio='off';`, `database-url-presente`, `script-ok`, `demo-ok` e `agregados-ok` (ou `agregados-ausente` antes do deploy do Lote N). **Pare** se o ambiente não for `homologacao`, se o estágio não for `'off'` ou se faltar algum `ok`.

### 11.2 Execução (uma vez)

**Com `agregados-ok`** (homologação já com o Lote N): o relatório sai **sem nenhum id de organização**, e a validação é feita sobre o relatório completo antes de tirar as listas.

```bash
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate --aggregates' > o1-homologacao-agregados.json
```

```powershell
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i "$env:USERPROFILE\.ssh\railway_nexo_homolog" -- 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate --aggregates' | Out-File -Encoding utf8 o1-homologacao-agregados.json
```

**Com `agregados-ausente`** (homologação ainda em `d64868f`): rode o mesmo comando **sem** `--aggregates`, gravando em `impacto-homolog-uso.json`, e envie só o resultado do filtro `jq` da §10, passo 4 (deixa de fora `demo.items`).

### 11.3 Conferência antes de enviar

```bash
jq '{readOnly, commercialStage, enforcement, aggregatesOnly, valid: .validation.valid, errors: .validation.errors, tenants: .tenantCount, demo}' o1-homologacao-agregados.json
```

**Sem jq (Lote P):** `node scripts/commercial/o1-conferencia.mjs o1-homologacao-agregados.json` (só Node.js; recusa arquivo não agregado e nunca imprime ids; código 0 = ok, 3 = reprovado). Detalhes em `docs/product/NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md` §3.

Esperado: `readOnly: true`, `commercialStage: "off"`, `enforcement.active: false`, `aggregatesOnly: true`, `valid: true`, `errors: []`, e `demo` só com `scope`, `organizations` e `reusable`. Se o comando terminar com código 3, a validação reprovou: envie só o campo `validation`. Sem `jq` no Windows, abra o arquivo no editor e confira os mesmos campos no início e no fim.

### 11.4 O que enviar e o que não fazer

- Envie o arquivo `o1-homologacao-agregados.json` inteiro (não tem ids nem nomes), ou só o resultado do filtro da §10 no caso `agregados-ausente`.
- Não rode com `--tenants` para enviar: essa lista é só para conferência local.
- Encerramento (§6 ou §9): remova a chave SSH da conta no mesmo dia.
- O O1 não ativa nada. A I-4 (estágio `shadow`) continua exigindo a validação deste relatório **e** a sua autorização específica.

## 12. Identidade do servidor SSH na primeira conexão (Lote N, 10/12/2026)

### 12.1 A limitação

Na primeira execução, o `railway ssh` (CLI 5.x) usa o `ssh` do sistema contra `ssh.railway.com`, e o OpenSSH pede para confirmar a chave do servidor. **A Railway não publica impressões digitais oficiais dessa chave.**

- A documentação oficial (`docs.railway.com/cli/ssh` e a referência da CLI) não fala em impressão digital, `known_hosts`, rotação de chaves nem verificação da identidade do servidor.
- Segundo o proprietário, uma resposta do bot oficial da Railway no fórum Station diz que existem vários servidores com chaves diferentes, sujeitas a mudança, sem impressões digitais publicadas. O Claude não conseguiu abrir esse tópico (`station.railway.com` não é alcançável no ambiente dele), então essa informação não foi conferida.
- Não há registro SSHFP conferido: o ambiente do Claude não tem DNS fora do proxy, e o proprietário pode consultar (§12.3).
- A própria CLI aceita a chave no primeiro uso (`StrictHostKeyChecking=accept-new`) nos encaminhamentos de porta.

**Decisão: não desabilitar a verificação.** Sem `StrictHostKeyChecking=no` e sem `UserKnownHostsFile=/dev/null`.

### 12.2 Avaliação de risco

| Ameaça | Por que é limitada | Mitigação |
|---|---|---|
| Alguém no caminho de rede se passa pelo servidor na primeira conexão | A autenticação é por chave pública: a assinatura do cliente fica presa à sessão daquele servidor e não serve para entrar no servidor verdadeiro. A chave privada nunca sai do computador. Um impostor **não** entra na homologação nem no banco. | Comparar a impressão digital por duas redes (§12.3) |
| O impostor devolve um relatório falso (integridade) | É o risco real: uma decisão tomada sobre números falsos. | **Correção do Lote O:** o commit mostrado na pré-verificação **não** é mitigação. Quem imprime o commit é o próprio servidor do outro lado da conexão; os hashes de commit são públicos no GitHub, e um impostor imprimiria o mesmo valor. A coincidência com o commit conferido pelo Claude pela API da Railway **não autentica o servidor** nem o relatório. Mitigação real, por um canal autenticado de forma independente (TLS do domínio da homologação): conferir os totais pelo endpoint HTTPS `GET /v1/admin/commercial/entitlements/impact/summary` (`tenantCount`, `byPlan`, `lossesByModule`; exige login de administrador da plataforma). Enquanto essa conferência não for feita, o relatório é **não autenticado** e não sustenta decisão (D4, D5, migração ou piloto). |
| Vazamento do que o proprietário envia | Os comandos não levam segredo: a `DATABASE_URL` só é lida dentro do container e nunca é enviada nem impressa. | Nenhuma |
| Reuso de credenciais do computador | Só com encaminhamento do agente SSH ou do X11. | `ForwardAgent no` e `ForwardX11 no` (§12.3) |
| Dados do relatório | Sem `--aggregates`, o relatório traz `demo.items` (ids de organização, sem nomes). Num impostor, os dados reais nem existem. | Enviar só o filtro `jq` (§10) |

**Conclusão (corrigida no Lote O):** aceitar a chave depois das conferências da §12.3 tem risco baixo de **acesso** (um impostor não entra na homologação). O risco de **integridade** (relatório forjado) continua aberto até a conferência dos totais pelo endpoint HTTPS; a coincidência do commit não o reduz, porque o commit é impresso pelo próprio servidor que se quer autenticar. Este documento dizia o contrário nas versões do Lote N; a afirmação estava errada.

### 12.3 Conferências antes de aceitar a chave (no WSL)

1. Isolar as chaves da Railway num arquivo próprio e desligar encaminhamentos, **sem** desligar a verificação. Este bloco no `~/.ssh/config` do seu computador não muda nada na Railway:

   ```bash
   mkdir -p ~/.ssh && chmod 700 ~/.ssh
   printf '%s\n' 'Host ssh.railway.com' '  UserKnownHostsFile ~/.ssh/known_hosts_railway' '  StrictHostKeyChecking ask' '  ForwardAgent no' '  ForwardX11 no' >> ~/.ssh/config
   chmod 600 ~/.ssh/config
   ```

2. Ver a impressão digital por fora da sessão e procurar um registro no DNS (o resultado mais provável é vazio):

   ```bash
   ssh-keyscan -t ed25519 ssh.railway.com 2>/dev/null | ssh-keygen -lf -
   dig +short SSHFP ssh.railway.com
   ```

3. Repetir o `ssh-keyscan` por **outra rede** (por exemplo, o roteador do celular) e anotar as duas impressões digitais `SHA256:…`.
4. Aceitar (`yes`) só se a impressão digital do pedido de confirmação for igual à das duas redes. Se forem diferentes entre si, pode ser só a rotação ou a existência de vários servidores; **não** há como distinguir isso de um ataque sem impressão digital oficial. O commit da pré-verificação não ajuda nessa decisão (Lote O, §12.2). Se aceitar mesmo assim, trate o relatório como não autenticado até conferir os totais pelo endpoint HTTPS.
5. Anotar a impressão digital aceita e a data, e informar ao Claude para o registro.

### 12.4 Encerramento

No mesmo dia: remover a chave da conta (`railway ssh keys remove`), apagar a chave local (§6) e, se quiser, `rm ~/.ssh/known_hosts_railway` e o bloco `Host ssh.railway.com` do `~/.ssh/config`.

## 13. Execução do O1 na homologação (Lote N, 09/12/2026 às 23:41 BRT = 10/12/2026 02:41 UTC)

Executado pelo proprietário pelo Railway SSH (WSL2, CLI 5.80.0), com `--usage --features --demo --validate --aggregates`, depois do merge da PR #1345.

**Conferências independentes do Claude, pela API autenticada da Railway e do GitHub:**
- `main` e homologação (api e web) em `289657374861e8fea8a39c352ac1e3ec517263c9`, `SUCCESS` (api às 02:21:18 UTC).
- Workflows `success`: `pages` 02:09:18, `api-docker` 02:11:07, `Production Compose validation` 02:12:22 e `ci` 02:19:56 UTC.
- `health`, `readiness` e `liveness` 200.
- Produção em `e84109a`, sem deploy.

**Resultado informado pelo proprietário:**

| Campo | Valor |
|---|---|
| Código de saída | 0 |
| `readOnly` | `true` |
| `commercialStage` | `off` |
| `enforcement.active` | `false` |
| `validation.valid` / `errors` | `true` / `[]` |
| `aggregatesOnly` | `true` |
| Catálogo | `2026-12-07.modular-v2`, `proposal`, fonte `database` |
| `tenantCount` | 1 (plano PRO) |
| `tenantsWithProjectedLosses` | 1, só `governanca_avancada` |
| `tenantsLosingUsedModules` / `tenantsLosingDormantModules` | 0 / 0 |
| `tenantsWithDeniedFeatures` | 0 |
| Janela de uso | 90 dias |
| Uso identificado | `comercial_crm`, `gestao_servicos` |
| Uso **não mensurado** | `inteligencia_empresarial`, `governanca_avancada`, `ecommerce` |
| Planos sem organização | FREE, STARTER, BUSINESS |
| `DEMO_BOOTSTRAP` | `organizations` 0, `reusable` 0 |

**Identidade do servidor SSH:** aceita no primeiro uso (TOFU). As impressões digitais foram consistentes na mesma rede, mas não houve autenticação independente (sem impressão digital oficial, sem segunda rede). O commit mostrado na pré-verificação coincide com o conferido pelo Claude pela API autenticada. **Correção do Lote O:** essa coincidência **não autentica o servidor** nem reduz o risco de relatório forjado, porque é o próprio servidor que imprime o commit (público no GitHub). A conferência dos totais pelo endpoint HTTPS de resumo não foi feita: **o relatório do O1 é não autenticado** e não pode sustentar D4, D5, migração ou piloto até essa conferência. Para a etapa 1 da I-4 (todos legados, nenhuma resposta muda) ele não é usado como base de decisão.

**Leitura:** o relatório é válido e somente leitura, mas **sustenta pouca decisão**, porque a homologação tem uma organização e só o plano PRO. A auditoria está no Plano Mestre (Lote N, O1). Ausência de medida não é ausência de uso: `tenantsLosingUsedModules = 0` não prova que a governança avançada não é usada.

**Lote O:** a partir do build do Lote O, a pré-verificação lê `COMMERCIAL_ENFORCEMENT_STAGE_CODE` (o estágio **pedido** no código); o estágio que vale é o pedido filtrado pelo ambiente (§14.4). Em builds anteriores, a linha `estagio=` sai vazia; isso não é erro.

## 14. Retenção de logs da Railway e exportação segura (Lote O, 10/12/2026)

### 14.1 Retenção

| Fonte | Retenção | Como foi verificado |
|---|---|---|
| Logs da aplicação (deploy) | **7 dias** no plano da homologação | Documentação da Railway (`docs.railway.com/observability/logs`, "Log retention": Free 3 dias, Trial e Hobby 7, Pro 30, Enterprise até 90) e observação direta pela API autenticada da Railway, somente leitura: o deploy de 29/11 só tem logs a partir de 03/12 03:11 UTC, sete dias exatos antes da consulta (10/12 03:11 UTC). |
| Logs HTTP da borda e rastros | A mesma dos logs | Documentação (`docs.railway.com/guides/observability`). |
| Métricas de CPU, memória, rede | 90 dias | Documentação. |
| Métricas HTTP da borda (`httpDurationMetrics`) | Desde a criação do serviço (29/11), pelo menos | API da Railway. **Só veem o tráfego público:** o web chama a API pela rede privada, então a borda contou 67 requisições em 7 dias contra 1.078 nos logs da aplicação. Não servem de linha de base. |

Outros fatos da documentação que afetam a I-4: limite de **500 linhas de log por segundo por réplica** (o excesso é descartado com aviso); a Railway **não tem log drain** (só encaminhador próprio, como Vector ou Fluent Bit, ou OpenTelemetry); o `railway logs` busca histórico com `--since`/`--until` ou `--lines` e imprime JSON com `--json`; o filtro `@atributo:valor` está marcado como obsoleto (substituto: RailQL, `railway o11y query`).

**Consequência:** a observação mínima da I-4 (7 dias) é igual à retenção. Um relatório no 8º dia já perdeu o 1º. Os logs precisam ser exportados **todo dia** durante a janela, ou a homologação precisa de um plano com retenção maior (decisão do proprietário; não alterado).

### 14.2 Exportação segura (diária, na máquina do proprietário)

Nada é criado na Railway: só leitura dos logs pela CLI já autenticada. O arquivo bruto nunca é gravado em disco: passa direto pela limpeza.

1. Uma vez, criar o sal local (fica só no seu computador; o mesmo em todos os dias da janela):

   ```bash
   umask 077 && head -c 24 /dev/urandom | base64 > ~/.nexo-i4-salt
   ```

2. Todo dia, exportar o dia anterior (UTC), já limpo:

   > **Substituído pelo Lote P (achados do Codex na #1350).** Este comando manual lê só o deploy mais recente e no máximo 500 linhas, as últimas da janela: um redeploy no dia ou um dia com mais de 500 linhas ficaria incompleto. Na janela da I-4, use `node scripts/commercial/i4-daily-export.mjs` (§2 de `NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md`), que exporta todos os deploys do dia e divide a janela até caber.

   ```bash
   railway logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since 2026-12-11T00:00:00Z --until 2026-12-12T00:00:00Z --json | node scripts/commercial/export-logs-sanitize.mjs - --salt-file ~/.nexo-i4-salt > i4-2026-12-11.jsonl
   ```

3. Conferir a contagem no stderr (`linhas lidas`, `mantidas`). Se `lidas` for 0, a CLI não trouxe logs: repetir antes que o dia saia da retenção.

O arquivo limpo só tem: eventos do modo sombra (organização trocada por pseudônimo `org_…` com o sal) e `http_request` reduzido a horário, rota normalizada (sem query e com `:id`), status e latência. Sem organização, usuário, IP, agente, `requestId` ou `traceId` (`apps/api/src/common/commercial/commercial-log-export.ts`, testado em `commercial-i4-readiness.spec.ts` e `commercial-i4-scripts.integration.spec.ts`). Pode ser enviado ao Claude.

**Limite conhecido:** o formato exato do `railway logs --json` não está documentado; o leitor aceita os três formatos vistos (JSON puro, objeto com `attributes` e linha do Nest dentro de `message`). Na primeira exportação, confira se `mantidas` > 0; se for 0 com `lidas` > 0, envie ao Claude **só** a lista de chaves de uma linha (`head -1 | jq -c keys`), nunca a linha.

### 14.3 Linha de base e relatório da I-4

```bash
cat i4-base-*.jsonl > base.jsonl && node scripts/commercial/traffic-baseline.mjs base.jsonl > baseline.json
```

```bash
cat i4-2026-12-*.jsonl > janela.jsonl && node scripts/commercial/shadow-acceptance-report.mjs janela.jsonl --criteria i4 --baseline baseline.json --build <7 caracteres do commit da I-4>
```

Código 0 = critérios da I-4 cumpridos; 3 = não cumpridos (a lista `i4.failures` diz quais); 2 = argumento ou build ausente. Os critérios estão em `NEXO_MODULAR_MODO_SOMBRA.md` §9.

### 14.4 Estágio por ambiente

O estágio pedido no código (`COMMERCIAL_ENFORCEMENT_STAGE_CODE`) só vale nos ambientes da lista `COMMERCIAL_STAGE_ENVIRONMENTS`, conferidos por nome **e** id da Railway: `shadow` só na `homologacao`; `enforce` em nenhum. Em produção, sem ambiente da Railway (local, CI) ou em qualquer outro ambiente, o estágio efetivo é `off`, e o boot registra `{"event":"commercial.stage","requested":…,"effective":"off","blocked":…}` como erro. Detalhes em `NEXO_MODULAR_MODO_SOMBRA.md` §9.4.

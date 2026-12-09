# Relatório de impacto D4/D5 na homologação — opção O1 (`railway ssh`, somente leitura)

> **Situação (09/12/2026):** procedimento preparado, **não executado**. A execução depende de o proprietário registrar a própria chave SSH na Railway e rodar os comandos na própria máquina.
> Em 09/12/2026 o Claude tentou rodar pela sessão na nuvem: a CLI respondeu `No SSH keys found in your SSH agent or ~/.ssh/`. Registrar uma chave na conta é mudar credenciais, o que o Claude não faz. Também não há computador do proprietário conectado à sessão. **Continua com o proprietário (seções 3 a 5).** Desde o Lote C, rode a seção 5.3 (`--usage --features`), que inclui tudo o que a 5.1 traz.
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
railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- sh -c 'echo "ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME"; test -f /app/scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f /app/apps/api/dist/common/commercial/commercial-entitlements.service.js && echo dist-ok; test -n "$DATABASE_URL" && echo database-url-presente'
```

Saída esperada (o valor do `DATABASE_URL` **não** é impresso):

```
ambiente=homologacao servico=api
script-ok
dist-ok
database-url-presente
```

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

**Códigos de saída:**

| Código | Significado | O que fazer |
|---|---|---|
| `0` | Concluído. | Seguir para a seção 6. |
| `1` | Falha na consulta. A mensagem começa com `[impacto] Falha:`. A transação é desfeita; nada foi escrito. | Avisar. |
| `2` | `DATABASE_URL` ausente ou API não compilada. | Parar e avisar. |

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

**A validação do relatório é a etapa 0 da sequência A1–A7** (`docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`).

O MOD-03b e o MOD-06b continuam bloqueados até três coisas acontecerem:
- o relatório ser validado;
- D4/D5 serem aprovadas formalmente;
- haver autorização explícita para aplicar.

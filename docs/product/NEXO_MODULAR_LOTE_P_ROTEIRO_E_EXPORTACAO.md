# Lote P — roteiro diário, exportação automatizada e O1 sem jq (10/12/2026)

Complementa `NEXO_MODULAR_LOTE_P_JANELA_I4.md`. **Nada aqui ativa a I-4:** o estágio continua `off`, e `LEGACY_FULL_ACCESS` e `NO_TRUST` seguem inalterados. A janela só começa com a autorização específica do `shadow` na homologação.

Aprovações do proprietário (10/12/2026):
- plano de tráfego;
- uso controlado de **dados fictícios** na organização existente da homologação, sem transações reais, comunicações externas ou consumo de APIs pagas.

## 1. Roteiro diário de navegação

### 1.1 Regras

- **Onde:** web da homologação, conta da organização PRO existente. Nunca em produção.
- **Quando:** uma sessão por dia, de D0 a D7 (pelo menos 6 sessões, para cumprir 5 dias com tráfego mesmo perdendo uma).
  - A sessão do **D7** começa **depois do horário do deploy do D0**. Exemplo: deploy do D0 às 14:00 UTC, sessão do D7 depois das 14:00 UTC. O último resumo sai até 1 h depois da última decisão, e a duração conta do início da instância até esse resumo.
- **Dados fictícios:** nomes com o prefixo `I4 Teste` (exemplo: `I4 Teste Cliente 03`).
  - Sem telefone, sem e-mail (ou com `@example.com`, domínio reservado que não entrega mensagens), sem CPF ou CNPJ reais.
  - Valores pequenos e redondos.
- **Proibido** (comunicação externa, transação real ou API paga):
  - enviar mensagem ou modelo de WhatsApp;
  - gerar ou enviar link de pagamento ou cobrança por provedor;
  - enviar orçamento ao cliente (link de aprovação, e-mail, WhatsApp);
  - emitir nota fiscal;
  - convidar pessoas por e-mail;
  - abrir `Assinatura`/`Billing` ou alterar plano;
  - conectar provedores;
  - mexer em `Configurações` de integração.
- **Financeiro só leitura:** nada de criar cobrança. Uma cobrança nova pode disparar lembretes automáticos que passam pelo WhatsApp.
- A guarda só conta requisições **com sessão de usuário**. Recarregar a página (F5) é permitido e conta, mas não substitui a navegação: cada tela abre várias chamadas de API diferentes.

### 1.2 Sequência (cerca de 15 a 20 minutos)

Telas por módulo segundo o catálogo (`includes`). As metas são de requisições bem-sucedidas da guarda por dia, conferidas no §2.3.

| # | Módulo (meta/dia) | Tela | Ações |
|---|---|---|---|
| 1 | Gestão de serviços (≥ 20) | `/service-orders` | Abrir a lista. Filtrar por status (2 filtros). Abrir 3 OS. Na OS `I4 Teste` do dia, avançar um status (ex.: aberta → em andamento) e registrar uma observação. |
| 2 | | `/appointments` e `/calendar` | Abrir a agenda. Trocar de semana 2 vezes. Abrir um agendamento. |
| 3 | | `/service-catalog` | Abrir a lista e um item. |
| 4 | | (a cada 2 dias) `/service-orders` → Nova OS | Criar `I4 Teste OS dd/mm` para um cliente `I4 Teste`, sem cobrança. |
| 5 | Financeiro (≥ 15) | `/finance` | Abrir o painel. Trocar o período 2 vezes. Abrir a lista de cobranças e um detalhe (sem ação). |
| 6 | | `/expenses`, `/invoices`, `/financial-ledger`, `/financial-health` | Abrir cada uma. Um filtro em `/expenses`. |
| 7 | Comercial/CRM (≥ 10) | `/quotes` | Abrir a lista. Abrir 2 orçamentos. A cada 2 dias, criar `I4 Teste Orçamento dd/mm` **sem enviar**. |
| 8 | | `/referrals` | Abrir. |
| 9 | Estoque e produtos (≥ 8) | `/inventory` | Abrir a lista. Buscar 2 termos. Abrir 2 produtos. |
| 10 | Outros (livre, ajuda em "≥ 4 módulos") | `/people`, `/purchases`, `/sales-orders` | Abrir a lista (sem convidar e sem lançar). |
| 11 | Fim | `/dashboard` | Sair da conta (logout). |

### 1.3 Calibração no D1

No D1, depois da exportação do D0 (§2), confira `successByArea` (§2.3).
- Se algum módulo obrigatório ficar abaixo da meta, **repita a tela daquele módulo** (passos 1 a 3, 5 e 6, ou 7 e 8) até a meta, nos dias seguintes.
- Se um módulo aparecer com requisições bem-sucedidas mas sem decisões da guarda no resumo da sombra, avise: é falha de cobertura, não de tráfego.

## 2. Exportação diária automatizada

`scripts/commercial/i4-daily-export.mjs` roda na sua máquina e usa só o que já existe:
- a CLI da Railway autenticada, somente leitura (`railway deployment list` e `railway logs`), em versão atual (`railway upgrade`), que tenha `deployment list --json`;
- a exportação segura do Lote O.

Como a exportação fica completa (achados do Codex na #1350, conferidos no código da CLI e na API da homologação em 10/12):
- **Todos os deploys do dia.** Sem o id, `railway logs` lê só o deploy bem-sucedido mais recente; um redeploy no meio do dia perderia a parte anterior. O script lista os deploys e exporta cada um que pode ter atendido no dia, inclusive os já substituídos (`REMOVED`, cujos logs seguem na retenção).
- **Sem corte de linhas.** A CLI faz uma só consulta, com 500 linhas por padrão, e fica com as últimas da janela (na homologação, 501 de 2.538 linhas de um deploy). O script pede 5.000 por consulta (o máximo aceito) e, se a resposta chega ao limite, divide a janela ao meio até caber, sem repetir linhas. Se nem 1 minuto couber, não grava nada (código 7).

Não cria serviço, drain nem credencial, e nada vai para a Railway ou o GitHub. O texto bruto fica só na memória.

Testado em `apps/api/test/integration/commercial-i4-lote-p-scripts.integration.spec.ts`, com uma CLI falsa.

### 2.1 Preparação (uma vez)

```bash
cd ~/NexoGestao && git pull && pnpm install && pnpm --filter ./apps/api build
umask 077 && head -c 24 /dev/urandom | base64 > ~/.nexo-i4-salt
mkdir -p ~/nexo-i4
railway whoami
```

PowerShell (sal e pasta de saída):

```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Out-File -Encoding ascii -NoNewline "$env:USERPROFILE\.nexo-i4-salt"
New-Item -ItemType Directory -Force "$env:USERPROFILE\nexo-i4" | Out-Null
```

A pasta de saída precisa existir **antes** do agendamento: o redirecionamento `>> .../cron.log` é aberto pelo shell antes do Node rodar.

### 2.2 Agendamento (todo dia às 01:30 UTC; exporta o dia UTC anterior)

**WSL, Linux ou macOS (cron)**: `crontab -e` e acrescente (troque `<D0>` pela data do D0):

```cron
30 1 * * * mkdir -p $HOME/nexo-i4 && cd $HOME/NexoGestao && /usr/bin/env node scripts/commercial/i4-daily-export.mjs --from <D0> >> $HOME/nexo-i4/cron.log 2>&1
```

O cron do WSL só roda com o WSL aberto. Para não depender disso, use o Agendador do Windows chamando o WSL:

```powershell
schtasks /Create /TN "Nexo I4 export" /SC DAILY /ST 22:30 /TR "wsl.exe -e bash -lc 'mkdir -p ~/nexo-i4 && cd ~/NexoGestao && node scripts/commercial/i4-daily-export.mjs --from <D0> >> ~/nexo-i4/cron.log 2>&1'"
```

**Windows sem WSL** (Node e CLI da Railway no Windows):

```powershell
schtasks /Create /TN "Nexo I4 export" /SC DAILY /ST 22:30 /TR "cmd /c (if not exist %USERPROFILE%\nexo-i4 mkdir %USERPROFILE%\nexo-i4) && cd /d %USERPROFILE%\NexoGestao && node scripts\commercial\i4-daily-export.mjs --from <D0> --salt-file %USERPROFILE%\.nexo-i4-salt --out-dir %USERPROFILE%\nexo-i4 >> %USERPROFILE%\nexo-i4\cron.log 2>&1"
```

22:30 em Brasília (UTC−3) = 01:30 UTC. O Agendador usa a hora local; o script sempre exporta o **dia UTC anterior**.

Manual, para um dia específico ou para repetir: `node scripts/commercial/i4-daily-export.mjs --date 2026-12-11`.

**D8 (parcial):** depois de 7 × 24 h do deploy do D0 **e** pelo menos 1 h depois do fim da sessão do D7, rode `node scripts/commercial/i4-daily-export.mjs --date <D8> --until-now` (grava `i4-<D8>-parcial.jsonl`).

### 2.3 Conferência diária (2 minutos)

```bash
tail -3 ~/nexo-i4/i4-export.log
node scripts/commercial/traffic-baseline.mjs ~/nexo-i4/i4-<dia>.jsonl
```

O que conferir:
- No `i4-export.log`, `lidas` > 0 e `mantidas` > 0.
- Na saída do `traffic-baseline`, `successByArea` com as metas do §1.2 e `publicByArea` só informativo.

| Código | Significado | O que fazer |
|---|---|---|
| 0 | ok | — |
| 4 | a CLI não trouxe logs ou falhou (login expirado: `railway login`; CLI antiga sem `deployment list --json`: `railway upgrade`) | Repita no mesmo dia |
| 5 | formato da CLI mudou | Envie ao Claude só as chaves de uma linha bruta, nunca a linha |
| 6 | exportação ok, mas há dias faltantes desde `--from` | Exporte-os com `--date` enquanto estiverem nos 7 dias de retenção |
| 7 | exportação incompleta, nada gravado (mais de 5.000 linhas em 1 minuto, ou mais de 100 deploys desde o dia) | Avise o Claude; não é falha de tráfego |

Um arquivo do mesmo dia com mais linhas nunca é sobrescrito: um dia que já saiu da retenção não apaga o que foi salvo.

Os arquivos `~/nexo-i4/i4-*.jsonl` não têm identificadores e podem ser enviados ao Claude.

## 3. O1 agregado sem jq (no seu computador)

**Antes:** confira a identidade do servidor SSH (§12.3 do runbook `homologacao-impacto-o1-railway-ssh.md`). A coincidência do commit **não** autentica o servidor.

1. **Pré-verificação.** Esperado: `commit=` igual ao da `main` em vigor, `estagio='off';` e os quatro `ok`:

   ```bash
   railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- 'echo ambiente=$RAILWAY_ENVIRONMENT_NAME servico=$RAILWAY_SERVICE_NAME commit=$RAILWAY_GIT_COMMIT_SHA; cd /app && printf estagio= && sed -n s/^exports.COMMERCIAL_ENFORCEMENT_STAGE_CODE.=.//p apps/api/dist/common/commercial/commercial-entitlements.js; test ${#DATABASE_URL} -gt 0 && echo database-url-presente; test -f scripts/commercial/entitlements-impact.mjs && echo script-ok; test -f apps/api/dist/demo/demo-inventory.js && echo demo-ok; grep -q aggregatesOnly scripts/commercial/entitlements-impact.mjs && echo agregados-ok || echo agregados-ausente'
   ```

2. **Execução** (uma vez; o relatório sai só com agregados):

   ```bash
   railway ssh -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api -i ~/.ssh/railway_nexo_homolog -- 'cd /app && node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate --aggregates' > o1-homologacao-agregados.json
   ```

   No PowerShell: `-i "$env:USERPROFILE\.ssh\railway_nexo_homolog"` e `| Out-File -Encoding utf8 o1-homologacao-agregados.json` no lugar do `>`.

3. **Conferência com Node.js** (no repositório local, sem `jq` e sem `apps/api/dist`):

   ```bash
   node scripts/commercial/o1-conferencia.mjs o1-homologacao-agregados.json
   ```

   - **Código 0:** envie a saída ao Claude. Ela só tem campos agregados, e o script nunca imprime valores com aparência de id.
   - **Código 3:** a conferência reprovou. Veja `conferencia.problems`, por exemplo um build anterior ao Lote O ou um arquivo sem `--aggregates`. **Não envie o arquivo**; envie só a saída.

   O que o script exige:
   - `readOnly: true`, `commercialStage: "off"`, `enforcementActive: false`, `aggregatesOnly: true`;
   - `validation.valid: true`;
   - `governanca_avancada` em `usage.partiallyMeasured`;
   - `usage.lossesUnmeasuredByModule` presente.

**Correção:** o filtro `jq` passado no relatório de 10/12 lia `.totals`, que não existe no relatório do O1. Os totais de uso ficam em `usage`, e os demais no topo. O script acima usa os campos reais.

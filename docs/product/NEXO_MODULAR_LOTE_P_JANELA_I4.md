# Lote P — janela de observação da I-4 (proposta, 10/12/2026)

**Situação:** proposta para aprovação. Nada aqui está ativo. O estágio continua `off` em todos os ambientes. `LEGACY_FULL_ACCESS` e `NO_TRUST` seguem inalterados. Nenhuma organização, serviço da Railway, catálogo ou preço é criado ou alterado. Cada passo marcado **[autorização]** só acontece com o "pode seguir" explícito do proprietário.

## 1. Objetivo

Observar a guarda comercial em `shadow` na homologação por 7 dias e decidir a I-4 por critérios objetivos (`I4_ACCEPTANCE`, em `apps/api/src/common/commercial/commercial-i4-readiness.ts`). No estágio `shadow` a guarda só registra as decisões, sem recusar nada. Se os critérios não forem cumpridos, a janela se repete. Nenhum resultado da janela ativa recusa real.

## 2. Pré-condições (todas verificáveis antes do D0)

| # | Pré-condição | Situação em 10/12 |
|---|---|---|
| 1 | `main` com o Lote O e a correção do Codex (#1347, #1348) | `dfbfc30` |
| 2 | Homologação em `SUCCESS` no commit da `main`, health, readiness e liveness 200 e boot com `commercial.stage` `requested:"off"`, `effective:"off"` | Plano Mestre, linha "Validações pós-merge do Lote O" |
| 3 | O1 agregado com o build do Lote O: `valid: true`, `governanca_avancada` como medida parcial | **Aguarda o proprietário** (§11 do runbook) |
| 4 | Linha de base registrada | `docs/operations/evidencias/i4-linha-de-base-homologacao-2026-12-10.json` (323 requisições da guarda; p95 58 ms; p99 87 ms) |
| 5 | Sal local de exportação criado na máquina do proprietário | §4.1 |
| 6 | `apps/api` compilado na máquina do proprietário (os scripts de exportação usam o `dist`) | `pnpm install && pnpm --filter ./apps/api build` |
| 7 | Plano de tráfego aprovado (§3) | **[autorização]** |
| 8 | Autorização específica para `shadow` na homologação | **[autorização]** |
| 9 | **Resumo periódico por tempo no registrador da sombra** (§3.3), integrado e homologado em `off` antes do D0 | **Implementado** em PR própria (resumo `hourly`, `SHADOW_SUMMARY_INTERVAL_MS`); merge pendente de autorização |

## 3. Plano de tráfego

### 3.1 Por que é necessário

Desde 07/12 a homologação recebe de 6 a 10 requisições por dia. A I-4 exige, em 7 dias:
- pelo menos 300 decisões protegidas;
- pelo menos 20 decisões em cada módulo obrigatório (Gestão de serviços, Financeiro, Comercial/CRM);
- pelo menos 4 módulos com decisões;
- pelo menos 5 dias com tráfego;
- pelo menos 200 amostras de latência.

Sem uso planejado, a janela reprova por falta de tráfego, e não por defeito da guarda.

### 3.2 Como (sem criar organizações nem serviços)

- **Quem:** o proprietário, ou alguém autorizado por ele, no web da homologação, com a organização PRO que já existe. A guarda só decide sobre requisições com sessão de usuário. Webhooks e rotas públicas não contam (`publicByArea`).
- **Sem gerador automático:** nenhum script de carga é criado. Um gerador mediria a própria ferramenta, e não o uso real, além de mudar a latência.
- **Ritmo:** uma sessão diária de 15 a 20 minutos em pelo menos 6 dos 7 dias, para que um dia perdido ainda deixe 5 com tráfego.
- **Roteiro diário** (cada abertura de tela gera várias requisições à API; alvo de pelo menos 60 requisições da guarda por dia):

| Módulo | Telas e ações | Alvo por dia |
|---|---|---|
| Gestão de serviços (obrigatório) | Lista de OS, abrir 3 a 5 OS, agenda, atribuídas, um avanço de status numa OS de teste | ≥ 20 |
| Financeiro (obrigatório) | Cobranças (lista, filtros, uma cobrança), indicadores e receita por mês | ≥ 15 |
| Comercial/CRM (obrigatório) | Orçamentos (lista e dois detalhes) e clientes vinculados | ≥ 10 |
| Estoque e produtos | Produtos (lista, busca, um detalhe) | ≥ 8 |
| Outros (quando houver tela) | Compras, PDV, equipe | livre |

- **Escrita de dados:** a observação funciona só com leitura. Avanços de status e cobranças **de teste** em OS **de teste** já existentes são opcionais e dependem de autorização (alteram dados da homologação, nunca de produção).
- **Acompanhamento:** no fim de cada dia, a contagem do `perDay` e do `byArea` da exportação mostra se o ritmo cumpre a meta (§4.3).

### 3.3 Lacuna encontrada na revisão (Codex, PR #1349): resumos com pouco tráfego

O `CommercialShadowRecorder` hoje só emite `commercial.shadow.summary` em três casos:
- a cada 500 decisões (`SHADOW_SUMMARY_EVERY`);
- numa falha crítica;
- no encerramento do Nest. O `main.ts` não chama `enableShutdownHooks`, então na prática esse resumo não sai num redeploy.

Com o tráfego planejado (cerca de 60 a 70 decisões por dia, uns 400 na janela), pode não sair **nenhum** resumo: o relatório reprova em `sem_resumos`. Se sair um só antes do 7º dia, `duracao` reprova, e nenhuma exportação posterior cria outro. Esperar mais ou exportar de novo não resolve.

**Correção proposta (pré-condição 9):**
1. Emitir também um resumo periódico **por tempo**: a cada hora, se houve decisão desde o último resumo, com o mesmo formato e `reason: 'periodic'`.
2. Opcionalmente, um resumo diário mesmo sem decisões, para marcar a passagem do tempo.

Com isso, há resumos ao longo de toda a janela, e o último fica a menos de 1 h do relatório. Testes de unidade com relógio falso e uma regressão do caso "menos de 500 decisões em 7 dias produz resumos e passa em `duracao`". Integração em `off` (sem efeito: o registrador só roda em `shadow`). Gerar tráfego extra só para cruzar 500 decisões **não** é a solução: mediria a ferramenta, e não o uso, e o último resumo continuaria sem data garantida.

**Roteiro detalhado, exportação automatizada e O1 sem jq:** `NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md`.

## 4. Exportação diária dos logs

A retenção da Railway na homologação é de **7 dias**, igual à janela. Por isso a exportação é diária, na máquina do proprietário, só com leitura pela CLI já autenticada. Nenhum log drain ou serviço novo é criado. O arquivo bruto nunca vai para o disco: passa direto pela limpeza (`commercial-log-export.ts`), que troca a organização por pseudônimo e descarta usuário, IP, agente e ids de requisição.

### 4.1 Uma vez

```bash
umask 077 && head -c 24 /dev/urandom | base64 > ~/.nexo-i4-salt
```

```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Out-File -Encoding ascii -NoNewline "$env:USERPROFILE\.nexo-i4-salt"
```

O sal fica só no computador do proprietário, é o mesmo em toda a janela e nunca é enviado.

### 4.2 Todo dia (exporta o dia UTC anterior; exemplo para 11/12)

> **Substituído pelo Lote P (achados do Codex na #1350).** Este comando manual lê só o deploy mais recente e no máximo 500 linhas, as últimas da janela: um redeploy no dia ou um dia com mais de 500 linhas ficaria incompleto. Na janela da I-4, use `node scripts/commercial/i4-daily-export.mjs` (§2 de `NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md`), que exporta todos os deploys do dia e divide a janela até caber.

```bash
D=2026-12-11; N=2026-12-12
railway logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since ${D}T00:00:00Z --until ${N}T00:00:00Z --json | node scripts/commercial/export-logs-sanitize.mjs - --salt-file ~/.nexo-i4-salt > i4-$D.jsonl
```

```powershell
$D='2026-12-11'; $N='2026-12-12'
railway logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since "${D}T00:00:00Z" --until "${N}T00:00:00Z" --json | node scripts/commercial/export-logs-sanitize.mjs - --salt-file "$env:USERPROFILE\.nexo-i4-salt" | Out-File -Encoding utf8 "i4-$D.jsonl"
```

### 4.3 Conferência do dia (sem expor dados)

```bash
node scripts/commercial/traffic-baseline.mjs i4-$D.jsonl | jq -c '{requests, guarded: .guarded.count, successByArea, publicByArea, status}'
grep -c '"event":"commercial.shadow' i4-$D.jsonl
```

- `linhas lidas` 0 no stderr: a CLI não trouxe logs. Repita no mesmo dia.
- `mantidas` 0 com `lidas` > 0: o formato da CLI mudou. Envie ao Claude **só** `head -1 | jq -c keys` da saída bruta, nunca a linha.
- O arquivo `i4-AAAA-MM-DD.jsonl` não tem identificadores e pode ser enviado ao Claude.
- **Lacuna:** se um dia faltar e ainda estiver dentro dos 7 dias de retenção, exporte-o de novo. Se saiu da retenção, o dia conta como sem dados, e a janela se estende.

## 5. Critérios de aceite da I-4 (fixos no código, `I4_ACCEPTANCE`)

| Critério | Limite |
|---|---|
| Etapa 1 (sem recusa projetada nem falha de resolução) | 0 |
| Estágio dos resumos | `shadow`, mesmo build |
| Duração | ≥ 7 dias |
| Dias com tráfego | ≥ 5 |
| Decisões protegidas | ≥ 300 |
| Resumos com `byModule` | todos |
| Por módulo obrigatório (`gestao_servicos`, `financeiro`, `comercial_crm`) | ≥ 20 cada |
| Módulos cobertos | ≥ 4 |
| Cobertura do tráfego (módulo com ≥ 10 requisições autenticadas e bem-sucedidas precisa ter decisões) | todos |
| Alcance da guarda (decisões ÷ requisições autenticadas e bem-sucedidas de módulo) | ≥ 0,8 |
| Amostras de latência (linha de base e janela) | ≥ 200 cada |
| p95 da guarda | aumento ≤ max(25 ms, 20%) sobre 58 ms |
| p99 da guarda | aumento ≤ max(50 ms, 30%) sobre 87 ms |
| Taxa de 5xx | aumento ≤ 0,5 ponto percentual |

### 5.1 Exportação final e relatório (D8)

A duração é medida do `startedAt` da instância (deploy do D0) até o último resumo exportado. Com o resumo por hora (pré-condição 9), o último resumo sai até 1 h depois da última decisão. Por isso a sessão de tráfego do **D7 começa depois do horário do deploy do D0**, e a exportação parcial do D8 roda pelo menos 1 h depois do fim dessa sessão. Como cada exportação diária cobre o dia UTC anterior, a do D8 traz o D7. Ainda falta o trecho do D8 até as 7 × 24 h desde o deploy do D0. Por isso, no D8, **depois** de passadas 7 × 24 h desde o deploy do D0, exporte também o trecho do D8 até agora:

> **Substituído pelo Lote P (achados do Codex na #1350).** O comando manual abaixo lê só o deploy mais recente e no máximo 500 linhas, as últimas da janela: um redeploy no dia ou um dia com mais de 500 linhas ficaria incompleto. Na janela da I-4, use `node scripts/commercial/i4-daily-export.mjs` (§2 de `NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md`), que exporta todos os deploys do dia e divide a janela até caber.

Com o script: `node scripts/commercial/i4-daily-export.mjs --date <D8> --until-now`.

```bash
D8=2026-12-19   # exemplo
railway logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since ${D8}T00:00:00Z --until $(date -u +%Y-%m-%dT%H:%M:%SZ) --json | node scripts/commercial/export-logs-sanitize.mjs - --salt-file ~/.nexo-i4-salt > i4-$D8-parcial.jsonl
```

```powershell
$D8='2026-12-19'; $Agora=(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
railway logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since "${D8}T00:00:00Z" --until $Agora --json | node scripts/commercial/export-logs-sanitize.mjs - --salt-file "$env:USERPROFILE\.nexo-i4-salt" | Out-File -Encoding utf8 "i4-$D8-parcial.jsonl"
```

Só então gere o relatório. Se `duracao` reprovar por poucas horas, repita a exportação parcial mais tarde e gere o relatório de novo; não é preciso repetir a janela.


```bash
cat i4-2026-12-*.jsonl > janela.jsonl
node scripts/commercial/shadow-acceptance-report.mjs janela.jsonl --criteria i4 --baseline docs/operations/evidencias/i4-linha-de-base-homologacao-2026-12-10.json --build <7 caracteres do commit da I-4>
```

Códigos de saída: 0 aceita, 3 reprova (`i4.failures` lista os critérios), 2 sem linha de base ou argumento.

**Amostras de latência da linha de base:** a linha de base tem 323 amostras da guarda. A janela precisa de pelo menos 200 com sessão de usuário, o que o roteiro (≥ 60 por dia) cobre.

## 6. Calendário proposto

| Dia | Ação | Quem |
|---|---|---|
| D-1 | O1 agregado (pré-condição 3), aprovação do plano de tráfego e da escrita de dados de teste | proprietário **[autorização]** |
| D-1 | PR do resumo periódico por tempo (pré-condição 9), CI, Codex, merge **[autorização]** e homologação em `off` | Claude prepara; merge pelo proprietário |
| D0 | PR da I-4: `COMMERCIAL_ENFORCEMENT_STAGE_CODE` de `'off'` para `'shadow'`, com prova de que fora da homologação o efetivo fica `off`. CI, Codex, merge **[autorização]**. Conferência do boot: `requested:"shadow"`, `effective:"shadow"` na homologação; produção sem deploy | Claude prepara; merge pelo proprietário |
| D1–D7 | Roteiro diário (§3) | proprietário |
| D1–D8 | Exportação do dia UTC anterior (§4.2): em D1 sai o D0, em D8 sai o D7 | proprietário |
| D1–D7 | Leitura diária da exportação; alerta se o ritmo não cumprir a meta | Claude |
| D8 | **Exportação final antes do relatório** (§5.1): do início do D8 até o momento do relatório, para que os resumos cubram pelo menos 7 dias desde o `startedAt` do deploy do D0. Depois, relatório `--criteria i4` e registro no Plano Mestre | proprietário e Claude |
| D8 | Decisão: seguir para a I-5 (piloto) ou repetir a janela. Em qualquer caso, voltar a `off` é um reverter de uma linha | proprietário **[autorização]** |

## 7. Riscos

| Risco | Mitigação |
|---|---|
| Dia perdido por retenção | Exportação diária, conferência de `lidas` e `mantidas`, re-exportação dentro dos 7 dias |
| Tráfego insuficiente | Roteiro com alvos por módulo; ≥ 6 dias planejados para cumprir ≥ 5 |
| Formato da CLI (`railway logs --json`) não documentado | Leitor aceita três formatos; diagnóstico só pelas chaves |
| `shadow` em produção por engano | Estágio filtrado por nome **e** id do ambiente; provado sobre o `dist` compilado; boot registra `blocked` |
| Latência da guarda medida com poucas amostras | Piso absoluto de 25 ms (p95) e 50 ms (p99) |
| Nenhum resumo com tráfego baixo (< 500 decisões) | Resumo periódico por tempo antes do D0 (§3.3); sem ele, a janela não começa |
| Homologação com uma só organização (PRO) | A I-4 valida a guarda, não o impacto comercial. O impacto por plano segue no O1 e na I-5 |

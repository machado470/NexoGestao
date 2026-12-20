---
status: current
owner: nexogestao
last_reviewed: 2026-12-02
source_of_truth: true
supersedes: docs/audits/2026/SaaS_PRODUCTION_CHECKLIST.md
---

# Prontidão para lançamento e checklist do primeiro cliente pagante (§38)

Esta revisão parte do Plano Mestre completo:
- §5, portões G1–G6 e checklist obrigatório;
- §10, ECOM-01–22;
- §11, AUD-01–50 e EXP-01–10;
- ADRs 0005–0007, a matriz de acesso P1–P6 e as seções 1–15 do checklist de homologação.

Ela substitui o `SaaS_PRODUCTION_CHECKLIST.md`, que está desatualizado (ainda lista os papéis OPERADOR e FINANCEIRO, removidos na §34).

Cada pendência está em **uma** classe, a que impede o avanço hoje. A classificação é técnica: o proprietário pode
reclassificar qualquer item.

## 1. Classificação das pendências

### 1.1 Implementadas e testadas (código, testes e evidência no repositório)

| Item | Evidência |
|---|---|
| Isolamento multi-tenant, papéis canônicos e inventário de 402 rotas | §34–§38; `permissions-inventory.spec.ts` com fotografia; testes em PostgreSQL por papel e por empresa |
| Valores financeiros só para ADMIN/MANAGER (AUD-36/38, G6/G7) | §34, §36, §37; workspace, resumo, risco, O.S., linha do tempo, painel e BFF |
| Razão único de recebimentos, conciliação e liquidação (AUD-20, ECOM-13) | §28–§31; fotografias sem diferenças em cada lote |
| Taxas no resultado mensal (AUD-22, ADR 0006 B) | §34 |
| Relatórios e alertas financeiros agendados (AUD-24), diagnósticos (AUD-33) | §32, §36 |
| Contestações registradas sem efeito contábil (G1); relatório de lançamentos retroativos (G2) | §36 |
| Sentry minimizado (AUD-35); contrato BFF × API (AUD-39) | §37 |
| PDV, pedidos, estoque, compras, devoluções, curva ABC, monitor, reposição (ECOM-01–07, 11, 12, 14–16, 18–21, partes locais) | §4–§27 da matriz de execução |
| **§38**: `POST /exceptions` só ADMIN; trava da demonstração (AUD-02, parcial); e-mail fora do log (AUD-05/13) | Seção 3 abaixo |

### 1.2 Dependentes de aprovação do proprietário

| Item | Onde está a proposta |
|---|---|
| ADR 0007, decisões 1, 1b, 1c, 2, 2b, 3, 4 e 5 | ADR 0007, seção "§38 — proposta definitiva" |
| Permissões P1–P6 | [Matriz de acesso por papel](2026-12-02-matriz-acesso-por-papel.md) |
| Preços dos planos (hoje R$ 0/99/199/399; propostos R$ 129,90/249,90/449,90) e período de teste (AUD-15) | Plano §Fase 05; matriz E0 |
| Demonstração na empresa real (AUD-02, restante) e envio de WhatsApp da demonstração | Seção 4, decisão D3 |
| Automações genéricas (AUD-01), executor de ações (AUD-10), indicação (AUD-42), onboarding de comércio (AUD-41) | Plano §11.2 |
| Multiempresa (AUD-45), contratos (AUD-19), marketplace piloto (ECOM-08/09/17), EXP-01–10 | Plano §10.3 e §11.3 |

### 1.3 Dependentes de homologação (código pronto, falta o ambiente controlado)

| Item | Passo |
|---|---|
| Seções 13–16 do [checklist de homologação](2026-12-02-checklist-homologacao-producao-financeiro.md) | Executar com cópia anonimizada, após aprovação |
| Autenticação interna BFF → API (AUD-12): hoje só observa | Distribuir o segredo HMAC e trocar para "exigir" em homologação |
| Backup externo automático e restauração comprovada (AUD-34) | Rodar `infra/backup` e `scripts/restore-db.sh` no ambiente real; registrar tempo de restauração |
| Chave e segredo dos webhooks (AUD-46), sanitização dos payloads (AUD-47) | Rotação e escopo no ambiente |
| Sentry com DSN de homologação (checklist 15.8) | Verificar que o evento chega minimizado |
| Assinatura dos eventos `charge.dispute.*` no Stripe em modo teste | Checklist 14.4 |
| Procedimentos de privacidade (AUD-13): exportação, retenção e acesso | Revisão com o responsável legal |
| Aprovação visual das telas essenciais (desktop e celular) | Portão G3 |

### 1.4 Dependentes de integração externa

| Item | Dependência |
|---|---|
| **E-mail transacional: convite, verificação e recuperação de senha (AUD-43)** | Provedor (Resend) com domínio verificado; hoje o serviço fica em modo degradado sem a chave |
| Cobrança real da assinatura (portão G5) | Stripe em produção, com preços aprovados |
| WhatsApp: recepção Z-API (AUD-27), identidade administrativa (AUD-25), concorrência (AUD-28), reagendamento (AUD-29), áudio (AUD-26) | Provedor homologado e orçamento |
| Emissão fiscal (AUD-48, ECOM-10), logística automática (AUD-49, ECOM-11), marketplaces e publicidade (AUD-50, ECOM-08/09/17) | Contador, provedor homologado, APIs de canal |
| Conciliação automática com adquirentes e extratos; repasses (AUD-18, ECOM-13) | Adquirente/banco |
| IA (AUD-30/31/32) | Provedor, orçamento e aprovação |

### 1.5 Bloqueadoras do lançamento (primeiro cliente pagante)

São os itens do checklist do Plano §5 que ainda não têm evidência. Sem eles, o lançamento não é seguro:

| # | Bloqueador | Classe de origem | O que fecha o bloqueio |
|---|---|---|---|
| B1 | Recuperação de acesso, convite e verificação de e-mail | Integração externa (AUD-43) | Provedor de e-mail ativo em homologação; fluxo completo testado com conta fictícia |
| B2 | Backup/restauração, deploy/rollback e monitoramento comprovados | Homologação (AUD-34, Sentry) | Restauração cronometrada; rollback ensaiado; alerta chegando |
| B3 | Demonstração grava receita fictícia na empresa real e envia WhatsApp a número de formato real | Aprovação (D3) | Decidir: demo em empresa separada (recomendado) ou demo sem recebimento e sem envio externo. Até lá, a trava da §38 impede a demo em empresa com movimento |
| B4 | Preços, trial, contrato, política de privacidade e faturamento próprio | Aprovação + jurídico | Tabela aprovada; termos publicados |
| B5 | Cobrança real autorizada (G5) | Aprovação + integração | Autorização explícita; Stripe em produção |
| B6 | Homologação financeira (seções 13–16) e piloto aprovado (G4) | Homologação | Critérios bloqueantes F1/F2/F6, H1–H3 e S1–S3 aprovados |
| B7 | P4 (risco de pessoas visível a CONTRACTOR), **se** o primeiro cliente usar CONTRACTOR | Aprovação | Aprovar P4 ou não criar usuários CONTRACTOR no piloto |
| B8 | ADR 0007, decisão 1 (chargeback), **se** a oferta inicial incluir cobrança por cartão para os clientes do cliente | Aprovação | Aprovar 1/1b/1c ou ofertar só Pix/boleto/manual no piloto |

### 1.6 Melhorias posteriores ao lançamento

ECOM com estado "Parcial", nas partes que não fazem parte da oferta inicial:
- ECOM-01/02: lotes de conteúdo;
- ECOM-03: kits avançados;
- ECOM-04: depósitos;
- ECOM-05: aprovações e contas a pagar;
- ECOM-06: promoções;
- ECOM-07: canais externos;
- ECOM-12: trocas;
- ECOM-14: metas e modo TV;
- ECOM-15/16/18: ajustes;
- ECOM-19: lotes, validade e FEFO;
- ECOM-21: reprocessamento manual.

Achados AUD posteriores ao lançamento: AUD-03, 04, 06, 07, 08, 09, 11, 14, 16, 17, 21, 23, 37, 40, 44.

Também ficam para depois:
- soft-delete ampliado;
- testes de estresse da interface;
- score financeiro-operacional composto;
- EXP-01–10.

Nenhum desses itens é bloqueador automático (Plano §5: "e-commerce, aplicativo nativo, automações genéricas avançadas,
IA, offline completo, expansão multiunidades, conciliação avançada, emissão fiscal para clientes ou WhatsApp pago quando
não fizerem parte da oferta inicial").

## 2. O que é realmente necessário para o primeiro cliente pagante

Escopo mínimo seguro para um cliente de **serviços** (jornada cliente → orçamento → O.S. → cobrança → recebimento),
sem e-commerce, fiscal, marketplaces, IA ou WhatsApp pago:

1. B1: e-mail transacional funcionando (convite e recuperação de senha).
2. B2: backup com restauração comprovada, rollback ensaiado e monitoramento ativo.
3. B3: decisão sobre a demonstração (ou o botão oculto em produção).
4. B4 e B5: preços, contrato, privacidade e autorização da cobrança real.
5. B6: homologação financeira e piloto aprovados.
6. B7 e B8 conforme a oferta (CONTRACTOR, cartão).

O código da jornada essencial, do isolamento, das permissões financeiras e da integridade do resultado está implementado
e testado. Os bloqueadores restantes são de decisão, ambiente e fornecedor.

## 3. Correções desbloqueadas aplicadas na §38 (com evidência)

| Correção | Evidência que a sustentou | Teste |
|---|---|---|
| `POST /exceptions` exige ADMIN | Qualquer papel (VIEWER, CONTRACTOR) criava férias/pausa que **pausa a governança**; a rota canônica é só ADMIN; VIEWER é somente leitura (08/11/2026) | `access-matrix-proposals.spec.ts` (RolesGuard real + inventário) |
| Demonstração só em empresa sem movimento financeiro, uma vez por empresa | A demo grava uma cobrança **paga** (recebimento no razão e no resultado do mês): numa empresa com histórico alteraria resultados (regra obrigatória: preservar resultados históricos). Cliques simultâneos criavam demonstrações repetidas | `demo.service.postgres.spec.ts`: recusa com movimento; 3 cliques simultâneos geram 1 demo; falha antes de gravar libera nova tentativa; falha parcial fica bloqueada; isolamento |
| Aviso de e-mail não enviado sem o endereço no log | O próprio módulo proíbe registrar destinatários; o endereço é dado pessoal (AUD-05/13) | `auth-email-log-privacy.spec.ts` |
| Contrato de fechamento B (ADR 0007) sem ajustes falsos em fechamentos sucessivos | O contrato da §37 relatava de novo mudanças já absorvidas | `adr0007-proposals.spec.ts` (teste de mutação: a versão anterior falha), `adr0007-proposals.postgres.spec.ts` |

## 4. Decisões para encerrar esta fase e iniciar a homologação controlada

| # | Decisão | Recomendação |
|---|---|---|
| D1 | ADR 0007, decisões 1–5 (com 1b, 1c e 2b) | Aprovar as recomendações da seção "§38 — proposta definitiva" |
| D2 | Permissões P1–P6 | Aprovar as recomendações da matriz de acesso (P1, P3, P4, P5 e P6 sem impacto relevante na interface; P2 afeta só VIEWER) |
| D3 | Demonstração | Empresa de demonstração separada, criada no onboarding, sem envio externo; até lá, ocultar o botão em produção |
| D4 | Preços, trial e termos | Aprovar a tabela e publicar contrato e política de privacidade |
| D5 | Ambiente de homologação | Autorizar cópia anonimizada, provedor de e-mail, Stripe em modo teste e Sentry de homologação |
| D6 | Oferta do piloto | Definir se inclui cartão (puxa B8) e usuários CONTRACTOR (puxa B7) |

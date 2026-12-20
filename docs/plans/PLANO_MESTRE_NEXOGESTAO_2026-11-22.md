# Nexo Gestão — acompanhamento das 18 ações de prontidão

Revisão de 20/12/2026 sobre [`0847f61`](https://github.com/machado470/NexoGestao/commit/0847f61c9b90546a587709061a5771ba12c5b10d), após a integração da [#1288](https://github.com/machado470/NexoGestao/pull/1288).

O [Plano Mestre vigente](../product/PLANO_MESTRE_NEXO.md) orienta a execução. Este registro acompanha a [auditoria de 22/11](https://github.com/machado470/NexoGestao/blob/9bec6ce46f19704c10f5db2b2dc62eba0bf72f3d/docs/plans/PLANO_MESTRE_NEXOGESTAO_2026-11-22.md). Os identificadores, prioridades de avaliação e critérios de aceite originais foram preservados. As referências a seções numeradas na tabela remetem ao Plano Mestre.

## 1. Resumo executivo

**Produção continua sem aprovação nesta revisão.** Das cinco avaliações P0, a correção de confirmação de O.S. está documentada na §11.10. As outras quatro exigem evidências adicionais para a versão candidata. A ausência de evidência representa uma pendência de validação.

A próxima rodada deve acompanhar uma operação fictícia do cadastro ao recebimento, comparar duas organizações e verificar revogação e falhas de rede. Em paralelo, o responsável pela continuidade deve registrar política de backup, restauração e metas de perda de dados e tempo de recuperação. Manter credenciais, bancos e ambientes compartilhados intactos.

**Escopo da revisão.** Na revisão de `ebdbf4d` após a #1292, passaram 86 testes web em 12 suítes e 36 da API em quatro suítes. O conjunto cobre O.S., pagamentos, navegação financeira, fluxo de caixa, fotos, consentimento, sessão, Stripe desabilitado e despacho de WhatsApp. Os testes locais não incluíram provedores externos, aparelho físico ou recuperação de produção. A §11.11 já incorpora os registros históricos de recuperação do B2. Os [ensaios da Luma da #1428](https://github.com/machado470/NexoGestao/pull/1428) permanecem em revisão separada.

## 2. Legenda de status e prioridades

- **Confirmado por inspeção:** comportamento verificável no código, mas não necessariamente reproduzido por teste nesta rodada.
- **Evidência histórica:** teste ou correção registrada anteriormente, não reexecutada no HEAD atual.
- **Pendente de validação:** ainda não foi comprovado em ambiente/versão representativos.
- **Decisão de negócio:** precisa de responsável/escopo antes de implementação.
- **P0:** pode afetar segurança, integridade financeira/dados, recuperação ou induzir operação duplicada. É prioridade de avaliação, não incidente confirmado.
- **P1:** funcionalidade essencial, experiência comercial ou escala importante.
- **P2:** melhoria de usabilidade, desempenho ou expansão após controles essenciais.

## 3. Registro de ações em 20/12/2026

| ID | Prioridade | Tema | Estado e evidência | Próxima ação | Aceite objetivo |
|---|---|---|---|---|---|
| NEXO-001 | P0 | Pós-confirmação de O.S. | Corrigido no escopo da §11.10. A [tela de O.S.](../../apps/web/client/src/pages/ServiceOrdersPage.tsx) separa gravação confirmada de falha posterior de leitura em iniciar, concluir e gerar cobrança. | Preservar a regressão nas três ações. Simular falha de atualização e conferir uma só escrita. | Sucesso confirmado nunca é apresentado como falha de gravação; aviso de consulta independente; sem segunda mutação involuntária |
| NEXO-002 | P0 | Jornada integrada atual | Parcial. A §11.8 registra a jornada financeira em QA. Testes de tela isolados passaram na base atual. | Percorrer a jornada completa com dois papéis e duas empresas. Registrar IDs sintéticos, moeda e resultado por transição. | Cliente → agenda → O.S. → execução → cobrança → pagamento → dashboard/Timeline/Auditoria consistentes; sem vazamento de tenant |
| NEXO-003 | P0 | DR, backups externos e alertas | Parcial. As §§11.9 e 11.11 documentam alertas em QA, restauração lógica com tabelas operacionais vazias e ensaio distinto com dados fictícios. Os tempos medidos não estabelecem RPO ou RTO de produção. | Definir responsável, retenção, RPO e RTO. Comprovar agendamento de backups, cópia externa e recuperação de produção em procedimento autorizado. | Evidência auditável de recuperação e alerta em ambiente autorizado; sem ação destrutiva em produção |
| NEXO-004 | P0 | Sessão e RBAC | Parcial. Passaram os testes de JWT, segurança HTTP e sessão do BFF. A §16.19 documenta a distinção entre indisponibilidade e 401. | Repetir revogação, troca de papel e inativação com sessão aberta no navegador e banco real descartável. Verificar leituras e escritas. | Sessão antiga não acessa dados nem executa mutações; respostas 401/403/404 coerentes |
| NEXO-005 | P0 | Pagamento sob falhas | Parcial. Passaram 24 testes de fluxo manual e 10 do contrato da página. A §16.18 documenta o cálculo líquido. | Simular perda de resposta após confirmação no banco, repetir a chave e conferir pagamento parcial, estorno, saldo e trilha. | Uma tentativa incerta não duplica pagamento; parcelas novas legítimas são registradas |
| NEXO-006 | P1 | Estoque concorrente | Parcial. §10.4 e [testes de comércio](../../apps/api/src/commerce/commerce.postgres.spec.ts) tratam concorrência. A reserva comercial e a saída manual têm fluxos distintos. | Disputar a última unidade entre venda, reserva e saída manual. Repetir o mesmo movimento e conferir saldo e histórico. | Saldo não fica negativo indevidamente; nenhum lançamento duplicado |
| NEXO-007 | P1 | Escala e custos | Pendente. A #1428 registrou 11,15% e 15,26% de recusas nas rampas de referência de mil usuários. Gerador e aplicação dividiram a cota de CPU. | Repetir em máquinas independentes. Separar HTTP 200 de resposta útil e registrar P95, P99, rajada inicial, recursos e recuperação. | Curvas de latência, erro, CPU, memória e conexões por perfil de uso registradas |
| NEXO-008 | P1 | Desktop | Validação visual pendente. A §16.7 define a referência de navegação. As dimensões de novembro são históricas. | Verificar expansão e recolhimento do menu em 1024, 1280, 1440 e 1920 px, com foco e rolagem. | Sem controles inacessíveis, truncamento não intencional ou overlay persistente; navegação previsível |
| NEXO-009 | P1 | Acessibilidade/mobile real | Pendente em dispositivo físico. A §16.7 inclui teclado, área segura, contraste e janelas. Os cinco testes de foto da #1292 passaram em renderização estática. | Testar Safari no iPhone, VoiceOver, teclado, câmera, retomada após erro e navegação sem mouse. | Fluxos essenciais executáveis sem mouse; sem bloqueios por teclado/viewport |
| NEXO-010 | P1 | Privacidade | Parcial. A rota de consentimento tem dois testes aprovados. O [procedimento de privacidade](../audits/2026/2026-11-12-privacy-exports-and-procedure.md) requer validação operacional. | Definir canal e responsável. Exercitar identidade, exportação, retenção, exclusão e encerramento com dados fictícios. | Solicitação fictícia exercitada do recebimento ao encerramento com protocolo e evidências |
| NEXO-011 | P1 | Plataforma e deploy | Parcial. O [manual de produção](../operations/production-runbook.md) e os fluxos de entrega estão versionados. A §11.11 registra rollback e retorno à versão original do web em QA. Essa evidência não cobre reversão de migrações ou produção. | Confirmar destino, responsáveis, compatibilidade de migrações, contingência e smoke pós-retorno antes de promover. | Runbook reflete realidade; rollback compatível com esquema e backup aprovado |
| NEXO-012 | P1 | Stripe/assinaturas | Parcial. A suíte stripe-disabled-production passou com a integração desativada. O ciclo externo não foi exercitado. | Em sandbox autorizado, testar contratação, webhook repetido, cancelamento e reconciliação de direitos. | Estado de assinatura e permissões sincronizados sem dupla cobrança |
| NEXO-013 | P1 | WhatsApp externo | Parcial. §11.10 registra filtro com caixa vazia. Testes de despacho locais passaram sem envio externo. | Em ambiente autorizado, validar assinatura, entrega, falha ambígua, repetição e isolamento. Evitar reenvio após entrega incerta. | Entrega/erro auditáveis; bloqueios e quotas por tenant preservados |
| NEXO-014 | P1 | Consistência de painéis | Parcial. §§11.8 e 16.18 registram verificações financeiras. Falta cruzar a mesma operação em todas as telas na base candidata. | Conciliar IDs, moeda, fuso, período, bruto, estornos e líquido no painel, Financeiro, Timeline e auditoria. | Todos os módulos apresentam os mesmos fatos persistidos |
| NEXO-015 | P1 | Carteira financeira extensa | Diagnóstico de novembro atualizado. [FinancesPage](../../apps/web/client/src/pages/FinancesPage.tsx) pagina e filtra no servidor. O fluxo de caixa recebe a carteira apenas quando a primeira página está completa. | Testar 501 ou mais cobranças, localizar itens da segunda página e conferir totais e indicação de carteira incompleta no fluxo de caixa. | Busca e totais não omitem itens fora da primeira página |
| NEXO-016 | P1 | Custo por tenant | Pendente. A métrica de custo por empresa está definida no Plano Mestre. O ensaio da Luma não determina a margem por plano. | Apurar custo fixo rateado, consumo variável, suporte e pico por empresa com registros autorizados. | Margem, custo fixo, variável e cenário de pico documentados, sem números inventados |
| NEXO-017 | P2 | Refinamento visual | Referência atualizada nas §§16.3–16.17. A direção visual aprovada prevalece sobre os apontamentos de novembro. | Usar a §16.7 por fluxo, tema e dispositivo. Registrar evidência antes de propor alteração. | Padrão visual consistente sem esconder regras operacionais |
| NEXO-018 | P2 | AU08/motor genérico | Decisão de escopo. O item AUD-01 da §11.2 mantém as automações genéricas desativadas. | Preservar o bloqueio e excluir da oferta até decisão comercial, governança e testes. | Escopo e promessas alinhados com capacidade real |

## 4. Conclusões que **não devem virar bugs novos** sem revalidação

1. **Paginação e volume em Clientes, O.S., Agendamentos, Calendário e WhatsApp:** auditoria de 11/11 identificou cortes antigos; relatório posterior registrou correções e teste com 501 clientes, 501 O.S., 1001 agendamentos, 55 conversas e 101 mensagens. Regressão atual é válida; reabrir correção histórica sem evidência, não.
2. **Sessão revogada:** `session-revocation.spec.ts` cobre alteração de active/role/password/orgId; testes PostgreSQL mostram 401 para sessão revogada e usuário/pessoa inativos, 403 para papel sem autorização em rotas examinadas. Não prova todos os endpoints atuais.
3. **Conversão de orçamento:** prova com PostgreSQL para concorrência, unicidade do vínculo, integridade de moeda/valor e trilha; algumas interfaces foram testadas com harness local.
4. **Pagamento manual/parcial:** fluxo frontend mantém chave em resposta incerta, troca após confirmação legítima e bloqueia duplicidade simultânea. Histórico da chave em memória é perdido ao recarregar; deduplicação final depende do backend.
5. **Redundância de backups/testes de recuperação:** há restore local com checksum e teste real de queda de PostgreSQL/Redis/BullMQ. Isso não prova continuidade/backup externo de produção.
6. **Auditoria de capacidade C01–C10:** relatório de 11/11 registra C01–C04/C06–C08 corrigidos, C05/C09/C10 mitigados ou com limites definidos. Avaliar estado atual antes de abrir PR.

## 5. Matriz por área funcional (escopo já percorrido)

- **Dashboard:** indicadores, alertas, timeline, recomendações e navegação; conferir consistência e autorizações.
- **Clientes:** cadastro, edição, contexto de atendimento/cobrança, filtros, detalhe; testar dados densos e navegação desktop.
- **Agendamentos/Calendário:** criação e edição, capacidade, fuso, período e conflitos; validar calendário com mudanças concorrentes.
- **Orçamentos/Catálogo:** criação/revisão/compartilhamento, resposta externa e conversão; testar expiração, versão aprovada e links públicos.
- **Ordens de serviço:** inicio/conclusão, retorno, aceite, vínculo, cobrança; preservar a correção NEXO-001.
- **Financeiro:** cobrança, pagamento parcial, cancelamento, filas e indicadores; prioridade NEXO-005/NEXO-015.
- **Estoque/Fiscal/Saúde financeira:** SKU, movimentos, rascunhos fiscais, despesas; não confundir rascunho fiscal com emissão oficial; testar movimentações simultâneas.
- **Pessoas/Perfil:** vínculos, papéis, capacidades, indisponibilidade; testar revogação e acessibilidade.
- **Governança/Timeline/Auditoria:** sinais, histórico, autoria, tenant e evidências; cruzar com fatos financeiros.
- **WhatsApp/Webhook recovery:** inbox, mensagens, aprovações, retry e DLQ; validar provider externo e falhas.
- **Assinaturas/Configurações/Onboarding:** estados, limites, checkout, alteração de organização; validar jornada, recuperação de etapas parciais e isolamento.
- **Público/Auth:** login, cadastro, recuperação, convite, consentimento, aprovação de orçamento e aceite; validar expiração e segurança dos links.

## 6. Plano por ondas

### Onda 0 — Evidência e congelamento de escopo
- NEXO-018. Confirmar as exclusões da oferta antes de planejar o piloto.
- Confirmar SHA atual da `main`, PRs pendentes, CI, migrations e target de produção; sem assumir merge/deploy.
- Revisar status de cada NEXO-ID por evidência no HEAD; preparar testes isolados, sem dados reais.

### Onda 1 — Integridade e operações críticas (antes de piloto)
- NEXO-001, 002, 004, 005, 014 e 015; executar com organizações de teste distintas.
- Tratar mutação confirmada + atualização falha como dois resultados separados.
- Preservar observabilidade, auditoria, idempotência, RBAC e isolamento.

### Onda 2 — Continuidade e governança operacional
- NEXO-003, 010, 011, 012 e 013. Restrições de publicação e decisão de integração externa explícitas.

### Onda 3 — Experiência, escala e economia
- NEXO-006, 007, 008, 009, 016 e 017.
- Medir, não estimar capacidade sem benchmarks; comparar UX desktop e mobile por jornada.

### Onda 4 — Piloto
- Organização fictícia de ensaio e depois piloto restrito com acompanhamento, somente após aprovação de segurança, dados, integridade e operação.
- Estabelecer canais de suporte, rollback, triagem de incidentes, indicadores de qualidade e limites de escopo comercial.

## 7. Critérios de saída para piloto pagante

**Obrigatórios, com evidência anexável:**

- CI do commit candidato aprovado; smoke de API/web/BFF e migrations em ambiente apropriado.
- Autenticação, RBAC, sessões e isolamento de tenants testados no commit candidato.
- Fluxo crítico entre cliente, agenda, O.S., financeiro, dashboard e auditoria consistente sob sucesso, erro e resposta perdida.
- Backups/recuperação com procedimento aprovado, responsável, monitoramento e prova de alerta; sem manipular produção para obter demonstração.
- Política operacional de privacidade e retenção definida com responsável.
- Escopo claro do que Stripe/WhatsApp estão efetivamente habilitados a fazer e provados.
- Processo de rollback, suporte e incidentes definido.

**Não exigidos para primeiro piloto restrito, se excluídos da oferta:** motor genérico de regras AU08, BI avançado, integrações novas, melhorias cosméticas menores e cargas maiores que o perfil contratado. A exclusão deve ser visível na oferta e não conflitar com regras essenciais.

## 8. Como atualizar este registro

Para cada ação, registrar a revisão, o ambiente, o teste, o resultado e a evidência. Antes de reabrir uma correção, reproduzir a falha na revisão atual. Usar dados fictícios e manter o escopo de cada mudança separado. Em caso de divergência, consultar a decisão mais recente no Plano Mestre.

## 9. Fontes auditáveis

- Código das O.S.: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/apps/web/client/src/pages/ServiceOrdersPage.tsx
- Código financeiro: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/apps/web/client/src/pages/FinancesPage.tsx
- MainLayout desktop: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/apps/web/client/src/components/MainLayout.tsx
- Testes pagamento: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/apps/web/client/src/lib/manual-payment-flow.test.ts
- Testes sessão: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/apps/api/test/integration/tracks-roles-session-postgres.integration.spec.ts
- Fluxo operacional real: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/2026-11-12-operational-revalidation.md
- Capacidade (diagnóstico **anterior**): https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/2026-11-11-capacity-performance-audit.md
- Capacidade (correções): https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/2026-11-11-capacity-corrections.md
- Jornada mobile simulada: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/MOBILE_CUSTOMER_TO_PAYMENT_AUDIT.md
- Pagamento parcial: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/FINANCE_PARTIAL_PAYMENT_AUDIT.md
- Conversão orçamento/O.S.: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/QUOTE_ORDER_CONVERSION_AUDIT.md
- Recuperação PostgreSQL/Redis: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/PHASE_2_3C_RECOVERY_PROOF.md
- Runbook produção: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/operations/production-runbook.md
- Deploy: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/operations/deployment.md
- Privacidade: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/2026-11-12-privacy-exports-and-procedure.md
- Arquitetura visual: https://github.com/machado470/NexoGestao/blob/0847f61c9b90546a587709061a5771ba12c5b10d/docs/audits/2026/FRONTEND_INTERNO_FASE_1_AUDITORIA_2026-09-05.md

## 10. Histórico deste plano

- 22/11/2026 — auditoria inicial por leitura do repositório.
- 20/12/2026 — revisão das 18 ações contra a main, com testes focados. Alteração restrita a este documento.
- 20/12/2026 — incorporação da §11.11 às ações NEXO-003 e NEXO-011 após a #1288. As pendências de produção permanecem abertas.

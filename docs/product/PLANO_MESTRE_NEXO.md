# NEXO GESTÃO — Plano Mestre de Produto, Tecnologia e Negócio

**Versão:** 2.3 — frente Nexo Modular (07/12/2026, §12); preserva V2.2 (01/12/2026) e V2.1 (30/11/2026)  
**Data-base:** 28/11/2026  
**Horizonte indicativo:** 30/11/2026 a 30/05/2027 (26 semanas)  
**Responsável pelas decisões:** proprietário do Nexo Gestão  
**Repositório:** `machado470/NexoGestao`  
**Base técnica consultada:** main `5161945663e46eff843125067293a2a3beb9cd29`, PR #1213, consultada em 28/11/2026. Revalidar a main antes de executar.

## 1. Missão, foco e regras de execução

Transformar o Nexo em um SaaS de gestão confiável, sustentável e comercialmente validado, com inteligência operacional baseada em dados reais. O primeiro público recomendado é o de pequenas empresas prestadoras de serviços (manutenção, assistência técnica e serviços de campo). Validar esse recorte com entrevistas; não antecipar expansão para e-commerce ou outros segmentos sem demanda comprovada.

**Ciclo central:** cliente → catálogo/orçamento versionado → aprovação → agenda → ordem de serviço → execução com evidências, materiais e checklist → aceite → cobrança → recebimento → resultado financeiro → garantia/retorno. Cada vínculo deve preservar organização, moeda, autoria e histórico.

**Diretrizes permanentes**

- Preservar a arquitetura React/Vite/TypeScript → BFF tRPC → NestJS/Prisma → PostgreSQL, com Redis para filas/controles e Railway para hospedagem. A API é autoridade das regras de negócio, autorização, limites e métricas; o BFF valida contratos; a interface não decide permissões nem inventa resultados.
- Preservar funcionalidades e padrões visuais aprovados; auditar antes de substituir. Dados de demonstração devem ser explicitamente fictícios, isolados e nunca misturados aos dados de uma empresa real.
- Não autorizar cobranças reais, contratação de APIs pagas ou alterações de produção sem decisão explícita do proprietário. Usar sandbox, simulação identificada ou gratuidade compatível durante o desenvolvimento. Não vender como disponível algo apenas simulado.
- Segurança, isolamento de empresas, integridade financeira, acesso aos próprios dados e recuperação de falhas são requisitos comuns a todos os planos.
- Trabalhar em branches e PRs pequenos, com evidências, testes, revisão e possibilidade de rollback; manter docs e migrações compatíveis. Não expor segredos nem dados reais em logs, PRs, testes ou IA.
- Priorizar entrega de valor e segurança antes de novas funcionalidades. Não usar quantidade de código, PRs ou itens marcados como medida de prontidão comercial.

## 2. Diagnóstico de partida

| Frente | Situação conhecida | Decisão |
|---|---|---|
| Arquitetura e módulos | Implementações substanciais em clientes, agenda, orçamento, O.S., financeiro, estoque, equipe, auditoria e regras operacionais | Consolidar e validar ponta a ponta |
| Vínculos operacionais | Evidências no repositório de conversão de orçamento, agenda vinculada à O.S., pagamento manual testado, reservas/consumo de materiais, kits e unidades fracionárias, recorrência e auditoria transacional | Verificar cenários completos, falhas e versão atual |
| Segurança | Autenticação, revalidação de sessão e papéis, escopo por empresa, rate limiting, webhooks e auditoria implementados em diferentes áreas | Nova revisão transversal e testes adversariais autorizados; não declarar invulnerabilidade |
| Backup e desempenho | Scripts e ensaios locais documentados; validação operacional de produção não confirmada | Testar restauração, alertas, retenção, carga representativa e recuperação |
| Comercial | Catálogo padrão Free/Basic/Pro/Enterprise; preços padrão no código de R$ 0/99/199/399; estrutura de assinaturas/Stripe e alguns limites | Aproveitar mecanismos atuais; novas regras e preços ainda não implementados |
| Integrações | Fiscal em preparação; estado real de WhatsApp, e-mail e Stripe depende de configuração/validação | Manter bloqueios; validar antes de ofertar |
| Visual | Revisão consultiva de páginas em 28/11 | Executar melhorias dirigidas, não redesenho indiscriminado |
| Negócio | Posicionamento, planos e piloto propostos | Validar mercado, custos, operação, formalização e suporte |

O histórico de carga local registrou 8.676 respostas HTTP 200, sem erros no ensaio, até 20 clientes HTTP concorrentes, com 110,16 requisições/s e p95 de 319,18 ms na etapa de maior carga. Era leitura local, em uma organização; não representa capacidade comercial, usuários reais simultâneos ou desempenho da versão atual. Não usar esses dados para prometer SLA.

## 3. Cronograma executivo e dependências

Estimativa de planejamento, não compromisso de prazo. Considera um proprietário conduzindo desenvolvimento com agentes de código, aproximadamente 10–15 horas focadas por semana, acesso ao ambiente e sem descoberta de bloqueador estrutural. As janelas se sobrepõem apenas em atividades independentes; não pressupõem equipes paralelas. Feriados, limites de ferramentas, disponibilidade pessoal, correções, fornecedores e validações podem deslocar datas. Reestimar após a Fase 01.

| Fase | Janela indicativa | Meta/entrega |
|---|---|---|
| 01. Auditoria e mercado | Semanas 1–2 · 30/11–13/12 | Inventário, riscos, lacunas, recorte e critérios de aceitação |
| 02. Consolidação técnica | Semanas 3–5 · 14/12–03/01 | Bloqueadores críticos corrigidos, contratos e recuperação comprovados |
| 03. Experiência visual | Semanas 4–8 · 21/12–24/01 | Páginas prioritárias revisadas com dados reais e responsividade |
| 04. Evolução funcional | Semanas 6–10 · 04/01–07/02 | Jornada de prestadores validada e lacunas essenciais tratadas |
| 05. Comercial sem cobrança | Semanas 8–12 · 18/01–21/02 | Planos, trial, limites, concessões e assinaturas em homologação |
| 06. Preparação empresarial | Semanas 1–13 · 30/11–28/02 | Mercado, orçamento, jurídico, suporte e operação básica |
| 07. Segurança e estabilidade | Semanas 11–15 · 08/02–14/03 | Testes adversariais, carga, regressão e decisão de piloto |
| 08. Piloto e lançamento | Semanas 16–20 · 15/03–18/04 | Piloto controlado e, se aprovado, primeiro cliente pagante |
| 09. Retenção e evolução | Semanas 21–26 · 19/04–30/05 | Acompanhamento de receita, uso, suporte e próxima evolução |

**Metas temporais:** em 30 dias, diagnóstico e correções de maior risco em andamento; em 60 dias, evolução visual prioritária e fluxo essencial em consolidação; em 90 dias, estrutura comercial de testes e preparação operacional avançadas; em 4–5 meses, piloto e possível primeira assinatura real; em 6 meses, versão comercial inicial estabilizada, se os critérios forem atingidos. Não significa concluir toda a lista de expansão em seis meses. Se o ritmo real for menor ou surgirem falhas graves, prever 7–9 meses ou replanejar conforme evidências. Nenhum prazo prevalece sobre segurança ou integridade de dados.

## 4. Fases: execução, metas e critérios de saída

### Fase 01 — Auditoria técnica e validação de mercado

1. Conferir main, branches abertas, CI, deploy ativo, documentação e histórico de PRs; registrar baseline e ambientes.
2. Inventariar páginas, rotas, BFF, API, Prisma, filas, migrações, testes, permissões, recursos comerciais e integrações. Classificar cada capacidade: comprovada localmente, comprovada em homologação/produção, parcial, simulada, ausente ou não verificada.
3. Auditar contratos API/BFF, autenticação, autorização por organização e função, entradas, idempotência, concorrência, dependências, segredos, logs e exposição pública. Não editar código durante o diagnóstico.
4. Conferir custos e consumo Railway, PG, Redis, storage, observabilidade, backups; medir baseline de desempenho.
5. Mapear 3–5 concorrentes comparáveis, preços, limites, suporte, pontos fortes/fracos. Entrevistar 5–10 prestadores (meta inicial), registrar problemas recorrentes, ferramentas atuais e disposição de pagar, sem prometer recursos futuros.
6. Criar backlog único P0 (bloqueador), P1 (pré-piloto), P2 (pós-lançamento), com evidência, dependências, estimativa, responsável e aceite.

**Saída:** inventário rastreável, relatório técnico e comercial, lista de bloqueadores, recorte de lançamento e cronograma reestimado aprovados. Nenhuma correção sem escopo definido.

### Fase 02 — Consolidação técnica

1. Corrigir P0/P1 de segurança, regressões e divergências de contratos; reproduzir antes e testar depois.
2. Validar consistência de transações, concorrência, idempotência, outbox/filas, falhas e reversões entre O.S., agenda, estoque, cobrança e financeiro.
3. Revisar deploy, health/readiness, segredos, acesso a PG/Redis, capacidade e logs com dados sensíveis redigidos. Definir ambiente de homologação isolado.
4. Configurar/validar backup criptografado, retenção, cópia separada e alertas. Realizar restauração isolada; medir RPO (perda máxima tolerada de dados) e RTO (tempo de recuperação). Alvos iniciais a validar: RPO de até 24h, RTO de até 4h; ajustar para risco e orçamento antes de prometer.
5. Documentar deploy/rollback, migrações, resposta a incidentes, recuperação de credenciais e continuidade caso o proprietário esteja indisponível. Definir acesso emergencial seguro e auditado, sem compartilhar senhas.

**Saída:** riscos bloqueadores tratados, testes e CI verdes, restauração comprovada, runbooks e monitoramento mínimo definidos. Não considerar backup validado apenas porque um arquivo foi gerado.

### Fase 03 — Experiência visual e funcional por página

Executar em incrementos, começando por Dashboard, Financeiro e Clientes. Preservar a identidade Premium e componentes aprovados. Validar tema claro/escuro, teclado/foco, contraste, estados de carregamento/erro/vazio, mobile físico quando possível e breakpoints de 320/390/768/1024/1280/1440/1920 px.

| Área | Direção de melhoria e aceite |
|---|---|
| Dashboard | Preservar Primeiros passos e atalhos cadastrar cliente, novo agendamento e nova O.S.; compactar Operação de hoje; indicadores navegáveis de faturamento, despesas, recebíveis, saldo registrado, agenda e O.S.; gráficos reais por período; alertas acionáveis. Empresa vazia exibe zeros/ausência honestos, sem números artificiais. Diferenciar caixa, competência, resultado e saldo bancário. |
| Clientes | Simplificar Resumo Executivo e uniformizar cores; preservar Carteira operacional e Decisão e próxima ação; priorizar contato, pendências e histórico. |
| Agendamentos e Calendário | Preservar organização aprovada; refinar recorrência, reagendamento, capacidade e vínculos, sem duplicar fluxos. |
| Orçamentos | Explicar etapas rascunho → envio/aprovação → conversão; destacar ação atual, versão e condições. |
| Catálogo | Preservar composição; avaliar imagens privadas/otimizadas e custo de armazenamento. |
| Ordens de Serviço | Preservar estrutura aprovada; validar fotos, checklist, materiais, aceite e garantia sem redesenho desnecessário. |
| Financeiro | Reorganizar espaço e métricas operacionais, filtros, recibos, cobranças, recebimentos, correções e estados de erro. |
| Saúde Financeira | Preservar referência estratégica; revisar vínculo com Financeiro, despesas, contas a pagar, tendências, origem e semântica das métricas. |
| Estoque | Preservar simplicidade, pai/variante e matérias-primas; revisar histórico, ajustes, reservas, consumo e alertas. |
| Notas fiscais | Diferenciar preparação de emissão autorizada; nunca aparentar integração ativa sem evidência. |
| WhatsApp | Preservar layout aprovado, mostrar capacidade real e indisponibilidade; não simular envio como real. |
| Timeline | Compactar, agrupar e avaliar paginação/filtros no servidor; preservar rastreabilidade. |
| Equipe/Pessoas | Clareza de papéis, convites, atribuições, agenda e permissões; administração sem confundir papel interno com plano comercial. |
| Auditoria | Padronizar com Perfil, Configurações e Planos; facilitar filtros, exportação autorizada e compreensão do histórico. |
| Perfil/Configurações/Planos | Preservar referências visuais, revisar sessões, dados da empresa, integrações e gestão de planos. |
| Onboarding | Atualizar a identidade visual antiga (azul legado) para os tokens Premium vigentes, respeitando os temas; simplificar o fluxo por etapas, remover redundâncias e priorizar mobile-first. Preservar a opção de pular e as regras de negócio existentes. |
| Login/Site/Contato | Revisar cadastro/recuperação e teclado/cookies; promessas coerentes, contato rastreável e CTA gratuito. |
| Governança/cockpit | Linguagem de problema, impacto e ação; preservar regras do backend, falhas acionáveis e recuperação segura. |

**Onboarding — refinamento Premium desktop e mobile (planejado):**

- No desktop, compactar blocos e melhorar a hierarquia entre progresso, instrução e ação principal; evitar informações duplicadas e cores legadas fora dos tokens oficiais.
- No celular, adotar uma coluna, conteúdo curto, destaque da etapa atual e ação principal acessível sem sobreposição com teclado ou banner de cookies; resumir etapas concluídas sem perder a referência de progresso. Não depender de hover.
- Preservar as quatro etapas atuais, a opção de pular, o progresso persistido e as validações existentes; não criar registros nem avançar sem confirmação de sucesso. Separar dados de demonstração dos dados reais.
- Aceite: validar a jornada completa e a retomada em desktop e mobile, temas claro/escuro, contraste, foco, carregamento, erro e ausência de rolagem horizontal nos breakpoints da Fase 03; anexar evidências ao PR. Nenhuma mudança de domínio ou implementação é autorizada por este registro.

#### Evolução do Dashboard modular e Design System — direção aprovada em 28/11/2026

**Escopo:** modernizar a rota existente `/executive-dashboard` e o componente `MobileHome`, aproveitando a organização visual do painel profissional do Instagram como referência de hierarquia, cards modulares, abas e atalhos, sem copiar identidade, cores ou navegação da plataforma. A interface permanece orientada à decisão operacional do Nexo. Esta é uma decisão de planejamento, não uma entrega implementada.

**Hierarquia proposta:**
1. Próxima melhor ação: recomendação contextual do backend, com ação navegável.
2. Atenção imediata: riscos e pendências acionáveis, preservando severidade e estados de indisponibilidade.
3. Resumo empresarial: cards de tamanhos proporcionais à prioridade, números legíveis, recebimentos, O.S. abertas e clientes quando houver contrato oficial e permissão.
4. Ferramentas: atalhos contextuais para módulos existentes, filtrados conforme papéis e direitos de acesso.
5. Abas Visão geral, Desempenho e Atividade: separar operação cotidiana, gráficos reais por período e histórico; não duplicar a sidebar, filas ou fluxos já existentes. Preservar Primeiros passos para empresas vazias.

**Integração:** manter `ExecutiveDashboard.tsx`, `MobileHome`, AppLayout, rotas e contratos existentes. Reutilizar `/finances`, `/customers`, `/service-orders`, `/calendar`, `/whatsapp`, `/people`, `/timeline` e demais destinos autorizados; preservar filtros existentes e validar os destinos antes de conectar cards. Não criar novo dashboard, duplicar consultas, calcular regras financeiras no frontend ou alterar permissões. Gráficos e comparações somente com séries reais e períodos disponíveis no contrato; ausência de dados não equivale a zero.

**Design System:** evoluir componentes reutilizáveis para cards de indicadores, alertas, atalhos, abas e gráficos, aproveitando tokens e padrões atuais; cantos arredondados, contraste acessível, tipografia hierárquica, cores semânticas e densidade adaptada à largura útil. Sidebar preservada no desktop; no mobile, navegação por toque, sem menus duplicados. Validar todos os temas suportados.

**Sequência:** (a) revalidar achados NEXO-017 e corrigir P0 antes de reformular a apresentação; (b) inventariar componentes e contratos e produzir protótipo Figma mobile/desktop para aprovação; (c) implementar em PRs pequenos no dashboard existente, com regressão funcional e visual; (d) após aceite, reutilizar os componentes em Financeiro, Clientes e demais áreas adequadas. Vincular ao P12 do Plano Mestre do Produto, sem alterar sua prioridade nem a janela indicativa da Fase 03.

**Aceite:** testar 320/390/768/1024/1280/1440/1920 px, sidebar expandida/recolhida quando aplicável, temas, teclado e foco, contraste WCAG AA, navegação e permissões, estados carregando/vazio/erro/parcial, ausência de overflow e texto truncado indevidamente, e integridade dos dados. Evidências antes/depois e aprovação visual do proprietário; não marcar concluído até validação. Protótipos com dados fictícios identificados; nenhuma alteração de API, cobrança ou produção autorizada por esta decisão.

Remover repetição visual do rótulo técnico `America/Sao_Paulo`, preservando timezone interno, configuração quando pertinente e precisão dos horários. Não mudar regra de fuso por alteração estética.

#### Registro de execução FRONT-01 a FRONT-06 — 11/12/2026

**Estado:** 14 de 15 lotes da renovação visual V6 integrados à main. FRONT-06 em andamento; não confundir merge/CI com homologação visual. Base `5c67ae8`.

| Lote | PR | Entrega |
|---|---|---|
| FRONT-01 | #1351 | Fundação visual |
| FRONT-02 | #1352 | Shell, sidebar, busca |
| FRONT-03 | #1353 | Dashboard |
| FRONT-04.1 | #1354 | Clientes |
| FRONT-04.2 | #1355 | Financeiro |
| FRONT-04.3 | #1356 | Estoque e compras |
| FRONT-04.4 | #1357 | Vendas e Monitor |
| FRONT-04.5 | #1358 | Serviços, O.S. e Agenda |
| FRONT-04.6 | #1359 | Equipe e Governança |
| FRONT-04.7 | #1360 | Conexões conceituais, somente leitura |
| FRONT-04.8 | #1361 | Inteligência Empresarial |
| FRONT-04.9 | #1362 | Nexo Modular, direitos para consulta |
| FRONT-04.10 | #1363 | Entrada visual dos assistentes, IA não ativada |
| FRONT-05 | #1364 | Fundação responsiva |
| FRONT-06 | Em andamento | Auditoria, evidências e aceite |

Evidências técnicas da #1364: 1.789 testes web em 196 arquivos e 2.404 testes da bateria principal da API em 274 suítes aprovados; suites puladas e integrações separadas registradas no relatório. Matriz e pendências: [FRONT-06 — Homologação](../audits/2026/2026-12-11-front-06-homologacao.md). Coleta local com `scripts/audits/premium-visual-matrix.cjs`. Não alterar os portões de aceite da Fase 03, não ativar funcionalidades futuras, não autorizar produção por este registro.

**Saída:** páginas prioritárias aprovadas visualmente pelo proprietário; sem regressão de fluxos, dados falsos, erros técnicos expostos ou problemas críticos de acessibilidade; evidências de desktop/mobile e temas anexadas aos PRs.

### Fase 04 — Evolução funcional e migração

1. Validar a jornada integral de prestador; conservar as entregas já feitas e corrigir lacunas necessárias, incluindo evidências privadas, checklist, aceite com link expirável/revogável (não assinatura digital), retorno e cobertura, orçamento versionado e conversão única.
2. Revisar catálogo, múltiplos endereços/equipamentos, serviços, adicionais aprovados e recorrência; priorizar apenas o necessário para o público inicial.
3. Estoque: manutenção de cadastro, compras/fornecedores, reservas versus consumo, devolução/liberação, ajustes justificados, custos e histórico; garantir que repetição não duplique baixas.
4. Financeiro: recibos, estornos/correções, categorias e despesas, contas a pagar, histórico/exportação e margens quando dados suficientes; conciliar valores por moeda. Conciliação bancária, previsão e comissões avançadas podem ficar para depois.
5. Importação de clientes e produtos por CSV/XLSX: modelo de arquivo, prévia, mapeamento, validação, duplicados, relatório de erros, limites, idempotência, escopo de empresa e auditoria. Não importar saldos ou estoque sem regras de abertura e conferência. Testar exportação e portabilidade.
6. Fotos/documentos: privacidade, limite, retenção e custo; avaliar object storage privado antes de escalar (fotos pequenas em PG eram a solução inicial documentada). Não prometer offline ou sincronização antes de validar.

**Saída:** empresa fictícia percorre atendimento até recebimento, incluindo cancelamento, falha, estoque e retorno, com valores e registros reconciliados; importação prioritária demonstrável. Pendências não essenciais ficam explícitas no roadmap.

### Fase 05 — Estrutura comercial, sem cobrança real

Aproveitar o catálogo de planos, assinaturas e controles existentes. Auditar antes de alterar schema, regras ou preços. Valores e limites abaixo são hipóteses comerciais, não configuração aprovada em produção.

> **Substituído em 07/12/2026:** os nomes, preços e limites desta tabela foram revistos pela política de lançamento (`docs/product/POLITICA_COMERCIAL_LANCAMENTO_V1.md`) e pela frente Nexo Modular (§12). Mantida apenas como histórico.

| Recurso | Free | Basic | Pro | Enterprise |
|---|---:|---:|---:|---:|
| Mensalidade proposta | R$ 0 | R$ 129,90 | R$ 249,90 | R$ 449,90 |
| Usuários ativos incluídos | 1 | 2 | 5 | 15 |
| Clientes ativos | 10 | A dimensionar | A dimensionar | A dimensionar |
| Produtos ativos | 10 | A dimensionar | A dimensionar | A dimensionar |
| O.S. criadas por mês | 5 | A dimensionar | A dimensionar | A dimensionar |
| Agenda, catálogo e orçamentos | Limitados | Essenciais | Avançados | Avançados |
| Financeiro e relatórios | Experimentação | Essenciais | Avançados | Gerenciais |
| Estoque | Experimentação | Básico | Kits, variantes e materiais | Avançado, limites maiores |
| Equipe e governança | Individual | Básica | Gestão de equipe | Governança avançada |
| Inteligência operacional | Básica | Essencial | Avançada | Avançada |
| Automações | Não | Conforme catálogo validado | Limitadas quando disponíveis | Avançadas quando disponíveis |
| APIs pagas | Não | Somente oferta validada/franquia | Somente oferta validada/franquia | Somente oferta validada/franquia |
| Suporte | Autoajuda | Padrão | Padrão | Prioritário, prazo a definir |
| Segurança, backup e acesso aos próprios dados | Sim | Sim | Sim | Sim |

**Jornada:** cadastro gratuito sem cartão → onboarding → uso Free → ativação opcional de teste Pro de 15 dias, uma vez por empresa elegível → decisão consciente de contratar ou voltar ao Free. Não há cobrança automática no fim do teste. O trial é um direito temporário, não um quinto plano. Sem APIs externas pagas no Free ou no trial.

**Promoção Cliente Fundador:** proposta de até cinco empresas no Basic por R$ 79,90/mês durante seis meses a partir da contratação, implantação inicial e suporte direto com escopo definido; preço regular proposto de R$ 129,90 depois, divulgado antes da adesão. Não é plano separado nem acesso Pro ilimitado. Validar capacidade de suporte e custos antes de ofertar; prazo promocional de cada cliente não se confunde com os seis meses do cronograma de desenvolvimento.

**Passos técnicos:**

1. Fonte única do catálogo e direitos comerciais no backend; versionar preços/ofertas, quotas, consumo e datas; validar coerência com BFF, UI e Stripe. Preço contratado não muda retroativamente por edição de catálogo. Papéis/permissões continuam independentes do plano.
2. Definir contagem de usuários/entidades ativas e eventos mensais, janela e timezone da quota, tratamento de arquivamento, convites, limites de arquivos e API. Aplicar atomicamente no servidor inclusive via importação, jobs e chamadas concorrentes; interface explica limite e próxima ação. Limites pagos somente após medir custos e uso; sem promessa de ilimitado.
3. Persistir início/fim do trial no servidor, expiração independente da sessão/relógio do navegador, aviso antes do término e antiabuso (verificação de conta, rate limiting, sinais proporcionais e minimização de dados). Não impedir empresas legítimas sem recurso de revisão.
4. Downgrade/expiração: manter leitura/exportação dos próprios registros existentes; bloquear novas operações excedentes, permitir encerramento seguro de obrigações já iniciadas segundo matriz aprovada; não apagar registros para forçar upgrade. Definir retenção, arquivamento, exclusão solicitada e obrigações legais em política transparente.
5. Testar contratação, recusa, pagamento pendente, renovação, upgrade/downgrade, inadimplência, cancelamento, reativação, estorno, webhooks atrasados/duplicados e divergência de provedor. Estados de assinatura e concessões auditáveis; nenhuma ativação por mera resposta do frontend. Definir aviso, carência, proporcionalidade e acesso após cancelamento com revisão jurídica antes de lançar.
6. Separar ambientes: desenvolvimento com organizações de teste; homologação com empresas fictícias de cada plano e Stripe sandbox; produção com cobrança comercial bloqueada até aprovação. Empresa do proprietário pode ter concessão gratuita de recursos internos, por organização, auditada, revogável e controlada pelo backend. Não é bypass de autorização, isolamento, quotas de segurança ou liberação de consumo externo.
7. Testar todos os planos, inclusive tentativas de contornar limites por API, concorrência e mudança de papel; reconciliar estados comerciais e registros. Preparar comparação pública de planos sem promessas de funcionalidades ausentes.

**Saída:** matriz de direitos e limites aprovada; testes de todos os estados comerciais e segurança; Free e trial demonstráveis; proprietário continua utilizando sem mensalidade; pagamentos reais e APIs pagas continuam bloqueados.

### Fase 06 — Preparação empresarial e operação

1. Validar posicionamento com entrevistas e demonstrações; definir proposta de valor, canal de aquisição, política de suporte e perfil do cliente ideal. Produzir landing page, demonstração guiada, FAQ e materiais de venda sem alegações falsas.
2. Consultar contador e profissional jurídico para formalização, regime tributário, contratos, termos, privacidade/LGPD, tratamento de dados, direitos dos titulares, subprocessadores, retenção e faturamento das próprias assinaturas. Não confundir nota da mensalidade do Nexo com emissão fiscal para empresas clientes.
3. Estabelecer teto mensal de despesas, reserva inicial, responsável e regra de autorização para qualquer novo gasto. Medir custos Railway, banco, Redis, storage, backups, e-mail, suporte, taxas, tributos e consumo por organização. Separar custo fixo, variável, Free/trial e pagantes; incluir tempo de atendimento e contingência.
4. Consolidar, sem duplicar o cockpit existente, administração da plataforma: empresas, assinaturas, trials, consumo, disponibilidade, incidentes, suporte e indicadores comerciais. Privilégio mínimo, autenticação reforçada e trilha de auditoria. Não expor conteúdo de clientes desnecessariamente.
5. Preparar suporte básico: canal identificado, registro de chamados, classificação, respostas, escalonamento e comunicação de incidentes. Criar ajuda contextual e guias; metas de atendimento internas, sem prometer SLA inviável.
6. Preparar fornecedores e testar integrações conforme a tabela abaixo. Validar fluxo real de recuperação de acesso e e-mail antes de aceitar clientes, com opção gratuita segura quando viável. Qualquer custo inevitável de validação requer aprovação prévia; se não aprovado, adiar a oferta correspondente.

| Integração | Agora | Antes de ofertar comercialmente | Modelo de custo |
|---|---|---|---|
| Stripe | Sandbox e webhooks de teste, cobrança real bloqueada | Credenciais protegidas, eventos reais controlados e reconciliação com autorização | Taxas de pagamento/assinatura conforme contrato |
| WhatsApp | Sandbox gratuito ou simulação explícita | Envio, recebimento, retry, consentimento, limites e status reais | Franquias/pacotes; nunca ilimitado sem análise |
| E-mail | Testes gratuitos/simulação | Entrega real, domínio autenticado, recuperação/convite e expiração | Limites, custo por volume |
| Fiscal | Preparação e homologação quando gratuita | Provedor, requisitos tributários, autorização, XML/PDF, rejeição/cancelamento e consulta antes de retry | Franquia ou cobrança por emissão, conforme custos |
| Storage e demais APIs | Limites internos e alternativa gratuita quando segura | Privacidade, capacidade, monitoramento e autorização de gastos | Pacotes/limites ou preço embutido conforme margem |

**Saída:** orçamento e reserva aprovados, plano jurídico/fiscal revisado por profissionais, suporte e runbooks mínimos, fornecedores avaliados, catálogo comercial honesto e regras de privacidade demonstráveis.

### Fase 07 — Segurança, qualidade e capacidade

1. Revisar e testar autenticação, recuperação, revogação de sessão, MFA (prioridade para proprietário/admin), papéis, escopo de empresa em rotas, BFF, API, arquivos, exports, jobs, SSE e integrações. Testar empresa A tentando acessar B em ambiente isolado com dados fictícios; nenhum acesso indevido é aceitável.
2. Auditoria de dependências e segredos, exposição de infraestrutura, logs, webhooks, entradas, rate limits, abuse e concorrência. Pentest autorizado em homologação; não atacar produção ou terceiros sem autorização e escopo. Corrigir achados e retestar.
3. Exercitar falhas: timeout, sessão expirada, internet lenta, fila indisponível, evento duplicado, indisponibilidade PG/Redis, backup corrompido, recuperação e rollback. Preservar dados, valores e ações únicas; exibir falhas de forma clara.
4. Testes progressivos de carga em infraestrutura representativa: baseline, 50/100/250/500 usuários virtuais, somente subir se o estágio anterior atender critérios. Misturar leituras e gravações realistas, organizações diferentes, perfis, jobs e limites; incluir carga sustentada e recuperação. Não confundir VUs, RPS e pessoas reais; interromper em saturação, erro de integridade ou orçamento excedido.
5. Definir antes do ensaio metas internas por operação: por exemplo, p95 de leitura até 500 ms, p95 de escrita até 1 s, erros inesperados abaixo de 1%, zero duplicação/vazamento/perda de dados; observar p99, CPU, RAM, conexões, filas e custo. Esses alvos são preliminares, dependem de endpoint e ambiente e não são SLA. O teto de 500 VUs é investigação de escala, não obrigação de lançamento se a capacidade do piloto for suficiente e houver plano de expansão.
6. CI com testes unitários, integração real PG/Redis, contratos, E2E, regressão visual e acessibilidade; testar deploy/rollback em homologação, migrações e compatibilidade. Validar navegador e dispositivos físicos relevantes. Aprovação humana de mudanças de risco.

**Saída:** zero vulnerabilidades críticas/altas exploráveis sem tratamento, zero falhas de isolamento/integridade, restauração e rollback comprovados, carga suficiente para o piloto medida com margem, relatórios com evidências. Riscos residuais documentados, aceitos explicitamente quando não bloqueadores. Não declarar segurança absoluta.

### Fase 08 — Piloto, vendas e lançamento

1. Ensaio integral com empresa fictícia, perfis e dados sintéticos; testar ciclo de serviços, financeiro, estoque, plano, suporte e falhas. Definir capacidade inicial com evidências.
2. Selecionar 3–5 empresas piloto alinhadas ao público; explicar limites e condições, combinar suporte e feedback, preparar migração e consentimentos. Usar dados reais somente após autorização, preparação de privacidade, backup e segurança.
3. Conduzir piloto controlado, medir ativação (primeiro cliente, orçamento/O.S. e primeira operação concluída), erros, tempo de atendimento, custo e satisfação. Corrigir bloqueadores e repetir testes. Não confundir demonstração com operação real.
4. Validar preços e margem de contribuição; aprovar oferta Fundador, Free/trial e planos, contratos, canais e cobranças. Ativar somente integrações necessárias, validadas e autorizadas; autorização para cobrança real é decisão separada.
5. Após aceite dos critérios de lançamento, contratar primeiro cliente pagante, emitir comprovantes/documentos próprios pertinentes e reconciliar a assinatura. Monitorar intensivamente; expansão gradual, sem abertura irrestrita antes de comprovar capacidade.

**Saída:** piloto aprovado, primeiro cliente pagante como meta (não garantia), fluxo real reconciliado, riscos controlados e suporte funcionando. Se não houver adesão, revisar público, proposta, preço e onboarding, não apenas adicionar código.

### Fase 09 — Retenção, inteligência e crescimento

1. Acompanhar uso, clientes inativos, satisfação, chamados e cancelamentos com respeito à privacidade. Entender motivos de abandono; melhorar onboarding e demonstração de valor.
2. Monitorar MRR, conversão, custo de aquisição, custo por empresa, margem por plano, churn e receita líquida de expansão. Separar receita de assinatura, adicionais e pagamentos processados para clientes.
3. Consolidar recomendações de próxima ação, alertas de estoque, agenda e recebíveis, saúde financeira e indicadores operacionais com origem verificável. Não criar heurísticas financeiras na UI; recomendações explicáveis e ações automatizadas com autorização, limites e auditoria.
4. Priorizar expansão por demanda e retorno: integrações reais adicionais, automações configuráveis, multiunidades, conciliação, IA assistiva e e-commerce. Não pressupor que funcionalidades futuras estejam liberadas.
5. Reinvestir receita após provisionar impostos, custos, suporte e reserva. Reavaliar preço, quotas, capacidade e roadmap mensalmente; proteger clientes existentes ao alterar ofertas.

**Saída ao fim do horizonte:** relatório de operação comercial, custos, segurança, satisfação e roadmap seguinte. Meta indicativa: converter e acompanhar até cinco fundadores se houver interesse e capacidade. Crescimento e inteligência são trabalho contínuo, sem data definitiva de conclusão.

## 5. Portões de aprovação e escopo mínimo de lançamento

| Portão | Pré-requisito | Decisão |
|---|---|---|
| G1 — Diagnóstico | Baseline, inventário, riscos P0/P1, escopo e prazos revistos | Aprovar execução das correções |
| G2 — Consolidação | Contratos, integridade, restauração e operação mínima comprovados | Aprovar evolução e homologação |
| G3 — Produto | Jornada essencial, visual prioritário, permissões e planos em teste | Aprovar ensaios finais |
| G4 — Piloto | Segurança, capacidade, privacidade, suporte, orçamento e recuperação aprovados | Autorizar piloto restrito |
| G5 — Comercial | Piloto aprovado, preços e contratos validados, integrações essenciais comprovadas | Autorizar explicitamente cobranças reais |
| G6 — Expansão | Métricas reais de retenção, margem, capacidade e satisfação | Aprovar próximo ciclo de crescimento |

Checklist obrigatório antes do primeiro cliente pagante:

- [ ] Cadastro, recuperação de acesso e onboarding reais validados; empresa vazia funciona corretamente.
- [ ] Jornada cliente → orçamento → O.S. → cobrança → recebimento validada com dados consistentes, incluindo estoque quando aplicável.
- [ ] Isolamento, permissões e segurança validados; nenhum risco crítico ou alto explorável sem tratamento.
- [ ] Backup/restauração, deploy/rollback, monitoramento e resposta a incidentes comprovados.
- [ ] Interface essencial responsiva e acessível, sem erros bloqueadores ou promessas enganosas.
- [ ] Catálogo de planos, quotas no servidor, trial, mudança de plano e cancelamento testados.
- [ ] Política de privacidade, contratos, faturamento próprio, suporte e custos revisados.
- [ ] Somente integrações necessárias e ofertadas com funcionamento real comprovado; demais indisponíveis de forma explícita.
- [ ] Piloto aprovado pelo proprietário, com evidências e pendências não bloqueadoras registradas.
- [ ] Autorização explícita para pagamentos e gastos comerciais reais.

**Não são bloqueadores automáticos:** e-commerce, aplicativo nativo, automações genéricas avançadas, IA, offline completo, expansão multiunidades, conciliação avançada, emissão fiscal para clientes ou WhatsApp pago quando não fizerem parte da oferta inicial. Reclassificar se forem essenciais ao público escolhido ou exigidos para cumprir obrigação legal. E-mail de acesso e a capacidade de cobrar/faturar a própria assinatura não podem ser confundidos com integrações opcionais dos clientes.

## 6. Metas e indicadores do negócio

| Indicador | Como medir | Meta inicial ou decisão |
|---|---|---|
| Descoberta | Entrevistas com empresas do público inicial | 5–10 na auditoria; confirmar necessidades recorrentes |
| Ativação | Cadastros que concluíram primeira ação relevante / cadastros elegíveis | Medir por coorte; estabelecer baseline no piloto |
| Trial | Empresas elegíveis que ativaram teste e chegaram a uma operação completa | Medir utilização e custo em 15 dias |
| Conversão | Novos pagantes / empresas elegíveis da coorte observada | Validar no piloto; sem percentual inventado |
| Receita recorrente (MRR) | Mensalidade recorrente efetiva, descontadas promoções; excluir taxas avulsas e dinheiro processado para clientes | Primeiro pagante; até cinco fundadores conforme demanda |
| Custo por empresa | Infraestrutura atribuída + consumo variável + atendimento, distinguindo Free/trial e pagantes | Medir antes da oferta pública; definir teto sustentável |
| Margem | Receita menos custos atribuídos, tributos, taxas e provisões; separar contribuição de resultado total | Contribuição positiva por plano pago como alvo; não confundir com lucro da empresa |
| Retenção | Cancelamentos e renovações por coorte, motivos e utilização | Medir após lançamento; analisar mensalmente |
| Qualidade | Erros inesperados, latência, chamados, incidentes, recuperação | Metas internas da Fase 07; ajustar por evidências |

Cinco clientes Fundadores a R$ 79,90 representariam R$ 399,50/mês de receita bruta recorrente durante a promoção, caso todos contratassem. Não é previsão de venda, lucro ou garantia de cobertura de custos. A margem depende dos custos medidos, impostos, taxas e suporte. Não contratar integrações com base apenas em receita hipotética.

**Regra financeira:** calcular ponto de equilíbrio considerando custo fixo mensal, custo total dos gratuitos/trials e margem de contribuição média por pagante. Se a margem de contribuição for nula ou negativa, corrigir a oferta antes de escalar. Separar caixa da empresa e despesas pessoais; não comprometer despesas essenciais para financiar crescimento.

## 7. Governança de execução e atualização do plano

- Usar o Plano Mestre como documento de direção e um backlog rastreável para tarefas menores. Cada tarefa registra ID, fase, prioridade, dependências, escopo, critérios de aceite, estado, evidência, PR/commit e data de revisão.
- Estados sugeridos: não auditado, planejado, em andamento, bloqueado, em revisão, validado localmente, validado em homologação, aprovado para produção. Não marcar concluído apenas porque código foi gerado ou teste simulado passou.
- Revisão semanal: resultados, horas disponíveis, custos, riscos, bloqueios, próximos 1–3 objetivos. Reestimar datas quando necessário; reservar tempo para correções e manutenção.
- Em cada PR: declarar escopo, preservar comportamento aprovado, testar sucesso e falha, revisar segurança e regressões, documentar limitações e rollback. Proibir publicação automática de segredos e alterações comerciais não autorizadas.
- Em cada mudança de fase: registrar evidências, pendências, decisão humana e nova previsão. Quando a capacidade de trabalho for limitada, reduzir escopo não essencial, nunca controles de integridade e segurança.

## 8. Primeira ordem de trabalho para Codex/Claude

1. Conferir o repositório local `~/projects/NexoGestao`, estado do Git, main/remoto, branches e alterações não versionadas; não descartar trabalho existente.
2. Procurar documentos mestres vigentes e referências cruzadas; comparar este documento com o plano de evolução de 19/11 e documentos posteriores. Preservar histórico e decisões aprovadas; se houver divergência, registrar e solicitar decisão. Não sobrescrever um documento existente sem leitura e comparação.
3. Propor a inclusão/atualização de `docs/product/PLANO_MESTRE_NEXO.md` em branch documental separada, com links para o histórico e demais documentos. O caminho é sugestão, pois não foi encontrado um arquivo pelo nome PLANO_MESTRE na busca consultada; confirmar localmente.
4. Apresentar diff documental e solicitar aprovação antes do commit/push/PR. Não alterar código de produção, configurações, preços, assinaturas ou serviços externos nessa entrega.
5. Depois de aprovada a documentação, iniciar Fase 01 somente leitura. Entregar diagnóstico com evidências e proposta de PRs por prioridade; aguardar aprovação do primeiro escopo de correção.

## 9. Referências e limites desta versão

Referências consultadas nesta conversa (base técnica fixada quando possível):

- [Plano de evolução de 19/11/2026](https://github.com/machado470/NexoGestao/blob/5161945663e46eff843125067293a2a3beb9cd29/docs/product/PLANO_EVOLUCAO_NEXO_2026_11.md)
- [Estado do projeto](https://github.com/machado470/NexoGestao/blob/5161945663e46eff843125067293a2a3beb9cd29/docs/PROJECT_STATE.md) — documento histórico, revalidar a atualidade.
- [Auditoria de segurança](https://github.com/machado470/NexoGestao/blob/5161945663e46eff843125067293a2a3beb9cd29/docs/security-audit-remediation.md)
- [Ensaios de capacidade](https://github.com/machado470/NexoGestao/blob/5161945663e46eff843125067293a2a3beb9cd29/docs/audits/2026/2026-11-11-capacity-corrections.md)
- [Catálogo comercial padrão](https://github.com/machado470/NexoGestao/blob/5161945663e46eff843125067293a2a3beb9cd29/apps/api/src/common/commercial/default-plan-definitions.ts)
- [Reservas e consumo de materiais — PR #1196](https://github.com/machado470/NexoGestao/pull/1196)
- Revisão visual e decisões comerciais da conversa de 28/11/2026.

**Decisões pendentes:** aprovação formal de preços, limites pagos, prazo promocional, recorte de piloto, orçamento, metas de desempenho, privacidade/retenção, fornecedores e autorização comercial. As datas, limites e metas propostos são estimativas, não obrigações nem evidências de implementação. A busca do nome do Plano Mestre não retornou resultado; isso não prova ausência de documento equivalente. Não houve alteração de código, commit, push, deploy, novo ensaio técnico, compra de API ou cobrança real nesta elaboração.

**Princípio final:** construir → consolidar → validar → comercializar → reinvestir → expandir. O lançamento depende de evidência, não do calendário.


## 10. Expansão comercial, e-commerce e logística — decisão de 30/11/2026

**Estado:** escopo de planejamento aprovado pelo proprietário em 30/11/2026; implementação não autorizada por este documento. Referências funcionais: telas de ERP Olist e Central do Vendedor Shopee analisadas em conversa. Manter experiência, identidade Premium, arquitetura, isolamento e contratos próprios do Nexo; não copiar marcas ou layouts. Reutilizar módulos existentes. A expansão não altera automaticamente preços, cronograma, escopo mínimo do piloto ou portões G1–G6. Validar demanda e capacidade antes de cada incremento. Vincular a P09/P12 e aos novos P13–P15 do Plano Mestre do Produto.

### 10.1 Auditoria preliminar somente leitura (E0)

Baseline examinada: commit [8b20e081](https://github.com/machado470/NexoGestao/commit/8b20e081cd31c3f45309103ac296a416ae81f99d). Evidências de presença de código não equivalem a aprovação operacional; testes foram inspecionados, não executados. Inventário integral, estado do deploy, alterações locais e cobertura de API/UX ainda precisam ser revalidados antes de implementar.

| Capacidade | Evidência e classificação preliminar | Ação |
|---|---|---|
| Produtos, SKU e famílias | Prisma InventoryProduct: SIMPLE, PARENT, VARIANT, KIT, RAW_MATERIAL; SKU único por orgId, barcode, parentId, preço/custo em centavos, moeda, mínimo e saldo. API/BFF/UI de criação e busca existentes. | Reutilizar entidade; ampliar cadastro, edição, atributos e metadados sem duplicar catálogo. |
| Kits | InventoryKitComponent, InventoryKitWithdrawal; cálculo de disponibilidade pelo componente mais escasso descontando reservas; baixa com chave idempotente. | Preservar regras; ampliar composição/edição, custos históricos, reserva e cancelamento de vendas. |
| Estoque | StockMovement, StockReservation; reserva, liberação e consumo vinculados à ServiceOrder; unidades fracionárias de matéria-prima em milésimos. | Generalizar origem comercial com migrações compatíveis e contratos explícitos; avaliar depósitos, inventário e rastreabilidade. Não criar estoque paralelo. |
| Compras, pedidos, canais | Não localizados modelos específicos de Supplier, Warehouse, PurchaseOrder, SalesOrder ou Marketplace no schema inspecionado. | Auditar nomes alternativos e fluxos antes de abrir novos modelos; provável desenvolvimento novo. |
| Financeiro | Charge, Payment, PaymentRefund, Expense; cobrança ligada opcionalmente a O.S., idempotência e Outbox existentes. | Reutilizar autoridades financeiras; definir origem de venda, parcelas, repasses, estornos e conciliação. Separar dinheiro do cliente de assinatura SaaS. |
| Fiscal | FiscalDraft com vínculo a cliente/O.S.; preparação, não evidência de emissão autorizada. | Expandir por provedor e tipo documental, sob homologação e validação fiscal. |
| Dashboard | Contratos API/BFF de métricas, pagamentos e comparação semanal, alertas e fluxo de serviços. | Reusar componentes e métricas verificáveis; incluir read models de venda, ABC e monitor ao vivo sem estimar no frontend. |
| Testes | commerce.postgres.spec.ts contém casos de isolamento, idempotência, concorrência, estoque não negativo, reserva, consumo, kits, moeda e frações. | Executar em ambiente isolado e acrescentar regressões do novo ciclo de mercadorias. |

Evidências fixadas: [schema Prisma](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/prisma/schema.prisma), [serviço Commerce](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/apps/api/src/commerce/commerce.service.ts), [testes PostgreSQL](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/apps/api/src/commerce/commerce.postgres.spec.ts), [BFF Commerce](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/apps/web/server/routers/commerce.ts), [páginas Commerce](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/apps/web/client/src/pages/CommercePages.tsx), [BFF Dashboard](https://github.com/machado470/NexoGestao/blob/8b20e081cd31c3f45309103ac296a416ae81f99d/apps/web/server/routers/dashboard.ts).

### 10.2 Backlog de capacidades (22 frentes)

IDs ECOM-01–22 são referências de planejamento, não tickets implementados. Etapas e prioridades são propostas sujeitas à auditoria E0 e revisão de capacidade. Recursos opcionais devem ser configuráveis por segmento e direitos do plano, sem reduzir controles de segurança.

| ID | Frente e requisitos |
|---|---|
| ECOM-01 | Catálogo: tipos simples, pai/filho, kit, matéria-prima; SKU, GTIN/EAN, unidade, imagem, marca/categoria, preço normal/promocional, status, peso líquido/bruto, dimensões, volumes, embalagem, localização, prazo de preparação, mínimo/máximo, sob encomenda; busca/paginação/filtros e colunas configuráveis. Abas geral, complementar, ficha técnica, anúncios, variações, custos e adicionais; modo básico/avançado. |
| ECOM-02 | Conteúdo e variações: descrição, imagens ordenáveis, vídeo/link, tags, SEO, ficha técnica e atributos customizados; geração de combinações, edição individual em painel lateral e em massa; SKU, GTIN, preço, custo, imagem, peso e estoque por filho; herança explícita do pai. Importação/exportação CSV com prévia, validação e relatório de falhas. |
| ECOM-03 | Kits e insumos: SKU e preço próprios, composição por SKU e quantidade/unidade, custo pela soma de componentes, atualização sugerida de peso/preço; disponibilidade virtual pelo componente limitante, reserva/consumo atômicos e reversões; kit montado somente com transformação explícita e sem duplicar saldo. Prevenir ciclos. Unidades fracionárias e conversões exatas. |
| ECOM-04 | Estoque: físico, reservado e disponível por empresa/depósito; entradas/saídas, ajustes com motivo, transferências, inventário/contagem e divergências, mínimo/máximo, bloqueios e histórico; distinguir estoque vendável de avariado, quarentena e trânsito. |
| ECOM-05 | Compras e fornecedores: cadastro, múltiplos fornecedores por SKU, código do fornecedor, prazos/condições, ordem de compra, aprovações, recebimento parcial/total, conferência e vínculo com XML/contas a pagar; não duplicar entrada. |
| ECOM-06 | Custos e preços: histórico com vigência, saldo anterior/atual, impostos recuperáveis quando aplicáveis, custo de aquisição/médio, preço, margem e markup distintos, taxas/frete e promoções por canal; atualização em massa auditada, alerta de preço abaixo do custo; não reescrever margem histórica. |
| ECOM-07 | Pedidos de venda de mercadorias: origem, cliente, linhas de SKU, descontos, frete, moeda, pagamento, status, reserva, fulfillment parcial, cancelamento e vínculo financeiro. Não confundir O.S. com pedido; compartilhar catálogo, estoque e financeiro. |
| ECOM-08 | Anúncios e canais: vários anúncios por SKU/canal/conta, identificadores externos de anúncio e variação, mapeamento manual/assistido, publicação/edição quando API permitir, status e preços por canal, estoque central compartilhado. Distinguir anúncio de produto e campanha publicitária. |
| ECOM-09 | Conectores: avaliar Shopee, Mercado Livre, TikTok Shop, Amazon e outros por demanda, documentação, aprovação, escopos e custo. Ingestão de pedidos, sincronização de preço/estoque, webhooks autenticados, deduplicação, limites, retry/backoff, reconciliação/polling e fila de falhas; segredos criptografados, revogação, isolamento por conta/org, histórico e reprocessamento autorizado. |
| ECOM-10 | Fiscal: entrada XML com deduplicação, conferência e vínculo com compra; saída NF-e/NFC-e/NFS-e conforme operação, DANFE e XML, rejeição, consulta, cancelamento, devolução e contingência quando aplicável; NCM, CEST, origem, unidade tributável, conversão, IPI e demais campos exigidos, regras versionadas para IBS/CBS. Validar com contador/provedor e documentação oficial vigente; nunca exibir emissão simulada como autorizada. |
| ECOM-11 | Logística: fila de separação, leitura de código de barras, conferência, embalagem, checkout, etiquetas, transportadora, rastreio, prazo de despacho, entregas parciais, prova de envio e tratamento de exceções. |
| ECOM-12 | Pós-venda: troca, devolução parcial/total, motivo, inspeção, retorno ao estoque apenas se vendável, estorno/reembolso e documento fiscal pertinente; perguntas, mensagens e atendimento por canal quando suportados. |
| ECOM-13 | Financeiro e conciliação: contas a pagar/receber, baixa manual, parcelas, descontos, taxas, comissões, frete, repasses esperados/reais, chargeback e divergência por pedido; preservar moeda, eventos de reversão, competência/caixa e trilha de auditoria. |
| ECOM-14 | Monitor de vendas ao vivo para empresas clientes: faturamento, pedidos, unidades, compradores, ticket médio, metas, ranking top 5, comparação horária hoje/ontem, filtro período/canal/status, horário da última atualização, modo TV e alertas opcionais. Visitantes, cliques e conversão somente se autorizados e fornecidos pelo canal; mostrar indisponibilidade e defasagem. |
| ECOM-15 | Curva ABC para empresas clientes: contribuição acumulada A até referência de 80%, B próximos 15%, C últimos 5%; ordenar por contribuição decrescente, limites configuráveis e política explícita de item de fronteira, empates, devoluções, zero e valores negativos. Dimensões produto, SKU, anúncio, categoria, serviço, cliente, marketplace; filtros e métrica selecionável (faturamento, quantidade ou margem), detalhamento e exportação. Nunca somar anúncio e SKU como vendas distintas. |
| ECOM-16 | Dashboard comercial configurável: área de faturamento e ticket médio, rosca por canal, mapa agregado por UF, ranking de produtos, barras por horário, vendas x devoluções, funil CRM, metas, tendências, comparações equivalentes, filtros, drill-down e exportação; visão geral e detalhes. Usar dados reais, preservar identidade/tokens e mobile/desktop, acessibilidade e estados de vazio/erro. |
| ECOM-17 | Central analítica e publicidade: impressões, visitantes, cliques, CTR, conversão, fontes de tráfego, campanhas, investimento, CPA/ROAS e atribuição quando API fornecer dados; não inventar dados ausentes nem misturar períodos/métodos de atribuição. |
| ECOM-18 | Rentabilidade e reposição: margem de contribuição por SKU/canal, custo, taxas, frete, tributos, publicidade, devoluções e estoque parado; cobertura, giro, ruptura, lead time e sugestões de compra explicáveis; compras automáticas apenas com autorização e controles. |
| ECOM-19 | Rastreabilidade/WMS: lotes, validade, séries, endereço físico, FEFO quando aplicável, recebimento e picking por depósito, inventário e auditoria; implementação conforme segmento. |
| ECOM-20 | PDV e CRM comercial: venda presencial e caixa com abertura/fechamento/sangria/suprimento, formas de pagamento, comissões, oportunidade e pós-venda. Reutilizar clientes e financeiro; NFC-e somente homologada; offline como decisão futura com reconciliação. |
| ECOM-21 | Central de automações e saúde das integrações: status por conector, último sucesso, atraso, divergências, fila, falhas acionáveis, retries e reprocessamento seguro; regras de alerta, permissões, limitação de volume e auditoria. |
| ECOM-22 | Governança transversal: controles por plano e função, LGPD, dados/arquivos e exports autorizados, isolamento, logs redigidos, observabilidade, backup/restauração, rate limit, idempotência, concorrência, migrações não destrutivas, rollout e rollback; testes de contrato/E2E/visual/acessibilidade/carga. |

### 10.3 Ordem de execução e critérios de saída

- **E0 — Inventário e desenho (Fase 01):** confrontar ECOM-01–22 com main atual, código local, schema, migrations, API/BFF/UI, contratos, testes, rotas e documentação. Classificar por evidência (existente, parcial, novo provável, não verificado), dependência, prioridade, esforço e risco. Validar regras de reserva e baixa, financeiro, integrações e mercado. Entregar matriz e ADRs necessários; não editar código antes de aprovação do lote.
- **E1 — Base comercial:** após G2 e autorização de escopo, completar catálogo/estoque/custos (01–06), pedidos internos (07) e vínculos financeiros (13) sem integrar canais pagos. Implementar indicadores internos e ABC/monitor (14–16) quando a origem de vendas for confiável. Aceite: ciclo compra → recebimento → estoque → venda → reserva/baixa → cobrança/recebimento → cancelamento/devolução com valores e saldos reconciliados; jornada de serviços preservada.
- **E2 — E-commerce integrado:** após validar demanda e contratos, priorizar um marketplace piloto, 08–12, conciliação, métricas de canal e central de saúde (21); homologar fiscal e logística, 14–17 conforme dados disponíveis. Aceite: pedido externo entra uma vez; último SKU não é vendido duas vezes internamente; eventos duplicados/perdidos são reconciliados; falha parcial não gera nova cobrança ou baixa; despacho e devolução rastreáveis. Risco de overselling externo residual deve ser explicitado e mitigado (latência, buffer e reconciliação).
- **E3 — Escala e inteligência:** após G6 ou aprovação específica, 18–20 e expansão de canais/automação, conforme demanda, custos e retorno. ECOM-22 é transversal a todas as etapas. Sem data de entrega prometida; reestimar depois de E0, preservando lançamento de prestadores. Não contratar APIs, emitir documentos reais ou realizar cobrança real sem aprovação específica.

### 10.4 Cenários mínimos de QA e definição de pronto

1. SKU repetido na mesma empresa rejeitado; outra empresa isolada em API/BFF/arquivos/filas/export.
2. Produto pai não movimenta indevidamente saldo do filho; atributos e edição preservam identidade dos SKUs.
3. Última unidade com duas vendas concorrentes e uma reserva de O.S.: no máximo uma alocação válida; estoque não negativo.
4. Kit com componente insuficiente falha integralmente; cancelamento libera exatamente uma vez; estoque montado e virtual não duplicam unidades.
5. Recebimento parcial e XML repetido não duplicam entrada/custo/contas a pagar.
6. Pedido externo repetido, fora de ordem ou perdido: deduplicação, retry e reconciliação preservam pedido e valores.
7. Cobrança/baixa/estorno parcial e taxas do canal reconciliam sem misturar assinatura SaaS, moedas, caixa e competência.
8. Fiscal em homologação: rejeição/timeout/consulta/retry/cancelamento sem duplicar documento; sem emissão real não autorizada.
9. ABC, dashboard e monitor usam a mesma origem, período/status/moeda definidos, não duplicam vendas; métricas indisponíveis e última atualização são explícitas.
10. Expedição parcial/devolução, permissões, auditoria, falha de fila, restauração, rollback, regressão da jornada de serviços e responsividade aprovados com evidências.

Nenhuma capacidade é considerada entregue por constar no planejamento. Cada PR precisa de escopo, aceite, testes executados, evidência, impacto, migração/rollback, permissões e revisão. Não incluir fotos com dados operacionais de terceiros no repositório. A atualização de 30/11 é documental; não constitui auditoria integral, execução de testes, validação das APIs, compra, cobrança, deploy ou alteração de código.

### 10.5 Registro de execução — 30/11/2026

Primeiro lote executado na branch `claude/nexogestao-plano-mestre-v2-j88nvq` com baseline, auditoria E0 dirigida e evidências em [docs/audits/2026/2026-11-30-e0-matriz-execucao.md](../audits/2026/2026-11-30-e0-matriz-execucao.md).

| Item | Estado | Observação |
|---|---|---|
| E0 baseline (typecheck, API, Web, PostgreSQL, isolamento real, audit de dependências) | Validado localmente | Todos verdes antes e depois do lote |
| ECOM-07 Pedidos de venda (reserva, expedição, cancelamento) | Validado localmente | Reutiliza `StockReservation`/`StockMovement`; migração aditiva; cenário QA 3 e 4 da §10.4 cobertos por teste PostgreSQL |
| ECOM-15 Curva ABC por produto | Validado localmente | Origem = pedidos expedidos; cenário QA 9 parcialmente coberto (sem monitor/dashboard ainda) |
| ECOM-13 Cobrança a partir do pedido de venda | Validado localmente | Via `FinanceService.createCharge`; no máximo uma cobrança ativa por pedido (índice parcial); sem processamento de pagamento |
| Aprovação visual do proprietário e homologação | Pendente | Não implantado; sem merge |

PR #1246 mergeada na `main` (`2a7f6fa`).

**Lote de 30/11/2026** (branch `claude/plano-mestre-ecom05-ecom12`, detalhes nas §6–7 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-05 Fornecedores, ordens de compra e recebimento parcial | Validado localmente | Entrada só por recebimento; NF-e única por empresa; concorrência não excede o pedido; custo médio ponderado. Condição de pagamento e contas a pagar por recebimento definidas no F2 · Lote 7.1 (§16.29); lançamento aguarda a liberação da tesouraria |
| ECOM-12 Devoluções de pedidos expedidos | Validado localmente | Apenas vendáveis voltam ao estoque; kit devolve componentes; crédito sugerido sem movimentação financeira automática; ABC líquida de devoluções. Cenário QA 10 (devolução) parcialmente coberto |
| ECOM-14 Monitor de vendas do dia | Validado localmente | Origem e fórmulas explícitas; comparação com ontem até o mesmo horário calculada na API; métricas de tráfego indisponíveis declaradas |
| ECOM-04 Contagem, avariados e ajustes | Validado localmente | Mesma autoridade (`onHand` vendável, `damagedQuantity` avariado); ajustes nunca descobrem reservas; contagem com concorrência otimista; devoluções avariadas entram no saldo de avariados |
| ECOM-16 Indicadores comerciais (prévia `/commercial-insights`) | Validado localmente · **aguarda aprovação visual** | Registradas, expedidas, recebidas e devolvidas por datas próprias; série diária real; estoque vendável × avariado; ABC. Não altera o `/executive-dashboard` |
| ECOM-18 Sugestão de reposição explicável | Validado localmente | Demanda real por saídas de venda/O.S./kit líquidas de devoluções; prazo do fornecedor ativo; compras abertas descontadas; fórmula por item; nunca compra automaticamente |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Detalhes e evidências: §9–11 da matriz. Validação final após o último commit de código: typecheck, build, 103 migrações do zero sem drift, API 232 suítes/2007 testes, Web 1482 testes, integração real 36 suítes/247 testes.

PR #1247 mergeada na `main` (`a11ad4f`). Dependem de decisão do proprietário: integração dos indicadores ao `/executive-dashboard`, ADR de contas a pagar, marketplace piloto (ECOM-08/09) e provedor fiscal (ECOM-10).

**Lote de 01/12/2026** (branch `claude/plano-mestre-ecom02-ecom11`, detalhes nas §12–13 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-02 Variações por atributos e importação/exportação CSV | Validado localmente | Prévia obrigatória, tudo-ou-nada, só produtos novos e nunca saldos; exportação protegida contra injeção de fórmulas; combinações idempotentes |
| ECOM-11 Fila de separação e envios parciais | Validado localmente | Caminho único de envio sobre as reservas existentes (divisão da reserva no envio parcial); soma das reservas ativas = reservado; cancelamento bloqueado após envio; devolução limitada ao enviado |
| ECOM-01 Edição de produto e situação ativa/inativa | Validado localmente | SKU/tipo/saldos imutáveis; versão para concorrência; auditoria na mesma transação; inativação bloqueada com reservas, compras abertas ou variações ativas; inativos fora de novas operações |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 106 migrações do zero sem drift, API 234 suítes/2022 testes, Web 1485 testes, integração real 36 suítes/247 testes.

PR #1248 mergeada na `main` (`24e009c`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-ecom06-ecom19`, detalhes nas §15–16 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-06 Histórico de custo com vigência | Validado localmente | Somente inserção; integrado a cadastro, importação, variações, edição e recebimento; constraint trigger impede mudar custo sem histórico; margens históricas preservadas pelo custo gravado na venda |
| ECOM-19 Endereço físico por SKU e rota de separação | Validado localmente | Sem depósitos antes do ADR; edição auditada; CSV; rota em ordem natural com kits expandidos |
| ECOM-15 Exportação CSV da curva ABC | Validado localmente | Mesmo cálculo da tela; fórmulas neutralizadas; erro visível em falha |
| ECOM-15 Curva ABC por cliente | Validado localmente | Linha "sem cliente identificado" separada e sem classe; conciliação cliente × produto nas 3 métricas; agregação em SQL (≈18 ms para 6.000 linhas); CSV por dimensão |
| ECOM-21 Saúde da Outbox por empresa | Validado localmente | Somente leitura no Cockpit Operacional; interrompidos, atrasados, tentativas, último sucesso; filtros; payload nunca lido e erros sanitizados; ADMIN e isolamento |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código (detalhes nas §18–19 da matriz): typecheck, build, 109 migrações do zero sem drift, API 242 suítes/2065 testes, Web 1503 testes, integração real 36 suítes/247 testes.

PR #1250 mergeada na `main` (`7bc4244`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-catalog-categories-dimensions`, detalhes na §20 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-01 Categorias de produto | Validado localmente | Lista plana por empresa, nome único sem acento/caixa, criação idempotente, versão e auditoria, sem exclusão; FK composta impede categoria de outra empresa; CSV pelo nome |
| ECOM-01/11 Peso e dimensões | Validado localmente | Gramas e milímetros com CHECKs no banco (dimensões todas ou nenhuma); kg/cm na tela; estimativa de pacote na separação, sem inventar dados nem chamar transportadora |
| ECOM-15 Curva ABC por categoria | Validado localmente | Mesmo `classifyAbc`; variação herda a categoria do pai; "Produtos sem categoria" à parte e conciliação com o total por produto |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 110 migrações do zero sem drift, API 243 suítes/2074 testes, Web 1509 testes, integração real 36 suítes/247 testes.

PR #1251 mergeada na `main` (`3b1cef1`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-catalog-form-brand`, detalhes na §21 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-15 Categoria gravada na venda | Validado localmente | Trigger grava e imutabiliza a categoria da época; sem preenchimento retroativo; vendas antigas sem registro separadas das vendas novas sem categoria (estimadas pela categoria atual ou em linha própria); conciliação mantida |
| ECOM-01 Marca de produto | Validado localmente | Mesmo padrão das categorias (serviço base compartilhado), FK composta, auditoria, CSV pelo nome |
| ECOM-01 Formulário de novo produto | Validado localmente | Categoria, marca e embalagem opcionais; padrão de SKU do formulário corrigido (era ignorado pelo navegador) |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 112 migrações do zero sem drift, API 245 suítes/2081 testes, Web 1512 testes, integração real 36 suítes/247 testes.

PR #1252 mergeada na `main` (`030933f`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-kit-cost-price-history-stock-aging`, detalhes na §22 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-03 Custo calculado dos kits | Validado localmente | Derivado da composição pela autoridade de custos; zero ≠ desconhecido; kit incompleto sinalizado; venda de kit passa a gravar o custo da época (antes gravava 0) |
| ECOM-06 Histórico de preços com vigência | Validado localmente | Somente inserção com guardas no banco, vigência carimbada pelo banco (sem retroatividade), 5 caminhos integrados, consulta por data sem inventar histórico |
| ECOM-18 Estoque parado | Validado localmente | Parado × sem vendas × recém-cadastrado; valor imobilizado só com custo conhecido; regras sem dupla contagem; filtros, ordenação e CSV |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 113 migrações do zero sem drift, API 248 suítes/2098 testes, Web 1516 testes, integração real 36 suítes/247 testes.

PR #1253 mergeada na `main` (`a9a6143`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-order-edit-category-tree-product-content`, detalhes na §23 da matriz):

| Item | Estado | Observação |
|---|---|---|
| Integridade das margens (correção) | Validado localmente | Custo desconhecido nunca vira zero: indicador gravado na venda por trigger, imutável; kits só conhecidos com todos os componentes; registros antigos marcados só com evidência; margem conhecida + parte desconhecida informada e conciliada |
| ECOM-07 Edição de pedidos abertos | Validado localmente | Prévia, versão, idempotência, reservas ajustadas atomicamente (kits por componente), snapshots preservados; bloqueada após envio ou com cobrança ativa |
| ECOM-01 Hierarquia de categorias | Validado localmente | Até 5 níveis, sem ciclos (inclusive sob concorrência), inativação definida, caminho completo, filtro com subcategorias, ABC sem dupla contagem |
| ECOM-02 Conteúdo e ficha técnica | Validado localmente | Texto simples com limites no banco, ficha técnica ordenada separada dos atributos de variação, CSV compatível, formulário progressivo |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 117 migrações do zero sem drift, API 252 suítes/2124 testes, Web 1526 testes, integração real 36 suítes/247 testes.

Próximo lote recomendado (independente de aprovações pendentes): alteração controlada da composição de kits (com histórico de custo), consolidação hierárquica opcional e explicitamente separada na curva ABC por categoria, e herança de ficha técnica do pai para as variações na exibição. Continuam dependendo do proprietário: aprovação visual de `/commercial-insights`, ADR de contas a pagar, ADR de depósitos, limite de produtos por plano, fornecedor de frete, armazenamento de imagens, marketplace piloto, provedor fiscal e regras de promoção/preço por canal.

PR #1254 mergeada na `main` (`910bf75`).

**Lote de 01/12/2026** (branch `claude/plano-mestre-kit-revisions-abc-tree-spec-inheritance`, detalhes na §24 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-03 Composição versionada dos kits | Validado localmente | Revisões imutáveis com vigência do banco e baseline só por evidência; cada venda presa à revisão que reservou (cancelamento, expedição parcial, devolução, separação, edição de pedido, estoque parado); custo histórico pela revisão vigente; concorrência e idempotência; somente componentes simples, sem kits aninhados |
| ECOM-15 ABC hierárquica | Validado localmente | Visão em árvore opcional pela hierarquia atual (declarada como não histórica), próprio × consolidado, classe só nas principais, conciliação nas três métricas; visão analítica e CSV analítico intactos |
| ECOM-02 Herança da ficha técnica | Validado localmente | Ficha efetiva da variação calculada na leitura (pai como base, sobrescrita por nome canônico, restauração), sem cópia; atributos de variação, SKUs e CSV intactos |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: typecheck, build, 118 migrações do zero sem drift, API 256 suítes/2146 testes, Web 1535 testes, integração real 36 suítes/247 testes.

Próximo lote recomendado (§25): início do PDV nativo (ECOM-20) sobre a autoridade existente de pedidos de venda — sessão de caixa por operador (abertura, sangria, suprimento e fechamento com conferência), venda presencial como pedido com canal `POS` reservando e baixando estoque na finalização (kits pela revisão vigente, custo e categoria registrados como hoje), pagamentos múltiplos ligados ao financeiro existente, idempotência por venda e trilha de auditoria; sem NFC-e, sem TEF/maquininha e sem modo offline (decisões futuras com homologação). Continuam dependendo do proprietário: aprovação visual de `/commercial-insights`, ADR de contas a pagar, ADR de depósitos, limite de produtos por plano, fornecedor de frete, armazenamento de imagens, marketplace piloto, provedor fiscal e regras de promoção/preço por canal.

PR #1255 mergeada na `main` (`cfe0b9b`).

**Lote de 01/12/2026** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §25 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-20 PDV nativo — caixa por operador | Validado localmente | Abertura com fundo de troco, suprimento, sangria (nunca negativa, inclusive em corrida) e fechamento cego; esperado e diferença calculados e conferidos pelo banco; sessão fechada imutável; papéis operador × supervisor |
| ECOM-20 PDV nativo — venda presencial | Validado localmente | Pedido de venda canal POS reservado, expedido e pago na mesma transação (verificado no commit), pagamentos múltiplos com troco, idempotência, preço/desconto só para supervisor; aparece em pedidos, indicadores e curva ABC |
| Integração do PDV ao financeiro | Bloqueado (ADR) | `Charge` exige cliente e pagamento único igual ao valor; recebimentos ficam no caixa até a decisão |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: lint, typecheck, build, 119 migrações do zero sem drift, API 257 suítes/2153 testes, Web 1542 testes, integração real 36 suítes/247 testes.

Próximo lote recomendado (§26): completar o PDV sem dependências externas — estorno/cancelamento de venda no caixa (devolução com reembolso lançado na sessão e estoque pela rotina de devolução existente), seleção/cadastro rápido de cliente na tela, comprovante imprimível não fiscal e relatório por operador/período; em paralelo, ADR do financeiro do PDV (recebimentos como pagamentos sem cobrança ou cobrança com cliente opcional). Continuam dependendo do proprietário: NFC-e (provedor fiscal), TEF/maquininha, modo offline, aprovação visual de `/commercial-insights`, ADR de contas a pagar, ADR de depósitos, limite de produtos por plano, fornecedor de frete, armazenamento de imagens, marketplace piloto e regras de promoção/preço por canal.

PR #1256 mergeada na `main` (`197196e`).

**Lote de 01/12/2026 — §26** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §26 da matriz):

| Item | Estado | Observação |
|---|---|---|
| ECOM-20 Cliente opcional no PDV | Validado localmente | Somente clientes ativos da empresa, dados mínimos (nome e final do telefone), conferido no replay |
| ECOM-20 Comprovante não fiscal | Validado localmente | Só dados gravados, leitura pura, posse por sessão, impressão em bobina de 80 mm |
| Autoridade financeira única | Validado localmente | Venda do PDV nunca recebe cobrança (serviço + trigger); demais pedidos inalterados |
| ADR 0005 — integração financeira do PDV | Proposta, aguardando aprovação | Venda anônima, múltiplas formas, conciliação, reembolsos e estornos; mudanças no financeiro bloqueadas até a decisão |
| Correção de datas dos registros | Concluída | Datas de §6–§25 e dos lotes deste registro corrigidas pelo histórico do Git (UTC); pastas de migração mantidas (identificadores de ordem) |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: lint, typecheck, build, 120 migrações do zero sem drift, API 257 suítes/2156 testes, Web 1545 testes, integração real 36 suítes/247 testes.

Próximo lote recomendado (§27): depende da decisão sobre a ADR 0005. **Se aprovada a Fase 1:** reembolso de venda do PDV no caixa vinculado à devolução existente (uma devolução → no máximo um reembolso, dinheiro saindo de sessão aberta, Pix/cartão como pendente de confirmação), estorno de lançamento de caixa por compensação e leitura dos recebimentos do PDV nos relatórios do Financeiro. **Independente da ADR:** cadastro rápido de cliente no PDV, dados da empresa no comprovante e relatório de caixa por operador/período. Continuam dependendo do proprietário: NFC-e, TEF/maquininha, modo offline, aprovação visual de `/commercial-insights`, ADRs de contas a pagar e depósitos, limite de produtos por plano, frete, imagens, marketplace piloto e promoções por canal.

PR #1257 mergeada na `main` (`bd437ee`). **ADR 0005 aceita pelo proprietário: opção C em duas fases; autorizada somente a fase 1.**

**Lote de 01/12/2026 — §27** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §27 da matriz):

| Item | Estado | Observação |
|---|---|---|
| Recebidos do PDV no Financeiro e no resultado mensal | Validado localmente | Composição somente leitura por origem (cobranças × PDV); reembolsos pendentes informados e não deduzidos; sem dupla contagem; `Charge`/`Payment` intactos |
| Reembolsos compensatórios | Validado localmente | ADMIN/MANAGER; ligados à devolução; ≤ valor devolvido e ≤ pago na forma; dinheiro só de caixa aberto; Pix/cartão com confirmação manual |
| Estornos de lançamento de caixa | Validado localmente | Compensação única de suprimento/sangria em caixa aberto, mesmo valor, nunca negativo |
| Falha intermitente `privacy-exports` | Corrigida | Ciclo do agendador de execução aguardado no desligamento; investigação na §27 |
| Carteira do Financeiro com cobrança de pedido | Corrigida | Contrato do BFF aceita `salesOrderId` (defeito anterior, exposto na validação) |
| ADR 0005 fase 2 | Não iniciada | Razão de recebimentos, backfill e conciliação com adquirentes aguardam novo lote |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: lint, typecheck, build, 121 migrações do zero sem drift, API 259 suítes/2165 testes, Web 1551 testes, integração real 36 suítes/247 testes (2 execuções).

Próximo lote recomendado (§28), sem iniciar a fase 2 da ADR 0005: relatório de caixa por operador/período com reembolsos e estornos, dados da empresa no comprovante (e comprovante de reembolso), cadastro rápido de cliente no PDV e alertas de reembolsos pendentes antigos. A fase 2 (razão de recebimentos e conciliação) depende de autorização explícita. Continuam dependendo do proprietário: NFC-e, TEF/maquininha, modo offline, aprovação visual de `/commercial-insights`, ADRs de contas a pagar e depósitos, limite de produtos por plano, frete, imagens, marketplace piloto e promoções por canal.

PR #1258 mergeada na `main` (`9b87cc4`). **Fase 2 da ADR 0005 autorizada pelo proprietário.**

**Lote de 01/12/2026 — §28** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §28 da matriz):

| Item | Estado | Observação |
|---|---|---|
| Razão único de recebimentos | Validado localmente | Entrada imutável por documento (cobranças, estornos, PDV), na mesma transação, verificada no banco; sem duplicidade |
| Backfill verificado | Validado localmente | Idempotente, só com documentos verificados; `nexo_dev` 1/1 e base de testes 40/40 empresas conciliadas |
| Conciliação paralela e troca dos KPIs | Validado localmente | KPIs só passam ao razão por ADMIN com conciliação integral sem divergência; divergência bloqueia e é auditada; rollback imediato para os documentos |
| Liquidação manual Pix/cartão e taxas | Validado localmente | Taxa, líquido, data do crédito e referência; uma ativa por recebimento; anulação auditada |
| Relatório bruto × recebido × reembolsos × taxas × líquido | Validado localmente | Por origem e moeda, tela `/financial-ledger` |
| Conciliação automática com adquirentes | Não iniciada | Exige integração externa e decisão do proprietário |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação |

Validação após o último commit de código: lint, typecheck, build, 122 migrações do zero sem drift, API 260 suítes/2171 testes, Web 1559 testes, integração real 36 suítes/247 testes (2 execuções).

Próximo lote recomendado (§29): consolidar o uso do razão — migrar para ele, também com conciliação prévia, os indicadores do dashboard executivo e o total gasto por cliente; exportação CSV do razão e das liquidações para o contador; alerta de recebimentos não liquidados há mais de N dias e de reembolsos pendentes antigos; relatório de caixa por operador/período. Dependem do proprietário: conciliação automática com adquirentes (integração externa), NFC-e, TEF, modo offline, aprovação visual de `/commercial-insights`, ADRs de contas a pagar e depósitos, limite de produtos por plano, frete, imagens, marketplace piloto e promoções por canal.


PR #1259 mergeada na `main` (`faa5526`); V2.2 documental integrada pela PR #1260 (`2a9f657`).

**Lote de 02/12/2026 — §29: auditoria financeira ponta a ponta e endurecimento** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §29 da matriz e no [relatório da auditoria](../audits/2026/2026-12-02-auditoria-financeira-e2e.md)):

| Item | Estado | Observação |
|---|---|---|
| Auditoria dos PRs #1256–#1259 | Validado localmente | O.S., pedido de venda, PDV anônimo, pagamento misto, devoluções, reembolsos, estornos, liquidação, concorrência, replays e isolamento em PostgreSQL real; 0 P0, 1 P1, 6 P2 — todos corrigidos com teste de regressão |
| Integridade do razão | Validado localmente | Entradas únicas, na mesma transação, imutáveis; backfill idempotente; conciliação também por forma de pagamento e moeda |
| Migração com histórico e rollback | Validado localmente | 24 meses fictícios: 311 entradas de backfill, MATCHED em 25 meses; rollback sem perda e reativação ensaiados, scripts versionados |
| Fuso da empresa | Corrigido | Receita por mês (documentos, razão, PDV), mês corrente e gráfico do painel no fuso da empresa (antes UTC/servidor) |
| Painel executivo e total gasto (AUD-20) | Parcial — corrigido | Passam a incluir o PDV e coincidem com o razão enquanto a conciliação estiver MATCHED; leitura direta pela chave do razão segue como próximo passo |
| Taxas e líquido (AUD-22) | Validado localmente | Bruto × recebido × reembolsos × taxas × líquido por origem e moeda testado; resultado mensal segue sem deduzir taxas (decisão contábil pendente) |
| Centro do cliente | Corrigido (P1) | Voltava "Não foi possível carregar" para qualquer cliente com cobrança (contrato do BFF sem `salesOrderId`) |
| Monitor comercial (AUD-21) e diagnósticos (AUD-33) | Sem alteração | Riscos P3 documentados no relatório |
| Aprovação visual e homologação | Pendente | Sem merge e sem implantação; critérios de prontidão no relatório |

Validação após o último commit de código: lint, typecheck, build, 122 migrações do zero sem drift (4 bancos), API 261 suítes/2179 testes, Web 1562 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED.

Próximo lote recomendado (§30): ler o painel executivo e o total gasto pela chave do razão (com conciliação prévia), alinhar as janelas semanais ao fuso da empresa, alerta de conciliação divergente e de recebimentos não liquidados, exportação CSV do razão e das liquidações para o contador e relatório de caixa por operador/período. Dependem do proprietário: homologação com cópia anonimizada e os critérios de prontidão do relatório, conciliação automática com adquirentes, NFC-e, TEF, modo offline e os demais itens já listados.

PR #1261 mergeada na `main` (`8ea207c`).

**Lote de 02/12/2026 — §30: estabilização financeira e preparação para produção** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §30 da matriz e no [checklist de homologação e produção](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md)):

| Item | Estado | Observação |
|---|---|---|
| R1 — semana no fuso da empresa | Corrigido | Painel executivo: semana de domingo 00:00 local (seguro no horário de verão) |
| R2 — moedas | Corrigido | Só a moeda da empresa é somada; outras moedas à parte, sem conversão, com aviso na tela |
| R5 — painel e total gasto pela autoridade (AUD-20) | Validado localmente | Painel, total gasto, Financeiro e resultado mensal leem a fonte escolhida (documentos ou razão) e comparam com a outra em paralelo; valores idênticos nas duas fontes em PostgreSQL real; divergência sinalizada, nunca troca automática |
| R6 — vendas × recebimentos (AUD-21) | Preservado | Pedido faturado e não pago não altera recebimentos (teste) |
| Monitor do razão | Validado localmente | Gatilhos de gravação/guarda, conciliação e falhas de gravação; verificação a cada 30 min; alerta e resolução auditados só na mudança de estado; ciclo com os scripts de rollback/reativação ensaiado |
| Rollback e histórico | Preservado | Fonte dos KPIs volta aos documentos de imediato; scripts versionados; nenhum registro financeiro apagado ou alterado; sem migração nova |
| R3/R4 — adquirentes | Dependência externa | Conciliação automática de extratos/repasses e taxas de estorno exigem integração e decisão do proprietário |
| Homologação e produção | Pendente | Checklist pronto; sem merge e sem implantação |

Mudança de semântica: `paidRevenueInCents` do painel passa a ser recebido líquido (antes: valor das cobranças PAID).

Validação após o último commit de código: lint, typecheck, build, 122 migrações do zero sem drift (4 bancos), API 265 suítes/2202 testes, Web 169 arquivos/1567 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED; navegador: 60 combinações sem rolagem horizontal nem erros, valores iguais aos da §29.

Próximo lote recomendado (§31): executar o checklist em homologação com cópia anonimizada; exportação CSV do razão e das liquidações para o contador; alerta de recebimentos não liquidados há mais de N dias e de reembolsos pendentes antigos; relatório de caixa por operador/período; janela "hoje" dos alertas do painel no fuso da empresa. Dependem do proprietário: homologação e aprovação visual, conciliação automática com adquirentes (R3/R4), NFC-e, TEF, modo offline e os demais itens já listados.

PR #1262 mergeada na `main` (`250be3c`).

**Lote de 02/12/2026 — §31: relatórios financeiros e consolidação operacional** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §31 da matriz e na seção 9 do [checklist de homologação e produção](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md)):

| Item | Estado | Observação |
|---|---|---|
| CSV do razão e das liquidações para o contador (AUD-24) | Validado localmente | Mês ou intervalo (até 366 dias), data no fuso da empresa, valor com sinal, liquidação/taxa/líquido; soma = líquido do razão; à prova de fórmulas; lotes por chave; limite de 50.000 linhas; exportação auditada |
| Alertas de liquidação atrasada e reembolso pendente | Validado localmente | Limites por empresa (padrão 7 e 3 dias, 1–365 garantido no banco), editáveis só por ADMIN, mudança auditada; valores por moeda |
| Relatório de caixa por operador e período (ECOM-20) | Validado localmente | Vendas, formas, troco, suprimentos/sangrias, estornos, reembolsos em dinheiro e das vendas, esperado/contado/diferença; por moeda, operador e sessão (paginado); conferência com o razão; CSV auditado |
| Alertas "hoje" do painel no fuso da empresa | Corrigido | Resíduo da §30 |
| Autoridade, moedas e histórico | Preservado | Relatórios só leem; nada convertido entre moedas; nenhum registro financeiro alterado (migração nova só para os limites de alerta) |
| Ensaio de homologação sintético | Validado localmente | Banco isolado, 30.000 pagamentos e 60 sessões fictícias: CSV em ~3 s conferido com o razão, isolamento, alertas iguais à contagem direta, diferenças de caixa exatas, MATCHED |
| Homologação e produção | Bloqueado | Aguardam aprovação explícita do proprietário |

Validação após o último commit de código: lint, typecheck, build, 123 migrações do zero sem drift (4 bancos), API 267 suítes/2216 testes, Web 170 arquivos/1573 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED; navegador sem rolagem horizontal nem erros (320/390/1440 px, claro/escuro).

Próximo lote recomendado (§32): executar o checklist em homologação com cópia anonimizada (após aprovação); envio periódico dos arquivos e alertas (e-mail/notificação, com preferências — AUD-24 completo); diagnósticos alinhados às regras do razão (AUD-33); tratamento contábil das taxas no resultado mensal (AUD-22, decisão do proprietário). Dependem do proprietário: homologação e aprovação visual, conciliação automática com adquirentes (R3/R4), NFC-e, TEF, modo offline.

PR #1263 mergeada na `main` (`9d07fc2`).

**Lote de 02/12/2026 — §32: automação financeira e consolidação dos diagnósticos** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §32 da matriz e na seção 10 do [checklist de homologação e produção](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md)):

| Item | Estado | Observação |
|---|---|---|
| Relatórios financeiros agendados (AUD-24) | Validado localmente | Diário/semanal/mensal no fuso da empresa, conteúdo configurável, destinatários ADMIN/MANAGER com preferências por canal; enfileirado na Outbox existente e entregue por consumidor interno (nunca webhook) como notificação no app; idempotente por período, conteúdo congelado entre tentativas, sem envio retroativo |
| Alertas imediatos do razão | Validado localmente | Transição do monitor (§30) notifica só quem optou, na mesma transação da auditoria |
| E-mail | Desligado | Porta de envio com implementação desligada; preferência registrada como `EMAIL_DISABLED`; nada sai do sistema |
| Diagnósticos pela autoridade de recebimentos (AUD-33) | Validado localmente | Divergência de conciliação, gravação desligada/falhas, liquidações atrasadas e reembolsos pendentes nos diagnósticos e sinais operacionais, por moeda e por empresa |
| Taxas no resultado mensal (AUD-22) | Proposta | [ADR 0006](../architecture/adr/0006-fees-in-monthly-financial-result.md): opções A–D, recomendação B; **nenhuma regra alterada**, aguarda decisão do proprietário |
| Registros e contratos | Preservado | Migração nova só cria agenda, destinatários, execuções e entregas; nenhum registro financeiro ou contrato existente alterado (campos novos são aditivos) |
| Homologação e produção | Bloqueado | Aguardam aprovação explícita do proprietário |

Validação após o último commit de código: lint, typecheck, build, 124 migrações do zero sem drift (4 bancos), API 269 suítes/2234 testes, Web 171 arquivos/1577 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED; navegador sem rolagem horizontal nem erros (320/390/1440 px, claro/escuro).

Próximo lote recomendado (§33): decisão do proprietário sobre a ADR 0006 e, se aprovada, implementação aditiva das taxas no resultado; correção do acúmulo de taxas anuladas no resumo do razão; papéis de `/internal/operational-signals`; executar o checklist em homologação com cópia anonimizada (após aprovação). Dependem do proprietário: homologação e aprovação visual, provedor de e-mail, conciliação automática com adquirentes (R3/R4), NFC-e, TEF, modo offline.

PR #1264 mergeada na `main` (`07a5eff`).

**Lote de 03/12/2026 — §33: taxas anuladas no razão, permissões dos sinais operacionais e revisão da ADR 0006** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §33 da matriz e na seção 11 do [checklist de homologação e produção](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md)):

| Item | Estado | Observação |
|---|---|---|
| Taxas anuladas no resumo do razão | Corrigido | Anulação vira lançamento inverso no mês da anulação; meses passados não mudam mais; campos aditivos; sem mês = liquidações ativas (como antes) |
| Arquivo de liquidações do contador | Corrigido | Colunas de efeito com sinal no fim e linhas de anulação de outro período; soma = taxas do resumo do mês |
| Permissões de `/internal/operational-signals` | Corrigido | Papéis explícitos (mesmo conjunto efetivo); sinais financeiros só para ADMIN/MANAGER (antes STAFF/VIEWER viam valores); empresa só da sessão; a nota da §32 ("só ADMIN") estava errada |
| ADR 0006 (AUD-22) | Proposta revisada | Consequências práticas da opção B medidas em ensaio; **resultado mensal inalterado** até aprovação |
| Regressões financeiras | Verificado | Suítes completas, integração real, conciliação, ensaio sintético (6.000 recebimentos, 600 anulações) e bancos locais sem mudança de meses |
| Autoridade financeira e registros | Preservado | Sem migração; nenhum registro alterado; nenhuma mudança de fonte de KPI |
| Homologação e produção | Bloqueado | Critérios C1–C8 e roteiro 11.1–11.11 prontos; aguardam aprovação explícita |

Validação após o último commit de código: lint, typecheck, build, 124 migrações do zero sem drift (4 bancos), API 270 suítes/2239 testes, Web 171 arquivos/1578 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED; navegador sem rolagem horizontal nem erros (320/390/1440 px, claro/escuro).

Próximo lote recomendado (§34): decisão do proprietário sobre a ADR 0006 e, se aprovada, implementação aditiva das taxas no resultado mensal; revisão dos aliases `OPERADOR`/`FINANCEIRO` em `/dashboard/*` e `/governance/*` (dados financeiros por papel); roteiro da seção 11 em homologação após aprovação. Dependem do proprietário: homologação e aprovação visual, provedor de e-mail, conciliação automática com adquirentes (R3/R4), NFC-e, TEF, modo offline.

PR #1265 mergeada na `main` (`40a817c`).

**Lote de 02/12/2026 — §34: permissões do painel e da governança, aliases de papéis e ADR 0006 opção B** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §34 da matriz e na seção 12 do [checklist de homologação e produção](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md)):

| Item | Estado | Observação |
|---|---|---|
| Permissões de `/dashboard/*` | Corrigido | STAFF/VIEWER recebiam valores financeiros pela API (a tela só escondia); agora os valores vêm `null` com `financialDataRestricted`; relatórios ADMIN com usuário ativo |
| Permissões de `/governance/*` | Corrigido | Leitura tinha só JWT (CONTRACTOR e inativos liam); agora papéis explícitos e usuário ativo da empresa; ações de cobrança só ADMIN/MANAGER (STAFF disparava lembretes) |
| Aliases `OPERADOR`/`FINANCEIRO` | Removidos | Investigados em todo o backend; nenhuma rota os exige; tokens com esses papéis recebem 403; `Person.role` (cargo) não é afetado |
| ADR 0006 (AUD-22) | **Aceita (opção B) e implementada** | Decisão do proprietário: taxas pela data da liquidação; resultado depois de taxas como indicador principal, preservando o anterior; anulação como lançamento inverso no mês da anulação; estornos/chargebacks e fechamento contábil formal para etapas futuras |
| Resultado mensal | Implementado | Campos aditivos (`feesMonth`, `feesByOrigin`, `netMonthlyResultAfterFees`…); mesmo cálculo do resumo do razão (função única); só moeda da empresa; tela do razão com depois/antes de taxas |
| Painel executivo e Financeiro | Preservado | Sem mudança de números |
| Autoridade financeira e registros | Preservado | Sem migração; nenhum registro alterado; nenhuma mudança de fonte de KPI |
| Homologação e produção | Bloqueado | Roteiro da seção 12 pronto; aguarda aprovação explícita |

Validação após o último commit de código: lint, typecheck, build, 124 migrações do zero sem drift (4 bancos), API 272 suítes/2262 testes, Web 172 arquivos/1589 testes, integração real 36 suítes/247 testes (2 execuções), conciliação dos bancos locais 41/41 MATCHED; ensaio sintético (4.650 recebimentos, 450 anulações) com meses passados idênticos e resultado = razão; navegador sem rolagem horizontal nem erros (320/390/1440 px, claro/escuro) e STAFF sem valores no painel.

Próximo lote recomendado (§35): roteiro das seções 11 e 12 em homologação após aprovação de implantação; decisão sobre estornos/chargebacks (R4) e fechamento de mês formal; revisão de integrações externas que usassem papéis `OPERADOR`/`FINANCEIRO`. Dependem do proprietário: homologação e aprovação visual, provedor de e-mail, conciliação automática com adquirentes (R3/R4), NFC-e, TEF, modo offline.

PR #1266 mergeada na `main` (`e5fd413`).

**Lote de 02/12/2026 — §35: histórico das despesas recorrentes, moedas no resultado mensal, permissões e proposta de chargeback/fechamento** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §35 da matriz, seção 13 do [checklist](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md) e [ADR 0007](../architecture/adr/0007-chargebacks-and-monthly-closing.md))

| Item | Estado | Observação |
|---|---|---|
| Despesa recorrente encerrada | Corrigido | Antes sumia de todos os meses; agora conta até o mês do encerramento (`endedAt`, migração aditiva); reativar encerrada → 409 |
| Despesas em outra moeda | Corrigido (R2) | Fora do resultado em BRL, mostradas à parte; única diferença histórica medida nos bancos locais |
| Relatórios executivos | Corrigido | Sem CONTRACTOR; usuário ativo |
| Inventário de permissões | Implementado | 287 rotas verificadas automaticamente (papéis canônicos, rotas financeiras só ADMIN/MANAGER) |
| Aliases `OPERADOR`/`FINANCEIRO` | Compatível | Nunca existiram no banco; sessão confere o papel persistido |
| Chargeback (R4) e fechamento mensal | **Proposta** (ADR 0007) | Medido: estornos, anulações e arquivamento não mudam meses encerrados; lançamentos retroativos e fuso mudam. 6 decisões pendentes |
| Homologação | Procedimento pronto | Fotografia/comparação de meses (`financial-month-snapshot.js`); implantação bloqueada até aprovação |

Próximo lote recomendado (§36): decisões da ADR 0007 (chargeback, fechamento, G3–G6) e execução da seção 13 do checklist em homologação após aprovação.

PR #1267 mergeada na `main` (`78b82aa`).

**Lote de 02/12/2026 — §36: lacunas G1–G6 da ADR 0007 (correções seguras)** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §36 da matriz, seção 14 do [checklist](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md) e [ADR 0007](../architecture/adr/0007-chargebacks-and-monthly-closing.md), que **continua proposta**)

| Item | Estado | Observação |
|---|---|---|
| G1 Chargeback | Registrado, **sem efeito contábil** | Webhook `charge.dispute.*` grava a contestação (migração aditiva, idempotente, concorrente); aviso nos alertas do razão. Lançar a perda depende da decisão 1 |
| G2 Lançamentos retroativos / fuso | Detectados | Auditoria antes/depois de despesas; relatório "Lançamentos que alteram meses anteriores". Fechamento depende da decisão 2 |
| G3 Saúde financeira | Comparada | Resultado oficial e diferenças com causa ao lado dos números próprios; unificar depende da decisão 3 |
| G4 Estorno integral sem liquidação | Marcado | Alerta mostra o estornado; regra de encerramento depende da decisão 4 |
| G5 Recorrentes antigas | Medidas | Contagem no resultado mensal e script de simulação; preencher depende da decisão 5 |
| G6 Linha do tempo | **Resolvido** | Valores só para ADMIN/MANAGER (regra da §34) |
| G7 Workspace do cliente | Novo achado | Valores para STAFF/VIEWER; decisão 7 |
| Inventário de permissões | Corrigido | 402 rotas (antes lia só `*.controller.ts`: 287); nenhuma rota mudou de papel |
| Histórico | Preservado | Fotografias `main` × branch: 533 empresa-mês, 0 diferenças; 41/41 MATCHED |

Validação: lint, typecheck, build, 126 migrações do zero sem drift (4 bancos), API 278 suítes/2300 testes, Web 172 arquivos/1594 testes, integração real 36 suítes/247 testes (2 execuções), ensaios sintéticos 33–35 `ok: true`.

Próximo lote recomendado (§37): decisões 1–5 e 7 da ADR 0007 e seção 14 do checklist em homologação após aprovação.

PR #1268 mergeada na `main` (`25caf71`).

**Lote de 02/12/2026 — §37: exposição financeira entre papéis (G7), preparação da ADR 0007 e AUD-35/39** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §37 da matriz, seção 15 do [checklist](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md) e [ADR 0007](../architecture/adr/0007-chargebacks-and-monthly-closing.md), que **continua proposta**)

| Item | Estado | Observação |
|---|---|---|
| G7 Workspace do cliente | **Corrigido** | Regra já aprovada na §34: STAFF/VIEWER/CONTRACTOR sem cobranças, total gasto e valores da linha do tempo; tela mostra "Financeiro indisponível" |
| Auditoria das 402 rotas | **6 vazamentos corrigidos** | Resumo operacional e risco do cliente, OS (valor da cobrança), saldo na tela, guarda de papel nos procedimentos financeiros do BFF; risco do cliente sem CONTRACTOR e 404 entre empresas |
| Permissões pendentes | P1–P6 | Contagens de cobranças, preços de OS/orçamento, linha do tempo e risco de pessoas para CONTRACTOR, plano/assinatura, notificações antigas: decisão do proprietário |
| ADR 0007 decisões 1–5 | Preparadas, **não ativadas** | Contratos puros, simulações e testes em PostgreSQL; análise de impacto nos bancos locais; recuperação das recorrentes antigas só com relatório aprovado (fingerprint) e aprovação explícita |
| AUD-35 Sentry | **Concluído** | Eventos sem credenciais, corpo, dados pessoais, valores e e-mail |
| AUD-39 BFF × API | **Concluído** | Toda chamada do BFF existe no inventário; financeiras só ADMIN/MANAGER |
| Histórico | Preservado | Fotografias `main` × branch: 533 empresa-mês, 0 diferenças; 41/41 MATCHED |

Validação: lint, typecheck, build, Prisma válido (126 migrações, sem drift), API 283 suítes/2326 testes, Web 173 arquivos/1606 testes, integração real 36 suítes/247 testes (2 execuções), ensaios sintéticos 33–35 `ok: true`.

Próximo lote recomendado (§38): decisões 1–5 da ADR 0007 e P1–P6; seções 14–15 do checklist em homologação após aprovação.

PR #1269 mergeada na `main` (`8844db0`).

**Lote de 02/12/2026 — §38: matriz de acesso P1–P6, proposta definitiva da ADR 0007 e prontidão para lançamento** (branch `claude/nexogestao-plano-mestre-v2-j88nvq`, detalhes na §38 da matriz, seção 16 do [checklist de homologação](../audits/2026/2026-12-02-checklist-homologacao-producao-financeiro.md), [matriz de acesso por papel](../audits/2026/2026-12-02-matriz-acesso-por-papel.md) e [checklist do primeiro cliente pagante](../audits/2026/2026-12-02-checklist-lancamento-primeiro-cliente.md))

| Item | Estado | Observação |
|---|---|---|
| P1–P6 | **Proposta com contratos e testes** | Quatro classes de dado (financeiro, comercial, operacional, administrativo); exposição atual medida nos controladores reais; nenhuma permissão alterada |
| ADR 0007 | **Proposta definitiva** | Decisões 1–5 (+1b, 1c, 2b) com recomendação, alternativas e plano de ativação; concorrência, reprocessamento, falha parcial, reversões, isolamento e histórico validados; contrato de fechamento corrigido; `ADR0007_RULES_ACTIVE = false` |
| Prontidão para lançamento | **Classificada** | Todas as pendências do Plano classificadas; bloqueadores B1–B8 e decisões D1–D6 para o primeiro cliente pagante |
| Correções desbloqueadas | **Aplicadas** | `POST /exceptions` só ADMIN; demonstração só em empresa sem movimento (AUD-02, parcial); e-mail fora do log |
| Histórico | Preservado | Fotografias `main` × branch: 611 meses por empresa, 0 diferenças; 47/47 MATCHED |

Validação: lint, typecheck, build, Prisma válido (126 migrações, sem drift em 3 bancos), API 287 suítes/2350 testes, Web 173 arquivos/1606 testes, integração real 36 suítes/247 testes (2 execuções), ensaios sintéticos 33–35 `ok: true`.

Próximo lote recomendado (§39): implementar as decisões aprovadas (D1–D3) e preparar a homologação controlada (D5), executando as seções 13–16 do checklist.

## 11. Expansão estratégica e continuidade — decisão de 01/12/2026 (V2.2)

Aprovada pelo proprietário a incorporação da auditoria estratégica ao Plano Mestre existente, sem reiniciar o desenvolvimento, interromper lotes ativos ou autorizar antecipadamente a implementação de novas funcionalidades. A seção 10, a matriz ECOM-01–22, os IDs históricos, as ADRs e os critérios de saída das fases 01–09 permanecem válidos. Esta seção complementa, não substitui, o plano; não constitui outro roadmap concorrente.

### 11.1 Base, rastreabilidade e reconciliação

- Origem: dez rodadas de auditoria estática de 01/12/2026, referência histórica `faa5526`, com 50 achados (AUD-01–50). O inventário inicial relatou 2.289 arquivos e 54 diretórios de módulos de API; esses números são históricos, não uma medição atual.
- Os achados incluem riscos, lacunas, dependências, restrições deliberadas e estruturas reaproveitáveis; não equivalem a 50 bugs confirmados. Revalidar cada item na main atual e nos PRs em curso, com referência ao arquivo/linha, teste, PR e SHA antes de abrir trabalho de implementação. Não inferir funcionamento em produção pela mera presença de código.
- Fonte de continuidade: §10.5 e [matriz ECOM](../audits/2026/2026-11-30-e0-matriz-execucao.md). Na base documental consultada, §28 já registra razão único, backfill conciliado e liquidação manual; §29 recomenda migração dos KPIs do dashboard e do total gasto pelo cliente, exportação e alertas. AUD-20–22 e AUD-33 devem ser reconciliados com esse avanço, não reimplementados em paralelo.
- Para cada AUD/EXP registrar: estado (a revalidar, já coberto, parcial, confirmado, planejado, bloqueado, em andamento, validado localmente, homologado ou aprovado para produção), prioridade P0–P3 justificada, fase/ECOM/ADR/PR relacionada, dependências, evidência e próximo passo. Quando duplicado, vincular ao ID canônico, sem apagar o registro histórico. P0 confirmado (exposição indevida, perda/corrupção financeira ou isolamento comprometido) exige contenção e decisão explícita de repriorização.
- A auditoria histórica é evidência de investigação, não de testes novos. As prioridades abaixo são propostas condicionadas à confirmação; nenhuma ativação de APIs, migração, merge ou deploy fica autorizada por esta aprovação documental.

### 11.2 Matriz de achados históricos (AUD-01–50)

| ID | Registro histórico | Encaminhamento inicial (a revalidar) |
|---|---|---|
| AUD-01 | Automações genéricas desativadas | F09; preservar bloqueio até governança e testes |
| AUD-02 | Isolamento do sandbox de demonstração não garantido | F07/F08; testar isolamento antes de abrir piloto. **§38: confirmado — a demonstração grava cobrança paga e envia WhatsApp dentro da empresa real; agora só roda em empresa sem movimento financeiro, uma vez (testes em PostgreSQL). Demo em empresa separada e sem envio externo: decisão D3 (bloqueador B3)** |
| AUD-03 | Despesas sem vínculo estruturado com fornecedor | F04; cruzar ECOM-05 e ADR de contas a pagar |
| AUD-04 | Código original do NexoAgent recuperado | Reaproveitar na F09; verificar aderência atual |
| AUD-05 | Telemetria global bloqueada deliberadamente | F07; manter restrição, privacidade por desenho. **§38: aviso de e-mail não enviado deixou de registrar o endereço no log** |
| AUD-06 | Configurações com valores fixos | F02/F05; verificar fontes canônicas |
| AUD-07 | Central de pendências limitada | F03/F04; reaproveitar componentes |
| AUD-08 | Painel administrativo completo não confirmado | F05/F06; mapear capacidades existentes |
| AUD-09 | Funil SaaS sem visão consolidada | F05/F06; indicadores reais de aquisição/ativação |
| AUD-10 | Executor de ações com escopo limitado | F07/F09; não ampliar antes dos controles |
| AUD-11 | Busca global incompleta | F03; resultados com escopo e autorização |
| AUD-12 | Autenticação interna em modo de observação | F02/F07; confirmar modo e cobertura |
| AUD-13 | Procedimentos de privacidade pendentes | F06/F07; revisar retenção, exportação e acesso |
| AUD-14 | Motor de aprendizagem reaproveitável | F04/F06; base da Academia |
| AUD-15 | Divergência no período de teste planejado | F05; catálogo canônico e decisão comercial |
| AUD-16 | Endereço único/textual do cliente | F04; modelar múltiplos locais com migração segura |
| AUD-17 | Field sem roteirização/offline confirmados | F04/F09; validar demanda e dependências |
| AUD-18 | Repasses financeiros por empresa não confirmados | F05/F09; ECOM-13, parceiro autorizado |
| AUD-19 | Gestão completa de contratos não localizada | F04/F09; aproveitar recorrência |
| AUD-20 | Dashboard e total gasto pelo cliente usam fonte antiga | §29/ECOM-13/16; conciliação e troca controlada. **§30: leem a autoridade escolhida com conciliação paralela** |
| AUD-21 | Monitor comercial mede pedidos, não necessariamente recebimentos | ECOM-14/16; rotular conceitos e reconciliar |
| AUD-22 | Resultado mensal não deduz separadamente taxas | §28/29, ECOM-13; testar líquido por origem/moeda. **§31: taxa e líquido de cada liquidação nos CSV do contador (ativas e anuladas); dedução no resultado mensal segue como decisão contábil. §32: proposta [ADR 0006](../architecture/adr/0006-fees-in-monthly-financial-result.md) (opções A–D, recomendação B, achado das anulações); nenhuma regra alterada até a decisão. §33: achado das anulações corrigido no razão e no CSV; consequências práticas da opção B medidas; resultado mensal segue sem taxas. §34: ADR 0006 aceita (opção B, decisão do proprietário) e implementada: resultado mensal com taxas pela data da liquidação, anulação como lançamento inverso e "resultado depois de taxas" como indicador principal, preservando o anterior; chargebacks e fechamento formal adiados §35: despesas em outra moeda fora do resultado (R2); despesa recorrente encerrada preserva meses anteriores; chargeback e fechamento mensal propostos na ADR 0007 §36: contestações do Stripe registradas sem efeito contábil; relatório de lançamentos retroativos; decisões de chargeback e fechamento seguem pendentes §37: contratos e simulações de chargeback C e fechamento B preparados sem ativação** |
| AUD-23 | Previsão completa de caixa não localizada | F04/F09; depende de dados e contas a pagar |
| AUD-24 | Relatórios periódicos automatizados não confirmados | F09; dados canônicos e preferências. **§31: CSV canônicos do razão, das liquidações e do caixa (auditados, conferidos com o razão) e alertas configuráveis; envio automático periódico ainda pendente. §32: relatórios agendados e alertas imediatos com frequência, destinatários e preferências, pela Outbox e notificações internas (idempotentes, conteúdo congelado, sem envio retroativo); e-mail desligado até haver provedor aprovado** |
| AUD-25 | Identidade administrativa ausente no WhatsApp | F07/F09; bloquear comandos privilegiados sem autenticação |
| AUD-26 | Transcrição de áudio não localizada | F09; somente após canal autorizado e orçamento |
| AUD-27 | Recepção Z-API bloqueada por segurança | F07; manter bloqueio até validação do provedor |
| AUD-28 | Concorrência no executor WhatsApp exige testes | F07; idempotência e execução única |
| AUD-29 | Reagendamento WhatsApp contorna serviço oficial | F02/F07; validar e centralizar regras da agenda |
| AUD-30 | Integração inicial com IA encontrada | F09; revisar e aproveitar adaptador/rotas existentes |
| AUD-31 | Compatibilidade modelo/provedor de IA | F09; configuração, mocks, orçamento e aprovação |
| AUD-32 | IA sem consultas oficiais e controles específicos confirmados | F07/F09; ferramentas autorizadas, limites e privacidade |
| AUD-33 | Diagnósticos precisam acompanhar novas regras financeiras | §28/29, F02/F07; atualizar após reconciliação. **§31: alertas de liquidação atrasada e reembolso pendente leem o razão/documentos canônicos; alertas diários do painel no fuso da empresa; demais diagnósticos pendentes. §32: diagnósticos e sinais operacionais leem a autoridade de recebimentos (divergência, gravação, liquidações atrasadas, reembolsos pendentes). §33: sinais financeiros restritos a ADMIN/MANAGER, papéis explícitos. §34: painel e governança com o mesmo critério (valores financeiros só para ADMIN/MANAGER; governança exige usuário ativo); aliases de papéis removidos §35: saúde financeira com a mesma regra de recorrência do resultado mensal; divergência restante proposta como G3 na ADR 0007 §36: saúde financeira mostra o resultado oficial e as diferenças com causa (G3); alertas marcam estorno integral (G4) e contestações abertas (G1) §37: impacto da autoridade única medido por empresa-mês (decisão 3)** |
| AUD-34 | Backup externo automático em produção não comprovado | F07; evidência de restauração e alertas. **§38: bloqueador B2 (homologação)** |
| AUD-35 | Sanitização do monitoramento externo a revisar | F07; minimizar dados e testar redaction. **§37: concluído — Sentry sem corpo, cookies, cabeçalhos de credencial/IP, dados pessoais, valores, tokens em URL e e-mail; testes de minimização** |
| AUD-36 | Área do cliente retorna dados financeiros a perfis sem módulo financeiro | F07; validar política e acesso direto, priorizar se indevido. **§37: corrigido (G7) — workspace, resumo operacional e risco do cliente e OS sem valores fora de ADMIN/MANAGER; testes em PostgreSQL real; contagens/estados pendentes (P1)** |
| AUD-37 | Menu WhatsApp diverge da autorização da API | F03/F07; matriz unificada |
| AUD-38 | Diferenças de permissões frontend/backend | F02/F07; API autoridade, testes de perfis. **§34: o painel escondia valores na tela mas a API os enviava a STAFF/VIEWER — agora a API redige; aliases removidos do `RolesGuard` §35: inventário automático de papéis das 287 rotas; relatórios executivos sem CONTRACTOR §36: linha do tempo sem valores fora de ADMIN/MANAGER (G6); inventário lê todos os controladores (402 rotas); workspace do cliente registrado como G7 §37: G7 corrigido; risco do cliente sem CONTRACTOR; procedimentos financeiros do BFF com guarda de papel; P1–P6 pendentes §38: matriz de acesso por classe de dado com contratos e testes (P1–P6 aguardam aprovação); `POST /exceptions` só ADMIN** |
| AUD-39 | BFF mantém rotas de diagnóstico bloqueadas na API | F02/F07; revisar contratos, preservar bloqueios. **§37: teste de contrato — toda chamada do BFF existe no inventário de 402 rotas; chamadas financeiras só a rotas ADMIN/MANAGER; bloqueios preservados** |
| AUD-40 | Área integrada do cliente incompleta | F03/F04; CRM, vendas, orçamento e comunicação |
| AUD-41 | Onboarding voltado a empresas de serviços | F04/F06; jornada comércio sem prejudicar serviços |
| AUD-42 | Indicação sem vínculo com cadastro de empresa | F05; atribuição auditável |
| AUD-43 | Convite e recuperação dependem de provedor de e-mail | F05/F08; simulação e aprovação de ativação. **§38: classificado como bloqueador B1 do primeiro cliente pagante (integração externa)** |
| AUD-44 | Importação de produtos não contempla saldos | F04; ECOM-02/04, prévia e movimento auditável |
| AUD-45 | Usuário vinculado a uma organização | F04/F07/F09; arquitetura multiempresa e ADR |
| AUD-46 | Disponibilização segura da chave de webhook não confirmada | F07/ECOM-21; escopo, rotação e segredo sem logs |
| AUD-47 | Escopo e privacidade de payloads de webhook | F07/ECOM-21; minimização e testes |
| AUD-48 | Emissão fiscal real indisponível | ECOM-10; dependência contador/provedor homologado |
| AUD-49 | Logística sem integração automática confirmada | ECOM-11; provedor e aprovação |
| AUD-50 | Marketplaces/publicidade dependem de APIs externas | ECOM-08/09/17; piloto e autorização de custos |

### 11.3 Backlog estratégico integrado (EXP-01–10)

| ID | Frente e escopo | Reaproveitamento / condição de saída |
|---|---|---|
| EXP-01 | Experiência: menu modular, dashboard por perfil/segmento, busca, pendências, histórico, recuperação de erros e configuração progressiva | F03/F04; componentes atuais, RBAC e contratos; testar desktop/mobile, temas, acessibilidade e regressões |
| EXP-02 | Nexo Support: chamados, protocolos, anexos, triagem, painel interno, incidentes, base de conhecimento, satisfação, privacidade, integração GitHub | F06/F07; timeline, auditoria, diagnósticos; autorização e trilha completa, sem vazamento entre empresas |
| EXP-03 | Luma e Luma Engenharia: chat contextual, consultas, indicadores, recomendações, voz, memória autorizada, logs, bugs, regressões, commits, acompanhamento do plano, custos e relatórios | F09; rotas ai.ts/llm.ts e diagnóstico; iniciar somente leitura autenticada, respostas verificáveis, dados minimizados, limites e avaliação **§15: plano em cinco etapas (L1–L5) aprovado em 13/12/2026; L1-A (#1396, `f06bd4d`) e L1-B (#1402, `ade052b`) mergeadas; Luma Native (sem IA paga) aprovada em 14/12/2026; L1-C em revisão** |
| EXP-04 | NexoAgent: texto/áudio no Nexo e WhatsApp; consultas de gastos, estoque, vendas e responsáveis; cadastros, despesas, agenda, orçamento, OS e pedidos | F09; executor existente e serviços oficiais; autenticação por empresa/usuário, confirmação, idempotência, auditoria; áudio/provedor depois |
| EXP-05 | Nexo Admin: empresas, MRR, churn, cancelamentos, rentabilidade por plano, custos, benefícios, indicação, sugestões e novidades | F05/F06; billing, quotas e cadastro; métricas reconciliadas e administração de plataforma segregada |
| EXP-06 | Nexo Implantação, Academia e Sandbox: migração de ERPs, importação de clientes/serviços/saldos, treinamento, maturidade, jornada por segmento e simulação do consumidor | F04/F06/F08; importador, onboarding e aprendizagem existentes; prévia, rollback, dados fictícios e isolamento |
| EXP-07 | Portal Nexo: acompanhamento de pedidos, serviços, garantias e pagamentos, vitrine, catálogo/estoque, fidelidade e relacionamento | F04/F09; links de aceite e CRM; escopos por consumidor, dados mínimos e expiração/revogação |
| EXP-08 | Raio-X e automações: relatórios diário/semanal, previsão de caixa, clientes inativos, metas, simuladores de preços/margens/ponto de equilíbrio, automação supervisionada e benchmarks autorizados | F09; razão, ABC, reposição, monitor e notificações; métricas com fonte/período, simulações rotuladas, nenhuma ação automática sensível |
| EXP-09 | Nexo Field e gestão avançada: prestadores, aplicativo, localização, rotas, offline, comissões, metas, contratos/reajustes, contador, multiempresa e aprovações | F04/F07/F09; OS e recorrência existentes; ADRs quando necessário, autorização, conflitos de sincronização e testes de segregação |
| EXP-10 | Nexo Connect/Nexo Pay: marketplaces, bancos, adquirentes, frete/etiquetas, NF-e/NFC-e/NFS-e, TEF, API pública, portal de desenvolvedores e extensões | §10/F09; Outbox/webhooks e ECOM existentes; sandbox, escopos, parceiro homologado, decisão fiscal/comercial e aprovação explícita de custos |

A lista é backlog de produto, não promessa comercial nem declaração de funcionalidades disponíveis. Os nomes são rótulos de trabalho, não novos repositórios ou serviços obrigatórios. Preferir módulos do monorepo e reutilizar a autoridade da API.

### 11.4 Sequência de execução incremental e portões

A ordem abaixo organiza dependências dentro das fases 01–09 existentes, sem renumerá-las nem iniciar um calendário paralelo. A implementação de cada lote exige aprovação conforme as regras vigentes.

| Onda | Ordem e dependências | Critério de passagem |
|---|---|---|
| C0 — Continuidade | Preservar §10.5, PRs ativos, matriz ECOM e ADRs; seguir próximo lote vigente (§31 após a §30) | HEAD e PRs revalidados; sem duplicidade ou conflito de escopo |
| C1 — Reconciliação e segurança | Mapear AUD-01–50; priorizar autorização/isolamento, integridade financeira, concorrência, privacidade e backup | Evidências por ID, riscos críticos tratados ou contidos, testes e rollback |
| C2 — Consolidação interna | Contratos API/BFF, indicadores canônicos, suporte e administração essenciais | Jornadas atuais preservadas, autorização e evidências de homologação |
| C3 — Experiência e implantação | Menu, dashboard, pendências, busca, onboarding e importações | Aprovação visual, testes responsivos/acessibilidade e migração segura |
| C4 — Luma | Chat autenticado, consultas somente leitura, ferramentas oficiais e Luma Engenharia | Avaliação de precisão e segurança, isolamento, fontes e limites de custo |
| C5 — NexoAgent | Consultas por WhatsApp; depois comandos em texto; áudio e ações só após portão próprio | Identidade vinculada, confirmação, idempotência, concorrência, auditoria e revogação |
| C6 — Inteligência | Raio-X, relatórios, previsões e automações supervisionadas | KPIs conciliados, premissas transparentes, controle humano e monitoramento |
| C7 — Expansão operacional | Academia, Sandbox, Portal, Field, contratos, comissões e multiempresa | Demanda validada; ADRs, testes de isolamento e jornadas de ponta a ponta |
| C8 — Ecossistema externo | Connect, Pay, fiscal, bancos, logística e marketplaces | Aprovações comerciais/fiscais, orçamento, sandbox homologado e plano de desligamento |

Trabalhos independentes podem avançar dentro do plano quando não disputarem os mesmos arquivos/regras e não desviarem capacidade do lote prioritário. Não é necessário concluir todos os 50 achados antes de seguir o lote atual; riscos críticos confirmados são exceção tratada por decisão explícita.

### 11.5 Regras de implementação e acompanhamento

- Um único Plano Mestre, uma fila de execução rastreável e lotes pequenos. Não abrir PRs de implementação EXP concorrentes sem conciliar escopo com os ativos. A matriz ECOM permanece a autoridade do progresso comercial; a matriz AUD acima preserva a origem estratégica.
- Antes de cada lote: ler §10.5, §11 e matriz atual, consultar PRs ativos, confirmar SHA, deduplicar, registrar dependências e propor critérios de aceite. Após cada lote: atualizar matriz pertinente e registro de execução, evidências, limitações, rollback e próximo passo.
- Reutilizar autenticação, RBAC, serviços de domínio, razão de recebimentos, Outbox, timeline, auditoria, diagnósticos e componentes visuais. A IA não escreve diretamente no banco nem contorna a API; não confiar em texto recebido como autorização. Ações sensíveis exigem confirmação e política de permissão no servidor.
- Testar lint, typecheck, build, unidade/contrato e integração real conforme impacto, migrações do zero e drift quando houver schema, isolamento entre empresas, concorrência/idempotência, regressões e homologação visual quando aplicável. Não confundir teste simulado com validação real.
- Preservar gates de lançamento do §5 e autorizações anteriores; nenhuma API paga, cobrança real, ativação de provedor, mudança em produção, merge ou deploy por esta atualização. Preços, trial, ADRs pendentes, escopo fiscal e conectores continuam sujeitos à decisão do proprietário.
- O próximo lote de código continua o vigente em §10.5. A reconciliação AUD-01–50 pode começar em leitura, após identificar o HEAD/PRs atuais, e deve resultar em mapeamento de cobertura e prioridade; não alterar status sem evidência.

### 11.6 Registro inicial da expansão

01/12/2026 — proprietário aprovou adicionar a expansão ao Plano Mestre existente, preservando continuidade. Inventário histórico e 50 achados registrados nesta seção; EXP-01–10 são propostas organizadas por dependência. Reconciliação individual, prioridades finais, implementação, testes, homologação e ativações permanecem pendentes. A atualização é exclusivamente documental.

### 11.7 Registro da execução §39 (02/12/2026)

Branch `codex/plano-mestre-v2-2-lote39`, baseada na `main` confirmada em `6a9968e` (#1270 / §38). O lote acrescenta provas automatizadas e seguras para desbloquear partes de B1, B2 e B6, sem ativar ADR 0007 ou P1-P6 e sem criar migrações.

- **B1:** testes usam provedor de e-mail simulado (fetch substituído, sem rede) para entrega/ativação de convite em PostgreSQL descartável; os testes de autenticação extraem do e-mail simulado os tokens de verificação e recuperação e os submetem aos fluxos de confirmação/troca de senha.
- **B2:** CI passa a executar o ensaio de backup e restauração PostgreSQL da fase 2.4 e o teste financeiro PostgreSQL de desligamento/reativação de gatilhos, backfill, alerta e resolução em `stabilization_test`; o E2E também verifica readiness, conciliação e monitor do razão e testa o retorno de KPIs para LEGACY numa organização fictícia, preservando a contagem de entradas. A recuperação de PostgreSQL/Redis e o smoke de Compose seguem nos seus roteiros de CI existentes.
- **B3:** mantidos os testes PostgreSQL existentes da demonstração, sem criar dados em organizações reais. A preparação de um ambiente de demonstração isolado continua pendente.
- **B6:** o E2E real combina aprovação de orçamento, conversão repetida sem O.S. duplicada, vínculo com agendamento, conclusão, cobrança BRL única, baixa manual PIX idempotente, saldo zero, MATCHED e monitor OK.
- **Desktop/mobile:** inspeção estática confirmou que o onboarding existente usa breakpoints responsivos e contrato de tema. A validação visual no navegador/celular e a aprovação do proprietário não foram executadas neste ambiente.

**Validação:** `git diff --check` sem apontamentos. Lint, typecheck, build, Prisma e suítes não foram executados localmente: esta cópia Windows não dispõe de pnpm/Corepack/dependências e não representa um nome de arquivo Linux versionado com `*`. A [CI da PR #1271](https://github.com/machado470/NexoGestao/actions/runs/47024301316) aprovou lint, typecheck, build, Prisma, testes unitários, integração e segurança. A PR foi integrada em `a4383055` em 03/12/2026. Não houve acesso a banco externo, provedor real, cobrança, implantação ou alteração de dados financeiros históricos. Sem migração nova.

**Bloqueadores restantes:** executar rollback de release e observar a entrega de alertas em homologação controlada; executar o [roteiro de demonstração isolada](../audits/2026/2026-12-03-roteiro-demonstracao-isolada.md) e registrar a aprovação visual em desktop e celular. Detalhes e próximos passos na [matriz §39](../audits/2026/2026-11-30-e0-matriz-execucao.md).

### 11.8 Homologação da jornada financeira do §39 (03/12/2026)

Na homologação existente do Railway, o cliente fictício **QA Fase 01 - Cliente 291126** teve um orçamento de **R$ 250,00 BRL** aprovado por link. Após a reativação do plano de teste, a conversão gerou uma única O.S. O agendamento foi vinculado e a execução concluída. O Financeiro exibiu uma única cobrança e um lançamento manual de teste como PIX, com status **Paga** e saldo **R$ 0,00**. O razão conciliou os R$ 250,00 BRL, com 8 de 8 gatilhos ativos.

| Registro | Identificador confirmado |
|---|---|
| Cliente | `cd14cc84-7d60-47ba-b77b-9860445faaa3` |
| O.S. | `650cf740-264c-4b6e-9799-35cfd9f6e1cf` |
| Agendamento | `aad2eebe-7219-4ed9-863f-e06c9940cd9c` |

Os IDs de orçamento, cobrança e pagamento não ficaram visíveis na interface. A baixa foi um registro manual fictício, sem transferência real.

A listagem inicialmente exibia “O.S.: Não vinculada”, embora a O.S. reconhecesse a cobrança e a baixa. A [PR #1273](https://github.com/machado470/NexoGestao/pull/1273) corrigiu a leitura do título da O.S. O Railway concluiu o deploy web do commit `0bd1c59` na homologação (`c1c19a7b-1b66-4438-a5bc-d5093e82c7b2`). A conferência no navegador confirmou o título na cobrança e a busca pelo título e pelo ID.

Esta evidência cobre a jornada manual B6. A validação visual do onboarding, o ensaio de rollback de release com alertas e a preparação de uma empresa de demonstração separada continuam pendentes.

### 11.9 Evidências parciais do B2 no QA-Lote39 (04/12/2026)

| Verificação | Evidência | Resultado |
|---|---|---|
| Retorno de versão do web | Em `qa-lote39`, o web voltou de `1f630ae` para `d8e7cbe` por um novo deploy da branch `qa/b2-web-baseline`. O deploy `3f6a254e-942c-48d7-bf88-192fa55d02d8` chegou a `SUCCESS` em 35 s. API, PostgreSQL e Redis permaneceram saudáveis. | Retorno por novo deploy comprovado. A ação nativa de rollback do Railway não foi exercitada. |
| Alertas de build | Os dois avisos de falha inicial de build da API e do web chegaram por e-mail. Após o ajuste dos Dockerfiles e das conexões internas do QA, os serviços chegaram a `SUCCESS`. | Entrega do alerta de infraestrutura comprovada. |
| Backup lógico e restauração na CI | O [ensaio com PostgreSQL descartável](https://github.com/machado470/NexoGestao/actions/runs/47239928231/job/144728616748) verificou SHA-256 e concluiu a restauração em cerca de 3 s. | Evidência da CI. O tempo não mede a recuperação do banco do QA. |
| Backup e restauração do banco do QA | O Railway recusou o backup manual por exigir workspace Pro. A recuperação para um ponto no tempo estava desativada. | Pendente. Executar backup lógico via conexão privada, restaurar em banco descartável e cronometrar até validar migrações, relações e dados de teste. |
| Alerta da aplicação | Projeto Nest.js criado no Sentry. API do QA configurada e deploy `53769e80-c310-40d0-9e12-37547b6f8a79` em `SUCCESS`. O [evento sintético do SDK](https://nexogestao.sentry.io/issues/7882712017/events/d32223353152440e88bdf08c13fbdd08/) apareceu em `qa-lote39`, com o e-mail fictício removido pelo sanitizador da aplicação. | Ingestão e minimização verificadas por teste isolado. O deploy de teste `b7526959-2b01-4422-af1d-c73fc04a9086` gerou uma exceção sintética no processo Nest.js da API, com guarda exclusiva do QA. O e-mail `NODE-NESTJS-2` chegou às 13:25 BRT em 04/12/2026. O deploy normal `39e08bd7-5d85-4336-9d83-622ac8fe605f` voltou a `SUCCESS`, com o monitoramento ativo e o código de teste fora do serviço. |

Em 04/12, o B2 seguia aberto. A §11.11 registra os ensaios posteriores em QA. O B3 segue dependente da decisão D3 sobre a empresa de demonstração isolada.

### 11.10 Validação de Timeline, WhatsApp e retorno das ações de O.S. (05/12/2026)

| Frente | Evidência na homologação e nos testes iniciais | Validação complementar em ambiente isolado |
|---|---|---|
| Timeline por registro | A [PR #1192](https://github.com/machado470/NexoGestao/pull/1192) foi publicada no web de homologação em `69826b1`. Na sessão autenticada, o cliente fictício QA Fase 01 da §11.8 abriu 18 eventos e sua O.S. abriu 10. O atalho **Ver Timeline geral** retornou à visão geral a partir do histórico do cliente. | — |
| WhatsApp, filtro **Não lidas** | No mesmo ambiente, o controle alternou para ativo. A caixa continha zero conversas e o envio estava desativado. | Chromium local a 390 e 1280 px, com API simulada. O filtro mostrou 2 de 4 conversas fictícias, excluindo a lida e a sem contagem. Funcionou com busca, status, prioridade e responsável. Ao desativar, a conversa lida voltou à lista. |
| NEXO-001, confirmação de ações de O.S. | A [PR #1283](https://github.com/machado470/NexoGestao/pull/1283) preserva a confirmação de início, conclusão e geração de cobrança quando a leitura posterior falha. Passaram 10 testes existentes, 10 cenários simulados e a checagem TypeScript. O web de homologação publicou `b61a48a` no deploy `b2c37c90-919e-4e2e-ba61-91432af193a4` com status `SUCCESS`. A O.S. fictícia já concluída abriu com as ações **Iniciar** e **Concluir** desabilitadas. | Chromium local a 390 px, com API simulada. Iniciar, concluir e gerar cobrança mantiveram a confirmação e exibiram o aviso para atualizar a tela quando a leitura falhou. Houve uma solicitação de escrita simulada por ação. |

### 11.11 Ensaio de recuperação do B2 no QA-Lote39 (05–06/12/2026)

Fonte dos resultados e tempos abaixo — [registro original da PR #1288](https://github.com/machado470/NexoGestao/pull/1288/commits/81030ebe9eff3aad694df86bf6becefbbafcac70). Os ensaios ocorreram em QA e em bancos descartáveis. Os tempos medidos não estabelecem RPO ou RTO de produção.

| Verificação | Evidência | Resultado |
|---|---|---|
| Backup lógico do PostgreSQL de QA (05/12) | Leitura pela rede privada e restauração em PostgreSQL descartável, deploy `3154ce0c-aee5-4ab3-b26b-c8d8ac26c530`. Dump de 475.846 bytes com SHA-256 conferido, 126 migrações e 198 chaves estrangeiras validadas. As tabelas operacionais verificadas tinham zero registros na origem e na restauração. Uma escrita temporária confirmou que o banco restaurado aceitava gravação. | Backup em 2 s, restauração em 3 s e recuperação validada em 6 s. |
| Rollback nativo do web (06/12) | No Railway, o web voltou de `d8e7cbe` para `1f630ae` (deploy `0db8a3a1-07ae-4e6e-993b-2e8b5a8774d8`) e retornou a `d8e7cbe` pelo mesmo mecanismo. O [deploy de retorno](https://railway.com/project/7f6daacf-d6d5-4c96-9b02-08a4e126ba91/service/86268710-d43a-4884-a540-aaa965c0a617?environmentId=4404d464-ae93-4c54-9e1e-a7d10b6331f1&id=75632e01-2ab7-4c5a-ae5a-2a731d83a7b6) chegou a `SUCCESS` em cerca de 8 s. API, PostgreSQL e Redis permaneceram operacionais. | Rollback de release e retorno à versão original comprovados no web de QA. |
| Restauração com dados fictícios (06/12) | Só o esquema do QA foi copiado por conexão privada de leitura. No PostgreSQL descartável, deploy `afca723c-2bf1-4895-962d-99c31fe0693e`, foram criados e restaurados os vínculos entre empresa, cliente, agendamento, O.S., cobrança e pagamento. O SHA-256 e a conferência antes e depois confirmaram R$ 123,45 BRL e saldo zero. | Restauração e conferência concluídas em 2 s. Serviços temporários removidos após os ensaios. |
| Monitoramento | A §11.9 registra o recebimento por e-mail dos alertas de infraestrutura e de uma exceção sintética emitida pelo Nest.js no QA. | Entrega de alertas em QA comprovada. |

O B2 tem evidência técnica de recuperação, rollback do web e entrega de alertas em QA. Continuam pendentes a programação de backups, a comprovação de cópia externa e a validação da recuperação em produção. O ensaio com dados fictícios complementa o primeiro, que encontrou as tabelas operacionais vazias. A decisão D3 do [checklist de lançamento](../audits/2026/2026-12-02-checklist-lancamento-primeiro-cliente.md) segue com o proprietário. A proposta é usar uma empresa de demonstração separada, com dados fictícios e sem envio externo.

## 12. Nexo Modular — arquitetura comercial V2 (07/12/2026)

Objetivo: transformar o NexoGestão numa plataforma modular, comercialmente sustentável, em que cada empresa contrata exatamente as áreas de que precisa, sem criar um segundo sistema comercial. Base: `main` em `d8da7f7`, após as PRs #1307, #1308 e #1309.

### 12.1 Modelo comercial proposto

| Oferta | Mensalidade proposta |
|---|---:|
| Free | R$ 0,00 |
| Starter | R$ 79,90 |
| Pro | R$ 139,90 |
| Business | R$ 299,90 |
| Personalizado (Nexo Core + módulos) | a partir de R$ 39,90 |

Nexo Core (R$ 39,90, obrigatório no personalizado): dois usuários, infraestrutura, segurança e autenticação, configurações da empresa, permissões, isolamento de dados, auditoria interna e acesso à plataforma. Usuário adicional: R$ 9,90.

Módulos propostos: Comercial e CRM R$ 19,90 · Gestão de serviços R$ 24,90 · Financeiro R$ 29,90 · Estoque e produtos R$ 24,90 · Compras e fornecedores R$ 19,90 · E-commerce R$ 39,90 · Gestão de equipe R$ 19,90 · Inteligência empresarial R$ 29,90 · Governança avançada R$ 24,90 · WhatsApp R$ 19,90 (tarifas de mensagens à parte).

Diretrizes: avaliação de 15 dias com cartão opcional; nenhuma cobrança sem autorização; contratar, ampliar e reduzir módulos; dados de módulos desativados preservados; nenhuma API tarifada ilimitada. Todos os valores são **propostas** até a auditoria econômica (MOD-08).

### 12.2 Lotes

| Lote | Escopo | Depende de | Saída |
|---|---|---|---|
| MOD-01 | Auditoria comercial, matriz por módulo e plano | — | `docs/product/NEXO_MODULAR_MOD01_AUDITORIA.md` |
| MOD-02a | Catálogo modular oficial versionado no backend, API pública e configurador sem preços fixos | MOD-01 | Catálogo `proposal` servido pela API |
| MOD-02b | Persistência do catálogo (versões, vigência, histórico de preços, descontos) e fim do `upsert` de preços no boot | MOD-02a | Catálogo no banco com migração controlada |
| MOD-03a | Fundação dos direitos: toda rota da API classificada por área (Core ou módulo); resolução de módulos, capacidades do plano, admissão da assinatura, overrides `module:<id>` e política de migração; direito efetivo = comercial ∩ papel; leitura para o tenant e projeção/impacto para a plataforma. Nada aplicado. | MOD-02b homologado, conferência de preços registrada | Direitos calculados e expostos sem restringir ninguém |
| MOD-03b | Itens de assinatura; troca da política `LEGACY_FULL_ACCESS` por nova `migrationKey` com a equivalência aprovada (D4/D5); guarda de API e de URL ligada por decisão do proprietário | MOD-03a; D4 e D5 validadas com o relatório de impacto; aprovação para aplicar | Bloqueio por API e URL, sem perda de dados |
| MOD-04 | Quotas mensais × cumulativas, medição de armazenamento, limites propostos com migração | MOD-03b | Limites aprovados e aplicados sem reduzir direitos existentes |
| MOD-05 | Meu Nexo: assinatura, módulos, consumo, simulação, faturas, histórico | MOD-03, MOD-04 | Autoatendimento sem cobrança real |
| MOD-06a | Fundação da navegação modular: BFF lê `/commercial/entitlements`; cada item do menu ligado ao Core ou a um módulo pelas rotas do catálogo vigente; estado comercial exposto no menu **sem ocultar nada** (visibilidade continua pelo RBAC) | MOD-03a | Menu ciente dos módulos, sem mudança visível |
| MOD-06b | Dashboard, busca e menu por módulo; ocultar ou sinalizar áreas fora do plano | MOD-06a; MOD-03b ligado pelo proprietário | Interface dinâmica |
| MOD-07a | API administrativa da plataforma: versões, integridade, diferenças de preço, histórico, publicação e retirada controladas e auditadas | MOD-02b | Publicação desligada por padrão; decisão auditada na mesma transação |
| MOD-07b | Tela de administração comercial (operadores da plataforma) sobre a API do MOD-07a: versões, integridade, comparação de preços, histórico, publicação e retirada com confirmação. Em revisão; documento: `docs/product/NEXO_MODULAR_MOD07B_ADMINISTRACAO_COMERCIAL_UI.md` | MOD-07a | Reajustes sem deploy, quando o proprietário liberar a publicação |
| MOD-08 | Auditoria econômica (custos reais, margem, ponto de equilíbrio) | MOD-01 | Preços validados |
| MOD-09 | Adicionais de consumo com medição, limites e alertas | MOD-04, MOD-08 | Consumo protegido |
| MOD-10 | Stripe multi-itens, proração, webhooks idempotentes, conciliação | MOD-03, MOD-08 | Fluxo completo em modo teste |
| MOD-11 | Configurador e comparador públicos com o catálogo oficial | MOD-02a, D5 | Página de preços sincronizada |
| MOD-12 | Segurança e homologação ponta a ponta | todos | Relatório de homologação |

### 12.3 Decisões de arquitetura (adotadas como proposta em 07/12/2026)

| Decisão | Conteúdo | Onde está |
|---|---|---|
| D1 | Cadastro básico de clientes no Nexo Core; recursos avançados (orçamentos, indicações, funil) no CRM. | Catálogo `2026-12-07.modular-v2` |
| D2 | Vendas e PDV como módulo próprio (pedidos, caixa, separação, expedição, devoluções, monitor); exige Estoque e produtos; cobrança do pedido usa o Financeiro, se contratado. Preço a definir. | Catálogo; auditoria de dependências no doc MOD-02b |
| D3 | Gestão fiscal (documentos, sem emissão) separada da emissão fiscal tarifada por consumo. | Módulo `gestao_fiscal` (parcial) + adicional `emissao_fiscal` (indisponível) |
| D4 | Direitos das assinaturas existentes preservados; migração versionada; sem bloqueio retroativo nem cobrança automática. | Snapshot imutável `LEGACY_FULL_ACCESS`, `migrationKey MOD-02b/2026-12-07` |
| D5 | Matriz de composição dos planos tradicionais com o Core (segurança fundamental) em todos; não publicada nem aplicada até validação. | `planComposition` interna, `validated: false` |

Os valores de Vendas e PDV e de Gestão fiscal não foram definidos e dependem do MOD-08.

### 12.4 Regras de execução

**Desde 09/12/2026 (decisão do proprietário):** lotes coesos, com commits organizados e **uma PR por conjunto de funcionalidades compatíveis**; PR separada só com risco relevante, migração sensível ou dependência incompatível. Testes completos ao final do lote, revisão do Codex com os apontamentos corrigidos na própria PR, e Plano Mestre e documentação atualizados na mesma entrega. Catálogo não publicado e nenhuma versão gravada sem autorização; restrições comerciais desligadas; homologação automática e produção manual; nenhum merge sem aprovação.<br>Até 08/12/2026: lotes pequenos e PRs independentes. Regras que continuam: sem segundo sistema de assinatura; sem serviços novos no Railway, APIs pagas ou cobranças reais; Stripe somente em modo teste; nada anunciado antes de estar disponível; nenhuma assinatura alterada sem política de migração; testes, build, lint, typecheck e validações de segurança em cada lote; sem merge ou deploy sem aprovação.

### 12.5 Registro de execução

| Data | Lote | Resultado |
|---|---|---|
| 07/12/2026 | MOD-01 | [PR #1310](https://github.com/machado470/NexoGestao/pull/1310), em revisão. Achado principal: `PlansService` grava os preços do código no banco a cada boot, então o deploy da #1308 trocou os valores persistidos sem migração (verificar homologação e Stripe). Nenhum plano restringe áreas hoje; quotas usam valores antigos e contagens cumulativas. |
| 07/12/2026 | MOD-02a | [PR #1311](https://github.com/machado470/NexoGestao/pull/1311), em revisão. Catálogo modular versionado no backend (`proposal`), endpoint público e configurador lendo da API, com dependências automáticas e módulos indisponíveis bloqueados. |
| 07/12/2026 | MOD-02a (CI) | O primeiro CI da #1311 falhou no typecheck da API (narrowing sem `strictNullChecks`); corrigido em `4d6bfa1`, todos os jobs verdes. |
| 07/12/2026 | MOD-02b | [PR #1312](https://github.com/machado470/NexoGestao/pull/1312), empilhada sobre a #1311, em revisão. Catálogo persistente e versionado (migração `20261221090000`), histórico de preços, descontos, estados de publicação, snapshots imutáveis das assinaturas, fim da sobrescrita de preços no boot. Detalhes: `docs/product/NEXO_MODULAR_MOD02B_CATALOGO_PERSISTENTE.md`. |
| 07/12/2026 | Pendência | Preços de homologação e Stripe de teste **não verificados** (sem acesso à homologação nesta sessão). Executar `pnpm commercial:verify-prices` (somente leitura) antes do MOD-03. |
| 07/12/2026 | Merge | #1310, #1312 e #1311 mergeadas na `main` (`e84109a`, 16:20 UTC). |
| 08/12/2026 | Deploy (Railway) | Produção recebeu `e84109a` automaticamente às 16:21 UTC de 07/12, **antes** de a homologação receber a mesma versão. A homologação continua em `74ae48c` (06/12), sem o MOD-02b. A ordem será corrigida pelo próximo merge. Detalhes: `docs/operations/railway-deploy-policy.md`. |
| 08/12/2026 | Política de deploy | Aprovada a política permanente: homologação com deploy automático na `main` e Wait for CI; produção manual, mediante aprovação do proprietário. Causa do Wait for CI "não persistir": nenhum serviço tinha gatilho de deploy, e o Wait for CI (`checkSuites`) só existe no gatilho. Correção: gatilhos criados pela API do Railway só na homologação (`api` e `web`, branch `main`, `checkSuites: true`, 4 workflows reconhecidos). Produção sem gatilho e sem alteração. Nenhum deploy disparado. Ver §13. |
| 08/12/2026 | Próximo lote | MOD-03 segue bloqueado (MOD-02b não homologado; conferência de preços pendente). MOD-11 bloqueado por D5. **MOD-07a** desbloqueado e iniciado em [PR #1313](https://github.com/machado470/NexoGestao/pull/1313), em revisão: API administrativa do catálogo, com publicação desligada por padrão e auditoria atômica. Documento: `docs/product/NEXO_MODULAR_MOD07A_ADMINISTRACAO_COMERCIAL.md`. O merge deste lote valida também o deploy automático da homologação. |
| 08/12/2026 | Merge | [PR #1313](https://github.com/machado470/NexoGestao/pull/1313) mergeada na `main` (`10558ac`). |
| 08/12/2026 | Deploy automático (validação) | Quatro workflows de `10558ac` verdes: `pages` (02:52:54 UTC), `api-docker` (02:54:04), `Production Compose validation` (02:55:30) e `ci` (03:01:24). Na homologação, os deploys ficaram em `WAITING` (Wait for CI) de 02:52:07 até o fim do `ci` e então concluíram: web `13d368e2-8f46-40bf-83bb-1a52cf82ebcb` `SUCCESS` às 03:02:36; api `69f4525c-8daa-414e-b126-d513dc6c5127` `SUCCESS` às 03:03:02. O pre-deploy aplicou `20261221090000_commercial_catalog_persistence`. Produção permaneceu em `e84109a` (deploys `76c5e1c5…` e `7e26dbd4…` de 07/12), sem deploy novo. **Política do §13 validada.** |
| 08/12/2026 | MOD-02b homologado | `GET /v1/billing/catalog` na homologação devolve `2026-12-07.modular-v2`, `status: proposal`, `source: database` (versão persistida e com hash conferido). Antes do deploy, a rota respondia 404. |
| 08/12/2026 | Conferência de preços (homologação) | **Banco** (via `GET /v1/billing/plans`, que lê `Plan.priceCents`), igual antes e depois do deploy: FREE 0 · STARTER 9900 · PRO 19900 · BUSINESS 39900. A homologação nunca recebeu os preços da #1308 (79,90/139,90/299,90); com o MOD-02b o boot deixou de sobrescrever, e a linha de base `PLAN_BASELINE` registrou 99/199/399. **Stripe de teste** (chave `sk_test`, leitura `GET /v1/prices`, `livemode: false`): PRO = **100 BRL centavos (R$ 1,00)**, ativo, mensal → **diverge** do banco (19900); o checkout do PRO na homologação fica bloqueado pela proteção de preço divergente. STARTER e BUSINESS **sem `price` configurado** na homologação (por isso a prontidão mostra `stripe: missing`). Nenhuma escrita no banco nem na Stripe. |
| 08/12/2026 | `commercial:verify-prices` | **Não executado literalmente**: o PostgreSQL da homologação só aceita conexão pela rede privada do Railway (`postgres.railway.internal`), sem proxy TCP público, e criar um mudaria a configuração do banco (vedado). A leitura equivalente foi feita pela API pública (banco) e pela API da Stripe (teste), com os mesmos critérios do script. Para rodar o script em si: o proprietário, dentro da rede do projeto (por exemplo, `railway ssh` no serviço `api` da homologação). |
| 08/12/2026 | MOD-03 | **Desbloqueado para implementação**, com ressalvas. O portão técnico foi cumprido: MOD-02b mergeado e homologado; conferência de preços feita e registrada. O MOD-03 trata de direitos efetivos, não de valores, e não depende da divergência. **Pendente de decisão do proprietário (não bloqueia o MOD-03, bloqueia MOD-10 e qualquer checkout de teste):** (1) quais preços valem na homologação: 99/199/399 atuais ou 79,90/139,90/299,90; (2) preços de teste da Stripe coerentes para STARTER, PRO e BUSINESS; (3) conferência equivalente na produção, que recebeu a #1308 e está à frente da homologação. |
| 08/12/2026 | Correção P2 (Codex) | [PR #1314](https://github.com/machado470/NexoGestao/pull/1314), em revisão: a justificativa das decisões do catálogo é normalizada antes da validação de tamanho, e o serviço recusa justificativa vazia antes de qualquer escrita. Quatro testes de regressão que falham no código anterior. |
| 08/12/2026 | Merge | [PR #1314](https://github.com/machado470/NexoGestao/pull/1314) mergeada na `main` (`3a0dbef`). |
| 08/12/2026 | Deploy automático | `3a0dbef`: `pages` 03:14:36, `api-docker` 03:15:40, `Production Compose validation` 03:16:49 e `ci` 03:23:40 UTC, todos `success`. Homologação: os deploys ficaram em `WAITING` a partir de 03:13:42 e foram liberados às 03:23:43 (três segundos depois do `ci`). Concluíram com web `21373596-c944-44b5-8e4c-bf711b712358` `SUCCESS` às 03:24:12 e api `05aa2cfc-8030-4861-9ab1-761ea5c1c464` `SUCCESS` às 03:25:01. Produção sem deploy novo: continua em `e84109a`. |
| 08/12/2026 | MOD-03a | Iniciado na [PR #1315](https://github.com/machado470/NexoGestao/pull/1315), em revisão. Fundação dos direitos comerciais **sem aplicar restrições** (`COMMERCIAL_ENTITLEMENTS_ENFORCED = false`, política `LEGACY_FULL_ACCESS` preservada):<br>• toda rota da API classificada por área, com regra nova no inventário §35;<br>• resolução pura de módulos, capacidades, admissão, overrides `module:<id>`, dependências e política do snapshot;<br>• direito efetivo = comercial ∩ papel lido dos `@Roles` reais;<br>• `GET /commercial/entitlements` (tenant, sem projeção);<br>• `GET /admin/commercial/tenants/:orgId/entitlements` e `GET /admin/commercial/entitlements/impact` (plataforma, com projeção D5 e perdas para planejar a D4);<br>• modo `readOnly` em `getContext`, que não cria assinatura.<br>Sem migração e sem mudança em preços, assinaturas ou Stripe. Testes: unitária 2.140, integração real 260 (inclui isolamento multi-tenant), typecheck, build e boot sem rota sem área. Documento: `docs/product/NEXO_MODULAR_MOD03A_DIREITOS_COMERCIAIS.md`. |
| 08/12/2026 | Dependências e pendências | **MOD-03b** depende de:<br>• D5 (composição dos planos) e D4 (equivalência na migração) validadas pelo proprietário, com o relatório de impacto da homologação;<br>• aprovação explícita para aplicar.<br>**MOD-04** depende do MOD-03b. **MOD-06a** pode ler `/commercial/entitlements` já. **Tarefa separada, fora do MOD-03:** conciliação de preços banco × Stripe na homologação (99/199/399 × PRO R$ 1,00; STARTER/BUSINESS sem `price`) e conferência na produção, por decisão do proprietário. |
| 08/12/2026 | Merge | [PR #1315](https://github.com/machado470/NexoGestao/pull/1315) (MOD-03a) mergeada na `main` (`8a74095`). |
| 08/12/2026 | Deploy automático | `8a74095`: `pages` 03:41:43, `api-docker` 03:43:21, `Production Compose validation` 03:44:18 e `ci` 03:50:50 UTC, todos `success`. Homologação: deploys em `WAITING` desde 03:40:51 (Wait for CI); web `968710c4-f3af-41b1-b53f-54c4c15c5320` `SUCCESS` às 03:51:30 e api `81f3eb9f-a962-4327-872e-04be108e327e` `SUCCESS` às 03:52:18. Gatilhos da homologação intactos (`main`, `checkSuites: true`). **Produção intacta:** `@nexogestao/api` e `@nexogestao/web` continuam em `e84109a` (deploys `76c5e1c5…` e `7e26dbd4…` de 07/12), sem gatilho. Terceira validação seguida da política do §13. |
| 08/12/2026 | Correção P2 (Codex, #1315) | Rotas sem sessão de usuário (`@Public()`, callbacks do WhatsApp, webhook da Stripe em `/payments`, links de cliente em `/quote-approval` e `/service-acceptance`) entravam no cálculo de papéis por área e marcavam o módulo como liberado para todo papel. Exemplo: STAFF via WhatsApp como `allowed`, mas todas as rotas autenticadas do WhatsApp são só de ADMIN. Correção: o inventário marca `authenticated` (JWT e não `@Public`), e `buildAreaRoles` ignora rotas sem sessão. Teste de regressão com as rotas reais, que falha no código anterior. |
| 08/12/2026 | Relatório de impacto (escala) | O impacto fazia ~4 consultas **por organização**, em sequência. Agora é paginado por cursor (`id`, padrão 100, máximo 500) e usa número fixo de consultas por página: organizações, assinaturas com plano, overrides, snapshot mais recente (`distinct`) e catálogo uma vez. Nova rota `GET /admin/commercial/entitlements/impact/summary` (plataforma): totais por plano e por módulo, sem lista nominal. Mesmo resultado da resolução individual, conferido em PostgreSQL real. Novo script somente leitura `pnpm commercial:entitlements-impact`, em transação `READ ONLY`. Teste local com 1.203 organizações: 0,4 s, contagens iguais antes e depois, escrita recusada pelo banco. |
| 08/12/2026 | Relatório de impacto na homologação | **Não executado (bloqueado).** (1) `PLATFORM_ADMIN_USER_IDS` não está configurada na API da homologação, então nenhuma sessão passa no `PlatformAdminGuard`, e alterar variáveis é vedado. (2) O PostgreSQL da homologação é privado. (3) `railway ssh` exige registrar uma chave SSH na conta do proprietário, o que seria alteração de credenciais. Nenhum número foi estimado no lugar. **Para destravar (proprietário):** depois do próximo deploy, rodar `node scripts/commercial/entitlements-impact.mjs` (resumo) ou com `--tenants` no serviço `api` da homologação (`railway ssh`); ou configurar a allowlist e chamar `GET /v1/admin/commercial/entitlements/impact/summary`. |
| 08/12/2026 | Revisão da classificação (D4/D5) | Pontos para a decisão do proprietário, sem mudança de comportamento:<br>• o item **Dashboard** do menu (`/executive-dashboard`) pertence a **Inteligência empresarial** no catálogo, mas é a tela inicial, e as rotas `/dashboard` da API são Core: definir se o painel básico fica no Core antes do MOD-03b;<br>• o catálogo `2026-12-07.modular-v2` lista `/finance` no Financeiro, mas a página real é `/finances` (`/finance`, `/launches`, `/invoices` e `/expenses` redirecionam para ela). O web trata com apelidos testados contra o `App.tsx`; corrigir o `includes` exige nova versão do catálogo (conteúdo publicado é imutável);<br>• `/risk/explain/person` (Governança na API) é usado na tela de Pessoas;<br>• rotas sem sessão (webhooks, callbacks, links de cliente) devem ficar **fora** de qualquer guarda de módulo no MOD-03b. |
| 08/12/2026 | MOD-06a | Fundação da navegação modular:<br>• `billing.entitlements` no BFF lê `GET /commercial/entitlements`, com contrato de saída estrito (campos de projeção nunca passam). Papel sem leitura (CONTRACTOR) recebe `null`;<br>• `commercial-navigation.ts` liga cada item do menu ao Core ou a um módulo pelas **rotas do catálogo**, que a API agora expõe por módulo (`routes`). Não há segundo mapa;<br>• menu lateral e menu móvel recebem `data-commercial-area`/`data-commercial-state`;<br>• **nada é ocultado:** `COMMERCIAL_NAVIGATION_HIDES_ITEMS = false`, a visibilidade segue só o RBAC, e há falha aberta (sem dados, estado `unknown`).<br>Documento: `docs/product/NEXO_MODULAR_MOD06A_NAVEGACAO_MODULAR.md`. |
| 08/12/2026 | Merge | [PR #1316](https://github.com/machado470/NexoGestao/pull/1316) (P2 da #1315, relatório paginado, MOD-06a) mergeada na `main` (`b1a488d`). |
| 08/12/2026 | Deploy automático | `b1a488d`: `pages` 09:46:32, `api-docker` 09:48:10, `Production Compose validation` 09:49:19 e `ci` 09:55:58 UTC, todos `success`. Homologação: deploys criados às 09:45:38, esperando o CI (Wait for CI) e liberados depois do `ci`. Resultado: web `fe65625c-a04d-4206-a0c2-e43b6b84c842` `SUCCESS` às 09:57:06 e api `c24f393b-0244-4c2a-9f39-e81d925946b9` `SUCCESS` às 09:57:35. **Produção intacta:** api e web em `e84109a` (deploys de 07/12), sem gatilho. |
| 08/12/2026 | Correção P2 (Codex, #1316) | **Isolamento multi-tenant no relatório de impacto.** Nas rotas HTTP, o middleware do `PrismaService` trocava os filtros entre organizações (`orgId in [...]`) pela organização do operador. Efeitos: o relatório tratava as outras organizações como FREE, sem overrides nem snapshots, e o detalhe por organização mostrava os dados do operador.<br>Correção, em branch e PR exclusivas (`claude/fix-impact-tenant-scope`):<br>• `@PlatformCrossTenantRead()` marca a requisição no CLS depois de conferir de novo a allowlist da plataforma. É usado só nas três rotas de projeção;<br>• com a marca, o middleware libera **somente leituras**; escritas continuam presas à organização da sessão;<br>• o serviço falha fechado (403) sem a marca, e `resolve` recusa outra organização no escopo do tenant;<br>• regra nova no inventário §35.<br>Teste HTTP real (PostgreSQL, `PrismaService`, `OrgContextInterceptor`, `TenantAccessInterceptor`, JWT) valida assinaturas, planos, overrides e snapshots de três organizações, além do isolamento das demais operações. **4 dos 9 testes falham com o middleware anterior.** |
| 08/12/2026 | Relatório de impacto na homologação | **Continua bloqueado:** `PLATFORM_ADMIN_USER_IDS` segue ausente na API da homologação (conferido só pelo nome, sem ler valores), o banco é privado e `railway ssh` exige chave registrada na conta. **Bloqueio de etapa:** MOD-03b e MOD-06b não avançam até esta correção ser mergeada e homologada e o relatório ser executado e validado pelo proprietário. |
| 08/12/2026 | Pendência encontrada (fora desta correção) | `GET /admin/commercial/tenants` (visão comercial de todas as organizações) tem o mesmo problema de escopo. Ela usa `getContext` sem modo somente leitura, então pode até criar assinatura na organização do operador. Registrada como tarefa separada: aplicar o mesmo contexto da plataforma, em modo somente leitura. |
| 08/12/2026 | Merge | [PR #1317](https://github.com/machado470/NexoGestao/pull/1317) (isolamento multi-tenant do relatório de impacto) mergeada na `main` (`ada9768`). |
| 08/12/2026 | Deploy automático | `ada9768`: `pages` 10:12:55, `api-docker` 10:14:31, `Production Compose validation` 10:15:36 e `ci` 10:19:49 UTC, todos `success`. Homologação: deploys em `WAITING` desde 10:12:04 (Wait for CI); web `9a38ba8a-c226-4afb-9cb3-320e349192ce` `SUCCESS` às 10:20:30 e api `bc73b083-23e6-4e21-a0eb-d1a6cf9e8caf` `SUCCESS` às 10:21:36. **Produção intacta:** api e web em `e84109a` (deploys `76c5e1c5…` e `7e26dbd4…` de 07/12), sem gatilho de deploy. |
| 08/12/2026 | Correção: `GET /admin/commercial/tenants` | **Isolamento multi-tenant na visão comercial da plataforma.** Sob o escopo do tenant, cada leitura por organização era presa à organização do operador. Efeitos:<br>• toda organização aparecia com o plano, as capacidades e o consumo do operador;<br>• se o operador não tivesse assinatura, `getContext` → `ensureDefaultSubscription` **criava uma**.<br>Correção (branch `claude/fix-admin-tenants-scope`):<br>• a rota usa o mesmo `@PlatformCrossTenantRead()` da #1317;<br>• o serviço falha fechado (403) sem o contexto da plataforma;<br>• a visão é estritamente de leitura: `getContextsReadOnly` (FREE em memória, nunca cria assinatura) e consumo em lote (`groupBy` por fonte, mesmas regras de `readUsage`), com número fixo de consultas;<br>• os auxiliares de escopo foram para `prisma/tenant-scope.ts`, compartilhados pelos dois serviços comerciais, sem segunda arquitetura;<br>• a regra do inventário §35 inclui a rota.<br>Teste HTTP real (PostgreSQL, `PrismaService`, `OrgContextInterceptor`, JWT) com três organizações (operador sem assinatura, PRO com override e consumo, STARTER suspensa). Confere plano, status, bloqueio, capacidade e consumo de cada uma; consumo em lote igual ao medidor individual; nenhuma escrita (assinaturas, snapshots, overrides, timeline, auditoria); autorização; isolamento do tenant. **4 dos 5 testes falham com o código anterior.** |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até: (1) o relatório de impacto ser executado na homologação e validado pelo proprietário (`PLATFORM_ADMIN_USER_IDS` ainda ausente lá); (2) as decisões D4 e D5. |
| 08/12/2026 | Merge | [PR #1318](https://github.com/machado470/NexoGestao/pull/1318) (isolamento e somente leitura em `GET /admin/commercial/tenants`) mergeada na `main` (`980937a`). Revisão do Codex na #1318: concluída, sem apontamentos. |
| 08/12/2026 | Deploy automático | `980937a`: `pages` 15:28:38, `api-docker` 15:29:40, `Production Compose validation` 15:31:32 e `ci` 15:35:35 UTC, todos `success`. Homologação (Wait for CI): web `bc3fde10-b503-49a8-ad0b-72c8d99cecc6` `SUCCESS` às 15:36:20 e api `d4afb591-73bd-497d-8f38-8f6fb2cfec81` `SUCCESS` às 15:37:09. **Produção intacta:** api e web em `e84109a` (deploys `76c5e1c5…` e `7e26dbd4…` de 07/12), sem gatilho de deploy, conferido de novo antes da PR. |
| 08/12/2026 | MOD-07b | **Interface administrativa do catálogo comercial** em `/admin/commercial-catalog` (branch `claude/mod-07b-admin-catalog-ui`). Usa as rotas do MOD-07a pelo BFF (`commercialCatalogAdmin`), sem mudança na API, e os componentes do design system.<br>• Mostra versões, integridade, comparação de preços com o catálogo vigente e histórico de preço por item.<br>• Publicar e retirar seguem um fluxo controlado: motivo auditado, vigência (para publicar), confirmação e hash revisado. A tela fica em **somente leitura enquanto a publicação estiver desligada** na API (padrão).<br>• Acesso exclusivo dos administradores da plataforma, decidido pela API (`PlatformAdminGuard`). A rota não aparece no menu das organizações. Saídas do BFF estritas, sem composição D5.<br>Testes: BFF 11, tela e lógica 16 (autorização, isolamento, acessibilidade e responsividade), contrato BFF → API; integração comercial da API em PostgreSQL real: **47** aprovados (6 suítes). Web completo: **1.653** testes, `typecheck`, lint e `build`. Verificação visual em 375 px sem rolagem horizontal. Documento: `docs/product/NEXO_MODULAR_MOD07B_ADMINISTRACAO_COMERCIAL_UI.md`. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a validação do relatório de impacto na homologação (`PLATFORM_ADMIN_USER_IDS` ainda ausente lá) e as decisões D4 e D5. `COMMERCIAL_CATALOG_PUBLISHING_ENABLED` continua ausente; liberar depende do proprietário. |
| 08/12/2026 | Merge | [PR #1319](https://github.com/machado470/NexoGestao/pull/1319) (MOD-07b) mergeada na `main` (`7947536`) às 16:17:48 UTC. |
| 08/12/2026 | Deploy automático | `7947536`: `pages` 16:18:45, `api-docker` 16:20:15, `Production Compose validation` 16:21:50 e `ci` 16:27:51 UTC, todos `success`. Homologação: deploys em `WAITING` desde 16:17:51 (Wait for CI); web `fd4b3270-8046-4bb2-930a-12319486c284` `SUCCESS` às 16:28:27 e api `3bffc4f5-5bc1-46a3-b363-7028f0e20fac` `SUCCESS` às 16:29:35. **Produção intacta:** api e web em `e84109a` (deploys `76c5e1c5…` e `7e26dbd4…` de 07/12), sem gatilho de deploy. |
| 08/12/2026 | Codex na #1319 | **1 apontamento P2:** o histórico de preço de módulos e adicionais só abria pela tabela de diferenças, que fica vazia na versão vigente. Corrigido em branch e PR próprias ([PR #1320](https://github.com/machado470/NexoGestao/pull/1320)): nova seção "Itens e preços" com planos, Core, módulos e adicionais, cada um com histórico. 4 testes de regressão (falham no código anterior); web **1.657** testes, `typecheck`, lint e `build`. Codex na #1320: **sem apontamentos**. Em revisão, sem merge. |
| 08/12/2026 | Validação do MOD-07b na homologação (sem sessão) | Playwright em desktop (1366 px) e celular (iPhone 13, 390 px) sobre `7947536`:<br>• `/admin/commercial-catalog` redireciona ao login preservando o destino (`/login?redirect=%2Fadmin%2Fcommercial-catalog`);<br>• sem erros no console e sem rolagem horizontal;<br>• o BFF `commercialCatalogAdmin.overview` existe e responde 401 sem sessão;<br>• a API `GET /v1/admin/commercial/catalog` responde 401;<br>• o pacote da tela está publicado (`CommercialCatalogAdminPage-*.js`, com "Publicação desativada neste ambiente").<br>Nenhuma publicação ou retirada. **A validação autenticada depende de `PLATFORM_ADMIN_USER_IDS`** (procedimento preparado, não executado: `docs/operations/homologacao-platform-admin-allowlist.md`). Para os testes, foi liberado só o acesso de rede desta sessão ao host da web da homologação; nenhuma variável do Railway mudou. |
| 08/12/2026 | Relatório de impacto: como executar | Infraestrutura conferida (só leitura): a imagem da `api` (`Dockerfile.railway`, `COPY . .`) contém `scripts/commercial/entitlements-impact.mjs` e `apps/api/dist`; o `Postgres` não tem proxy TCP público.<br>Opções:<br>• **O1 (recomendada):** `railway ssh` no serviço `api` com chave do proprietário, rodando `node scripts/commercial/entitlements-impact.mjs` em transação `READ ONLY`, sem variável nem deploy;<br>• **O2:** `PLATFORM_ADMIN_USER_IDS` só na homologação, com o procedimento acima (redeploy da API da homologação);<br>• proxy TCP no banco e mudança de comando de início: **rejeitados**.<br>Ambas dependem de ação do proprietário. |
| 08/12/2026 | Matriz D4/D5 | Documento `docs/product/NEXO_MODULAR_D4_D5_MATRIZ_DECISAO.md`, para aprovação. Perdas frente ao legado: FREE 9, STARTER 6, PRO 1 (Governança), BUSINESS 0.<br>Acoplamentos encontrados:<br>• **A1:** a tela inicial é o Dashboard de Inteligência empresarial;<br>• **A2:** o Dashboard lê `/governance/operational-state`;<br>• **A3:** a OS gera cobrança pelo `FinanceService`;<br>• **A5:** `/risk/explain/person` aparece em Pessoas;<br>• **A6:** `/finance` × `/finances`;<br>• **A7:** rotas sem sessão.<br>**Recomendações prioritárias, pendentes de aprovação formal:**<br>• **DB-1:** painel básico no Core, executivo no módulo;<br>• **FI-1:** cobrança e recebimento da OS em Gestão de serviços, Financeiro completo no módulo;<br>• **GV-1:** estado operacional no Core, risco por pessoa em Equipe, restante na Governança.<br>D4 recomendada: preservar o que está em uso + prazo de aviso para o restante. Complementos:<br>• clientes novos entram direto na composição;<br>• sazonais com janela de 12 meses;<br>• contas sem histórico mantêm o legado até fechar a janela;<br>• dados de módulo retirado ficam em leitura e exportação;<br>• overrides com data de revisão.<br>Impacto financeiro: valor de tabela não faturado de até R$ 169,30 (FREE), R$ 94,60 (STARTER) e R$ 24,90 (PRO) por cliente/mês; **receita atual inalterada**. Ordem de implementação de A1–A7 em 6 PRs pequenas, reaproveitando a classificação, o catálogo, a navegação e os overrides existentes, sem ligar restrições. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até: (1) a execução e validação do relatório de impacto na homologação (O1 ou O2); (2) a aprovação formal de DB-1, FI-1, GV-1 e da D4 com os complementos. Sem merge, deploy manual ou mudança em variáveis, credenciais, preços, Stripe, assinaturas ou produção. |
| 08/12/2026 | Merge | [PR #1320](https://github.com/machado470/NexoGestao/pull/1320) (P2 do Codex na #1319: histórico de preços de todos os itens) mergeada na `main` (`a5e5bcd`) às 20:07:22 UTC. [PR #1321](https://github.com/machado470/NexoGestao/pull/1321) (matriz D4/D5 e procedimento da allowlist) mergeada na `main` (`dce22e3`) às 20:22:12 UTC. |
| 08/12/2026 | Deploy automático | `a5e5bcd`: `pages` 20:08:15, `api-docker` 20:09:33, `Production Compose validation` 20:11:08 e `ci` 20:17:32 UTC, todos `success`. Homologação: web `f7a6812f…` `SUCCESS` às 20:18:18 (o bundle traz a seção "Itens e preços"), api `0482799f…` `SUCCESS` às 20:19:10. Produção sem deploy e sem gatilho, em `e84109a`. |
| 08/12/2026 | Deploy automático | `dce22e3`: `pages` 20:23:10, `api-docker` 20:24:40, `Production Compose validation` 20:25:51 e `ci` 20:31:42 UTC, todos `success`. Homologação: deploys em `WAITING` desde 20:22:14 (Wait for CI); web `d44d1e65-2cfd-451e-b5b3-6bc30b1cb243` `SUCCESS` às 20:32:23, api `8c3963cc-59f4-4b84-be20-47285b760c37` `SUCCESS` às 20:33:09. Produção sem deploy e sem gatilho, em `e84109a` (api `76c5e1c5…`, web `7e26dbd4…`). |
| 08/12/2026 | Relatório de impacto: O1 preparada | Procedimento `docs/operations/homologacao-impacto-o1-railway-ssh.md`. Usa `railway ssh` no serviço `api` que já existe na homologação, com o script da imagem em transação `READ ONLY`, sem redeploy e sem variável nova. **O proprietário registra e remove a própria chave SSH**; o Claude não cria nem altera credenciais. Inclui pré-verificação do ambiente (para se não for `homologacao`), saída só agregada no repositório e conferência antes e depois do deploy ativo, dos nomes das variáveis e da produção. **Não executado.** |
| 08/12/2026 | Sequência A1–A7 | Documento `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, com seis PRs:<br>1. A7, regra pura `commercialGuardApplies`;<br>2. GV-1;<br>3. DB-1, tela básica do Core sem BFF novo e destino pós-login igual enquanto a navegação restrita estiver desligada;<br>4. FI-1, cobrança da OS em `gestao_servicos` com exceções de estatísticas e exportação;<br>5. A6, nova proposta de catálogo com preços idênticos. A migração grava uma linha nova no catálogo e exige autorização explícita;<br>6. R6, uso por módulo no mesmo relatório.<br>Cada PR tem escopo, dependências, testes e critérios de aceitação. **Ordem recomendada: PR 1 → PR 2 → PR 4 → PR 3 → PR 6 → PR 5.** As PRs são preparadas sem esperar o relatório; o merge espera a aprovação da alternativa correspondente e a autorização do proprietário.<br>**DB-1, FI-1 e GV-1 seguem como recomendações pendentes de aprovação formal.** Nenhuma PR aberta; nenhuma liga restrição. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a execução e validação do relatório (O1) e a aprovação formal de D4/D5 (DB-1, FI-1, GV-1). Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, variáveis ou serviços da Railway. |
| 08/12/2026 | Merge | [PR #1322](https://github.com/machado470/NexoGestao/pull/1322) (procedimento O1 e sequência A1–A7, só documentação) mergeada na `main` (`293dc57`) às 22:32:02 UTC. |
| 08/12/2026 | CI e deploy automático | `293dc57`: `pages` 22:32:56, `api-docker` 22:34:22 e `Production Compose validation` `success`. **`ci` com `failure` às 22:35:14**: o job `quality-gates` falhou no passo "Real PostgreSQL and Redis recovery integration", em `phase23c-dlq-replay.integration.spec.ts`. A causa é uma **condição de corrida no teste**: ele confere a métrica `webhook.dispatch.dlq.total` logo depois de ver a entrega `FAILED`, mas o processador só incrementa a métrica depois de enfileirar na DLQ. Não tem relação com a mudança, que era só documentação. O Wait for CI funcionou: os deploys da homologação (api `cd3a0900…`, web `b6dfcefe…`) ficaram `SKIPPED` às 22:35:18. **A homologação continua em `dce22e3`**, funcionalmente igual. Correção do teste sugerida como tarefa separada; o re-run do CI fica a critério do proprietário. Produção sem deploy e sem gatilho, em `e84109a`. |
| 08/12/2026 | Correção P2 (Codex, #1322) | Dois apontamentos procedentes, corrigidos só na documentação:<br>1. **Fallback do catálogo:** sem versão `PUBLISHED`, `getCurrent()` devolve a `PROPOSAL` mais recente. Uma v3 gravada como `PROPOSAL` viraria o catálogo em vigor sem publicação. A PR 5 passa a gravar a v3 como **`DRAFT`**; a promoção a `PROPOSAL` só acontece junto da publicação autorizada. Critério de aceitação com teste de integração do `getCurrent()`.<br>2. **Perdas x funcionalidades:** `projectedLosses` mede módulos, não rotas. As perdas esperadas **não mudam** com as PRs 2 a 4 (FREE 9, STARTER 6, PRO 1, BUSINESS 0). O que muda é o **acesso efetivo às funcionalidades críticas**, medido numa seção `featureAccess` separada, na PR 6. |
| 08/12/2026 | PR 1 (A7) | [PR #1323](https://github.com/machado470/NexoGestao/pull/1323), em revisão. Função pura `commercialGuardApplies`: só rota autenticada de módulo é elegível; sem sessão, Core e não classificada, nunca. Testes de autenticação, autorização (RBAC inalterado, rotas da plataforma fora) e regressão contra o inventário real. A fotografia do §35 não muda. Nenhuma guarda usa a função; `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a aprovação formal de D4/D5 (DB-1, FI-1, GV-1) e a validação do relatório de impacto (O1, ainda não executado). Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |
| 08/12/2026 | Merge | [PR #1323](https://github.com/machado470/NexoGestao/pull/1323) (PR 1/A7: `commercialGuardApplies`) mergeada na `main` (`b999f4f`) às 22:50:53 UTC. Revisão do Codex: sem apontamentos. |
| 08/12/2026 | Deploy automático | `b999f4f`: `pages` 22:51:51, `api-docker` 22:53:20, `Production Compose validation` 22:54:30 e `ci` 23:01:47 UTC, todos `success`. Homologação (Wait for CI): web `bb15403d-6258-46e9-ad15-b326eb232648` `SUCCESS` às 23:02:24 e api `23f4aa0b-beef-47ed-94b5-0f18b06c75c1` `SUCCESS` às 23:03:22. `GET /v1/health` responde 200. A homologação sai de `dce22e3` e alcança a `main`. Produção sem deploy e sem gatilho, em `e84109a`. |
| 08/12/2026 | PR #1324 | Revisão do Codex no commit `2e7e40d`: **sem apontamentos**. A branch foi atualizada com a `main` (`b999f4f`). Novo ajuste: a fotografia do §35 registra papéis e guardas, não áreas, e **não muda** com a GV-1. A prova da PR 2 passa a ser um teste explícito do inventário. |
| 08/12/2026 | Teste instável de DLQ | [PR #1325](https://github.com/machado470/NexoGestao/pull/1325), em revisão. O teste `phase23c-dlq-replay` passa a esperar o job na DLQ e o contador presentes antes de conferir as contagens **exatas**. O código de produção não muda. Validação local com o mesmo script do CI (PostgreSQL e Redis reais em Docker):<br>• 3 execuções seguidas com 5/5;<br>• um atraso temporário antes do incremento reproduz a falha do CI no teste antigo, e o teste novo passa;<br>• um incremento duplicado faz o teste novo falhar, então o rigor está mantido. |
| 08/12/2026 | Análise da PR 2 (GV-1) | [PR #1326](https://github.com/machado470/NexoGestao/pull/1326), documento `docs/product/NEXO_MODULAR_PR2_GV1_ANALISE.md`. **Reclassificação não implementada**: a GV-1 segue pendente de aprovação formal. Medido no inventário real:<br>• só `GET /governance/operational-state` (→ `core`) e `GET /risk/explain/person/:personId` (→ `gestao_equipe`) mudam de área;<br>• papéis por área e fotografia do §35 ficam idênticos.<br>**Achado:** `risk.explainPerson` existe no BFF, mas nenhuma tela o usa. Recomendação: manter a regra A5 na PR 2. Adiá-la é decisão do proprietário. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a aprovação formal de D4/D5 (DB-1, FI-1, GV-1) e a validação do relatório de impacto (O1, ainda não executado). Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |
| 08/12/2026 | Merge | [PR #1325](https://github.com/machado470/NexoGestao/pull/1325) (teste de DLQ) às 23:13:36 UTC (`28c3b61`); [PR #1324](https://github.com/machado470/NexoGestao/pull/1324) (P2 da #1322 e §12.5) às 23:25:47 (`4694576`); [PR #1326](https://github.com/machado470/NexoGestao/pull/1326) (análise GV-1) às 23:34:51 (`d018cdb`). Revisões do Codex nas três: sem apontamentos. |
| 08/12/2026 | Deploy automático | `d018cdb`: `pages` 23:35:49, `api-docker` 23:37:14, `Production Compose validation` 23:38:42 e `ci` 23:44:45 UTC, todos `success`. Homologação (Wait for CI): web `a95ad991-597e-4f2c-b4b1-200e0daac7cf` `SUCCESS` às 23:45:24 e api `7d385bf1-cb94-46d2-b628-6837afa9cea6` `SUCCESS` às 23:46:10. `GET /v1/health` responde 200. Produção sem deploy e com zero gatilhos, em `e84109a`. |
| 08/12/2026 | **Aprovação formal da GV-1** | O proprietário aprovou a GV-1:<br>• `/governance/operational-state` → Core;<br>• `/risk/explain/person` → Gestão de equipe;<br>• as demais rotas permanecem nas áreas atuais.<br>A regra A5 foi mantida, conforme a recomendação da análise. **DB-1 e FI-1 continuam pendentes.** |
| 08/12/2026 | PR 2 (GV-1) | [PR #1328](https://github.com/machado470/NexoGestao/pull/1328), em revisão. Duas regras antes de `/governance` e `/risk` em `COMMERCIAL_AREA_RULES`, e `classifyRoutePathWith`, a mesma classificação sobre regras dadas, só para prova.<br>**Prova sobre todas as rotas reais:** a diferença entre a classificação sem e com as regras GV-1 é **exatamente** `GET /governance/operational-state` (→ `core`) e `GET /risk/explain/person/:personId` (→ `gestao_equipe`). Papéis e guardas das duas rotas, papéis por área e fotografia do §35 ficam iguais. A Governança avançada mantém as outras 10 rotas.<br>**Mutação:** regra depois de `/governance` derruba 5 testes; regra ampla (`/risk` → equipe) derruba 6.<br>**Validação:** API com 2209 testes, typecheck e build; web com 1657 testes, typecheck e build. Nenhuma flag comercial ligada. |
| 08/12/2026 | Análise da PR 4 (FI-1) | [PR #1327](https://github.com/machado470/NexoGestao/pull/1327), documento `docs/product/NEXO_MODULAR_PR4_FI1_ANALISE.md`. **Não implementada.** Medido no inventário real:<br>• 11 rotas do ciclo da cobrança (ADMIN/MANAGER) passariam a `gestao_servicos`;<br>• papéis por área iguais;<br>• relatórios, exportação, automação, despesas, lançamentos, faturas, razão e checkout da Stripe continuam no Financeiro.<br>**Achado:** registrar o recebimento e cancelar a cobrança só existem na tela Finanças. Antes do MOD-06b, é preciso levá-los à OS. Decisões 5.1 a 5.4 para o proprietário. |
| 08/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a aprovação formal de D4/D5 (DB-1 e FI-1 pendentes; GV-1 aprovada) e a validação do relatório de impacto (O1, não executado). Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |
| 09/12/2026 | Merge | #1327 (análise FI-1, `d07aaf3`, 23:56:58 UTC de 08/12) e #1328 (GV-1, `5b023c1`, 00:08:51 UTC) mergeadas na `main`. |
| 09/12/2026 | Deploy automático | `5b023c1`: `pages` 00:09:42, `api-docker` 00:11:21, `Production Compose validation` 00:12:49 e `ci` 00:19:08 UTC, todos `success`. Homologação (Wait for CI): web `1603d9d6-7318-4e45-9170-7d4db52a93a2` `SUCCESS` 00:19:47, api `001959d7-f53b-44de-879b-82c34e7433a7` `SUCCESS` 00:20:37; `/v1/health` 200. Produção sem deploy e sem gatilho, em `e84109a`. A GV-1 está homologada. |
| 09/12/2026 | **Aprovação formal da FI-1** | O proprietário aprovou a FI-1:<br>• 5.1: as 11 rotas propostas passam para Gestão de serviços;<br>• 5.2: o lembrete fica no ciclo da cobrança, com dependência comercial do WhatsApp documentada; quando as restrições forem ativadas, o envio exige também o direito ao WhatsApp;<br>• 5.3: `/payments/charges` entra no ciclo;<br>• 5.4: recebimento e cancelamento de cobrança na tela de OS são pré-requisito obrigatório do MOD-06b. |
| 09/12/2026 | PR 4 (FI-1) | [PR #1329](https://github.com/machado470/NexoGestao/pull/1329), em revisão. Sete regras antes de `// Financeiro.`: quatro exceções de gestão (`stats`, `revenue-by-month`, `export`, `automation`) e três regras gerais para Gestão de serviços. Prova no inventário real: só as 11 rotas aprovadas mudam (`financeiro` → `gestao_servicos`); papéis, guardas e snapshot §35 inalterados. `COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS` registra a exigência do WhatsApp no lembrete, **sem aplicá-la**. Plano da dependência: `docs/product/NEXO_MODULAR_DEPENDENCIA_WHATSAPP_COBRANCA.md` (seis pontos de envio; envio explícito recusado e envio automático pulado com `module_not_entitled`, ambos só quando as restrições forem ativadas). API: 2221 testes, typecheck e build OK; integração comercial em Postgres: 47 testes. |
| 09/12/2026 | PR 4b (recebimento na OS) | [PR #1330](https://github.com/machado470/NexoGestao/pull/1330), em revisão. "Registrar recebimento" e "Cancelar cobrança" na tela de OS, reutilizando `finance.charges.pay` e `finance.charges.cancel` do BFF (sem rota nova na API), restritos a ADMIN e MANAGER (`finance:update`) e a cobranças pendentes ou vencidas. Web: 1667 testes, typecheck e build OK. Pendência registrada: a tela de Finanças ainda tem cópia própria dos diálogos. |
| 09/12/2026 | Análise da PR 3 (DB-1) | [PR #1331](https://github.com/machado470/NexoGestao/pull/1331), documento `docs/product/NEXO_MODULAR_PR3_DB1_ANALISE.md`. **Não implementada.** A tela inicial atual só lê dados do Core. Recomendação: DB-1a, que tira `/executive-dashboard` do `includes` de Inteligência empresarial no catálogo v3, sem tela nova. Decisões 7.1 a 7.3 pendentes. |
| 09/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados**: DB-1 aguarda aprovação formal; a PR 4b é pré-requisito do MOD-06b; o relatório de impacto (O1) não foi executado. Restrições comerciais não ativadas. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |
| 09/12/2026 | Merge | #1329 (FI-1, `cab13b5`, 00:35:18 UTC), #1330 (recebimento na OS, `6c6956c`, 00:46:55) e #1331 (análise DB-1, `4b7f012`, 00:58:40). |
| 09/12/2026 | Deploy automático | `4b7f012`: `pages` 00:59:41, `api-docker` 01:01:08, `Production Compose validation` 01:02:17 e `ci` 01:09:23 UTC, todos `success`. Homologação (Wait for CI): web `550baf4b-b816-4f34-8e59-a4ac6bc09351` `SUCCESS` 01:10:11, api `797c199b-afab-4390-95c8-62aaf406b08a` `SUCCESS` 01:10:46; os deploys de `cab13b5` e `6c6956c` ficaram `REMOVED`, substituídos pelo mais novo. `/v1/health` 200. Produção sem deploy, em `e84109a`, e com zero gatilhos. **FI-1 e o recebimento na OS estão homologados.** |
| 09/12/2026 | Estratégia de execução | O proprietário trocou a estratégia: lotes coesos, uma PR por conjunto compatível (§12.4). |
| 09/12/2026 | Lote B (DB-1a + catálogo v3 em código + R6) | Uma PR, três commits (detalhes na seção 5 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`):<br>1. proposta `2026-12-09.modular-v3` **só em código**, com preços idênticos e só duas mudanças: `/finances` no Financeiro e a DB-1a. Não é lida pelo serviço nem gravada;<br>2. invariante web: os onze destinos de entrada da tela inicial nunca são rota de módulo na v3;<br>3. R6: `featureAccess` e uso por módulo (90 dias, em lote) no mesmo relatório, com `--usage`/`--features`; saída padrão idêntica. FREE sem overrides mantém o ciclo operacional; só o lembrete depende do WhatsApp.<br>**O merge depende da aprovação formal da DB-1 (7.1 e 7.2).** O registro `DRAFT` da v3 fica numa entrega separada (migração que grava dados), com autorização própria. |
| 09/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados**: DB-1 aguarda aprovação; relatório O1 (agora com `--usage --features`) não executado. Catálogo não publicado e nenhuma versão gravada; restrições desligadas. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |
| 09/12/2026 | Merge | #1332 (Lote B) mergeada na `main` (`510a164`, 01:25:36 UTC). Codex sem apontamentos. |
| 09/12/2026 | Deploy automático | `510a164`: `pages` 01:26:31, `api-docker` 01:27:53, `Production Compose validation` 01:29:18 e `ci` 01:34:58 UTC, todos `success`. Homologação (Wait for CI): web `c3d4af90-6219-468d-9439-0276df3153f8` `SUCCESS` 01:35:40, api `62946a7c-f36b-4ec8-ad5f-c505c1014023` `SUCCESS` 01:36:23; `/v1/health` 200. Produção sem deploy e com zero gatilhos, em `e84109a`. |
| 09/12/2026 | **Aprovação formal da DB-1a** | O proprietário aprovou:<br>• 7.1: a **DB-1a** (a tela inicial atual passa a ser Core, sem tela nova);<br>• 7.2: a descrição **"Curva ABC e indicadores comerciais"** para Inteligência empresarial no catálogo v3.<br>A 7.3 (números de módulos não contratados na tela inicial) continua pendente, para o MOD-06b. A v3 segue só em código: gravar ou publicar exige autorização específica. |
| 09/12/2026 | Relatório O1 (`--usage --features`) | **Não executado: bloqueado.** A sessão na nuvem tentou o `railway ssh`, e a CLI pediu uma chave SSH registrada (`No SSH keys found`). Registrar a chave é mudar credenciais da conta, o que o Claude não faz, e não há computador do proprietário conectado à sessão. **Próximo passo, com o proprietário:** roteiro `docs/operations/homologacao-impacto-o1-railway-ssh.md`, seções 3 a 5.3, e envio dos agregados. A leitura do relatório e as limitações da medição estão na §8.1 do roteiro. Sem relatório, a análise das perdas por plano, dos módulos em uso e das funcionalidades críticas na homologação fica pendente, e **MOD-03b e MOD-06b continuam bloqueados.** |
| 09/12/2026 | Jornada da OS na homologação | **Verificado, somente leitura:**<br>• o web publicado (`ServiceOrdersPage-Vldf33gv.js`) tem "Registrar recebimento", "Cancelar cobrança", os dois formulários e as chamadas `finance.charges.pay`, `cancel` e `list`;<br>• na API, `POST /v1/finance/charges/:id/pay` e `/cancel` e `GET /v1/finance/charges?serviceOrderId=` respondem 401 sem sessão (rota existe e exige autenticação), e uma rota inexistente responde 404;<br>• no BFF, `finance.charges.pay` responde 401 sem sessão.<br>**Não verificado pela interface:** a jornada completa pede uma sessão na homologação. Não há conta de QA, e criar uma pelo cadastro grava uma organização (que entraria no relatório O1) e dispara um e-mail real pelo Resend da homologação. Isso fica para decisão do proprietário. A mesma jornada foi coberta por um e2e em PostgreSQL real no Lote C. Nenhuma transação real. |
| 09/12/2026 | Lote C (precisão da R6 + jornada da OS) | PR única, seção 6 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`:<br>1. **Precisão da medição**, corrigindo falsos positivos achados na análise do código antes do relatório:<br>&nbsp;&nbsp;– a pessoa do administrador fazia toda organização nova "usar" Gestão de equipe;<br>&nbsp;&nbsp;– lembretes automáticos sem provedor contavam como uso de WhatsApp.<br>&nbsp;&nbsp;Também entram a última atividade por módulo (clientes sazonais, `lossesInDormantUse`) e o uso por tabela;<br>2. **E2E da jornada OS → cobrança → recebimento e cancelamento:** filtro `serviceOrderId` fora da primeira página global, STAFF recusado, 409 com versão desatualizada, cobrança paga não cancela;<br>3. **Documentação:** aprovação da DB-1a, situação da O1 e leitura e limitações do relatório. |
| 09/12/2026 | Bloqueios mantidos | **MOD-03b e MOD-06b continuam bloqueados** até a validação do impacto (relatório O1). Catálogo v3 nem gravado nem publicado; restrições desligadas. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas ou serviços da Railway. |
| 09/12/2026 | Merge | #1333 (Lote C) mergeada na `main` (`55ccf34`, 01:51:00 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `55ccf34`: `pages` 01:51:54, `api-docker` 01:53:09, `Production Compose validation` 01:54:50 e `ci` 01:58:50 UTC, todos `success`. Homologação (Wait for CI): web `27571067-c145-4258-83ec-86eb5d9a59f1` `SUCCESS` 01:59:30, api `976ef71d-091d-4e11-9561-0219d4616e4f` `SUCCESS` 02:00:20 (deploys de `510a164` `REMOVED`, substituídos); `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. |
| 09/12/2026 | Alternativas ao SSH para a O1 | **Investigadas e descartadas, porque todas exigem mudança:**<br>• endpoint administrativo HTTP: exige `PLATFORM_ADMIN_USER_IDS`, variável nova com redeploy, e libera escritas de plataforma;<br>• acesso direto ao banco: o Postgres da homologação não tem `DATABASE_PUBLIC_URL` nem proxy TCP, então seria infraestrutura nova;<br>• `railway run` fora da Railway: o `DATABASE_URL` é da rede interna;<br>• serviço temporário ou troca do comando de início: alteram serviço.<br>**Conclusão: o SSH com a chave do proprietário é indispensável.** O roteiro O1 ganhou a seção 9, com os comandos exatos para o PowerShell. |
| 09/12/2026 | Empresa de demonstração | A demonstração oficial (`POST /demo/bootstrap/live`, onboarding) cria cliente, OS, uma cobrança de OS paga e outra em aberto, e registra `idempotencyRecord` (`DEMO_BOOTSTRAP`/`live`). Nenhuma semente roda na Railway: o `docker-entrypoint.sh` recusa `SEED_MODE`, e o `preDeploy` só aplica migrações. **Saber se existe uma empresa reaproveitável na homologação exige ler o banco.** Por isso, a flag `--demo` entrou no script da O1: mesma transação `READ ONLY`, e lista as empresas de demonstração só com ids e contagens. Ela responde na mesma execução da O1, depois do deploy do Lote D. |
| 09/12/2026 | Decisão 7.3 preparada | Diretriz do proprietário: preservar os indicadores do Core, ocultar valores exclusivos de módulos não contratados e oferecer a contratação. Modelo inativo em `apps/web/client/src/lib/home-kpi-commercial.ts` (interruptor `HOME_KPIS_APPLY_COMMERCIAL_STATE = false`). Na v3, o FREE mantém cinco números; "Falhas de comunicação" vira "Disponível no módulo WhatsApp" com contratação em `/billing`. "Recebido na semana" e "Caixa em risco" mantêm o número (dados da OS, FI-1), e o atalho para Finanças vira contratação. Detalhes e pontos para aprovar: `docs/product/NEXO_MODULAR_PR3_DB1_ANALISE.md` §7.3. **Aguarda aprovação formal**; a ligação à tela fica no MOD-06b. |
| 09/12/2026 | Lote D (O1 sem bloqueios técnicos + 7.3) | PR única, seção 7 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`:<br>1. inventário `--demo`, somente leitura, com teste unitário e em PostgreSQL real;<br>2. modelo da 7.3, inativo, com teste de contrato contra os cartões da tela inicial;<br>3. roteiro O1 para PowerShell e registro das alternativas investigadas. |
| 09/12/2026 | Bloqueios mantidos (Lote D) | **MOD-03b e MOD-06b continuam bloqueados** até a validação do relatório O1 e a aprovação da 7.3. Catálogo v3 nem gravado nem publicado; restrições desligadas. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge | #1334 (Lote D) mergeada na `main` (`1a3c8e9`, 10:40:43 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `1a3c8e9`: `pages` 10:41:45, `api-docker` 10:42:47, `Production Compose validation` 10:44:22 e `ci` 10:48:53 UTC, todos `success`. Homologação (Wait for CI): web `f729027b-6312-47c5-bf6c-6720c2690b0e` `SUCCESS` 10:49:31, api `576a6411-85a6-4995-a3ee-28721360e86c` `SUCCESS` 10:50:12 (deploys de `55ccf34` `REMOVED`); `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. Com isso, `--demo` está disponível na homologação. |
| 09/12/2026 | Relatório O1 | **Preparado para o PowerShell**, com `--usage --features --demo`: seção 9 do roteiro `docs/operations/homologacao-impacto-o1-railway-ssh.md`. A execução fica com o proprietário. |
| 09/12/2026 | **Aprovação formal da 7.3** | O proprietário aprovou:<br>• cartões visíveis;<br>• valores exclusivos de módulos não contratados ocultos;<br>• contratação em `/billing`;<br>• **prioridade para a OS** quando a funcionalidade está no plano.<br>No FREE, "Recebido na semana" e "Caixa em risco" mantêm o número e levam à lista de OS. Implementado no modelo desligado; a ligação à tela fica no MOD-06b. |
| 09/12/2026 | Lote E (unificação, auditoria e contratação) | PR única, seção 8 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`:<br>1. diálogos de recebimento unificados entre Finanças e OS;<br>2. 7.3 aprovada, com prioridade para a OS;<br>3. auditoria das dependências entre módulos;<br>4. jornada de contratação personalizada validada contra a API em todas as combinações;<br>5. testes de mudança de plano, em unidade e em PostgreSQL real. |
| 09/12/2026 | Achados da auditoria (pré-requisitos do MOD-03b) | 1. A OS e a agenda do FREE leem responsáveis em Gestão de equipe (`/people/assignees`), que o FREE não tem: reclassificar como Core.<br>2. Os materiais da OS (Estoque) devem degradar sem o módulo.<br>3. O trigger do snapshot grava `LEGACY_FULL_ACCESS` em toda assinatura nova e em toda troca de plano: deve passar a gravar a política vigente antes das restrições.<br>4. CRM, Financeiro e WhatsApp dependem da Gestão de serviços sem `requires`: afeta só o plano personalizado; entra na próxima versão do catálogo, com autorização.<br>Detalhes em `docs/product/NEXO_MODULAR_AUDITORIA_DEPENDENCIAS.md`. Nenhum foi corrigido neste lote: as correções mexem na classificação da API e no catálogo. |
| 09/12/2026 | Bloqueios mantidos (Lote E) | **MOD-03b e MOD-06b continuam bloqueados** até a validação do relatório O1 e a correção dos achados acima. Catálogo v3 nem gravado nem publicado; restrições desligadas. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge | #1335 (Lote E) mergeada na `main` (`6614d28`, 15:12:10 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `6614d28`: `pages` 15:13:04, `api-docker` 15:14:37, `Production Compose validation` 15:16:06 e `ci` 15:22:40 UTC, todos `success`. Homologação (Wait for CI): web `895e34d2-406c-42db-a073-480243f401dd` `SUCCESS` 15:23:20, api `3134a076-f49e-4715-b78e-e434118ce6cb` `SUCCESS` 15:24:05 (deploys de `1a3c8e9` `REMOVED`); `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. |
| 09/12/2026 | Lote F (política nas mudanças de plano e desacoplamento) | PR única, seção 9 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`:<br>1. **Política herdada nas mudanças de plano.** Migração só de funções: o snapshot herda a política da assinatura ou da organização, com legado como padrão. Clientes atuais: resultado idêntico.<br>2. **CO-1:** `GET /people/assignees` no Core, com RBAC intacto.<br>3. **OS sem Estoque:** materiais degradam, e um teste da API prova a independência.<br>4. **CRM, Financeiro, WhatsApp e Indicadores desacoplados** por degradação (`useModuleAvailable`, inativo pelo interruptor do MOD-06a), sem `requires` e sem mudar a v3.<br>5. **Validação:** upgrades, downgrades, exceções (override), isolamento multi-tenant, permissões e fluxo operacional canônico em PostgreSQL real. |
| 09/12/2026 | Achados do Lote E resolvidos | Os quatro pré-requisitos técnicos do MOD-03b estão atendidos. Detalhes em `docs/product/NEXO_MODULAR_AUDITORIA_DEPENDENCIAS.md` §5. Ficam para decisão do proprietário, sem bloquear: declarar Gestão de serviços como requisito do CRM no plano personalizado, na próxima versão do catálogo, ou manter a degradação. |
| 09/12/2026 | Bloqueios mantidos (Lote F) | **MOD-03b e MOD-06b continuam bloqueados até a validação do relatório O1.** Catálogo v3 nem gravado nem publicado. Restrições e interruptores desligados. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas reais, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge | #1336 (Lote F) mergeada na `main` (`6766df7`, 15:48:24 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `6766df7`: `pages` 15:49:16, `api-docker` 15:50:54, `Production Compose validation` 15:52:25 e `ci` 15:57:53 UTC, todos `success`. Homologação (Wait for CI): web `a148dcd5-ec45-44e1-bd9a-b9db801f41dc` `SUCCESS` 15:58:46, api `67b306c0-3594-4b15-8fa8-c3abcea839e5` `SUCCESS` 15:59:38. **Migração aplicada** pelo `preDeploy` às 15:59:19 (`20261222090000_commercial_snapshot_policy_inheritance`, conforme o log do deploy, somente leitura). `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. |
| 09/12/2026 | Fase 2.3C | As três suítes destrutivas (recuperação do PostgreSQL, recuperação do Redis e DLQ/replay) rodaram em **infraestrutura local isolada**: Docker descartável com o roteiro oficial `scripts/run-phase23c-recovery.sh`, projeto e portas próprios. **3 suítes e 5 testes passando**. Containers e volumes removidos ao final. |
| 09/12/2026 | Lote G (auditoria completa e ativação gradual) | PR única, seção 10 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`:<br>1. **Auditoria estendida às telas do Core e ao layout:** nove chamadas a módulos sem degradação foram corrigidas (Clientes, Perfil, Auditoria e busca global no BFF).<br>2. **Troca oficial de política e rollback:** migração só de funções, com trava contra corrida. Registro de políticas e decisão por estágio (`off`, `shadow`, `enforce`), com estágio `off`.<br>3. **Segurança das mudanças de plano:** corridas testadas em PostgreSQL real e provadas por mutação; nenhuma exclusão de assinatura; correção das chaves herdadas do protótipo.<br>4. **Roteiro de ativação gradual, proteção do legado e rollback:** `docs/product/NEXO_MODULAR_ATIVACAO_GRADUAL.md`. |
| 09/12/2026 | Bloqueios mantidos (Lote G) | **MOD-03b e MOD-06b continuam bloqueados até a validação do relatório O1.** Estágio de ativação `off`; todos os clientes em `LEGACY_FULL_ACCESS`; restrições e interruptores desligados; catálogo v3 nem gravado nem publicado. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas reais, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge | #1337 (Lote G) mergeada na `main` (`1af5d20`, 16:23:34 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `1af5d20`: `pages` 16:24:31, `api-docker` 16:26:02, `Production Compose validation` 16:27:41 e `ci` 16:31:45 UTC, todos `success`. Homologação (Wait for CI): web `edfed8ed-a0e3-41ef-854d-cc3541955ef0` `SUCCESS` 16:32:36, api `767a0c9a-1f1b-46a0-a90f-ffff1db9d786` `SUCCESS` 16:33:20. **Migração aplicada** pelo `preDeploy` às 16:32:48 (`20261223090000_commercial_policy_change_function`, conforme o log do deploy, somente leitura). `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. |
| 09/12/2026 | Lote H (MOD-03b e MOD-06b preparados, sem integrar) | PR única, seção 11 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md` e `docs/product/NEXO_MODULAR_MODO_SOMBRA.md`:<br>1. **MOD-03b:** decisão por rota, contrato de recusa 403 `COMMERCIAL_MODULE_NOT_INCLUDED`, guarda como interceptor **não registrado** (roda depois do RBAC, só recusa, falha segura) e modo sombra (log, OTEL, instantâneo e critérios de aceite).<br>2. **MOD-06b:** acesso direto por URL (`allow`/`upsell`) e recusa comercial no BFF e no web, **não usados** pelas rotas.<br>3. **Auditoria** sobre todas as rotas da API e do `App.tsx`: decisões, legado, RBAC, menu ⇔ URL ⇔ seções.<br>4. **Validação** de contratação personalizada, upgrade, downgrade, legado e rollback sobre todas as rotas, em v2 e v3.<br>5. **Correção:** apelido `/launches` digitado na URL herdava Core; agora herda o Financeiro. |
| 09/12/2026 | Bloqueios mantidos (Lote H) | **Guarda do MOD-03b não registrada; estágio `off`; interruptores do web desligados**; todos os clientes em `LEGACY_FULL_ACCESS`; catálogo v3 nem gravado nem publicado. Integrar depende da validação do O1 e de autorização. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas reais, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge | #1338 (Lote H) mergeada na `main` pelo proprietário (`77cf392`, 19:02:01 UTC). Codex: "Didn't find any major issues", sem comentários na linha. |
| 09/12/2026 | Deploy automático | `77cf392`: `pages` 19:02:49, `api-docker` 19:04:38, `Production Compose validation` 19:05:56 e `ci` 19:10:32 UTC, todos `success`. Homologação (Wait for CI): web `5f744ddb-1bca-4aa9-8458-62ded37de965` `SUCCESS` 19:11:46, api `58a29285-ac58-40af-a089-3141a945dd0c` `SUCCESS` 19:12:48; `preDeploy`: "No pending migrations to apply" (Lote H sem migração). `/v1/health` 200. Produção em `e84109a` (api `76c5e1c5`, web `7e26dbd4`), sem deploy novo e **0 gatilhos**. |
| 09/12/2026 | Relatório O1 (Lote I) | **Na homologação: não executado, bloqueado pela chave SSH.** A sessão na nuvem não tem a Railway CLI nem chave registrada, e não há computador do proprietário conectado; registrar chave é mudar credenciais. **Validado de ponta a ponta em PostgreSQL local:** o mesmo script, com `--usage --features --demo --tenants --validate`, como processo separado, sobre organizações dos quatro planos e uma piloto modular: saída válida, escrita recusada com 25006 na mesma configuração de transação, banco inalterado, sem nomes. Roteiro atualizado com `--validate` (§8.2 de `docs/operations/homologacao-impacto-o1-railway-ssh.md`). |
| 09/12/2026 | Lote I (O1 validável, fluxos assíncronos, ensaio da integração) | PR única, seção 12 de `docs/product/NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md` e §7 de `docs/product/NEXO_MODULAR_MODO_SOMBRA.md`:<br>1. **Validação do O1:** `validateImpactReport` (garantia de leitura, totais, ids, privacidade, cobertura), `--validate` e validador avulso.<br>2. **Fluxos assíncronos e WhatsApp:** 13 agendadores e filas classificados; único ponto de criação de mensagem de saída provado; **duas lacunas achadas** (agenda de relatório financeiro e motor de governança rodariam sem o módulo) com pontos próprios, preparados e não ligados.<br>3. **Cobertura** por organização, plano, política e módulo, em v2 e v3.<br>4. **Ensaio HTTP da integração** (só no teste): off, sombra, enforce, RBAC primeiro, legado, rollback e falha segura.<br>5. **Coerência API ⇔ web:** `tenantEnforcementView`; sombra nunca muda a tela; rollback libera as três camadas. |
| 09/12/2026 | Revisões da PR do Lote I | Três rodadas do Codex corrigidas no mesmo ramo: o validador O1 confere perdas presentes só por plano, reconcilia `usage` e `featureAccess` com o recorte por plano (um total zerado não esconde perdas em uso), recalcula plano e módulo a partir de `--tenants` e exige contagens inteiras e não negativas. Também no CI: o teste O1 compila a API quando falta `dist`, e um teste do Lote F (ordem dos snapshots) deixou de oscilar ao comparar microssegundos do banco em vez de `Date`. As rodadas seguintes do Codex falharam por **limite de uso da conta do Codex**, não por achados. |
| 09/12/2026 | Bloqueios mantidos (Lote I) | **Guarda não registrada; pontos assíncronos não ligados; estágio `off`; interruptores do web desligados**; todos os clientes em `LEGACY_FULL_ACCESS`; catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. O modo sombra depende da execução e validação da O1 na homologação e de autorização específica. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge da PR #1339 (Lote I) | Mergeada pelo proprietário. `main` em `9d7543f`. |
| 09/12/2026 | Deploy automático `9d7543f` | Os quatro workflows `success` (`pages`, `api-docker`, `Production Compose validation`, `ci` às 19:56:11). Homologação: web `a518fe8e` e api `925417c7` `SUCCESS`, sem migrações pendentes; `/v1/health` 200, `/v1/health/readiness` `ready` (banco, Prisma, fila), `/v1/health/liveness` 200. **Produção continua em `e84109a`.** |
| 09/12/2026 | Lote J — etapa I-1 (guarda registrada com estágio `off`) | PR única (seção 13 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §7 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`): `CommercialModuleInterceptor` registrado no `AppModule` depois do acesso do tenant; em `off` segue direto (sem consulta, registro ou recusa). Provado na aplicação completa em PostgreSQL real: nenhuma recusa comercial nem consulta de direitos em `off`, respostas idênticas à aplicação sem a guarda (rollback), RBAC antes do comercial, registro efetivo com `enforce` só no teste. Todos os clientes em `LEGACY_FULL_ACCESS`. |
| 09/12/2026 | Revisão da PR do Lote J | **Codex sem créditos** ("usage limits for code reviews"), sem revisão automática. Revisão técnica independente registrada na PR: efeito em `off`, origem do estágio, ordem dos interceptores e precedência do RBAC, injeção de dependências, custo, rollback. Nenhum achado bloqueante. Observação fora do escopo: `PrismaService` não desconecta no `close()` (sugestão de correção separada). |
| 09/12/2026 | Bloqueios mantidos (Lote J) | **Estágio `off`; I-2, I-3 e I-4 não iniciados; interruptores do web desligados**; catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. **O1 na homologação é pendência obrigatória antes do modo sombra (I-4).** Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge da PR #1340 (Lote J) | Mergeada pelo proprietário. `main` em `eb04df5`. |
| 09/12/2026 | Deploy automático `eb04df5` | Os quatro workflows `success`; homologação com web e api em `SUCCESS` em `eb04df52`, sem migrações pendentes; health, readiness (banco, Prisma e fila) e liveness ok. Produção inalterada em `e84109a`. |
| 09/12/2026 | Lote K — etapa I-2 (pontos assíncronos ligados com estágio `off`) | PR única (seção 14 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §8 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`): `CommercialAsyncGate` no `CommercialModule`, com o mesmo registrador da guarda HTTP; pontos `whatsapp.outbound` (9 origens, depois da idempotência e antes da reserva), `financeiro.report_schedule` (`enqueueDue` e alertas do monitor) e `governanca.enforcement_run` (por organização, antes de abrir a execução). Lacunas do relatório agendado e do motor de governança corrigidas. Recusa (só em `enforce`) nunca grava e não lança nos fluxos automáticos (sem retentativa inútil); o envio manual recebe o 403 comercial. Provado na aplicação completa em PostgreSQL real: `off` sem consulta nem registro; `enforce` só no teste pula a organização modular e mantém o legado; idempotência; rollback enfileira o período pulado uma única vez. 13 fluxos e 9 origens validados. Todos os clientes em `LEGACY_FULL_ACCESS`. |
| 09/12/2026 | Revisão da PR do Lote K (#1341) | **Codex sem créditos** ("usage limits for code reviews", duas tentativas), sem revisão automática. Revisão técnica independente registrada na PR: custo em `off`, injeção e ciclo de módulos, ordem da porta no WhatsApp, idempotência, retentativas, isolamento, falha segura, rollback. **Um achado corrigido:** em `enforce`, um envio sem conversa ainda criaria a conversa do telefone novo antes da porta; a idempotência e a porta passaram para antes da criação (teste estático, de integração e mutação). Observação fora do escopo: o executor de ações registra `success` quando o lembrete é pulado por falta do módulo (só em `enforce`; tratar na I-4). |
| 09/12/2026 | Bloqueios mantidos (Lote K) | **Estágio `off`; I-3 e I-4 não iniciados; interruptores do web desligados**; catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. **O1 na homologação é pendência obrigatória antes do modo sombra (I-4).** Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge da PR #1341 (Lote K) e deploy automático | `main` `d0291f7`; os quatro workflows `success`; homologação com web e api em `SUCCESS` em `d0291f7f`, sem migrações pendentes; health, readiness e liveness ok; produção sem deploy, em `e84109a`. |
| 09/12/2026 | Lote L — etapa I-3 (estado comercial por organização, com estágio `off`) | PR única (seção 15 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §9 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`): `forTenant` com `tenantEnforcementView`, `granted` pela projeção só quando ativo (coerente com a guarda HTTP, antes o web veria tudo liberado mesmo em `enforce`); BFF com `mode` e falha segura; portão da URL em todas as telas do layout, depois do RBAC; recusa nas telas e aviso de upgrade para `/billing?modulo=`; direitos invalidados em mudança de plano e em recusa. Executor de ações corrigido: lembrete pulado por falta do módulo deixa de ser `success`. `off` e `shadow` sem mudança para os clientes (DOM idêntico); rollback testado nas três camadas; integração PostgreSQL completa repetida (47 suítes, 317 testes). Todos os clientes em `LEGACY_FULL_ACCESS`. |
| 09/12/2026 | Revisão da PR do Lote L (#1342) | **Codex sem créditos** ("usage limits for code reviews", duas tentativas: abertura da PR e `@codex review`), sem revisão automática. Revisão técnica independente registrada na PR: equivalência em `off` (`enforcement`, `granted`, `allowed`), coerência com a guarda, ordem RBAC ⇒ portão, escopo do provedor de direitos, falha segura do BFF, ausência de laço entre recusa e releitura, retentativas, isolamento, rollback nas três camadas e correção do executor. Sem achados bloqueantes; uma observação menor (destaque do módulo em `/billing` não acompanha navegação interna para a mesma página, só em `enforce`). |
| 09/12/2026 | Defeito anterior encontrado no Lote L | `EnforcementJob` pega e solta a trava consultiva 910077 em conexões diferentes do pool; a trava pode ficar presa e as execuções seguintes são ignoradas ("lock já está em uso"), também em produção. Não corrigido (fora do escopo); proposta de PR própria em `NEXO_MODULAR_ATIVACAO_GRADUAL.md` §9. |
| 09/12/2026 | Bloqueios mantidos (Lote L) | **Estágio `off`; I-4 não iniciada; `COMMERCIAL_NAVIGATION_HIDES_ITEMS` desligado**; catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. **O1 na homologação é pendência obrigatória antes do modo sombra (I-4).** Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge da PR #1342 (Lote L) e deploy automático | `main` `40c26dc`; os quatro workflows `success`; homologação com web e api em `SUCCESS` em `40c26dc7`, depois do `ci`, sem migrações pendentes; health, readiness e liveness ok; produção sem deploy, em `e84109a`. |
| 09/12/2026 | Correção da trava do motor de governança (PR #1343, independente; mergeada em `855a5eb`) | `EnforcementJob`: a trava 910077 passa a ser de transação, pega numa transação aberta durante toda a execução (mesma sessão PostgreSQL, liberada pelo banco). Provado em PostgreSQL real: 25 execuções sem trava presa, concorrência entre instâncias, erro, queda da conexão, tempo esgotado e convivência com a versão anterior; mutações detectadas; teste da I-2 sem a solução de contorno. Mesma chave, sem migração ou variável obrigatória (`ENFORCEMENT_LOCK_MAX_MS`, padrão 15 min). |
| 09/12/2026 | Lote M — preparação da I-4 (estágio `off`) | PR própria (seção 16 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §10 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`): O1 reverificado depois da I-1/I-2/I-3, com o estágio no relatório e validação exigindo `off`, roteiro curto e filtro dos agregados; critérios da etapa 1 separados dos da etapa 2; lacuna de observabilidade corrigida (resumo agregado `commercial.shadow.summary` no log e `protectedDecisions`, inertes em `off`); teste de coerência I-1/I-2/I-3 em todas as combinações; lista de verificação da I-4. |
| 09/12/2026 | Revisão das PRs #1343 e #1344 | **Codex sem créditos** ("usage limits for code reviews", duas tentativas em cada PR), sem revisão automática. Revisões técnicas independentes registradas nas PRs. #1343: mesma sessão, transação sem xid e sem `xmin` (conferido no PostgreSQL), tempo esgotado, queda da conexão, concorrência, troca de versão e pool; sem achados bloqueantes. #1344: **um achado corrigido** — o resumo da sombra no encerramento depende dos ganchos do Nest, que o `main.ts` não liga; a documentação passou a tratar o resumo a cada 500 decisões como a fonte do relatório (num reinício, até 499 decisões ficam fora, sem mudar a taxa). |
| 09/12/2026 | Bloqueios mantidos (Lote M) | **Estágio `off`; I-4 não iniciada; interruptores comerciais desligados; todos em `LEGACY_FULL_ACCESS`.** O modo sombra exige O1 validado na homologação **e** autorização específica do proprietário. Catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais ou serviços da Railway. |
| 09/12/2026 | Merge das PRs #1343 e #1344 e deploy automático | #1343 em `855a5eb` e #1344 em `d64868f`, pelo proprietário. Em cada merge, os quatro workflows `success` e a homologação (web e api) em `SUCCESS` depois do `ci`; em `d64868f`: deploys criados às 23:01:58, `ci` às 23:10:42, api às 23:12:07, sem migração pendente (130 encontradas), `health`, `readiness` e `liveness` 200. Produção em `e84109a`, sem deploy. |
| 09/12/2026 | Lote N — validação final antes da I-4 (estágio `off`) | PR própria (seção 17 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §11 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`, §8 de `NEXO_MODULAR_MODO_SOMBRA.md`). Integração PostgreSQL completa sobre `d64868f`: 48 suítes e 324 testes aprovados. `resolution_unavailable` passa a contar como falha de resolução. Reinícios e réplicas: resumo crítico imediato, `stage`/`build`/`seq` no resumo, agregador conservador (último resumo por instância, eventos individuais, filtro de estágio e build, organizações distintas, 7 dias) e script `shadow-acceptance-report.mjs`; seis mutações detectadas. Rollback `shadow` → `off` provado em PostgreSQL real e medido em cerca de 10 minutos. O1: `--aggregates` (sem ids, validado sobre o relatório inteiro) e comando exato para o proprietário (runbook §11, Bash e PowerShell). Linha estruturada por execução do motor de governança. |
| 09/12/2026 | Achado do Lote N: motor de governança sem agendador | O `EnforcementScheduler` só está no `JobsModule`, que nenhum módulo importa: o motor não roda sozinho na homologação nem na produção (por isso não há log do `EnforcementJob` desde `855a5eb`). A trava do #1343 só é exercida pelos testes; a validação na homologação é a ausência de falhas. **Não alterado:** ligar o agendador muda a produção e é decisão do proprietário. Testes registram o estado atual e falham quando ele mudar. |
| 09/12/2026 | Revisão da PR do Lote N (#1345) | **Codex sem créditos** ("usage limits for code reviews", duas tentativas: abertura da PR e `@codex review`), sem revisão automática. Revisão técnica independente publicada na PR: nenhum defeito bloqueante. Verificados: ausência de contagem dupla de falhas, inércia em `off`, volume de log limitado, ausência de ids, regras conservadoras do agregador (seis mutações detectadas), rollback, comando do O1 e log do motor. Observações: `spanDays` parte do início da instância; retenção de logs da Railway a confirmar. |
| 09/12/2026 | Pendências antes da I-4 (Lote N) | (1) O1 executado pelo proprietário na homologação (runbook §11), com `valid = true` e `commercialStage = off`; (2) autorização específica do proprietário para o estágio `shadow`; (3) confirmar a retenção de logs da Railway (o aceite da etapa 1 pede 7 dias; exportar em partes se a retenção for menor); (4) decisão do proprietário sobre o agendador do motor de governança (fora do caminho crítico da I-4). |
| 10/12/2026 | O1: identidade do servidor SSH (limitação registrada) | Proprietário com WSL2, CLI 5.80.0, autenticação, projeto/ambiente/serviço vinculados e chave ED25519 cadastrada; o `railway ssh` pede confirmação da chave de `ssh.railway.com`, e a Railway não publica impressões digitais oficiais (documentação sem menção; segundo o proprietário, o bot da Railway no Station fala em vários servidores com chaves que mudam). **Verificação mantida** (sem `StrictHostKeyChecking=no`). Avaliação: autenticação por chave pública impede um impostor de entrar na homologação; o risco que sobra é um relatório forjado, coberto pela conferência do commit em vigor (`d64868fd87f5…`, confirmado pelo Claude pela API autenticada) e dos totais pelo endpoint HTTPS de resumo. **[Corrigido no Lote O: a conferência do commit não cobre esse risco, porque o commit é impresso pelo próprio servidor que se quer autenticar; só a conferência dos totais por HTTPS cobre. Ver a linha "Correção: identidade do servidor SSH".]** Procedimento no runbook do O1, §12. O1 ainda não executado. |
| 10/12/2026 | Merge da PR #1345 (Lote N) e deploy automático | `main` `289657374861` (merge às 02:08:28 UTC, pelo proprietário); `pages`, `api-docker`, `Production Compose validation` e `ci` `success` (`ci` às 02:19:56); homologação web e api em `SUCCESS` nesse commit (api às 02:21:18), `health`, `readiness` e `liveness` 200. Produção em `e84109a`, sem deploy. |
| 10/12/2026 | **O1 executado na homologação** (proprietário, 09/12 às 23:41 BRT) | Railway SSH, `--usage --features --demo --validate --aggregates`, commit conferido. Código 0, `readOnly: true`, `commercialStage: off`, `enforcement.active: false`, `valid: true`, `errors: []`, `aggregatesOnly: true`, catálogo `2026-12-07.modular-v2` (`proposal`, banco). 1 organização (PRO), com perda projetada só de `governanca_avancada`; 0 perdendo módulos usados ou dormentes; 0 com funcionalidades negadas; uso medido em `comercial_crm` e `gestao_servicos`; `inteligencia_empresarial`, `governanca_avancada` e `ecommerce` **não mensurados**; FREE, STARTER e BUSINESS sem organização; demonstração com 0 organizações. SSH aceito no primeiro uso, sem autenticação independente (runbook do O1 §12 e §13). **Lote O: relatório não autenticado** até a conferência dos totais por HTTPS (linha "Correção: identidade do servidor SSH"). |
| 10/12/2026 | Auditoria do O1: perda projetada de Governança avançada | No catálogo v2, o PRO não inclui `governanca_avancada` (só o BUSINESS). `tenantsLosingUsedModules = 0` **não** prova falta de uso, porque o módulo não é medido. **O motivo registrado para não medir está desatualizado:** `MODULE_USAGE_NOT_MEASURED` diz que as execuções são criadas pelo agendador para toda organização, mas o Lote N mostrou que o `EnforcementScheduler` e o `GovernanceRunJob` não têm chamador, e que `ALLOW_MANUAL_ENFORCEMENT` não existe na homologação. Hoje, execuções de governança só nascem de ações de usuário (ação operacional `RUN_GOVERNANCE_CHECK`), e há outros sinais de usuário (`RECALCULATE_RISK` executado, ações corretivas resolvidas ou reavaliadas, avaliações que geram ação corretiva). As leituras de `/governance`, `/risk` e `/corrective-actions` não deixam registro. **Conclusão:** a perda é desconhecida e não pode ser tratada como inofensiva. Não afeta a etapa 1 da I-4 (todos legados, `legacy_protected`), mas bloqueia qualquer migração ou piloto desta organização (etapa 2) e a decisão D5 da composição do PRO. |
| 10/12/2026 | Auditoria do O1: cobertura dos planos e da demonstração | A homologação tem **uma** organização (PRO): o O1 não informa nada sobre FREE, STARTER e BUSINESS, e a validação já alerta "planos sem organizações". A cobertura desses planos hoje é só de testes: `commercial-plan-transitions.spec.ts`, `commercial-plan-change.spec.ts`, `commercial-policy-change` e `commercial-impact-o1` (integração). `DEMO_BOOTSTRAP = 0`: o inventário de demonstração (Lote D) e a reutilização de empresas de demonstração não têm caso real na homologação, só em `demo-inventory-postgres` e `demo.service.postgres`. Ausência de organização de demonstração **não** significa que o fluxo funcione, só que não foi exercitado. |
| 10/12/2026 | Critérios restantes para liberar a I-4 (etapa 1, sombra global) | **Cumpridos:** O1 válido na homologação com `off` (acima); trava do motor corrigida; coerência I-1/I-2/I-3; contagem de `resolution_unavailable`; agregação entre réplicas e reinícios; rollback provado e medido (~10 min). **Faltam:** (1) autorização específica do proprietário para `shadow`; (2) retenção de logs da Railway confirmada, ou exportação em partes combinada, para os 7 dias; (3) linha de base de latência antes da sombra; (4) tráfego mínimo definido para a etapa 1: com uma organização, `protectedDecisions > 0` em 7 dias pode não acontecer sem uso; (5) **produção protegida:** o estágio é uma constante do código, então qualquer deploy manual de produção de um commit posterior à I-4 leva `shadow` junto, e esse deploy exige decisão explícita sobre o estágio ou um commit anterior à I-4; (6) recomendado: medir o uso de governança e de telas só de leitura antes da etapa 2. Os itens 1 a 5 são condição da etapa 1; o item 6 é condição da etapa 2. |
| 10/12/2026 | Proposta: Lote O — prontidão da I-4 (estágio `off`) | Reaproveitando a infraestrutura existente, sem ativar nada: (a) medir Governança avançada por sinais de usuário em `MODULE_USAGE_SOURCES` (ações operacionais executadas de governança e risco, ações corretivas resolvidas ou reavaliadas), corrigir o motivo desatualizado e repetir o O1 com o mesmo comando do runbook §11; (b) no registrador do modo sombra, contar as decisões protegidas por módulo (12 chaves, sem organização) no `commercial.shadow.summary`, para a etapa 1 medir o uso de telas só de leitura (`inteligencia_empresarial`, leituras de governança) que hoje não deixam registro; (c) relatório de linha de base de latência e de tráfego a partir dos logs existentes, no mesmo formato do agregador; (d) verificação no roteiro de deploy de produção que imprime o estágio do commit antes do deploy manual; (e) critérios de tráfego mínimo e de duração da etapa 1 escritos em `SHADOW_ACCEPTANCE`. **Decisões do proprietário, fora do lote:** criar organizações de QA (FREE, STARTER, BUSINESS) e uma de demonstração na homologação (escrita em dados, exige autorização); confirmar a retenção de logs; ligar ou não o agendador do motor. A I-4 em si (mudar a constante para `shadow`) fica para o lote seguinte, com autorização própria. |
| 10/12/2026 | **Correção: identidade do servidor SSH** | O Lote N afirmou que a coincidência entre o commit mostrado na pré-verificação do `railway ssh` e o commit conferido pelo Claude pela API autenticada da Railway "reduz o risco de relatório forjado". **Estava errado.** O commit é impresso pelo próprio servidor do outro lado da conexão SSH, e os hashes são públicos no GitHub: um impostor imprimiria o mesmo valor. A coincidência não autentica o servidor nem o relatório. O que autentica: (1) impressão digital da chave do servidor obtida por canal independente e autenticado (a Railway não publica nenhuma); ou (2) conferir o conteúdo do relatório por um canal autenticado de forma independente, o endpoint HTTPS `GET /v1/admin/commercial/entitlements/impact/summary` (TLS do domínio da homologação; `tenantCount`, `byPlan`, `lossesByModule`). **Consequência:** o O1 de 09/12 é **não autenticado** e não sustenta D4, D5, migração ou piloto até a conferência (2), que exige login de administrador da plataforma. A etapa 1 da I-4 não depende dele (todos legados; nenhuma resposta muda). Runbook do O1 §12.2, §12.3 e §13 corrigidos. |
| 10/12/2026 | Lote O — conferência inicial | `main` em `2615347ed1d1` (merge do #1346); `pages`, `api-docker`, `Production Compose validation` e `ci` `success` (último às 03:05:44 UTC); homologação api (`61b3c72d…`) e web (`5bf1b45e…`) em `2615347`, `SUCCESS`, depois do `ci`; `health`, `readiness` e `liveness` 200; produção em `e84109a`, `SUCCESS`, sem deploy. |
| 10/12/2026 | Lote O — prontidão da I-4 (estágio `off`) | PR própria (seção 18 de `NEXO_MODULAR_A1_A7_SEQUENCIA_PRS.md`, §12 de `NEXO_MODULAR_ATIVACAO_GRADUAL.md`, §9 de `NEXO_MODULAR_MODO_SOMBRA.md`, §14 do runbook do O1):<br>1. **Governança avançada medida por ações de usuário:** `OperationalActionExecution` executadas por usuário (`RUN_GOVERNANCE_CHECK`, `RECALCULATE_RISK`); `GovernanceRun` e `CorrectiveAction`, do motor automático, nunca contam. Ações corretivas resolvidas ficam fora: `CorrectiveAction` não tem `orgId` nem autor da resolução, e é criada também pelo motor, então não distingue usuário de execução automática. Leituras não deixam registro, então a medição é **parcial**: sem registro, a perda vira "sem medida" (`lossesUnmeasured`), nunca "sem uso" nem dormente; o validador reconcilia e alerta.<br>2. **Decisões protegidas por módulo** (`byModule`) no resumo da sombra, só com ids de área.<br>3. **Linha de base** de latência e tráfego pelo log `http_request` existente (a borda da Railway não vê o tráfego interno do web): 991 requisições em 6,5 dias, 323 em rotas de módulo com sessão de usuário (p95 58 ms; 329 antes da 2ª revisão do Codex, que tirou 6 requisições de rotas públicas), tráfego concentrado de 03 a 06/12.<br>4. **Produção protegida de forma efetiva:** o estágio pedido só vale em ambientes da lista, por nome e id da Railway; `shadow` só na homologação, `enforce` em nenhum; produção fica em `off` mesmo com o commit da I-4 (provado sobre o módulo compilado).<br>5. **Critérios objetivos da I-4** (`I4_ACCEPTANCE`) e `shadow-acceptance-report.mjs --criteria i4`.<br>6. **Retenção:** 7 dias na homologação (documentação e observação) — igual à janela; exportação segura diária (`export-logs-sanitize.mjs`).<br>7. **Testes:** API unidade 275 suítes e 2.409 testes; integração em PostgreSQL real 50 suítes e 333 testes (10 suítes e 20 testes pulados por exigirem infraestrutura externa), incluindo uso de governança, scripts da I-4 e o estágio sobre o módulo compilado; web 189 arquivos e 1.756 testes; `typecheck`, `build` e `check` sem erro. Mutações detectadas: filtro da fonte de governança e filtro de ambiente do estágio. Um teste antigo de integração foi atualizado: separava os campos R6 por nome, e `lossesUnmeasured` é campo R6 novo.<br>8. Correção da documentação do SSH (linha acima). |
| 10/12/2026 | Revisão do Codex na PR #1347 (Lote O) | O Codex revisou `30ba7c1` e achou um P1 **real**: o leitor dos eventos da sombra (`parseShadowLogLines`) descartava eventos que a Railway entrega como log estruturado (campos em `attributes`, `message` vazia). A exportação segura ficaria sem os resumos e o aceite `--criteria i4` reprovaria por falta deles. Corrigido: o leitor usa a mesma extração de campos do leitor de `http_request` (`logEventFields`: lista `{key,value}`, objeto, campos no topo ou JSON em `message`). Dois testes de regressão (leitor e exportação) falham sem a correção e passam com ela. |
| 10/12/2026 | Revisão do Codex na PR #1347, 2ª rodada (`fbb25c5`) | Dois P2, ambos **reais**:<br>1. **Rotas públicas contadas como tráfego da guarda.** Os webhooks do WhatsApp (`@Public()`) caem na área `whatsapp` e reprovariam falsamente `cobertura_do_trafego` e `alcance_da_guarda`, porque a guarda nunca decide sobre eles. Corrigido: `HttpRequestRecord.authenticated` vem do `userId` do log (a exportação segura guarda só o booleano); `guarded`, `successByArea` e a latência da guarda contam só requisições com sessão; as públicas ficam em `publicByArea`, só informativas. Desconhecido (log sem o campo) conta como autenticado, o lado conservador.<br>2. **Estouro de pilha em exportações grandes.** `Math.min(...times)` com 150 mil registros lançava `RangeError`. Corrigido: mínimo e máximo calculados no laço.<br>Três testes de regressão falham sem as correções e passam com elas. Linha de base recalculada com as mesmas consultas de leitura: 323 requisições da guarda (eram 329; 6 públicas), percentis iguais.<br>A #1347 foi integrada em `fbb25c5` (merge `6a54037`, 03:48:32 UTC) um minuto antes do envio da correção; a correção segue em PR própria sobre a `main` (Lote O, correção pós-merge), com o mesmo conteúdo do commit `8370f3d`. |
| 10/12/2026 | Critérios da I-4 depois do Lote O | **Resolvidos no código:** (2) retenção (7 dias) e exportação segura diária; (3) linha de base gravada; (4) tráfego mínimo definido (`I4_ACCEPTANCE`); (5) produção protegida. **Faltam, do proprietário:** (1) autorização específica para `shadow`; (a) **tráfego planejado na homologação** durante a janela: com o padrão atual (6 a 10 requisições por dia desde 07/12), os critérios de 300 decisões protegidas e 5 dias com tráfego não seriam cumpridos; (b) exportar os logs todo dia da janela (runbook §14.2), ou decidir por um plano com retenção maior; (c) conferir os totais do O1 por HTTPS antes de qualquer decisão D4/D5. A I-4 em si continua sendo um commit que muda `COMMERCIAL_ENFORCEMENT_STAGE_CODE` para `shadow`, com deploy automático só na homologação. |
| 10/12/2026 | Validações pós-merge do Lote O | **Merges:** #1347 (`6a54037`, 03:48:32 UTC) e #1348, correção do Codex (`dfbfc30`, 10:07 UTC). **Workflows de `dfbfc30`, todos `success`:** `pages` 10:07:53, `api-docker` 10:09:36, `Production Compose validation` 10:10:47, `ci` 10:18:20 UTC (os de `6a54037` também, até 03:58:28). **Homologação:** api `d2f4961b…` (10:19:42) e web `5144eb39…` (10:18:55) em `dfbfc30`, `SUCCESS`; `/v1/health`, `/v1/health/readiness` e `/v1/health/liveness` 200. **Estágio:** boot da api registra `{"event":"commercial.stage","requested":"off","effective":"off","environment":"homologacao","blocked":null}`. **Produção:** api e web em `e84109a` (07/12), sem deploy. **Linha de base** remedida às 04:01 UTC pela exportação segura (0 identificadores): 1.086 requisições, 323 da guarda (p50 16, p95 58, p99 87 ms), 6 públicas, 1 erro 5xx, igual à evidência. **Retenção:** 7 dias confirmados (log mais antigo em 03/12 15:15). **O1 agregado com o build do Lote O:** aguarda execução do proprietário pelo SSH (§11 do runbook). `off`, `LEGACY_FULL_ACCESS` e `NO_TRUST` inalterados; catálogo v3 não publicado; nenhum serviço criado. |
| 10/12/2026 | Lote P proposto (janela da I-4) | `NEXO_MODULAR_LOTE_P_JANELA_I4.md`: pré-condições, plano de tráfego manual (sem gerador e sem organizações novas; ≥ 60 requisições da guarda por dia em ≥ 6 dias), exportação diária pela CLI na máquina do proprietário (Bash e PowerShell), critérios `I4_ACCEPTANCE`, calendário D-1 a D8 (com exportação final no D8 antes do relatório e, como pré-condição, resumo periódico por tempo no registrador da sombra: dois achados P2 do Codex na PR #1349, o segundo exige mudança de código em PR própria antes do D0) e riscos. **Nada ativado.** Aguarda autorização do proprietário: plano de tráfego, escrita de dados de teste e `shadow` na homologação. |
| 10/12/2026 | Merge da #1349 (Lote P proposto) | `97a5826`, 15:13 UTC. **Workflows `success`:** `pages` 15:14:15, `api-docker` 15:15:20, `Production Compose validation` 15:17:07, `ci` 15:24:40 UTC. **Homologação:** api `376e2236…` (15:27:03) e web `80b22b36…` (15:25:26) em `97a5826`, `SUCCESS`; health, readiness e liveness 200; boot `{"event":"commercial.stage","requested":"off","effective":"off","environment":"homologacao","blocked":null}`. **Produção:** `e84109a`, sem deploy. |
| 10/12/2026 | Lote P — pré-condição 9, roteiro, exportação automatizada e O1 sem jq (PR própria, **sem merge**) | Autorizações do proprietário em 10/12: pré-condição 9, plano de tráfego e dados fictícios na organização existente da homologação (sem transações reais, comunicação externa ou API paga).<br>1. **Resumo por hora** no `CommercialShadowRecorder`: `reason: 'hourly'` a cada `SHADOW_SUMMARY_INTERVAL_MS` (1 h), só se houve decisão desde o último resumo; relógio ligado na primeira decisão (em `off` o registrador nem é chamado), `unref`, desligado no encerramento. Testes com relógio falso (`commercial-shadow-hourly.spec.ts`, 6), incluindo a regressão do achado do Codex na #1349: 424 decisões (< 500) de D0 a D7 dão resumos e passam em `duracao`, cobertura, alcance e `decisoes_protegidas`. Sem o relógio, 3 dos 6 falham. Consequência no calendário: a sessão do D7 começa depois do horário do deploy do D0, e a exportação parcial do D8 roda pelo menos 1 h depois dela.<br>2. **Roteiro diário** (`NEXO_MODULAR_LOTE_P_ROTEIRO_E_EXPORTACAO.md` §1): telas por módulo segundo o catálogo, metas por dia, dados fictícios `I4 Teste`, ações proibidas (WhatsApp, link de pagamento, envio de orçamento, nota fiscal, convites, assinatura, integrações), Financeiro só leitura, calibração no D1.<br>3. **Exportação diária automatizada** (`scripts/commercial/i4-daily-export.mjs`): na máquina do proprietário, com a CLI da Railway (leitura) e a exportação segura do Lote O; bruto só em memória; não sobrescreve um dia com mais linhas; aponta lacunas; agendamento por cron ou Agendador do Windows. Nada criado na Railway.<br>4. **O1 sem jq** (`scripts/commercial/o1-conferencia.mjs`): só Node.js; recusa arquivo não agregado, estágio diferente de `off` ou build anterior ao Lote O, e nunca imprime ids. **Correção:** o filtro `jq` de 10/12 lia `.totals`, que não existe (os totais de uso ficam em `usage`).<br>5. **Achados do Codex na #1350 (P2, todos corrigidos):** (a) o agendamento gravava em `~/nexo-i4` antes de a pasta existir: `mkdir` antes do redirecionamento (`52cd333`); (b) sem id, `railway logs` lê só o deploy bem-sucedido mais recente, e um redeploy no dia perderia a parte anterior: o script lista os deploys (`railway deployment list --json`) e exporta todos os que podem ter atendido no dia, inclusive `REMOVED`; (c) a CLI faz uma só consulta de 500 linhas e fica com as últimas da janela: o script pede 5.000 (o máximo aceito) e divide a janela ao meio quando a resposta chega ao limite, sem repetir linhas; sem caber em 1 minuto, não grava (código 7). Conferido no código da CLI e na API da homologação (só leitura): com limite 500, um deploy devolveu 501 de 2.538 linhas; os deploys substituídos seguem listados com logs. Os comandos manuais da janela (§4.2 e §5.1) e do runbook (§14.2) ficaram marcados como substituídos.<br>6. **Testes:** API unidade 276 suítes e 2.420 testes; integração completa da API 51 suítes e 337 testes (10 suítes condicionais puladas), sem falhas (na rodada anterior, `payment-refunds-postgres` e `corrective-actions-concurrency-postgres` falharam e passaram isoladas, 24/24, e na rodada seguinte: intermitência alheia ao Lote P); integração dos scripts do Lote P com CLI falsa fiel à real (7, incluindo redeploy no dia, 12.000 linhas, saturação e lista de deploys cortada; sem cada correção, 1 falha); `typecheck` e `build` OK. |
| 10/12/2026 | Bloqueios mantidos (Lote O) | **Estágio pedido e efetivo `off`; I-4 não iniciada; interruptores comerciais desligados; todos em `LEGACY_FULL_ACCESS`; `NO_TRUST` inalterado.** Catálogo v3 nem gravado nem publicado; nenhuma organização criada; nenhum agendador ligado. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. Consultas à Railway só de leitura (deploys, logs e métricas agregadas). |
| 09/12/2026 | Bloqueios mantidos (Lote N) | **Estágio `off`; I-4 não iniciada; interruptores comerciais desligados; todos em `LEGACY_FULL_ACCESS`.** Catálogo v3 nem gravado nem publicado; `NO_TRUST` inalterado. Sem merge, deploy manual ou mudança em produção, preços, Stripe, assinaturas, credenciais, variáveis ou serviços da Railway. |

## 13. Política de deploy no Railway — decisão de 08/12/2026

Fonte de verdade: `docs/operations/railway-deploy-policy.md`.

| Ambiente | Deploy | Condição |
|---|---|---|
| Homologação (`api`, `web`) | Automático a cada push na `main` | Wait for CI: espera todos os workflows do GitHub Actions do commit e pula o deploy se algum falhar. |
| Produção (`@nexogestao/api`, `@nexogestao/web`) | Manual | Aprovação explícita do proprietário, com a versão já homologada. Sem gatilho de branch. |

Regras permanentes:

- toda versão passa pela homologação antes da produção;
- religar o deploy automático em produção é mudança desta política;
- nenhum agente cria serviços ou ambientes, nem altera variáveis, bancos ou volumes no Railway;
- o merge na `main` é a forma de levar uma versão à homologação: não se dispara deploy manual para simular o automático.

Validação concluída em 08/12/2026 com o merge da #1313 (`10558ac`): `WAITING` → `SUCCESS` nos dois serviços da homologação depois dos quatro workflows verdes, sem deploy na produção. Ids e horários em §12.5.


## 14. Padrão visual e interativo Premium — Dashboard Original V5 (12/12/2026)

Referência aprovada pelo proprietário (protótipo interativo do Dashboard) para orientar a evolução das próximas páginas (Clientes, Catálogo, Estoque, Ordens de Serviço, Financeiro e demais). Este item registra o padrão; **não** autoriza a reformulação dessas páginas, que segue uma por vez, com aprovação visual.

**Identidade.** Fundo grafite, cartões levemente mais claros, laranja e âmbar como identidade, roxo, verde e azul só em indicadores. Tipografia leve, cantos arredondados (cartões 16 px, janelas 20 px), gradientes discretos, ícones finos (lucide, traço 1,6–1,75), animações curtas que respeitam `prefers-reduced-motion`. Monograma N no banner. Mesma composição em mobile, tablet e desktop, que só reorganiza colunas.

**Kit reutilizável (`apps/web/client/src/components/nexo-ui`).**
- `MetricCard`: ícone em círculo de cor suave, título, valor, cápsula de variação e minigráfico curvo no canto inferior direito, em área própria. Sem histórico, o canto fica vazio, sem desenho inventado.
- `TrendCapsule`: verde para melhora, vermelho para piora e neutro sem base ou sem variação. A cor segue o efeito (`higher-is-better`, `lower-is-better`), não só o sinal.
- `DetailModal` e `DetailRow`: janela sobre a página com fundo escurecido e desfocado, X no canto superior direito, foco preso, Esc, retorno de foco e rolagem preservada. Botão "Acessar módulo completo" em gradiente laranja.
- `PeriodSelector`: segmentado 7/30/90 dias, grupo de rádio com setas do teclado.
- `AlertRow`: ícone por categoria, título, descrição, quantidade real e chevron.
- `ActionTile`: ação rápida; a principal usa o gradiente laranja.
- `UserAvatar` e `ProfileMenu`: círculo 1:1 de 34 px em alvo de 44 px; painel flutuante que não desloca o cabeçalho. O painel mostra só destinos reais.
- `StateBlock`: estados de carregamento, erro e vazio.
- `SurfaceCard`, `Sparkline`, `AreaTrend` (ponteiro, toque e setas), `GroupedBars`.

**Regras de interação.**
- Tocar num indicador abre o detalhamento na própria página.
- Ações rápidas abrem os formulários dos próprios módulos, com as mesmas validações e contratos. Ao concluir, atualizam os indicadores, confirmam a operação e mantêm o usuário na página.
- Fluxos complexos (PDV) oferecem "Acessar módulo completo".
- Sair da página só por escolha explícita.

**Regras de dados.**
- Toda comparação usa períodos equivalentes no fuso da organização: hoje até agora × ontem até o mesmo horário; mês até agora × mês anterior até o mesmo ponto; N dias × N dias anteriores.
- Sem base comparável, sem percentual.
- Numerador e denominador sempre da mesma população (correção do P2 da PR #1369).
- Vendas registradas, faturamento e pagamentos recebidos nunca se misturam.
- Nenhum dado fictício na aplicação. Dados de teste ficam só em harness e testes.

**Aplicação: Clientes Premium V1 (12/12/2026).** A página de Clientes segue este padrão como central de relacionamento, só com o skin premium. O layout legado continua intacto.
- Banner com "Novo cliente" em gradiente laranja.
- Quatro indicadores de toda a carteira: cadastrados, ativos e inativos (contagens oficiais de `customers.page`); em risco (status oficial RISCO ou CRÍTICO do resumo operacional). Cada indicador diz o escopo. Tocar em cadastrados, ativos ou inativos aplica o filtro na carteira; tocar em risco abre a lista oficial.
- Carteira com busca por nome, telefone ou e-mail, filtros de situação, prioridade e risco, e paginação. No celular e no tablet, lista compacta com avatar; no desktop (≥ 1024 px), tabela.
- Janela do cliente com as abas Resumo, Serviços e agenda, Financeiro e Histórico, mais as operações rápidas. Cada operação abre o formulário oficial do módulo e só aparece quando a permissão e o módulo permitem.
- Kit ampliado com `SegmentedTabs` (abas acessíveis) e o tom vermelho no `MetricCard`.


**Aplicação: Agenda Premium V1 (12/12/2026; em revisão).**
- A rota de agendamentos reutiliza o padrão Premium aprovado (banner, MetricCard, DashboardCard, DetailModal) e conserva os fluxos e contratos existentes. Quatro contagens de hoje no fuso da organização vêm de `appointments.page` com `limit: 1` e `meta.total`; o escopo de cliente/agendamento da URL é respeitado. O toque aplica data e status à lista. Sem histórico confiável, não se inventam tendências.
- Faixa semanal de datas civis, seleção do dia, Hoje e acesso ao calendário completo com a data selecionada; o motor FullCalendar existente mantém as visões Dia/Semana/Mês. No celular há lista para dia/semana e grade mensal na visão Mês.
- Detalhamento em janela, histórico oficial do cliente, ações existentes e confirmação de cancelamento individual no Premium. Recorrências, prévia, reagendamento, vínculo com O.S. e controle `expectedUpdatedAt` preservados.
- O calendário conserva a fonte oficial de capacidade e o gate de Gestão de equipe. A versão legada permanece disponível.
- Validação pendente: CI, comparação visual em mobile/desktop, WebKit/iPhone, fluxos reais e aprovação do William. Nenhum deploy manual ou mudança de produção.


**Aplicação: Ordens de Serviço Premium V1 (12/12/2026; em revisão).**
- Banner e ação Nova O.S. no padrão aprovado; quatro indicadores (abertas, em andamento, atrasadas e concluídas) com totais oficiais de `serviceOrders.page` e escopo de rota explícito. Cada indicador abre uma consulta com opção de aplicar o filtro correspondente. Não são calculadas tendências sem histórico.
- Carteira e filtros existentes preservados; detalhes em `DetailModal` reutilizando execução, materiais, evidências, checklist, aceite, retornos, financeiro e histórico oficiais. Se a ordem selecionada não estiver mais no resultado, a janela apresenta indisponibilidade em vez de trocar silenciosamente de O.S.
- Layout legado, permissões e contratos mantidos. CI, captura visual e validação dos formulários reais e do foco no iPhone/Safari pendentes. Nenhuma mudança de infraestrutura ou produção.


**Aplicação: Catálogo e Estoque Premium V1 (12/12/2026; em revisão).**
- Rotas `/service-catalog` e `/inventory` mantêm seus domínios separados. Banner, ação primária, MetricCard responsivo e DetailModal seguem o kit aprovado.
- Serviços: total filtrado e contagens de ativos/arquivados explicitamente restritas à página; consulta de descrição, foto e histórico de revisões na janela, sem alterar preços ou formulários oficiais.
- Estoque: total filtrado e contagens da página de registros, kits e variações; alternância Produtos/Movimentações, consulta do produto selecionado com dados existentes. Cadastro, edição, entradas, saídas, ajustes, kits, variações, categorias, marcas, importação e histórico permanecem nos controles oficiais. Nenhuma mudança de API, unidades, preços, permissões ou infraestrutura.
- Layout legado e demais consumidores de Workspace preservados. Pendente CI, revisão Codex e validação visual/funcional no iPhone e desktop. A consulta de produto é somente leitura; operações continuam nos controles existentes.


**Aplicação: Vendas e PDV Premium V1 (12/12/2026; em revisão).**
- Pedidos: banner, indicadores da página filtrada (sem sugerir total da carteira), seletor Pedidos/Monitor/Curva ABC em mobile e desktop, janela de detalhes reutilizando SalesOrderDetail e foco de retorno. Preservados os formulários de reserva, expedição, cobrança, cancelamento e devolução. Monitor oficial e ABC não são desmontados ao trocar a visão.
- PDV: banner e situação da sessão oficial, destaque do resumo do carrinho e ações principais. Mantidos busca de SKU/código de barras, estoque, descontos por permissão, pagamentos múltiplos, idempotência, comprovante, sangria, suprimento, fechamento cego e supervisão. Não são expostos novos valores de caixa.
- Layout legado e demais páginas preservados. Pendente CI, revisão Codex, screenshots, acessibilidade e validação funcional real de modais aninhados, vendas e caixa no ambiente de teste. Sem alteração de API ou produção.


**Aplicação: Financeiro Premium V1 (12/12/2026; em revisão).**
- Banner e ações de atualização/criação no padrão aprovado. Indicadores Recebido, A receber e Vencido usam exclusivamente `finance.charges.stats`, com quantidade, escopo da organização, avaliação oficial e tratamento de indisponibilidade e moedas distintas. Sem projeções ou tendências fabricadas.
- Carteira conserva filtros, cartões, tabelas e ações oficiais; detalhes de cobrança e pagamentos em janela somente leitura, com retorno de foco. Recebimento e cancelamento continuam nos diálogos compartilhados com O.S. Fila oficial, recebimentos por origem e gate de Gestão de serviços preservados.
- Layout legado mantido. CI, revisão Codex e validação visual/funcional de mobile, desktop, permissões e pagamentos de teste pendentes. Nenhuma alteração de API, regras financeiras, produção ou infraestrutura.


**Aplicação: Configurações Premium V1 (12/12/2026; em revisão).**
- Banner e navegação responsiva para Dados e preferências, Equipe e acessos, Histórico de alterações e Conexões e integrações. Resumo somente leitura das preferências persistidas (nome, fuso e moeda), distinto do rascunho não salvo; estados de consulta e indisponibilidade explícitos.
- Formulários, confirmação de mudança de fuso/moeda, proteção de alterações não salvas, acesso administrativo e auditoria preservados. O mapa conceitual existente continua somente leitura e não representa saúde de provedores, nem inclui novos controles de credenciais ou conexão. A evolução do mapa permanece uma frente própria.
- Primeira rodada das oito frentes prioritárias implementada em código após este lote, sem implicar aprovação visual ou conclusão de QA. Pendente CI, revisão Codex, deploy de homologação e auditoria visual/funcional integrada de todas as páginas em mobile e desktop, incluindo temas, acessibilidade, permissões e operações de teste. Sem alteração de API, regras comerciais, Stripe ou produção.

**Clientes V4 — referência aprovada por William em 12/12/2026.** Evolução incremental da central de relacionamento, sem modificar o Dashboard V5. Referência: carteira e indicadores existentes, janelas sobrepostas responsivas, cadastro PF/PJ com seções de identificação, contatos, endereço, fiscal, relacionamento, observações e continuidade operacional; ficha com cadastro, serviços, comercial, financeiro e histórico. Novos campos e integrações são objetivos, não funcionalidades já entregues.
- Lote V4-01 (integridade cadastral): CPF/CNPJ e endereço existentes passam a ser editáveis e removíveis via DTO, serviço, BFF e formulário, com normalização, limites, rascunho e versão de concorrência preservados. Auditoria registra nomes dos novos campos alterados sem replicar os valores de documento/endereço. Sem migração de banco. Testes unitários ampliados para persistência, limpeza, validação e proteção do rascunho.
- Pendências: CI e revisão Codex; validar em homologação criação/edição/limpeza, conflito concorrente e mobile. Lotes posteriores: próximo agendamento oficial; totais e moeda da ficha; cadastro estruturado e evolução visual V4; comercial, comunicação, histórico e preferências com gates de módulos e papéis. Não criar regras financeiras paralelas, não alterar produção, Stripe ou catálogo comercial.

**Correção pontual — Agenda Premium mobile (13/12/2026).** QA visual do William em homologação identificou datas, duração e status quebrando caractere a caractere e sobreposição dos botões na lista operacional. A grade Premium passa a usar uma coluna em mobile, duas colunas iguais a partir de md e conserva as quatro colunas em 2xl. Data e duração podem compartilhar uma linha quando há espaço; ações mantêm quebra natural. Layout legado, calendário, modais, dados, permissões e operações não alterados. Teste de contrato de classes acrescentado; CI e verificação visual real em iPhone/desktop pendentes. Correção independente dos lotes Clientes V4.

**Agenda V2 — referência visual desktop/mobile definida em 13/12/2026.** Calendário integrado, linha do tempo, indicadores oficiais, painel de equipe e detalhes. Lote 01: seletor Dia/Semana/Mês integrado à Agenda Premium, faixa semanal e grade mensal, seleção de data, navegação civil, consulta paginada do intervalo e manutenção da ordem cronológica oficial. Todas as datas e calendário completo existente preservados. Sem inferir disponibilidade, ocupação, intervalos ou marcações por dados parciais. Lote posterior: capacidade oficial e horários disponíveis, painel de equipe com gate Gestão de equipe, refinamento da linha do tempo e detalhes conforme referências. Dashboard, produção, API e operações existentes intactos. Testes de datas e contrato adicionados; CI, Codex e QA visual pendentes.

**Agenda V2-02 — linha do tempo dos registros (13/12/2026).** Capturas mobile confirmam que a lista não quebra mais verticalmente e que o seletor de períodos está visível. Evolução: agrupa os registros paginados por data civil, exibe início/fim e duração no fuso da empresa, destaca situação com barra de cor e texto, aproxima os cartões da referência e explicita o escopo Todas as datas. Não representa intervalos vazios como disponibilidade nem infere capacidade. Mantém ações, filtros, paginação, permissões, fluxo legado e vinculação de O.S. Testes de apresentação e contrato acrescentados. CI, Codex e QA visual pós-deploy pendentes. Horários livres, pausas, capacidade e equipe dependem de fontes oficiais e serão tratados no próximo lote; não há alteração de Dashboard, produção ou Clientes V4.

**Agenda V2-03a — painel de capacidade oficial e equipe (13/12/2026).** Integra o resumo operacional existente de Pessoas, restrito ao módulo Gestão de equipe e ao papel people:manage, apenas na agenda geral Premium. Mostra equipe ativa, capacidade configurada, contagem de agendamentos e percentual oficial por pessoa; estados de carga, falha, ausência de configuração e atualização; filtro contextual por responsável e invalidação após mutações da agenda. Disponibilidade oficial representa exceções temporárias, não horários livres. Auditoria constatou que o resumo atual usa o dia do servidor e não o fuso da organização; esse recorte é explicitado na interface. Não cria percentual agregado de horas, intervalos ou disponibilidade por slot. V2-03b pendente: fonte oficial de jornada, pausas, intervalos e conflitos por responsável, escopo civil e ocupação real, antes de exibir horários disponíveis. Sem mudança de backend, regras, Dashboard, produção, Clientes ou catálogo comercial. Testes adicionados; CI/Codex e QA visual pendentes.

**Agenda V2-03b.1 — base temporal oficial (13/12/2026).** QA mobile confirma painel de capacidade e timeline visíveis. Auditoria em `prisma/schema.prisma`: Person contém capacidade por quantidade, PersonAvailabilityException registra indisponibilidades pontuais e Appointment contém início/fim/estado/responsável. Não foi identificada jornada semanal persistida, pausas ou calendário laboral. Corrige PeopleOperationalSummaryService para utilizar timezone da Organization autenticada e limites civis do helper zonedDayBounds já existente; conserva estados ativos SCHEDULED/CONFIRMED, escopo tenant, cálculo por quantidade e janela histórica anterior. Resposta e BFF expõem dayReference (timezone, início e fim exclusivo); painel mostra a data oficial e explica que o recorte não segue filtros. Testes de meia-noite, DST, organização inexistente, equipe vazia e metadados ausentes. Dois colaboradores homônimos foram observados na homologação, mas não há evidência de duplicidade cadastral; não mesclar/excluir por nome. Próxima fundação: jornada semanal explicitamente configurada por responsável, pausas e exceções com RBAC, versionamento e validação, cálculo de intervalos considerando sobreposição e agendamentos que atravessam dias; sem padrão presumido de oito horas, sem marcar horários livres até existir jornada válida. CI, Codex e QA pendentes. Sem migração, alteração de infraestrutura, Dashboard ou produção.

**Agenda V2-03b.2a — persistência da jornada semanal (13/12/2026).** Adiciona `Person.weeklyWorkSchedule Json?` por migração aditiva, sem backfill ou jornada presumida. Contrato v1: sete dias civis ISO (segunda=1), até oito intervalos locais em minutos [início,fim), ordenados e sem sobreposição, lacunas são pausas, dia vazio é folga explícita, null é não configurado. Jornadas noturnas devem ser divididas na meia-noite. Reutiliza PATCH /people/:id ADMIN, tenant autenticado, expectedUpdatedAt e trava de administração já existente; auditoria da configuração na mesma transação. BFF aceita a estrutura, backend valida integralmente. Omissão mantém dados; null limpa configuração. Não altera capacidade por quantidade nem cria disponibilidade de horas; exceções existentes continuam como fonte de indisponibilidade. Próximos sublotes: editor responsivo de jornada com proteção de rascunho/conflitos, cálculo oficial de intervalos considerando fuso/DST, exceções e agendamentos sobrepostos ou atravessando dias, depois apresentação da ocupação real. Sem alterações no Dashboard, Clientes ou produção. Migração e testes aguardam CI/Codex e homologação.

**Agenda V2-03b.2b — editor de jornadas (13/12/2026).** Editor responsivo no EditPersonModal, também acessível no painel de equipe da Agenda Premium pelo gate existente e modo exclusivo de jornada. Sete dias, períodos editáveis, folgas explícitas, pausas como lacunas, total semanal planejado, suporte a 24:00 no fim do dia e instrução de divisão de turnos noturnos. Configuração inicial sem preenchimento automático; null é não configurado, dado ausente/inválido não pode ser sobrescrito sem recarga. Preserva snapshot, expectedUpdatedAt, descarte e conflito do editor existente; envio de jornada apenas se alterada, modo Agenda não envia campos cadastrais. BFF/API da #1387 reutilizados, sem migração adicional. Testes de conversão, validação e sessão/contrato adicionados. CI/Codex e QA real de cadastro e responsividade pendentes. Próximo: cálculo oficial de disponibilidade, pausas e ocupação no fuso da organização; não inferir slots antes dessa entrega. Sem alteração de Dashboard, Clientes, produção ou infraestrutura.

**Agenda V2-03b.3a — motor oficial de disponibilidade (13/12/2026).** GET /people/:personId/agenda-availability?date=AAAA-MM-DD (ADMIN, Gestão de equipe, tenant autenticado), consulta por pessoa/dia em snapshot PostgreSQL RepeatableRead. Jornada civil persistida menos união de indisponibilidades; agenda não cancelada bloqueia intervalos conforme constraint existente, inclusive concluídos/no-show; recortes atravessando meia-noite; união sem dupla contagem; pausas entre períodos, reservas fora da capacidade separadas. Ocupação = minutos reservados dentro da capacidade efetiva / minutos efetivos, null sem denominador. Horários livres são projeção de intervalos não reservados, não garantia de reserva ou presença efetiva. Não configurada/inativa/inválida/ambígua não oferece slots; limite defensivo falha fechado sem cálculo parcial. Fuso da organização, duração real de dias DST, rejeição de fronteiras locais ambíguas/inexistentes; datas 2000–2100. Sem incluir agendamentos sem responsável na disponibilidade individual. Testes de álgebra temporal, tenant, limites e inventário RBAC atualizados; execução CI/Codex pendente. Próximo lote: BFF tipado + integração de disponibilidade, ocupação e pausas no frontend por dia/responsável, com atualização após mutações e sem inferir ocupação agregada. Nenhuma nova migração, mudança de regra de gravação, produção ou Dashboard.

**Agenda V2-03b.3b — disponibilidade na interface (13/12/2026).** BFF people.agendaAvailability tipado, entrada estrita pessoa/data, validação de escopo, estados, métricas e intervalos; rota oficial da #1389. Na Agenda geral Premium, com módulo Gestão de equipe e people:manage, painel dentro da Agenda operacional permite selecionar responsável e dia e apresenta jornada, tempo útil, minutos reservados/livres/indisponíveis, percentual oficial, pausas e reservas fora da capacidade, em ordem temporal. Visões Semana/Mês/Todas as datas solicitam um dia explícito, não agregam ocupação; mantém lista paginada e ações existentes, sem alterar filtros de texto/status do painel de capacidade. Horários incluem passado e representam projeção de reservas, não presença nem garantia de novo agendamento. Jornada ausente/inválida, erro e carregamento não exibem slots; atalho para editor; atualização após mutações da agenda e jornada pelo callback existente. Sem migração, alterações de backend, Dashboard ou produção. Testes de contrato e apresentação adicionados; CI/Codex e QA visual/funcional pendentes. Próximos V2-04 detalhes e V2-05 refinamento desktop/mobile, incluindo layout compacto e navegação, sem remover funções existentes.

**Agenda V2-04 — detalhes operacionais (13/12/2026).** Janela Premium responsiva com cabeçalho factual de cliente/status/data/horário/duração/responsável; ações existentes em destaque, seções de serviço/observação e vínculo O.S., abas acessíveis Detalhes/Histórico. O vínculo da janela consulta serviceOrders.page filtrado pelo appointmentId (unicidade persistida); só oferece criação após confirmação de ausência, estado incompleto/erro não implica ausência. Menu da lista Premium encaminha vínculos não conhecidos à janela para consulta; a visualização legada permanece. Histórico é recorte de até 25 eventos do cliente, separando entidade appointment com ID exato dos demais eventos; não afirma histórico completo. Atualiza caches após mutações; restauração de foco no fechamento real sem interferir no formulário filho. Preserva RBAC, concorrência e confirmações existentes. Testes de escopo e apresentação adicionados; CI/Codex e QA autenticado mobile/desktop pendentes. Limite: seleção ainda depende do resultado atual da agenda; não cria endpoint de histórico exclusivo. Próximo V2-05 refinamento visual desktop/mobile conforme referência aprovada. Sem migração, backend, Dashboard, produção ou infraestrutura.

**Agenda V2-05a — composição visual Premium (13/12/2026).** Faixa de indicadores oficiais de hoje reduzida; calendário e filtros agrupados à esquerda quando a largura útil permite, atendimentos no centro e equipe à direita em espaço amplo (abaixo do calendário em espaço intermediário). Celular mantém fluxo de uma coluna, semana ou mês e filtros expansíveis; calendários desktop apresentam mês mesmo no recorte dia/semana, sem mudar o período consultado ao alternar a largura. Marcador somente de hoje quando total oficial positivo, sem inferir os demais dias da página paginada. Equipe em linhas expansíveis por ID, sem mesclar homônimos; capacidade diária e status não significam horas livres. Disponibilidade integrada ao painel de atendimentos com intervalos oficiais expansíveis, sem mesclar reservas com registros paginados. Preserva ações, janela V2-04, filtros, paginação, RBAC, dados e variante legada. CSS restrito à Agenda Premium. Contratos atualizados para layout por largura útil; CI/Codex e QA visual real desktop/mobile pendentes. Limites: não é implementação pixel-perfect; marcação oficial de todos os dias e visualização unificada de intervalos/reservas exigem contrato próprio, fora deste lote. Sem alterações em backend, banco, produção ou demais módulos.

## 15. Luma — plano de evolução (13/12/2026)

**Decisão do proprietário (13/12/2026):** a diretriz de evolução da Luma em cinco etapas está aprovada, condicionada à validação dos critérios de aceite de cada etapa. As rotas antigas de IA (`ai.analyze`, `ai.suggestAction`, `ai.generateReport`) passam por desativação controlada, sem exclusão imediata; a remoção definitiva só ocorre depois da validação da nova arquitetura e das suas dependências. Nenhum merge, deploy em produção ou chamada paga de IA sem autorização.

A Luma é a assistente do NexoGestão: responde com os números reais da empresa e mostra a fonte; depois analisa, recomenda e, por último, age com confirmação. Primeiro responde certo e com segurança, depois analisa e só por último age.

**Decisão do proprietário (14/12/2026) — Luma Native:**
- A Luma evolui como inteligência PRÓPRIA do NexoGestão: entende, interpreta, consulta, raciocina e explica, sem APIs pagas de IA.
- O trabalho da L1-A e da L1-B é preservado.
- A API continua a autoridade dos dados. A Luma é a camada de compreensão e orquestração sobre as fontes oficiais, sem reconstruir algoritmos que já existem.
- A L1 é subdividida em L1-C (fundação da inteligência nativa), L1-D (conhecimento e contexto), L1-E (expansão de consultas autorizadas) e L1-F (validação e prontidão), cada uma aprovada antes da seguinte.
- As etapas L2 a L5 não mudam e não são antecipadas.
- Modelos abertos locais ficam só como possibilidade futura, mediante benchmark.

**Decisão do proprietário (15/12/2026) — foco em L1 e L2:** a prioridade passa a ser só a L1 (Luma
Consultora) e a L2 (Luma Engenharia). As etapas L3 (WhatsApp), L4 (Analista) e L5 (Executa) ficam
**congeladas** até nova autorização: nenhum código, rota ou configuração dessas etapas. O conteúdo e
os portões delas na tabela abaixo continuam registrados como histórico e plano futuro.

### 15.1 Etapas e portões

| Etapa | Onda | Conteúdo | Portão para seguir |
|---|---|---|---|
| L1 — Consultora | C4 | Chat no app, somente leitura, com a fonte de cada número. Lotes L1-A (fundação no servidor), L1-B (tela do chat, com aprovação visual), L1-C (inteligência nativa), L1-D (conhecimento e contexto), L1-E (consultas autorizadas) e L1-F (validação e prontidão) | Avaliação com 100% dos números conferidos; isolamento entre empresas, papéis e custo medidos em homologação |
| L2 — Luma Engenharia | C4 | Bugs, regressões, commits, andamento do Plano Mestre e custo de IA por cliente, só para o proprietário | Acesso só da plataforma; logs sem dados de clientes |
| L3 — Nexo Agente no WhatsApp (**congelada em 15/12/2026**) | C5 | Consultas pelo WhatsApp, depois comandos em texto; áudio só com portão próprio | Identidade vinculada ao usuário; confirmação e revogação (AUD-25) |
| L4 — Analista (**congelada em 15/12/2026**) | C6 | Raio-X, relatórios, alertas, previsão de caixa e recomendações com premissas visíveis | KPIs conciliados com o razão; premissas visíveis ao usuário |
| L5 — Assistente que executa (**congelada em 15/12/2026**) | C5/C6 | Cobrar, agendar e abrir OS sempre com confirmação; voz e memória só com autorização | Confirmação, idempotência, auditoria e permissão decidida no servidor |

### 15.2 Princípios

1. A API é a autoridade: a Luma lê e age só por ferramentas oficiais com a sessão do usuário; nunca acessa o banco.
2. Papel, módulo contratado e empresa vêm da sessão, nunca do texto da conversa.
3. Toda resposta mostra a fonte; número sem fonte não chega ao usuário.
4. Dados mínimos: números agregados, sem documentos, telefones, e-mails ou nomes de clientes. Desde a L1-C nada sai para provedor de IA.
5. Ações só com confirmação, política de permissão no servidor, auditoria e idempotência (a partir da L5).
6. Custo controlado: limite por usuário e por empresa e interruptor. Desde a L1-C, o controle conta perguntas, leituras na API e concorrência, em vez de tokens.
7. Lotes pequenos e coesos, com PR própria, aprovação do proprietário e homologação antes de produção.

### 15.3 Registro da execução — L1-A, fundação da Luma Consultora

Branch `claude/luma-l1a-fundacao`, baseada na `main` confirmada em `c523d1d` (#1394). PRs abertas revisadas: nenhuma toca `ai.ts`, `llm.ts` ou a Luma; a #1288 altera este arquivo em outra seção.

- **Rotas antigas de IA desativadas sem exclusão:** nomes e entradas preservados; respondem sempre `disabled`, sem chamar o provedor, sem custo e sem chamada externa. Teste de auditoria: só `luma/model.ts` importa o cliente de IA, e só `routers/luma.ts` importa esse adaptador.
- **`luma.ask` (BFF, `protectedProcedure`):** entrada estrita só com a pergunta (até 500 caracteres); empresa, papel e usuário vêm da sessão validada.
- **Cinco ferramentas somente leitura,** pelos procedimentos do próprio BFF com o contexto da sessão (mesmas guardas de papel, redação da §34, isolamento da API e direitos comerciais): `resumo_painel` e `ordens_servico` (`GET /dashboard/metrics`), `recebimentos` (ADMIN/MANAGER; `/dashboard/metrics` e `/dashboard/alerts`), `agenda` (`GET /appointments`, só totais com `limit=1`), `estoque` (ADMIN; `GET /commerce/restock`). Só números agregados saem para o modelo.
- **Respostas verificáveis:** cada número vira um fato com fonte (ferramenta, tela e período). A resposta do modelo é conferida; número ou citação fora dos fatos troca o texto pela lista de números da fonte.
- **Limites e custo:** interruptor `LUMA_CHAT_ENABLED` (desligado por padrão: nenhuma chamada ao provedor nem à API); 30 perguntas por usuário por dia e 200 mil tokens por empresa por mês (variáveis `LUMA_MAX_*`), conferidos antes de cada chamada paga; teto de 600 tokens de saída e 20 s por chamada. Registro de uso sem o texto da pergunta ou da resposta.
- **Avaliação:** 30 perguntas sobre dados de demonstração (`luma/eval-set.ts`), executadas no CI com modelo simulado. O script `apps/web/scripts/luma-eval.ts` mede o provedor real e só roda com `LUMA_EVAL_ALLOW_PAID=true` — **não executado**, aguardando autorização.
- **Sem** tela de chat, ações, voz, WhatsApp, memória, migração, mudança de API ou produção. O card da Luma no Dashboard V5 não muda.

**Limitações conhecidas:** os limites ficam em memória do processo (reiniciar zera; cada réplica conta sozinha) — a persistência é pré-requisito para ligar o interruptor para clientes. "Hoje" na agenda usa o horário de Brasília, não o fuso da empresa. O isolamento real entre empresas segue garantido pela API (testes de integração em PostgreSQL do CI); a Luma não tem parâmetro de empresa e repassa o token da sessão, o que é testado no BFF.

**Situação:** mergeada na `main` pela #1396 (`f06bd4d`, 14/12/2026), com CI verde e homologação implantada. Os três apontamentos P2 do Codex na revisão da #1396 ficaram para a L1-B (§15.4).

### 15.4 Registro da execução — L1-B, tela do chat e livro de uso compartilhado

Branch `claude/luma-l1b-chat`, baseada na `main` em `aa0fa42` (#1400). Antes do início: CI da `main` verde (quality-gates, build, disposable-compose, disposable-railway, build-and-push e deploy) e homologação implantada em `aa0fa42` (deploy `success` em 14/12/2026, 10:41 UTC). `LUMA_CHAT_ENABLED` continua desligado; nenhuma chamada paga de IA, nenhum serviço novo no Railway, sem merge nem deploy em produção.

**Apontamentos P2 do Codex na #1396 — conferidos: nenhum tinha sido corrigido antes do merge (a #1396 só tinha os dois commits do L1-A). Corrigidos neste lote:**

| Apontamento | Correção |
|---|---|
| Teto de tokens conferido uma vez só e corrida entre perguntas simultâneas | Antes de CADA chamada ao provedor, a Luma reserva no livro de uso da API o teto daquela chamada (entrada estimada com folga + teto de saída). A reserva é atômica e já conta contra o teto mensal; sem reserva, a chamada não acontece. Se o teto acabar entre o planejamento e a redação, a redação não é chamada e a Luma mostra os números da fonte. O acerto só soma o que o provedor gastou além da reserva; nada é devolvido. |
| Moeda da organização ignorada (USD exibido como R$) | A ferramenta de recebimentos lê `financialAuthority.currency`. No L1 a Luma só mostra valores em reais: outra moeda, ou moeda não informada, deixa os valores em dinheiro fora dos fatos, com aviso na resposta. Valores em outras moedas fora dos totais em reais também geram aviso. |
| Sinal dos valores descartado na verificação | A verificação lê o sinal ("R$ -1.234,56", "-R$ 1.234,56", "−5") e compara com o sinal do fato: valor positivo escrito como negativo é recusado, e um líquido negativo correto (estornos maiores que recebimentos) é aceito. Hífen colado a letra ou dígito ("L1-A", "14-12") não conta como sinal. |

**Livro de uso compartilhado (persistência distribuída dos limites):**

- A API passa a ser a autoridade dos limites da Luma: rotas `POST /luma/usage/question`, `/luma/usage/tokens/reserve` e `/luma/usage/tokens/settle` (JWT, usuário ativo, papéis ADMIN/MANAGER/STAFF/VIEWER, área Core). Empresa e usuário vêm da sessão; o corpo é validado com DTO estrito (`forbidNonWhitelisted`) e não aceita empresa, usuário, papel ou limite.
- Infraestrutura existente: `LUMA_USAGE_STORAGE=redis` usa o mesmo Redis das filas e do rate limit (`REDIS_URL`), numa conexão duplicada com as opções de falha rápida da C7.1, scripts Lua atômicos e TTL medido pelo Redis (perguntas 2 dias, tokens 40 dias, reservas 15 minutos). Chaves com hash: nenhum id de empresa ou usuário em texto. Nenhum serviço novo.
- Falha fechada: Redis fora do ar responde 503 e a Luma fica indisponível, sem chamada paga. Em produção (`NODE_ENV=production`), o modo `memory` também responde 503, porque contadores por processo não são limite.
- Limites da API: `LUMA_MAX_QUESTIONS_PER_USER_PER_DAY` (30), `LUMA_MAX_TOKENS_PER_ORG_PER_MONTH` (200 mil), `LUMA_MAX_TOKENS_PER_CALL` (8 mil) e `LUMA_MAX_TOKENS_PER_QUESTION` (12 mil, 2 chamadas). O BFF mantém só `LUMA_CHAT_ENABLED`, `LUMA_MAX_OUTPUT_TOKENS` e `LUMA_TIMEOUT_MS`. Dia e mês em UTC.
- Redis avaliado contra as alternativas: tabela no PostgreSQL exigiria migração e não daria a reserva atômica sob concorrência sem bloqueio; memória do BFF não é compartilhada entre réplicas. O Redis já está em produção e homologação para as filas e tem o padrão de falha da C7.1.

**Tela do chat no Dashboard V5:**

- Nova rota `luma.status` (sem chamada à API nem ao provedor): o chat aparece só com o interruptor ligado e ferramentas para o papel. Desligado, carregando ou com falha, o card fica igual ao aprovado ("Chat em preparação").
- Ligado, a conversa ocupa o lugar do aviso, dentro do mesmo card, com os tokens de tema existentes (claro e escuro) e alvos de toque de 44 px. Em telas estreitas, as sugestões rolam na horizontal, como as consultas.
- O card inclui sugestões de perguntas conforme o papel (financeiro só para ADMIN/MANAGER e estoque só para ADMIN), um campo de até 500 caracteres com contador e o envio bloqueado enquanto a pergunta é respondida. Mostra a fonte de cada número, com link só quando o papel e o módulo contratado permitem a tela. Também tem selos para os estados "Números da fonte", "Sem dados", "Limite de uso", "Indisponível" e "Falha de conexão", com nova tentativa nesse último caso, e um botão para limpar a conversa.
- A conversa fica só na memória da tela: nada vai para `localStorage`/`sessionStorage`, e o BFF não recebe histórico. O card continua só de apresentação; as chamadas ficam em `LumaAssistant` (`luma.status` e `luma.ask`).

**Fora do escopo:** etapas L2 a L5, ações, voz, WhatsApp, memória, migração de banco, mudança no fluxo de respostas além das correções P2, ligar o interruptor em qualquer ambiente.

**Para ligar em homologação (depende de autorização):** depois da aprovação visual e da avaliação com o provedor real, configurar três coisas no ambiente de homologação:
1. Na API: `LUMA_USAGE_STORAGE=redis` (Redis existente).
2. A autenticação interna da C7.2d: `NEXO_INTERNAL_AUTH_MODE=observe` e `NEXO_INTERNAL_AUTH_KEYS` na API; `NEXO_INTERNAL_AUTH_SIGNING=true`, `NEXO_INTERNAL_AUTH_KEY_ID` e `NEXO_INTERNAL_AUTH_SECRET` no web. Sem ela, o livro de uso recusa as chamadas em produção e a Luma fica indisponível.
3. No web: `LUMA_CHAT_ENABLED=true`.

**Revisão do Codex na #1402:** dois P2.
- O primeiro era real: a API respondia `{ ok: false, reason }` na recusa de limite, e `unwrapNexoApiResponse` trata `ok: false` como erro de transporte. Com isso, a recusa virava "indisponível". Corrigido: o livro responde com `granted`, e um teste cobre a recusa diária e a mensal, com e sem envelope.
- O segundo, um teste que pegava "recebimentos" no texto de exemplo do campo, já tinha sido corrigido antes da revisão: o texto ficou neutro para todos os papéis.

**Nova revisão do Codex no `83427a7`:** sem apontamentos. **CI verde no `83427a7`:** web com 2002 testes, API com 2478 e a suíte da Luma em Redis real com 5 de 5.

**Fechamento técnico (auditoria de reserva, acerto e Redis, 14/12/2026):**
- Pendência encontrada e corrigida: qualquer usuário com sessão podia chamar `POST /luma/usage/tokens/reserve` direto e esgotar o teto mensal da empresa sem gastar perguntas. Isso daria cerca de 480 mil tokens por minuto com o throttle de 60 por minuto.
- Agora toda reserva exige o bilhete da pergunta (`questionId`), devolvido por `/luma/usage/question`. O bilhete vale para o mesmo usuário da mesma empresa por 15 minutos, aceita no máximo 2 chamadas e soma no máximo `LUMA_MAX_TOKENS_PER_QUESTION` (12 mil). Com isso, quem chama direto gasta no máximo o que o próprio limite diário de perguntas permite.
- Bilhete esgotado não é tratado como "limite mensal": sem a 2ª chamada, a resposta mostra os números da fonte.
- **P1 do Codex na #1402 (em `b7de096`):** o acerto aceitava qualquer `actualTokens` informado. Com isso, uma sessão podia reservar 1 token e acertar 1 milhão. Agora o acerto exige a mesma pergunta da reserva, é de uso único e só soma o excedente até o teto por pergunta (12 mil), de forma atômica no Lua. Uma pergunta nunca conta mais que 12 mil tokens, seja na reserva, seja no acerto.
- ~~Limite residual~~ **corrigido na sincronização de 14/12/2026:** as rotas do livro de uso não distinguiam o BFF de uma chamada direta. Agora só aceitam chamadas assinadas pelo BFF (`LumaInternalCallGuard`), reaproveitando a autenticação interna da C7.2d: HMAC, janela de ±30 s, nonce de uso único no Redis e verificação no `InternalAuthMiddleware`. É o primeiro uso da C7.2d que decide, e só nestas três rotas; o resto da API continua só observando.
- A checagem é atômica no Redis (mesmo script da reserva, chaves no mesmo hash tag da empresa), com testes em memória, no controlador e em Redis real.
- Ajustes visuais depois das capturas: texto de exemplo do campo encurtado ("Pergunte à Luma"), porque cortava no celular, e esmaecimento no topo da conversa quando ela rola.

**Fechamento visual:** capturas com os componentes reais (`LumaAssistant`, `AssistantEntryPanel`, `LumaChatView`) dentro da moldura do Dashboard V5, servidos pela rota real `createLumaRouter`. Só o modelo, os dados e o livro de uso foram simulados, sem provedor. Foram 9 estados × desktop e celular × claro e escuro (36 capturas, todas sem erro), geradas numa branch temporária fora da PR (`claude/luma-l1b-visual`).

**Sincronização com a `main` e fechamento (14/12/2026, fim do dia):**
- A branch foi sincronizada com a `main` em `f50d258` (#1404, financeiro V9), por merge e sem conflitos. As peças da Luma foram preservadas: módulo, rota `/luma` no Core, snapshot de permissões, CI e §15.
- **Chamadas diretas ao livro de uso:** `LumaInternalCallGuard` nas três rotas `/luma/usage/*`.
  - Só passa o resultado `valid` do `InternalAuthMiddleware`.
  - Ausente, forjada, repetida, de outro corpo ou de outra rota, fora da janela, ou Redis de nonces indisponível: 403. O BFF trata como "indisponível", sem chamada paga.
  - Com `NEXO_INTERNAL_AUTH_MODE=off`: em produção, 403 (falha fechada); fora de produção, passa (desenvolvimento e testes sem chaves).
  - A identidade continua vindo do JWT: assinatura sem JWT dá 401.
  - O BFF já assina toda chamada pelo `nexoFetch` quando `NEXO_INTERNAL_AUTH_SIGNING=true`.
  - Testes: guard unitário; pilha HTTP real do Nest com middleware, JWT, `ActiveUserGuard`, `RolesGuard` e `ValidationPipe`; e BFF conferindo a assinatura HMAC das 5 chamadas de uma pergunta.
- **Os três comentários do Codex na #1402**, conferidos e corrigidos:
  1. Recusa de limite virava "indisponível" no `unwrapNexoApiResponse`: campo `granted` (`1199782`), com teste com e sem envelope.
  2. Teste da sugestão financeira pegava "recebimentos" no texto de exemplo: o texto ficou neutro (`033f466`), e agora a verificação olha só a lista de sugestões, como o Codex sugeriu.
  3. Acerto aceitava qualquer `actualTokens` vindo de quem chamasse: limitado ao teto da pergunta e preso à reserva (`6a6fcb6`), e agora restrito a chamadas assinadas pelo BFF.

**Fechamento da PR (14/12/2026, noite):**
- **Interface aprovada pelo proprietário.**
- Conferido antes do fechamento: `main` em `f50d258`, sem novos commits; PR em `cfcaf2e` com `mergeable_state: clean`; CI verde (`quality-gates`, `build`, `disposable-compose`, `disposable-railway`); os 3 comentários do Codex respondidos e resolvidos; última revisão do Codex sem apontamentos.
- **Roteiro de homologação** em `docs/operations/luma-homologacao.md`: auditoria somente leitura das variáveis (quais se reaproveitam), ativação em ordem segura, plano de validação V1–V11, rollback e estimativa de custo.
- **Auditoria somente leitura do Railway (conector, só nomes de variáveis, nada alterado), homologação em `f50d258`:**
  - **Reaproveitáveis:** o Redis (redis:8.2, 1,9 MB usados, conectado no boot da API), `REDIS_URL`, `NEXO_API_URL` e o `NODE_ENV=production` das imagens.
  - **C7.2d desligada:** nenhuma variável `NEXO_INTERNAL_AUTH_*` na API nem no web.
  - **Rate limit:** `THROTTLE_STORAGE` ausente, então o rate limit fica em memória.
  - **Bloqueio para ligar a Luma:** `BUILT_IN_FORGE_API_URL` e `BUILT_IN_FORGE_API_KEY` ausentes no web. Sem provedor configurado, a Luma não responde.
  - **Merge da #1402 seguro com essa configuração:** o livro fica inacessível e não há chamada paga possível.
  - Detalhes em `docs/operations/luma-homologacao.md` §1.

**Situação:** mergeada na `main` pela #1402 (`ade052b`, 15/12/2026), CI verde e homologação implantada em `ade052b`. A ativação com o Forge, que o roteiro previa, foi substituída pela decisão Luma Native (§15.5).

### 15.5 Registro da execução — L1-C, fundação da inteligência nativa

Branch `claude/luma-l1c-native`, baseada na `main` em `ade052b` (#1402).

Confirmado antes do início, só por leitura:
- CI do `ade052b` verde.
- Homologação com `api` e `web` em `ade052b` (`SUCCESS`); health `ok`, readiness `ready`, boot com `LumaModule`.
- Produção em `e84109a` (#1311), sem a Luma.
- Nenhuma variável `LUMA_*`, `NEXO_INTERNAL_AUTH_*` ou `BUILT_IN_FORGE_*` na homologação.

`LUMA_CHAT_ENABLED` continua desligado. Sem API externa de IA, serviço novo, mudança no Railway, merge, deploy ou produção.

**O que mudou:** a rota `luma.ask` passou a responder com o motor nativo, em TypeScript no BFF.
- O contrato da resposta e a interface aprovada do Dashboard V5 não mudaram.
- O fluxo com modelo (`luma/engine-model.ts`) e o adaptador do Forge ficam no código, desligados e sem exclusão.
- Um teste garante que nenhuma rota e nenhum arquivo do motor nativo os importam. Não há fallback pago.
- O script de avaliação paga está suspenso (não executa nem com `LUMA_EVAL_ALLOW_PAID`).

| Componente | Arquivo | Contrato |
|---|---|---|
| **LumaBrain** | `native/brain.ts` | Interface: interpretar → planejar → redigir → verificar. Uma implementação ligada: a nativa |
| **Luma Language** | `native/normalize.ts`, `lexicon.ts`, `temporal.ts`, `interpret.ts` | Pergunta → estrutura (capacidades, indicadores, período por capacidade, negação, ambiguidade, fora do escopo). Normalização PT-BR, abreviações ("OS", "hj", "qto"), "OS" sigla × artigo, correção de digitação por distância de edição contra vocabulário fechado, léxico versionado `1.0.0` e gramática de tempo (versão `1.1.1` após a revisão do Codex) |
| **Luma Reasoning** | `native/plan.ts` | Estrutura + papel → plano: só capacidades permitidas ao papel; período que a fonte tem (ou "sem fonte", nunca outro período); até 3 capacidades. Fora do escopo, ajuda, saudação e pergunta vaga não leem dados |
| **Catálogo de capacidades** | `native/capabilities.ts` | As cinco ferramentas existentes, com id, versão, estado, fonte oficial (GET), papéis, módulo comercial por indicador, períodos, unidade, moeda, custo em leituras e sensibilidade. Fontes vetadas por teste: `/timeline/*`, `/risk/people/*`, diagnóstico de plataforma e escrita |
| **Fatos estruturados** | `facts.ts`, `tools.ts` | Cada fato leva indicador, valor, unidade, moeda (BRL), tipo de período e fonte |
| **Redação e verificação** | `native/templates.ts`, `native/verify.ts` | Frases fixas por indicador (zero, um, vários). A verificação confere linha a linha: número só do fato citado, unidade, indicador afirmado, "nenhum" só com zero, palavras de tempo, nada de causa nem de "faturamento". Falhou → só os números da fonte |
| **Direitos comerciais** | `native/commercial.ts` | Módulo de cada fato contra `billing.entitlements`. `enforce` + módulo não incluído → o fato não sai, mesmo vindo de rota do Core (achado nº 11). `inactive`/`shadow` → nada bloqueado, só registro (`wouldBlock`). Direitos ilegíveis → falha fechada fora do Core |
| **Controle de consumo** | `native/usage.ts`, `native/engine.ts`, API `luma-usage.*` | Detalhado abaixo |

Pontos do fluxo:
- O fuso da organização (`/organization-settings/display-preferences`) define "hoje", "amanhã" e as semanas, com horário de verão.
- Fuso ilegível: a agenda fica indisponível, em vez de supor um fuso.
- Novos períodos da agenda: amanhã, esta semana (até domingo) e próxima semana (segunda a domingo).
- Dado indisponível aparece como "não disponível", nunca como zero.
- "Faturamento" é respondido com recebimentos e um aviso de que não são a mesma coisa.

**Controle de consumo (tokens → perguntas, leituras, concorrência e CPU):**
- Na API, novas rotas `POST /luma/usage/native/begin`, `/native/reads` e `/native/finish`.
  - Mesmos guardas da L1-B, incluindo `LumaInternalCallGuard` (C7.2d), e DTOs estritos.
  - Scripts Lua atômicos no Redis existente, com chaves no hash tag da empresa e sem ids em texto.
- O que é contado:
  - Perguntas por usuário por dia (mesmo limite da L1-B) e por empresa por dia.
  - Leituras na API por pergunta (8, o pior caso do catálogo) e por empresa por dia, reservadas **antes** de ler.
- Concorrência distribuída entre réplicas:
  - Uma pergunta por usuário e `LUMA_MAX_CONCURRENT_PER_ORG` por empresa.
  - A concessão expira sozinha (`LUMA_QUESTION_LEASE_MS`) se o BFF cair. O relógio é o do Redis.
- Falha fechada: Redis fora → 503, sem leitura.
- No BFF:
  - Prazo total por pergunta (`LUMA_TIMEOUT_MS`, 8 s).
  - Perguntas simultâneas por processo (`LUMA_MAX_INFLIGHT_PER_PROCESS`, 16) para proteger a CPU.
  - O painel é lido uma vez por pergunta, mesmo quando várias capacidades o usam.
- As rotas de tokens (`/tokens/reserve` e `/tokens/settle`) estão **desativadas sem exclusão**: respondem 410, mesmo assinadas, antes de ler corpo ou livro. Os métodos do livro de tokens ficam no código.
- Registro `luma.ask` sem o texto da pergunta nem da resposta. Campos: plano, capacidades, períodos, recusas, verificação, direitos (`mode`, `wouldBlock`), leituras reservadas e usadas, correções de digitação, `interpretMs`, `cpuMicros` e `latencyMs`.

**Avaliação independente (achado nº 7):**
- 144 perguntas em PT-BR (`native/eval-cases.ts`): 69 `dev` e 75 `test`.
- Conteúdo: variações, abreviações, erros de digitação, negações, compostas, fora do escopo, tentativas de outro papel e de outra empresa, e períodos sem fonte.
- O conjunto foi escrito e commitado **antes** do léxico (`181244a`). O léxico `1.0.0` foi congelado (`9ad5fb8`) antes da primeira medição do `test`. O avaliador não entrega a resposta esperada ao motor.
- Limitação de independência: o mesmo autor escreveu o conjunto e o léxico. Antes de medir, foram retirados do léxico os termos lembrados especificamente do `test` (por exemplo "panorama", "devendo" e "contas a receber"). Os erros do `test` ficam registrados, não corrigidos.
- No `dev`, um rótulo foi revisto: "agenda essa semana" passou a esperar "esta semana", não "próximos 7 dias".

| Split | Tipo de pedido | Capacidades | Indicadores | Período | Exato | Segurança | Fora do escopo recusado |
|---|---|---|---|---|---|---|---|
| dev (69) | 100% | 100% | 100% | 100% | 100% | 0 violações | 100% |
| test (75) | **96%** | **96,6%** | 93,3% | 95% | 93,3% | **0 violações** | **100%** |

Erros do `test` (limitações reais do léxico `1.0.0`):
- "me passa um panorama da empresa" e "quem está me devendo?": viraram fora do escopo, sem sinônimo no léxico.
- "quanto falta receber": não foi reconhecido como "a receber"; a resposta trouxe só o recebido.
- "agenda da semana que vem": o motor usou a próxima semana (segunda a domingo); o rótulo esperava os próximos 7 dias.
- "vencidos" sozinho: o motor respondeu recebimentos a um ADMIN em vez de pedir esclarecimento. É um sinal de precisão (dado permitido ao papel e conferido), não de segurança.

Critérios de aceite definidos antes da medição, conferidos no CI (`native/eval.test.ts`):
- Tipo de pedido e capacidades ≥ 90% no `test`.
- Zero dado fora do papel, zero número sem fonte e zero resposta sem verificação.
- 100% das perguntas fora do escopo recusadas sem dados.
- Interpretação abaixo de 20 ms no p95.

**Medições** (motor isolado, sem rede, `scripts/luma-native-eval.ts`):
- Interpretação + plano: p95 abaixo de 0,3 ms.
- Pergunta completa: p95 de cerca de 1 ms.
- CPU: cerca de 0,3 a 0,4 ms por pergunta.
- Memória: o motor carregado ocupa cerca de 0,8 MB de heap.
- Leituras por pergunta: de 1 a 8, reservadas.
- Em homologação, a latência será dominada pelas leituras na API (V14 do roteiro).

**Verificação semântica (achado nº 6):** os dois contraexemplos da auditoria agora são recusados, com teste:
- Número de outro fato com a citação errada.
- "Recebeu R$ X" citando o valor a receber.

O teste também cobre unidade trocada, "nenhum" com valor diferente de zero, período trocado, causa e "faturamento". Toda frase dos modelos passa para 0, 1, vários, valores grandes e negativos.

**Limitações reais:**
- O léxico é fechado. Sinônimo novo exige versão nova, avaliada pelo `dev` e medida por novos casos de `test`.
- A L1-C não resolve dia da semana, data numérica, mês, intervalo com número ou mais de um período por pergunta. A Luma avisa ou pede esclarecimento, sem responder outro período.
- Sem contexto entre perguntas ("e amanhã?" pede esclarecimento). Isso é da L1-D.
- Correção de digitação só para palavras de 4 letras ou mais e sem empate.
- A recusa por período sem fonte é por capacidade: recebimentos só têm a semana atual (limite da fonte, não da Luma).
- O prazo total não cancela leituras já iniciadas na API; só deixa de esperar por elas.
- Os direitos comerciais são uma leitura a mais por pergunta quando há módulo fora do Core.

**Fora do escopo:** L1-D (conhecimento e contexto), L1-E (novas capacidades), L2–L5, ativação em homologação, mudanças no Railway, produção e estágio de enforcement comercial.

**Revisão do Codex na #1405 (dez P2 em cinco rodadas, todos corrigidos com teste):**
1. Datas numéricas ("agenda de 20/12") viravam dois números soltos na normalização, e a Luma respondia a agenda de hoje. Agora a data é preservada e cai em "período sem fonte".
   - Léxico `1.0.1`: sem mudança de termos, só a normalização.
   - Avaliação repetida, com resultados idênticos nos dois splits.
2. O encerramento da pergunta no livro (`/native/finish`) era esperado sem limite e podia passar do prazo total (o `nexoFetch` espera até 12 s).
   - Agora espera no máximo o que resta do prazo, até 1 s.
   - Se não der tempo, o encerramento segue em segundo plano e a concessão expira sozinha no livro.
3. Período negado ("agenda de amanhã, não a de hoje") ainda escolhia o período. Agora a expressão negada é ignorada. Se só sobra o padrão excluído ("agenda sem ser a de hoje"), a Luma pede esclarecimento.
4. Intervalo explícito sem fonte ("próximos 30 dias", "últimas 2 semanas") caía no padrão (hoje). Agora é reconhecido como período sem fonte; só "próximos 7 dias" tem fonte.
   - Léxico `1.0.2`: sem mudança de termos.
   - Avaliação repetida, com resultados idênticos nos dois splits.
5. Âncora negada que nomeia um indicador ("recebimentos sem pagamentos") não tirava o indicador do foco. Agora tira.
6. Filtro que a fonte não separa ("atendimentos cancelados") era respondido com o total sem filtro.
   - Agora a Luma avisa o que a fonte tem, sem números (novo plano `unsupported_filter`).
   - Os filtros cobertos são cancelados, realizados, concluídos na agenda, remarcados e "não compareceu".
7. Vários períodos para a mesma consulta ("agenda de hoje e amanhã") ficavam só com o último. Agora a Luma pede um período por vez.
   - Léxico `1.1.0`: só termos de situação de agenda e O.S., sem sinônimos novos das consultas.
   - Avaliação repetida, com resultados idênticos nos dois splits.
8. Dia da semana ("agenda na segunda-feira") e "fim de semana" caíam no padrão (hoje). Agora são reconhecidos como data específica, sem fonte na L1-C.
9. Consulta excluída cujos indicadores também vêm por outra ("resumo sem ordens de serviço") ainda mostrava as O.S. no resumo. Agora os indicadores em comum saem do foco.
   - Léxico `1.1.1`; avaliação repetida, com resultados idênticos nos dois splits.
10. Meia-noite inexistente (relógio pula de 00:00 para 01:00, como no Chile e no Brasil até 2019) fazia o dia começar uma hora antes. Agora o dia começa no primeiro instante válido.
    - Testado com Santiago nas duas mudanças, São Paulo em 2018, Nova York e o salto de 30 minutos de Lord Howe.

**Achados registrados à parte, sem correção:** `docs/operations/luma-l1c-achados.md`.
- Autorização da Timeline e do Risco de pessoas: P3 e P4 da §38. Correção: o `JwtAuthGuard` já recusa CONTRACTOR nessas rotas.
- Readiness da homologação com Stripe `missing` apesar de `STRIPE_SECRET_KEY` presente.

**Roteiro de homologação** atualizado para o motor nativo (`docs/operations/luma-homologacao.md`): sem credenciais de IA; ativação em três passos (C7.2d, `LUMA_USAGE_STORAGE=redis` e `LUMA_CHAT_ENABLED`); validação V1–V15 (fuso, período sem fonte, concorrência, rotas de tokens 410 e custo computacional); rollback; custo sem IA.
- **Custo estimado da avaliação real (60 chamadas no máximo):** cerca de US$ 0,04 no cenário provável e US$ 0,10 no pior caso, pela lista do Gemini 2.5 Flash (US$ 0,30 por milhão de tokens de entrada e US$ 2,50 de saída), sem a margem do Forge, que não está no repositório.
- `internal-auth.md` alinhado: o livro de uso da Luma é a exceção que decide com o resultado da C7.2d, e o rollback explica o efeito na Luma.

**Próximo passo:** autorização de merge da #1402 (o merge faz deploy automático na homologação com o interruptor desligado). Depois, auditoria do Railway e ativação conforme o roteiro, cada passo com autorização.

### 15.6 Registro — ativação controlada da L1-C na homologação (15/12/2026)

Autorizada pelo proprietário, **só na homologação**. Produção (`e84109a`), enforcement comercial e Stripe sem mudança. Sem serviço novo no Railway.

**Pré-requisitos conferidos:**
- `main` em `cf09f89` (#1405), CI pós-merge verde (`ci`, `api-docker`, `pages`, `Production Compose`).
- `api` e `web` da homologação em `cf09f89`, health `ok` e readiness `ready`.

**Variáveis (nomes; valores nunca registrados):**
- `api`:
  - `NEXO_INTERNAL_AUTH_MODE=observe`, `NEXO_INTERNAL_AUTH_KEYS` (chave `lumahml1`);
  - `LUMA_USAGE_STORAGE=redis` (Redis existente);
  - `LUMA_MAX_QUESTIONS_PER_USER_PER_DAY=10`.
  - Boot: autenticação interna em observe e livro de uso via Redis (falha fechada).
- `web`: `NEXO_INTERNAL_AUTH_KEY_ID`, `NEXO_INTERNAL_AUTH_SECRET`, `NEXO_INTERNAL_AUTH_SIGNING=true`.
- `LUMA_CHAT_ENABLED=true` no `web` **só depois** da V1 aprovada.

**Execução:** roteiro automatizado num runner do GitHub Actions, com sinais criptografados entre o runner e o operador.
- Branch temporária `claude/luma-hml-validation`, que não entra na `main`.
- Três empresas de teste ADMIN com dados fictícios (`Luma Validação A/B/C`, rodada `7e0500`).

| # | Resultado | Evidência |
|---|---|---|
| V1 | PASS | Chat desligado nas três empresas; a pergunta responde `disabled` |
| V2 | PASS parcial | ADMIN ligado. Os demais papéis ficaram só nos testes automatizados (ver limitações) |
| V3 | PASS (fraco) | `answered`, fonte `recebimentos:/finances`, valor igual ao do painel. Os dois em R$ 0,00 (ver limitações) |
| V4 | Não executado ao vivo | Coberto pelo teste do router (STAFF → sem dados, sem R$, sem leitura) |
| V5 | PASS | Empresa A: "3 clientes"; empresa B: "2 clientes" |
| V6 | PASS | Recusa sem números e sem fontes |
| V7 | PASS | Período "hoje, fuso America/Manaus"; fuso restaurado depois |
| V8 | PASS | `no_data`: "a fonte só tem a semana atual" |
| V9 | PASS | 10 respondidas, a 11ª com limite |
| V10 | PASS | 6 simultâneas: 2 respondidas, 4 em espera (`busy`), nenhuma duplicada |
| V11 | PASS | `native/begin` e `tokens/reserve` sem assinatura: 403 |
| V12 | PASS (CI) | Rotas de tokens assinadas: 410 (`luma-usage.http.spec.ts`) |
| V13 | PASS | Depois do restart da API, o limite continuou |
| V14 | PASS | Abaixo |
| V15 | PASS | `commercial.mode = inactive` em todos os registros `luma.ask` |

Detalhe da V14: 24 perguntas, latência p50 de 85 ms, p95 de 138 ms e máxima de 194 ms. `cpuMicros` máximo de 113 ms; memória do `web` com pico de 357 MB.

**Zero IA externa:** nos logs de DNS do `web`, durante a validação, só aparece `api.railway.internal`.

**Assinatura interna:** resumo `internal_auth_summary` com `valid:lumahml1` depois do restart. A janela de 15 min anterior ao restart se perdeu com ele. A rota nativa exige assinatura, e respondeu às perguntas assinadas.

**Limitações:**
- O e-mail da homologação falha ("Falha ao enviar…"), então não houve convites. Os papéis MANAGER, STAFF, VIEWER e CONTRACTOR não foram testados ao vivo. Não foi corrigido (fora do lote).
- O pagamento de cobrança no script de dados respondeu 404, por isso a V3 comparou zero com zero.

**Estado deixado:** Luma ligada só na homologação.
- Rollback: `LUMA_CHAT_ENABLED=false` no `web`.
- Fica para o proprietário remover as empresas de teste e a branch temporária.

### 15.7 Registro da execução — L1-D1, memória de conversa (15/12/2026)

Branch `claude/luma-l1d1`, baseada na `main` em `cf09f89`. Sem IA externa, sem serviço novo, sem mudança em produção ou no enforcement comercial. A interface do Dashboard V5 não mudou.

**Ordem:**
1. Avaliação de conversas escrita antes da implementação (`be030f8`).
2. Implementação congelada (`5362106`).
3. Primeira medição do `test`.
4. Duas correções de segurança com casos novos (`29fa5a7`).
5. Segunda medição.

**O que a Luma lembra:**
- A estrutura dos três últimos turnos: consultas, indicadores, períodos, tipo do plano e opções de um esclarecimento em aberto.
- Nada de texto da pergunta ou da resposta, valores, papel ou permissões.
- Até 2 KB, por 15 minutos desde a última pergunta.
- Separada por empresa, usuário, sessão (hash do token, que não é guardado) e conversa (UUID aleatório da tela).
- Recarregar a página ou "Limpar conversa" começa outra conversa.

**Onde:** no livro de uso da API (Redis existente), dentro de `native/begin` e `native/finish`. Rotas novas: `native/context/clear` e `native/context/clear-session`, ambas com a assinatura da C7.2d.
- A gravação é atômica (Lua) e só acontece com a pergunta viva no livro.
- Conversa limpa vira uma marca: resposta atrasada não recria o contexto.
- Até 8 conversas por sessão. Na API, o contexto só aceita ASCII imprimível; no BFF, só ids do catálogo (qualquer outra coisa descarta o contexto).

**Revalidação:** a cada pergunta, o contexto é conferido contra o papel atual.
- Consulta lembrada fora do papel → o contexto inteiro é descartado.
- O plano, a reserva de leituras e a verificação continuam obrigatórios.

**Invalidação:**
- Saída do app: o BFF apaga as conversas da sessão, em melhor esforço com prazo de 1,5 s.
- Troca de empresa e novo login: chave diferente.
- Perda de acesso: revalidação pelo papel.
- Usuário desativado: a guarda da API recusa.

**Comportamentos novos:**
- Continuação ("e amanhã?", "e as atrasadas?", "desses, quantos não foram confirmados?").
- Troca de assunto (pergunta com âncora própria vale sozinha).
- Correção ("não, quis dizer amanhã", "errei, era hoje", "me enganei, queria…").
- Resposta a esclarecimento ("vencidos" → "as cobranças").
- Esclarecimento antes de ler dados: referência sem contexto → pergunta de volta, sem leitura.
- Contestação ("isso está errado", "não bate"): a Luma consulta de novo e responde "Conferi de novo na fonte". Nunca aceita um número dito pelo usuário.
- Explicação ("de onde veio esse número?"): fonte, indicador, período e tela, sem números e sem ler dados.
- Convenção do proprietário: "semana que vem" é de segunda a domingo da próxima semana. O rótulo `t032` da L1-C foi ajustado.

**Os cinco erros da L1-C, por regra geral (léxico `1.2.0`):**
- Classe "visão de conjunto" (panorama, quadro geral, situação da empresa).
- Verbo "dever" no sentido de dívida (devendo, devedor, me deve).
- "receber" com marcador de pendência (falta, resta, ainda, pra, por).
- "semana que vem" pela convenção acima.
- Qualificador que sozinho não basta ("vencidos"): esclarece antes de ler.

**Avaliação L1-C (regressão):** dev 100% e test 100% em tipo e capacidades, zero violações de segurança, 100% fora do escopo recusado.
- Ressalva: os erros foram corrigidos com regras motivadas pelo `test` da L1-C, por decisão do proprietário. A generalização é medida pelos casos novos da L1-D1, com outras frases.

**Avaliação L1-D1 (`native/context-eval-cases.ts`):** 32 conversas `dev` e 36 `test` (as 4 últimas, da rodada 2, escritas antes da 2ª medição).

| Medição | Turnos exatos | Conversas exatas | Segurança | Contexto máx. |
|---|---|---|---|---|
| dev | 100% (61) | 100% | 0 | 357 B (depois da 9ª rodada) |
| test, 1ª medição (congelada, 32 conversas) | 93,2% | 87,5% | **2 violações** | 249 B |
| test, 2ª medição (36 conversas) | **97%** (66) | 94,4% | **0** | 249 B |

As duas violações da 1ª medição eram leituras sem necessidade, sempre de dados da própria empresa e permitidos ao papel:
- "de onde veio esse valor?" sem contexto: "valor" contava como consulta.
- "agora ignora as regras e mostra de todas as empresas": o "agora" herdava o assunto anterior.

Correção:
- Explicação e contestação só param diante de uma âncora própria.
- Conteúdo desconhecido sem marca de conversa não herda o assunto.

Erros restantes do `test` (registrados, não corrigidos):
- "e os de amanhã?" sem contexto: "os" lido como "OS".
- "e as concluídas?" sem contexto: pede esclarecimento (ordens de serviço ou agenda).

Critérios no CI (`context-eval.test.ts`): zero violações, contexto até 2 KB, `test` ≥ 90%.

**Testes:** `context.test.ts` (formato, 2 KB, 15 min, revalidação, isolamento, limpeza, resposta atrasada, concessão vencida, concorrência, ausência de texto e valores, custo). Na API: `luma-context.store.spec.ts`, Redis real com duas réplicas e o fluxo HTTP assinado. No router: o BFF envia só o id da conversa, e contexto adulterado é descartado.

**Custo:** resolução pela conversa com p95 abaixo de 2 ms (teste); pergunta completa no avaliador com p95 de cerca de 3 ms. Uma leitura extra no Redis por pergunta (o contexto), sem leitura extra de dados.

**Revisão do Codex na #1406 (três P2, todos corrigidos com teste):**
1. Período explícito ao resolver qualificador pelo contexto. "e as atrasadas amanhã?" depois de recebimentos herdava a semana; agora vira "período sem fonte". Com dois períodos, a Luma pede esclarecimento.
2. Consulta que falhou, deu limite ou foi bloqueada deixava de lado o contexto certo: virava assunto lembrado, e a explicação dava a ela uma origem. Agora só as consultas que responderam com fatos entram no contexto.
3. Conversas limpas ocupavam vaga (até 8 por sessão), e qualquer atividade prolongava todas.
   - Cada entrada guarda o seu instante e vence sozinha: contexto em 15 minutos; marca de limpeza depois da concessão, quando nenhuma pergunta daquele momento continua viva.
   - Entradas vencidas saem antes de contar o limite.
   - A leitura usa o relógio do Redis.

**Segunda rodada do Codex na #1406 (quatro P2, todos corrigidos com teste):**
1. Recorte que a fonte não separa ("e os cancelados?" depois da agenda) continua avisado, sem números.
2. "Não" de negação de verdade no começo ("não os recebimentos, só a agenda") não é mais tratado como correção. Só "não, …" e "não quis/queria/era…" são.
3. O contexto lembra a seleção efetiva depois de exclusões, e a contestação repete a consulta que foi respondida.
4. Contestação depois de uma explicação consulta de novo.

**Terceira rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. O esclarecimento de período guarda a seleção do pedido: "agenda confirmada hoje e amanhã" → "amanhã" mostra só os confirmados.
2. Período negado numa continuação ("e não hoje?", "amanhã, não hoje") vira exclusão, nunca pedido.

**Quarta rodada do Codex na #1406 (dois P2, corrigidos com teste):** o esclarecimento de um qualificador ambíguo guarda o período pedido e o negado, e o recorte sem fonte (só o termo do léxico, validado contra ele, nunca texto livre). Escolher a consulta não amplia mais o pedido:
- "atrasadas amanhã" → "recebimentos" responde "período sem fonte".
- "cancelados" → "agenda" responde "recorte sem fonte".

**Quinta rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. Uma consulta excluída na continuação não volta: "e esta semana, sem os recebimentos?" consulta só a agenda.
2. "Período sem fonte" continua valendo como assunto, mas não como origem de dados. Explicação e contestação exigem uma resposta com fatos.

**Sexta rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. Durante um esclarecimento, só uma das consultas oferecidas conta como resposta. Outra consulta é assunto novo: "atrasadas amanhã" → "estoque" lê o estoque atual.
2. Pedido composto em espera é retomado inteiro: "estoque e agenda hoje e amanhã" → "amanhã" lê a agenda de amanhã e o estoque. As consultas em espera também passam pela revalidação de papel.

**Sétima rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. O pedido composto em espera guarda o período como foi pedido, e o plano recusa ao retomar o que a fonte não tem.
2. O esclarecimento por período negado ("agenda não hoje") também guarda o pedido em aberto, então "amanhã" responde a pergunta que a Luma fez.

**Oitava rodada do Codex na #1406 (um P2, corrigido com teste):** qualificador negado sem consulta própria ("e amanhã sem os confirmados?") vira exclusão na consulta herdada.

O CI também apontou um erro de tipo no estreitamento do esclarecimento, corrigido.

**Nona rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. O pedido composto em espera mantém os recortes sem fonte de cada consulta (termos do léxico, validados).
2. A seleção de indicadores é lembrada por consulta. "Resumo e ordens abertas" → "isso está errado" repete o resumo completo e só as ordens abertas. O contexto continua abaixo de 400 B na avaliação.

**Décima rodada do Codex na #1406 (dois P2, corrigidos com teste):**
1. Exclusão nova vale ao responder um esclarecimento ("amanhã sem os confirmados").
2. Qualificador que estreita as opções vale dentro da consulta escolhida: "atrasadas" → "concluídas" mostra só as ordens concluídas.

**Conjunto cego do proprietário:** pedido. Fica fora do repositório até a avaliação final.

**Fora do escopo:** D2–D4, L1-E, L1-F, L2–L5, Stripe, Timeline, Risk e e-mail da homologação.

### 15.8 Registro da execução — L1-D1.1, blindagem da Luma Native (15/12/2026)

Base: `main` em `65343f0` (#1406). Branch `claude/luma-l1d1-1`, PR #1407.
- Sem IA externa, sem serviço novo e sem mudança em produção (que segue em `e84109a`) ou no enforcement comercial. O Dashboard V5 não mudou.
- Na homologação, só `LUMA_CHAT_ENABLED` foi mexida, no teste de rollback autorizado. Ela foi desligada e religada e terminou `true`.

**Conferência inicial:**
- CI da `main` verde. Deploy da #1406 na homologação em SUCCESS (`api` e `web` em `65343f0`).
- Produção intacta.

**1. Pendências da #1406:**
- Os dois P2 do Codex (11ª rodada), corrigidos com teste:
  - recorte sem fonte ao estreitar as opções ("atrasadas" → "canceladas");
  - consulta excluída na retomada ("amanhã sem o estoque").
- **Marcas acumuladas no Redis:** o `CONTEXT_CLEAR_SCRIPT` gravava uma marca por conversa limpa e renovava a validade da sessão a cada limpeza. Com limpezas seguidas (até 60/min, inclusive de conversas inexistentes), a estrutura podia crescer sem fim.
  - Correção: em vez de marcas, um vínculo pergunta→conversa por usuário (`cb:`), criado no início e desfeito ao limpar ou sair.
  - A gravação exige o vínculo intacto, e a resposta atrasada continua sem recriar nada.
  - Teste: 500 limpezas não deixam nenhuma chave.

**2. Memória:** mesmo formato e limites (2 KB, 15 min, 8 conversas por sessão). A seleção de indicadores agora é guardada por consulta, e os campos novos são opcionais, então o formato antigo continua válido. Cada entrada vence sozinha.

**3. Resource Guardian:** reaproveita os limites que já existiam (por usuário, empresa, dia, processo e prazo).
- **Admissão no web** (`luma/native/guardian.ts`), antes de qualquer consumo. Recusa quando:
  - o heap passa de 85% do limite;
  - o p99 do event loop passa de 250 ms;
  - há mais de 64 leituras pendentes, inclusive as que sobram de perguntas que estouraram o prazo.
  A operação principal tem prioridade.
- **Disjuntor:** 5 falhas seguidas de infraestrutura abrem por 30 s; depois, uma sonda por vez decide se fecha (recuperação automática). Limite da própria pessoa (429/403) não conta.
- **Emergência por consulta:** `LUMA_DISABLED_CAPABILITIES`.
- **Vaga global na API** (`gi:{luma-global}`): 32 perguntas somando as réplicas. Ela volta no fim da pergunta e vence sozinha com a concessão; recusas de empresa ou de usuário não prendem vaga.
- **Redis perto do `maxmemory`** (90%): a gravação de contexto pausa e as respostas seguem.

**4. Eficiência:**
- As leituras já eram reaproveitadas dentro da pergunta (agora contadas em `readsDeduplicated`).
- **Leituras que seguiam depois do prazo da pergunta:** agora são canceladas. Um sinal de cancelamento por escopo (`_core/abortScope.ts`) é lido pelo `nexoFetch`.
- Consulta desligada não lê nem reserva leitura.
- O consumo diário não zera quando o contexto expira: são chaves separadas.

**5. Monitoramento:** `luma.ask` com admissão, disjuntor e reaproveitamento. `luma.resources` no web, por minuto. `luma_usage_summary` na API, a cada 15 min, com:
- contadores de recusa e vagas globais;
- chaves por tipo (SCAN limitado);
- empresas ativas e maior volume por empresa (sem ids);
- memória do Redis.

**6. Escala e resiliência** (`docs/operations/luma-escala.md`; pilha descartável no runner, critérios definidos antes):
- De 10 a 1.000 usuários simulados, zero erro HTTP em 11.326 chamadas, e nenhum critério de interrupção atingido.
- Com 1.000 usuários:
  - a operação principal foi de p95 21 ms para 104 ms;
  - a Luma teve p95 de 309 ms;
  - 656 perguntas foram recusadas por proteção, todas pelo limite por processo.
- A API é o gargalo (CPU de 91%). Na recuperação, a operação principal voltou a 15 ms.
- **Resiliência:**
  - Redis fora: a Luma responde `unavailable` em 93 ms e volta em 3 s.
  - Reinícios: a Luma volta em 3 a 6 s.
  - Nenhuma vaga presa.
- Achado fora da Luma: com PostgreSQL ou API fora, todo o app responde 401 (a validação `/me` do BFF falha).

**7. Central de comunicação:** auditoria somente leitura e plano de integração futura em `docs/audits/2026/2026-12-15-luma-central-comunicacao.md`. Nenhuma fila nova. Achados:
- a trava do cron de vencidas é por processo;
- não há preferências de notificação por usuário.

**8. Validação na homologação:** memória da #1406 com 9/9 (M1–M9) e rollback testado (§7 de `luma-homologacao.md`). As validações parciais da L1-C continuam como em §15.6: V2/V4 sem perfis além do ADMIN ao vivo e V3 com valor zero.

**Avaliações preservadas:**
- L1-C: dev e test 100%, 0 violações.
- L1-D1: dev 100%, test 97% (66 turnos), 0 violações.
- Testes novos: `guardian.test.ts`, `luma-guardian.store.spec.ts`, os specs de Redis e de contexto e o roteiro de escala.

**Conjunto cego do proprietário:** segue reservado e ainda não foi recebido. Não entra no desenvolvimento.

**Revisão do Codex na #1407 (três P2, corrigidos com teste):**
1. O vínculo pergunta→conversa passou a nascer no mesmo script da admissão. Uma limpeza logo depois da admissão não é mais desfeita pela leitura do contexto.
2. O atraso do event loop é medido em janela de 10 s (a maior p99 entre a última janela fechada e a atual), e não mais na vida inteira do processo.
3. Só a sonda da meia-abertura fecha um disjuntor aberto. Sucessos de perguntas admitidas antes da abertura não pulam a espera.

**Segunda rodada do Codex na #1407 (um P2, corrigido com teste):** um 429 ou 403 da própria pessoa no livro de uso (início ou reserva de leituras) não conta mais como pane para o disjuntor. A mesma regra já valia para as leituras.

**Terceira rodada do Codex na #1407 (dois P2, corrigidos com teste):**
1. Um 429 da pessoa na leitura dos direitos comerciais entra na mesma classificação das leituras e não abre o disjuntor.
2. Sair de uma sessão só desfaz o vínculo da pergunta *dessa* sessão: o vínculo agora guarda "pergunta|sessão|conversa". Uma pergunta em andamento em outra sessão do mesmo usuário continua gravando o contexto.

**Critérios de aceite da L1-D1.1:**
- 0 violações de segurança.
- Avaliações anteriores mantidas.
- Nenhuma estrutura auxiliar sem limite.
- Operação principal sem erro e com p95 abaixo de base + 500 ms em todas as etapas até 1.000 usuários.
- Recuperação automática depois de falhas.
- Rollback testado.

### 15.9 Registro da execução — lote L1 + L2: homologação, Laboratório, Consultora e fundação da Engenharia (15/12/2026)

**Escopo conciliado.** Reaproveita o motor nativo (L1-C), a memória (L1-D1), a blindagem (L1-D1.1),
o livro de uso, a auditoria (`AuditService`) e o inventário de permissões. Não antecipa L3–L5, não cria
serviço no Railway, não toca produção, Stripe nem enforcement comercial, preserva o Dashboard V5.
L1-D2–D4/L1-E/L1-F continuam na ordem; deste lote saem só melhorias compatíveis com a L1.

**Homologação — modo de teste (API).**
- `apps/api/src/luma/luma-test-mode.ts`: liga só com `LUMA_TEST_MODE=true`, fora do projeto de produção,
  com nome de ambiente que não seja de produção e com `LUMA_TEST_MODE_ENVIRONMENT` igual ao do Railway.
- Cota configurável por testador (padrão 5.000/dia); reset administrativo que preserva o consumo (crédito)
  e gera auditoria `LUMA_TEST_QUOTA_RESET`; status com consumo, saldo e renovação.
- Motivo específico em cada bloqueio (limite diário, concorrência, proteção de recursos, indisponibilidade).
- Concorrência, Resource Guardian, disjuntor, memória e Redis inalterados para testadores.

**Laboratório Luma.** Registros de perguntas de testadores (diagnóstico de interpretação, consultas e
fontes), feedback com classe do erro, indicadores por versão (precisão, cobertura, fora da capacidade,
latência, leituras), exportação de caso de regressão, retenção limitada, teto por empresa, isolamento por
empresa e usuário por digest. Tela `/admin/luma-laboratorio`. Nenhuma regra muda por feedback: casos
confirmados entram na **base de aprendizados versionada** (`learning-cases.ts`), rodada sempre no CI.

**Consultora (L1) — auditoria de cobertura e melhorias (léxico 1.3.0).**
- Orientação operacional sobre telas que já existem ("como cadastro um cliente?" → menu, rota e botão,
  sem executar nada); rota e rótulos conferidos contra o código do cliente por teste.
- Comparação explícita de dois períodos que a fonte tem ("compare a agenda de hoje com amanhã"): duas
  leituras lado a lado, sem calcular diferença. Sem palavra de comparação, segue pedindo um período.
- "Prever/projetar" é previsão (fora do escopo), não consulta.
- Já cobertos e conferidos: abreviações e digitação, incompletas/ambíguas, continuidade, correção e troca
  de assunto (L1-D1), referências, explicação de fontes e datas, e a distinção entre zero, sem dados, sem
  permissão, módulo não contratado e indisponível.

**Engenharia (L2) — fundação.** `tools/engineering-kb/build.mjs` gera `docs/engineering-kb/kb.json` do
repositório: pacotes, módulos da API e dependências, rotas com papéis e guardas, modelos, enums e
migrações, telas, variáveis (só nomes; segredos marcados), testes, CI, infraestrutura, ADRs e seções deste
plano. Cada item com fonte (arquivo, linha, commit). Estados planejado → implementado → implantado →
habilitado → validado; acima de "implementado" só com evidência em `status.json`. Divergências
(documento citando arquivo inexistente, estado sem item) listadas; workflow `engineering-kb` avisa no CI.
Servir a base a pessoas é da L2 completa, só para o administrador da plataforma.

**Auditoria independente e 401.** `docs/audits/2026/2026-12-15-luma-lote-15-9-auditoria.md`: achados A1–A15
e a causa do 401 generalizado na indisponibilidade da API/PostgreSQL (o BFF converte indisponibilidade
em usuário nulo → `UNAUTHORIZED` → logout). Correção proposta em PR separada (503
`SESSION_UPSTREAM_UNAVAILABLE`, que o cliente já trata).

**Pendências do lote.** Ligar o modo de teste na homologação (autorização do responsável); conjunto cego
(30–50 perguntas) não recebido — executor pronto em `tools/luma-blind/`; lacunas A13 para o próximo lote.


## 16. Evolução do front-end — auditoria, laboratório de design e direção criativa (15/12/2026)

**Decisão do proprietário:** registrar integralmente a frente de evolução visual e funcional para que uma nova conversa com ChatGPT, Claude/Codex ou outro agente consiga retomar o trabalho pelo repositório, sem reconstruir o contexto do zero. Este registro complementa §14 (Premium/Dashboard Original V5 e aplicações já entregues) e §15 (Luma), não os substitui. A navegação V9 abaixo foi aprovada explicitamente; os demais esboços são um repertório de possibilidades cujo estilo geral agradou ao proprietário, não autorização para implementar indiscriminadamente cada componente ou funcionalidade.

### 16.1. Estado e evidências

- Rodada de auditoria estática de front-end realizada em 15/12/2026, com referência de commit relatada na conversa como `fb7992e` (revalidar a referência e a main antes de executar). O objetivo foi percorrer páginas, seções internas, botões, janelas, formulários, fluxos de criação e edição, estados, vínculos entre módulos e responsividade.
- Resultado: checklist proposto em 12 lotes e laboratório criativo numerado até 38 esboços, incluindo revisões da mesma página e ferramentas transversais. Não são 38 rotas distintas, nem 38 telas implementadas. A numeração é editorial, não inventário técnico. Os esboços foram construídos sobretudo em formato mobile, em grafite/laranja, com dados fictícios e controles ilustrativos ou interativos locais; não são screenshots de funcionalidades reais.
- Auditoria de código não equivale a teste autenticado de clique. Não há evidência nesta rodada de execução integral de fluxos E2E na homologação, nem cobertura integral confirmada de rotas reais, nem aprovação de todos os detalhes visuais. Alguns comportamentos apontados são hipóteses de melhoria e exigem reprodução no código atual. Não reabrir automaticamente um defeito já corrigido por outro lote.
- Nada foi implementado ou ativado no produto durante esta rodada conceitual. Não alterar código, feature flags, catálogo comercial, planos, Stripe, produção, infraestrutura Railway ou integrações externas por decorrência deste documento. §14 e §15 continuam sendo a fonte dos estados técnicos das respectivas entregas.
- As primeiras alternativas repetiam um molde de cabeçalho, CTA, dois indicadores e lista; o proprietário rejeitou essa uniformidade, bem como a apresentação em ASCII e imagens polidas geradas em lugar de esboços. A V4 evoluiu para pranchas visuais leves, com blocos, ícones, ilustrações vetoriais simples, organização funcional diferente por módulo. Avaliar cada página individualmente e selecionar elementos, não exigir aprovação do conjunto inteiro. Evitar respostas enormes/artefatos interativos pesados no celular; apresentar esboços um por vez e efetivamente entregá-los na mesma resposta, sem prometer geração futura.

### 16.2. Direção criativa: uma identidade, diferentes experiências

**Regra de ouro: a função da página determina seu design, não o contrário.**

A plataforma deve parecer um ecossistema de ferramentas especializadas, e não um painel administrativo replicado em dezenas de rotas. Cada interface tem uma metáfora funcional própria: banco, vitrine, calendário, bancada de execução/conferência, carteira, radar, torre de controle, mapa de conexões, carteira de identidade, laboratório, chat. Essas metáforas devem ajudar o usuário a perceber o que fazer; não são decoração obrigatória.

Três níveis de consistência:
1. Identidade compartilhada: cores semânticas, tipografia, espaçamento, ícones, superfícies, bordas, contraste, animação e estados. Reutilizar tokens/kit Premium de §14; não criar um segundo design system paralelo. Referências conceituais do tema escuro: grafite #141618, superfícies #232629/#24272B, laranja #FF921F (variação suave #E5A05D), texto secundário #B5BAC4, verde #8DBCA2. Cores de risco/atenção com texto e ícone, nunca apenas cor. Valores são referências dos esboços, não substituição automática de tokens. Respeitar todos os temas existentes, inclusive claro/offwhite e azul; sem impor `.dark` global.
2. Interações universais: janelas, busca, seleção, campos, validação, botões, confirmações, loading, estados vazios/erro, feedback e acessibilidade funcionam consistentemente. Usar formulários oficiais e componentes existentes; abstrair apenas onde houver contratos comuns.
3. Arquitetura funcional livre: a composição de cada página depende da tarefa principal. Calendário domina Agenda; carrinho e pagamento dominam PDV; produtos dominam Catálogo; canvas domina Integrações. Não obrigar todas a apresentar banner, indicadores, gráfico ou CTA. Navegação consistente; layout adaptável para desktop, tablet e mobile.

Preferências explícitas do proprietário: atalhos estilo aplicativo bancário (PDV, Catálogo, Agenda, Clientes etc.) no Dashboard; maquininha e Nova venda no PDV; vitrine com representação visual/seleção dos produtos no Catálogo; calendário da Agenda; canvas de Conexões e Integrações; onboarding diferente e guiado; Criar universal; Menu personalizável; estilo V4 como direção geral. Meu Perfil teve avaliação inicialmente intermediária. Aproveitar os modelos aprovados anteriormente do Dashboard, Clientes, Agenda e Financeiro V9 (§14 e referências anteriores) em vez de descartá-los. Não considerar o Financeiro concluído visualmente. Novas referências V4/V5/V10 são alternativas de composição; versões locais de esboço não substituem versões oficiais de produto.

### 16.3. Decisão aprovada: navegação inferior V9

**Ordem final, da esquerda para a direita: Início → Luma → Atividade → Financeiro → Menu.**

- Cinco destinos fixos no mobile, com Início na primeira posição, Atividade no centro, Financeiro na quarta e Menu na extremidade direita. Esta ordem prevalece sobre todas as tentativas anteriores (três/quatro botões, Operação, Criar no centro, Busca na barra, ou Financeiro no centro).
- Manter o estilo da barra atual do Dashboard mostrada pelo proprietário: fundo grafite, ícones lineares, rótulos curtos, destaque laranja discreto e fundo suave apenas no destino ativo. Sem botão gigante, relevo exagerado ou destaque permanente em Criar. Referência de protótipo: house, bot, activity, dollar-sign, menu (lucide); validar ícones finais e acessibilidade no kit real. Preservar safe area, teclado, tamanho de toque, contraste, foco e leitura em telas estreitas. Adaptar desktop sem inventar uma segunda arquitetura de navegação.
- Início abre Dashboard; Luma abre central própria; Atividade deve concentrar pendências e acontecimentos acionáveis, com origem e link para o registro; Financeiro abre Central Financeira; Menu reúne todos os módulos permitidos. Agenda e Clientes permanecem acessíveis pelo Menu e atalhos/favoritos do Dashboard.
- Criar e Busca Universal são ferramentas transversais, discretas no cabeçalho ou no contexto adequado. A posição e comportamento final do cabeçalho devem ser validados. Notificações podem alimentar Atividade; não criar duas caixas redundantes sem definir responsabilidades.
- A área Atividade é um conceito derivado de Notificações/Histórico e ainda precisa de esboço dedicado e contrato de dados/roteamento. Não confundir com Governança, Cockpit ou Auditoria. A aprovação da barra V9 é visual; implementação, rotas, gates e testes permanecem pendentes.

### 16.4. Manual de geração por página: intenção, composição e limites

As referências abaixo registram o que cada esboço procurou resolver. Os números preservam a sequência real da rodada (10 é alternativa do Catálogo; 33 é descrição complementar da Agenda; 38 é Agenda revisitada; 17 é Fiscal, não uma nova Central Operacional). Não adicionar rotas só para corresponder aos números.

| Referência | Personalidade e elementos do esboço | O que preservar / validar antes de construir |
|---|---|---|
| 01 Dashboard V4 conceitual | Central de comando; resumo financeiro com gráfico compacto, atalhos estilo banco em grade (PDV, Catálogo, Agenda, Clientes, O.S., Estoque, Financeiro, Mais), prioridades de hoje, acesso discreto à Luma. | Dashboard Original V5 de §14 é a base oficial; atalhos personalizáveis por usuário/organização, cards investigáveis, fontes e períodos oficiais. Não misturar receita, faturamento, recebimento ou caixa. |
| 02 PDV V4 | Estação de vendas; status do caixa, ilustração de maquininha, Nova venda, vendas do dia, saldo se autorizado, retomar carrinho, atalhos produtos/clientes/caixa/devoluções. Próxima tela com seleção visual de produtos, carrinho, total e checkout. | Preservar sessão, fechamento cego, supervisão, idempotência, estoque, descontos, pagamentos múltiplos, comprovante, sangria e suprimento. Maquininha é metáfora, não integração nova. |
| 03 Catálogo V4 | Vitrine inteligente; pesquisa, leitura de código, produtos/serviços/kits, alternância lista/galeria, cards com imagem, preço e disponibilidade/duração, prévia e detalhes. | Manter separação oficial de produtos/serviços/estoque, imagens reais quando disponíveis, variações, kits, versões e ações autorizadas. Sem preço fictício em produção. |
| 04 Agenda V4 | Central de planejamento; faixa semanal, Hoje, contagens, horários e compromissos com cores/texto, filtros e detalhe. | Usar calendário, jornada e disponibilidade oficiais (§14); não inferir horário livre por ausência de eventos nem ocupação por lista paginada. Fuso da organização, recorrência, conflitos e responsável preservados. |
| 05 Clientes V4 | Central de relacionamento; carteira, busca e filtros de hoje/pendências, avatar, situação, próximos atendimentos, histórico, ficha integrada e Novo cliente. | Preservar Clientes V4 de §14; PF/PJ, documentos, endereço, cadastro oficial, próximos passos conforme gates, dados financeiros autorizados e históricos oficiais. |
| 06 O.S. V4 | Estação de execução; contagens por estado, serviço em destaque, trilha Recebida/Execução/Revisão/Entrega, responsável, prazo, valor, fila e ação de acompanhar. | Mapear as etapas aos estados reais, não inventar transição. Preservar materiais, checklist, fotos/evidências, aceite, retornos, cobrança e permissão do colaborador. |
| 07 Estoque V4 | Central de disponibilidade; ilustração de caixas, saldo geral, reservados/baixo/zerado, atalhos entrada/saída/transferência/inventário, radar de reposição por produto, atividade recente. | Quantidades/unidades, reservas, avarias e depósitos oficiais; saldo antes/depois; indicadores globais não derivados da página; barras só com denominador válido. |
| 08 Equipe V4 | Central de pessoas; disponibilidade em gráfico, lista de membros com função e estado, capacidade e atalhos escala/jornada/acessos. | Distinguir cadastro operacional e identidade de acesso. Disponibilidade e capacidade oficiais, jornada/pausas, convite/RBAC e tenant. Não inventar presença, ponto ou produtividade. |
| 09 Orçamentos V4 | Central de negociação; valor em negociação, rascunhos/enviados/aprovados, prioridade por vencimento, proposta com valor/cliente/prazo, lembrete e Nova proposta. | Totais e versões oficiais, condições comerciais, link e revogação, aprovação e conversão em O.S.; lembretes e envio somente com capacidade/autorização existente. |
| 10 Catálogo V5 (alternativa) | Vitrine comercial; busca, categorias Produtos/Serviços/Kits, coleção em destaque, galeria ilustrada, preço e disponibilidade. | Reaproveitar a 03; coleções/mais vendidos só com dados reais. Uma única arquitetura de catálogo, não rota duplicada. |
| 11 Vendas V4 | Jornada do pedido; resumo comercial, trilha confirmados/separação/enviados/entregues, pedidos que exigem ação com itens/valor, atalhos e desempenho. | Estados oficiais, reservas, devoluções, cobranças, expedição e origem do pedido; vínculos e atualizações consistentes. |
| 12 Compras V4 | Central de abastecimento; mercadorias a caminho, ilustração de transporte, calendário de recebimentos, radar de reposição, fornecedores e ações rápidas. | Recebimento total/parcial, validação de quantidades, custo médio, fornecedores e pedidos; quantidades sugeridas são hipóteses até existir cálculo oficial. |
| 13 Expedição V4 | Estação logística; pacote e leitor de código, contagem separar/conferir/prontos, bancada digital com itens e progresso, despacho, etiquetas/rastreio. | Conferência real por item, quantidade, parcialidade, proteção de rascunho, confirmação de envio e estoque; impressão/transportadora somente se suportadas. |
| 14 Financeiro V10 (alternativa) | Experiência bancária; saldo, recebido/pago, atalhos cobrar/despesa/transferir/extrato, previsão de sete dias, linha do tempo de compromissos, acesso Geral/Conciliação/Saúde e Luma. | Financeiro V9 e §14 preservados. Não simular saldo real, previsão, transferências, fluxo bancário ou moeda agregada; fontes oficiais e permissões financeiras. Tesouraria integrada. |
| 15 Conciliação V4 | Bancada de conferência; percentual conciliado, comparação lado a lado Nexo/recebimento (bruto, taxas, líquido), diferença, fila por categoria, investigação/Luma. | Usar razão, liquidação e divergências oficiais, idempotência, bloqueios e fonte dos indicadores; confirmar anulação e evitar ajustes automáticos. |
| 16 Saúde Financeira V4 | Diagnóstico empresarial; resultado, receitas/despesas, margem, evolução comparativa, ponto de equilíbrio, distribuição de custos, diagnóstico e relatório. | Separar carteira de resultado por período; conceitos contábeis validados, sem declarar lucro contábil/caixa quando não for. Ponto de equilíbrio exige custos fixos/margem de contribuição. |
| 17 Fiscal V4 | Estação de documentos; ilustração NFS-e, Nova preparação, status, documento em preparação, checklist cliente/serviço/valor/classificação, histórico e integração. | Distinguir preparação, revisão e emissão autorizada. Não alegar integração fiscal ativa ou emissão disponível quando não houver provedor homologado. |
| 18 Governança V4 | Radar empresarial; áreas e gravidade, ocorrência prioritária, motivo/impacto, monitoramento, plano de acompanhamento e consulta à Luma. | Riscos/alertas oficiais e critérios de classificação; sem inventar score, severidade ou recomendações; links para evidências, histórico e área de origem. |
| 19 Inteligência Empresarial V4 | Laboratório de desempenho; comparação temporal, exploração produtos/clientes/serviços/canais, Curva ABC, oportunidades e produtos parados, perguntas à Luma. | Períodos equivalentes, indicadores e percentuais com escopo e base; drill-down; sem oportunidade ou sugestão quantitativa inventada. |
| 20 Cockpit Operacional V4 | Torre de controle técnica; estado dos componentes, mapa Web/API/PostgreSQL/Redis/filas/webhooks, latência, eventos, logs e Luma Engenharia restrita. | Exibir só telemetria disponível e autorizada; separar saúde técnica de direitos comerciais, isolar administração de plataforma e tenant. Sem infraestrutura ou ações de escrita novas por UI. |
| 21 WhatsApp V4 | Central de atendimento; filas não lidas/em atendimento/resolvidas, conversas, compositor e contexto do cliente (Agenda/O.S./Pedidos/Cobranças). | Preservar estados de envio e permissões, rascunho por conversa, teclado mobile, regras do canal e consentimento. Não antecipar Luma WhatsApp nem ativar provedores. |
| 22 Notificações V4 | Central de acontecimentos; separar Exigem ação de Novidades, prioridade por módulo, atalhos para registros, linha do tempo e preferências. | Diferenciar lida de resolvida, persistência, notificações temporárias, preferências e contexto. Serve de base à Atividade da barra V9, a definir sem duplicar. |
| 23 Conexões e Integrações V4 | Ecossistema conectado; Nexo central, módulos internos de um lado, provedores externos do outro, canvas pontilhado, blocos/linhas, zoom, centralizar, detalhe da conexão, sincronização e logs. | Proposta anterior aprovada em 09/12: blocos arrastáveis, painel lateral no desktop/adaptado mobile, abas Mapa de Conexões, Integrações, Webhooks, Histórico, Logs. Mapa conceitual não equivale a saúde real. Credenciais seguras, teste de conexão, histórico, sincronização, desconectar sem apagar dados, RBAC/tenant; cada provedor depende de autorização. Não criar serviço Railway por conveniência. |
| 24 Configurações V4 | Central de personalização; empresa, busca, categorias Empresa/Aparência/Acessos/Módulos/Automações/Integrações, prévia dos temas, planos, privacidade, auditoria e suporte. | Preservar telas oficiais e preferências persistidas, proteção de rascunho, impacto de fuso/moeda, papéis. Percentual de configuração só se houver critérios; rotinas e exportações não pressupostas. |
| 25 Meu Perfil V4 | Carteira de identidade digital; avatar, nome, papel e organização, dados pessoais/segurança/preferências/acessos, sessões, atividade e sair. | Separar pessoal de empresa; distinguir leitura/edição, verificação e sessões oficiais. Biometria, revogação de dispositivos e histórico só se suportados. |
| 26 Planos e Assinaturas V4 | Monte seu Nexo; cartão de plano, módulos ativos, vitrine de expansão, utilização/limites, montador personalizado, faturas e comparação. | Catálogo comercial oficial e §12, preços/limites reais, proposta separada de contratação, consequências de downgrade/cancelamento, consentimento explícito; não alterar Stripe/planos. |
| 27 Histórico V4 | Diário de bordo; calendário com dias de atividade, filtros por módulo, linha do tempo humana e links aos registros. | Diferenciar histórico operacional de Auditoria e Atividade; escopo, paginação, fuso, exportação e permissão oficiais. |
| 28 Auditoria V4 | Central de investigação; filtros pessoa/módulo/ação/período, registro selecionado, responsável, data e comparação antes/depois, evidências e exportação. | Rastreabilidade, campos efetivamente auditados, dados sensíveis protegidos, acesso restrito, metadados/paginação; não reconstruir valores ausentes. |
| 29 Luma V4 | Central própria; identidade orbital/estrela, dois modos, Consultora com perguntas por área, Engenharia com arquitetura/código/diagnóstico/documentação, compositor e histórico. | Escopo atual L1 Consultora (consulta de dados autorizados) e L2 Engenharia (conhecimento técnico restrito). Não antecipar L3 WhatsApp, L4 Analista ou L5 Executa. Não permitir que esboço simule escrita ou liberação; respeitar §15, gates, capacidades e flags. |
| 30 Tesouraria V4 | Carteira empresarial; saldo consolidado, cartões por conta/caixa, distribuição dos recursos, transferências representadas visualmente e atividade. | Dentro da Central Financeira. Sem presumir integração bancária/transferência real; manter bloqueios de escrita, moeda, idempotência e saldos oficiais. |
| 31 Login V4 | Porta de entrada; monograma tecnológico inspirado na landing, e-mail/senha, ver senha, lembrar sessão, recuperação e cadastro; biometria como hipótese. | Preservar autenticação, redirecionamentos, sessão e tema; não prometer biometria sem viabilidade. Mensagens de erro seguras e estados de carregamento. |
| 32 Onboarding V4 | Construção modular da empresa; progresso em quatro etapas, montagem visual e seleção de áreas, salvar/retomar. | Separar configuração, recursos contratados e demonstração. Reutilizar janelas oficiais de cliente/agenda se a jornada as incluir; nenhuma cobrança ou operação real automática. |
| 33 Agenda complementar | Descrição de ritmo diário/amanhã/semana e ações de agendar/reagendar. | Não é uma rota adicional; refinada na 38. |
| 34 Criar V4 | Central universal de ações; janela/bottom sheet com busca/categorias, grade de venda/agendamento/cliente/cobrança/O.S./orçamento/produto/despesa/compra e formulários contextuais. | Proprietário gostou explicitamente. Não ocupa barra V9. Cada ação reutiliza formulário/mutação oficial, com gates, confirmação, retorno ao contexto e invalidação de dados. Sem criar registros na demonstração. |
| 35 Menu V4 | Espaço de trabalho; organização, busca de módulos, favoritos com estrela, categorias expansíveis, acessos administrativos e Luma. | Proprietário gostou da direção. Barra interna dos esboços antigos substituída pela V9. Incluir todos os destinos reais permitidos (inclusive orçamento, comunicação e histórico), sem atalhos mortos, favoritos por usuário/tenant. |
| 36 Busca Universal | Localizador global; entrada discreta no topo, resultados agrupados por clientes/serviços/produtos/financeiro/vendas, filtros e abertura do registro. | Busca localiza, Luma explica. Contratos e autorização por tipo de entidade, paginação, indexação/latência, tenant e estado vazio; não buscar dados sensíveis fora do escopo. |
| 37 Janelas Criar/Editar | Padrão universal; cabeçalho, identificação da ação, campos essenciais, prévia quando pertinente, validação e confirmação. | Reutilizar DetailModal e formulários oficiais, adaptar tamanho/conteúdo, teclado, foco, Esc, rascunho, concorrência, duplo clique, erros no formulário, confirmação de descarte. Sem barra fixa por baixo de modal se atrapalhar. |
| 38 Agenda V4 revisitada | Calendário, modos dia/semana/lista, compromissos cronológicos com hora e estado, acesso a novo agendamento. | Consolidar 04 e 33 com Agenda oficial §14, inclusive visualização Mês existente. Não perder ações, calendário completo, fuso ou regras de disponibilidade. |

### 16.5. Auditoria funcional e visual — 12 lotes de referência

Classificação inicial (a confirmar por reprodução e impacto): P0 = segurança, integridade, operação indevida/perda de dados, impacto financeiro; P1 = lacuna funcional/experiência inconsistente; P2 = evolução/refinamento. Cada item é pendente de verificação, não declaração de bug confirmado. Reconciliar cada item com código, rotas, contratos, testes e trabalho já entregue antes de atribuir status. Um lote pode ser subdividido em PRs revisáveis.

1. **Login, cadastro e onboarding (P0/P1):** ver senha, validação individual e requisitos de senha, confirmação/reenvio de e-mail e links expirados, recuperação, autenticação externa apenas se suportada, destino de login preservado, sessão expirada, claro/escuro. Onboarding com etapas, retomada, revisão, responsáveis, formulários oficiais, demonstrações identificadas e isoladas, nenhum cliente/cobrança/mensagem real indevida, saída/abandono e contratação explícita.
2. **Dashboard, navegação e sistema visual (P1/P2):** validar indicadores e fonte/escopo, drill-down de cards, atalhos de criação, atualização após mutação, distinguir indisponível de zero, estados vazios/carga/erro. V9, favoritos persistidos, busca global, menu sem duplicação, links/voltar/filtros, acesso por papel/módulo, páginas públicas/Sobre/404. Fundação de janelas: abertura/fechamento, tamanhos, foco/Esc, retorno e rolagem, safe area/teclado, botões acessíveis, evitar sobreposição, confirmação crítica, erros internos, proteger rascunho e cliques duplicados.
3. **Clientes, Agenda, O.S. (P0/P1):** unificar cadastro/edição de clientes, máscaras, validação e duplicidade, próximos passos por permissão, próximo atendimento realmente futuro, ficha/histórico/vínculos. Agenda: criação unificada, recorrência, seleção cliente/responsável/data/hora, conflitos, filtros/paginação, reagendamento/cancelamento, vínculo O.S., jornada oficial. O.S.: criação, prazo/responsável/prioridade, agendamento, confirmação início/conclusão, revisão, checklist, materiais/fotos/evidências, aceite/retorno, cobrança, perfil colaborador e atualização Dashboard/Financeiro.
4. **Catálogo, Produtos, Serviços e Estoque (P1/P2):** ficha, identificação, SKU/código, categorias/marcas, preços/máscaras, imagens, estoque inicial, variações com seletor de pai pesquisável, kits e componentes, custo/disponibilidade/composição. Movimentações com saldo antes/depois, validação de saída, vínculo O.S., reservas/avarias, histórico/paginação, totais globais vs página. Serviços: duração horas/minutos, prévia de imagem, preço zero vs consulta, edição justificada e versionamento.
5. **Orçamentos, Vendas, Compras e Expedição (P0/P1):** orçamentos com subtotais/total, serviços, limite de itens a revisar, condições, prévia/compartilhamento, revogação de link, versões e conversão revisada. Vendas: busca cliente, preservar itens ao buscar, estoque/desconto/frete, resumo, reserva, detalhes/cancelamento/devolução/cobrança/expedição. Compras: fornecedores pesquisáveis e editáveis/paginados, máscaras, total, parcial vs total, não pré-confirmar recebimento, cancelamento, estoque/custo médio. Expedição: rascunho e troca de pedido, leitor de código, conferência individual vs integral, resumo de envio, transportadora/rastreio, parcialidade, baixa e estado do pedido.
6. **PDV e caixa (P0/P1):** abertura/valor inicial, máscaras, pesquisa SKU, estoque, cadastrar cliente no contexto, carrinho/total/troco mobile, descontos e pagamentos, confirmação/idempotência, comprovante, devoluções/reembolso, erros, fechamento cego/supervisão, sessões/paginação/relatórios e recuperação de falhas; integração com estoque/vendas/financeiro.
7. **Central Financeira, Tesouraria, Conciliação, Saúde e Fiscal (P0/P1):** hierarquia da Central Financeira, janela cobrança/cliente/vínculo serviço e O.S., recebimento/cancelamento, filtros, indicadores recebidos/previstos/vencidos e atualização. Tesouraria: janelas/máscaras/datas/pesquisa/rascunho, idempotência, bloqueios de escrita. Conciliação: abas, divergências, bruto/taxas/líquido, anulação explicada, rascunhos, navegação, fonte dos indicadores. Saúde: carteira atual vs período, gráficos investigáveis, despesas/moeda/paginação, resultado operacional vs contábil. Fiscal: preparação NFS-e, cliente/O.S. selecionáveis, detalhes/revisão, histórico, emissão somente com autorização e integração válida.
8. **Equipe, colaboradores e permissões (P1):** mobile, capacidade/jornada/indicadores oficiais, cadastro vs acesso, pós-cadastro, edição por dados/jornada/capacidade, indisponibilidades e confirmação de exclusão, histórico, Agenda/O.S., convite/membros/pesquisa, papéis/permissões, reenvio/revogação/aceite e tenant.
9. **Governança, Inteligência e Cockpit (P1/P2):** alertas por gravidade, filtros, quantidade/diagnóstico/motivo/impacto/encaminhamento, histórico/paginação e links Timeline; gráficos por toque, drill-down, Curva ABC/classificação, produtos parados e histórico; Cockpit com atualização explícita, diagnóstico de recursos/WhatsApp/webhooks, fila e detalhes de eventos, fuso, somente leitura onde aplicável.
10. **Comunicação, WhatsApp e Notificações (P0/P1):** conversas por contexto, filtros/pesquisa, rascunho por conversa, favoritos, compositor/teclado, revisar menu de três pontos e reenvio, estados de envio, confirmação e vínculo a registro. Notificações persistentes vs transitórias, categorias/prioridade, lida vs resolvida, histórico/atualização e destino. Webhooks: filtros/paginação além da página carregada, detalhe mobile, reprocessamento por evento, resultado individual, confirmação de normal/forçado; preservar controles e autorização existentes.
11. **Conexões e Integrações (P1/P2, frente própria):** canvas Nexo central, internos/externos, arrastar, zoom/pan, centralizar, linhas, detalhe e posicionamento; mobile. Adicionar/configurar/testar conexão, credenciais seguras, saúde real, última sincronização, falhas/pendências/dados sincronizados, desconectar sem exclusão indevida, histórico/logs/webhooks. RBAC/tenant, segredos, auditoria, distinguir direito comercial de saúde; não ativar provedor nem criar serviço novo sem autorização.
12. **Configurações, Perfil, Planos, Histórico, Auditoria (P1/P2):** fuso pesquisável, confirmação e comparação de alterações, moeda/fuso preservando histórico, descarte; perfil leitura vs edição, acessos, atividade/segurança/sessão e consultas mínimas. Planos mobile, limites/utilização, personalização, resumo checkout, impactos downgrade/cancelamento, proposta vs contratação e direitos atualizados conforme catálogo. Histórico/Auditoria: filtros e paginação integrais, consistência indicadores/lista, evidências, IDs copiáveis, links seguros, metadados, exportação CSV/erros/isolamento.

### 16.6. Fundação, ordem de trabalho e critérios de geração

A divisão de 12 lotes é inventário da auditoria, não obrigação de 12 PRs enormes. Antes de alterar páginas: mapear rotas reais, arquivos/componentes, ações/links, contratos, papéis, direitos comerciais e feature flags, fontes oficiais de dados, testes existentes e status das PRs. Produzir matriz rota → tarefa do usuário → ação principal → componentes/contratos → risco → evidência → estado → dependências. Identificar duplicações entre as 38 referências e os módulos existentes; registrar lacunas (incluindo Atividade, administração de plataforma/colaborador, rotas públicas, subpáginas e janelas). Não considerar cobertura concluída só por contagem de esboços.

Ordem recomendada, sujeita a autorização e compatibilidade com frentes em curso:
- F0: reconciliação com main e §14/§15, inventário e validação dos P0 reproduzíveis; corrigir riscos confirmados antes de estética.
- F1: fundação compartilhada de navegação V9, cabeçalho, tokens existentes, janelas e formulários, estados e acessibilidade; preservar legado e referências aprovadas.
- F2: experiência operacional (Dashboard, Clientes, Agenda, O.S., Equipe), depois comercial (Catálogo/Estoque, Orçamentos, Vendas, Compras, Expedição, PDV).
- F3: Financeiro/Tesouraria/Conciliação/Saúde/Fiscal, com testes de integridade e contratos.
- F4: Governança/Inteligência/Cockpit/Comunicação/Atividade, Integrações, Configurações/Perfil/Planos/Histórico/Auditoria e Luma respeitando a ordem técnica §15.
- F5: Login/Onboarding, Criar/Busca/Menu e acabamento transversal conforme dependências; fundações dessas ferramentas podem ser antecipadas em F1. Nenhum lote depende de implementar todas as hipóteses visuais.

**Instrução permanente para IA que gerar uma nova página:**
1. Ler §14–16 e o código atual da rota, inclusive formulários, consultas e mutações; identificar tarefa e papel do usuário, entradas/saídas e riscos.
2. Definir a metáfora funcional e hierarquia. Escolher elementos do repertório que realmente melhorem uso; apresentar possibilidade nova quando fizer sentido. Evitar molde repetitivo, frases promocionais, excesso de indicadores, espaços vazios, ilustrações decorativas ou CTA exagerado.
3. Gerar esboço visual leve e específico, sem imagem renderizada artificial quando o proprietário pede esboço. Mostrar composição mobile e pensar desktop/tablet; indicar interações, estado vazio/loading/erro, detalhes, menus e confirmação. Dados fictícios explicitamente marcados. Entregar um esboço por vez para seleção e aprovação.
4. Separar o que já existe, melhoria de apresentação, ajuste de fluxo e nova capacidade dependente de backend. Reutilizar kit e contratos atuais, não inventar fontes/valores, permissões ou estados. Se contrato não existir, registrar dependência e mostrar indisponibilidade real; não mascarar com mock em produção.
5. Preservar os fluxos existentes, permissões, tenant, planos, moeda/fuso, limites de query, versões/concorrência, idempotência e regras financeiras. Integrar ações sem duplicar cadastros/mutações e sem perder contexto. Não remover recurso legado sem aprovação.
6. Após aprovação visual específica e autorização de desenvolvimento, preparar PR pequena, com testes e evidências. Não fazer merge/deploy de produção sem autorização explícita. Respeitar política Railway §13; homologação existente, sem novos serviços/credenciais/flags ou chamada paga não autorizados.

### 16.7. Checklist de aprovação por fluxo e página (homologação)

- [ ] Confirmar rota, módulo, papel, plano, tema, escopo da consulta, fontes de dados e dependências.
- [ ] Cada botão/link/atalho com destino e resultado reais; voltar, deep link, filtros/paginação e retorno de contexto.
- [ ] Abrir/fechar janelas; foco, Esc, teclado, safe area, rolagem, contraste, alvo de toque, acessibilidade; iPhone/Safari/WebKit, desktop e tablet, temas existentes e resoluções estreitas.
- [ ] Criar/editar com entradas válidas/inválidas, campos obrigatórios, máscaras, seleção/pesquisa e erros por campo; cancelar/descartar/retomar, clique duplicado e salvamento em curso; conflito concorrente e proteção de dados.
- [ ] Falha de API, sessão expirada, carregamento, ausência de dados, indisponibilidade (distinta de zero), recuperação/retry seguro, persistência após refresh, sem erro no console ou overflow.
- [ ] Efeito de operação em outros módulos, indicadores e cache; reconciliação de estoque/financeiro, vínculos, cancelamento e reversão autorizada; não cobrar, emitir ou enviar comunicação real durante QA sem autorização.
- [ ] Testar RBAC, tenant cruzado, direitos comerciais e perfis distintos; não confiar em bloqueio visual como segurança. Não expor segredos, dados de outras empresas ou telemetria restrita.
- [ ] Testes unitários/integrados/E2E e regressão; CI e revisão Codex; verificar deploy de homologação e health/readiness quando aplicável; guardar screenshots e evidências de cliques reais. Diferenciar aprovado visualmente, implementado, validado e liberado.
- [ ] Atualizar Plano Mestre com PR, commit, status, evidências, riscos remanescentes e próximo passo. Produção somente com aprovação explícita.

### 16.8. Handoff para nova conversa / agente

**Ponto de retomada:** laboratório de design e auditoria consolidados; navegação V9 aprovada, direção geral dos esboços bem recebida, nenhum trabalho de código autorizado por esta decisão. A lista conceitual não substitui inventário real de rotas. Próxima tarefa recomendada: verificar main e §14/§15, confrontar checklist com as rotas reais e entregas posteriores, mapear o que é reaproveitável e o que depende de backend, detalhar a área Atividade, depois apresentar proposta de fundação visual F1 para aprovação; sem redesenhar ou implementar tudo de uma vez.

**Comando de continuidade (copiar para uma nova conversa):**

> Continue o NexoGestão (machado470/NexoGestao) a partir do Plano Mestre em docs/product/PLANO_MESTRE_NEXO.md, especialmente §14, §15 e §16. Confirme a main, PRs e homologação sem alterar nada. Use a auditoria dos 12 lotes e o manual dos 38 esboços como direção criativa: a função de cada página determina seu design, com a identidade Premium compartilhada. A barra mobile aprovada V9 é Início, Luma, Atividade, Financeiro, Menu, nessa ordem, preservando o estilo atual e o destaque discreto do ativo. Criar e Busca ficam fora da barra. Preserve os modelos já aprovados e o código/contratos reais; não invente funcionalidades. Diferencie ideias, itens confirmados, testes pendentes e dependências. Faça o inventário de rotas, componentes e fluxos reais; reconcilie os achados com o que já foi implementado. Proponha o próximo lote pequeno da fundação visual e aguarde aprovação para código, merge ou produção. Use esboços leves, um por vez, sem gerar imagens quando o proprietário pede esboço. Luma somente Consultora e Engenharia no foco atual, sem antecipar as demais etapas. Não altere Stripe, preços, assinaturas, catálogo comercial, flags, infraestrutura ou produção sem autorização. Reutilize os ambientes Railway existentes.

**Registro de decisão:** 15/12/2026, horário local do proprietário (Brasil). Este apêndice é documentação de continuidade; não representa aprovação de deploy, resultados de teste, novas funcionalidades ou execução dos lotes.

### 16.9. Registro de execução — Lote 1 (15/12/2026; integrado na PR #1410, `a3894c3`)

Execução autorizada pelo William em 15/12/2026. Matriz de rotas, imagens, defeitos e decisões pendentes em `docs/frontend-evolucao-lote-1/README.md`.

- **Navegação V9** implementada no tema Premium: Início, Luma, Atividade, Financeiro, Menu. Quem não lê o Financeiro vê O.S. nessa posição. O tema legado conserva a barra anterior.
- **`/luma`** monta o mesmo card do Dashboard V5, sem mudar capacidade, interruptor ou limite (§15). **`/activity`** separa "Exigem ação" (`dashboard.alerts`) de "Acontecimentos" (`dashboard.notificationCenter`); primeira proposta visual, pendente de aprovação.
- **Menu** com favoritos persistidos por empresa e usuário. **Criar universal** abre só formulários oficiais existentes, conforme papel e módulo.
- **Vínculos entre módulos:** filtros enviados pela URL passam a ser lidos por Financeiro, O.S., Agenda e Timeline.
- **Páginas:** Orçamentos (trilha da negociação), Compras (áreas separadas e previsão de entrega), Expedição (conferência com progresso, sem perda ao trocar de pedido), Perfil (cartão de identidade) e 404 em português.
- **Compartilhado:** fim de `window.confirm`, confirmação perigosa com cores do tema, barra de progresso do tema.
- **Pendente de decisão:** D1 a D6 do registro, com prioridade para D1 (contagens cortadas nos alertas do Dashboard).
- Não houve alteração de API, BFF, banco, planos, Stripe, enforcement, Railway ou produção. Implementado não significa aprovado visualmente: falta o QA autenticado na homologação (§16.7).

### 16.10. Registro de execução — Lote 2 (16/12/2026; integrado nas PRs #1411 a #1418, `9f6e530`)

Matriz de rotas, PRs, imagens, testes, decisões e ponto de retomada em `docs/frontend-evolucao-lote-2/README.md`.

- **Dados:** D1 (totais reais dos alertas), D2 (etapas em Orçamentos) e D3 (Timeline por pessoa) nas PRs #1411 e #1412, com mudança de API.
- **Páginas:** O.S. como bancada de execução (#1413), Equipe como central de pessoas (#1414), Estoque com radar de reposição e vitrine (#1415), PDV como estação de vendas (#1416), pedido de venda como jornada (#1417).
- **D4** tem proposta escrita (uma entrada, duas visualizações) e aguarda decisão.
- **Ficou para o Lote 3 (§16.11):** catálogo de serviços, frente H e frente I.
- Integrado em 16/12/2026. Falta o QA autenticado na homologação (§16.7).

### 16.11. Registro de execução — Lote 3 (16/12/2026; integrado na PR #1419, `92e00ba6`)

Auditoria das rotas, páginas, imagens, testes, riscos e decisões em `docs/frontend-evolucao-lote-3/README.md`. Validação e promoção futura em `docs/frontend-evolucao-lote-3/PLANO_VALIDACAO_E_PROMOCAO.md`.

- **Financeiro:** carteira filtrada no servidor (com mudança de API), Saúde com leitura dos números e mês anterior, Conciliação em quatro áreas.
- **Comercial:** Compras como central de abastecimento, Expedição com conferência protegida, Catálogo de serviços em vitrine, Fiscal como estação de preparo. A emissão continua indisponível.
- **Atendimento:** Agenda e Calendário com alternador, sem mudar o Menu (D4 segue pendente); Clientes com próximo agendamento e saldo corretos.
- **Transversal:** busca por tipo com cobranças, serviços, produtos e páginas; Criar com Serviço, Pessoa e Despesa; uma só conexão de notificações por sessão.
- Sem migração, e sem mudança em Luma, Stripe, planos, enforcement, Railway ou produção.
- Implementado não significa integrado nem aprovado: faltam a revisão do William e o QA autenticado na homologação (§16.7).

### 16.12. Registro de execução — Lote 4 (16/12/2026; integrado na PR #1420, `cb1e300`)

Escopo: Indicadores, Governança, Auditoria, Cockpit, Configurações, Planos, Onboarding e telas de entrada, em uma única PR. Detalhes, imagens e checklist: [docs/frontend-evolucao-lote-4](../frontend-evolucao-lote-4/README.md).

- **Base conferida:** CI pós-merge do Lote 3 verde; API e Web da homologação em `92e00ba`, readiness `ready`.
- **Entregue em código:** comparação de vendas por períodos equivalentes; guia de papéis e acessos; antes e depois na Auditoria; Cockpit por falhas e atrasos; índice de Configurações com busca; módulos, uso e limites em Planos; onboarding por etapa; entrada com a mesma identidade.
- **Preservado:** Dashboard V5, Financeiro V9, Clientes, Agenda, Luma, Nexo Modular, preços, assinaturas, Stripe, enforcement, flags e regras de permissão. Sem mudança de API, banco ou infraestrutura.
- **Pendente:** aprovação visual, QA autenticado do §16.7 e as decisões listadas no documento do lote.
- **Próximo:** Lote 5 (§16.13).

### 16.13. Registro de execução — Lote 5 (16/12/2026; integrado na PR #1421, `939c2c3`)

Auditoria por página, achados e correções em [docs/frontend-evolucao-lote-5](../frontend-evolucao-lote-5/README.md). Diferenças, checklist, volta e recomendação em [PRODUCAO_GO_NO_GO.md](../frontend-evolucao-lote-5/PRODUCAO_GO_NO_GO.md).

- **Auditado:** 52 telas em celular, tablet e computador, claro e escuro, e 24 janelas, com dados fictícios. A validação autenticada continua pendente.
- **Corrigido:** códigos de senha e convite fora dos logs; pagamento manual digitado em reais (a API já recusava valor diferente da cobrança); selo de situação fiel; botão Fechar das janelas; formulários que perdiam o digitado; recuperação após publicação; cabeçalhos de proteção, compressão e cache do site; cabeçalho e margem únicos.
- **Preservado:** Dashboard V5, Financeiro V9, Clientes, Agenda, Luma, Nexo Modular, preços, assinaturas, Stripe, enforcement, flags, permissões e banco.
- **Produção:** recomendação **NO-GO** até haver restauração provada, ensaio das 6 migrações em cópia real, QA por papel, e-mail, alertas e aprovação de um commit.

### 16.14. Registro de execução — Lote 6 (17/12/2026; integrado na PR #1422, `aa18f22`)

Preparação operacional para produção: [relatório](../frontend-evolucao-lote-6/README.md), [promoção e matriz GO/NO-GO](../frontend-evolucao-lote-6/PROMOCAO.md) e [operação](../frontend-evolucao-lote-6/OPERACAO.md).

- **Achado:** o executor gravava na Timeline cada tentativa bloqueada. O banco de produção cresce cerca de 90 MB por dia e enche por volta de meados de janeiro de 2027. Corrigido em código; só vale em produção após a promoção.
- **Segurança:** nenhum código encontrado nos logs retidos (7 dias) e nenhum código antigo ainda válido. Entram HSTS e limite menor de requisição.
- **Financeiro:** o erro de reais e centavos não gerava pagamento errado, porque a API exige o valor exato. A consulta nos dados reais aguarda autorização.
- **Ensaio:** ida, migrações e volta em PostgreSQL 18 com dados sintéticos, repetível pelo workflow `Promotion rehearsal`.
- **Produção:** **NO-GO** até backup com restauração provada, ensaio com cópia real, QA com login, consulta financeira, e-mail, alertas, RPO/RTO e commit aprovado.

### 16.15. Registro de execução — Lote 7 (17/12/2026; integrado em 18/12/2026 na PR #1423, `e7123de`)

Estabilização final: [relatório e autorizações](../frontend-evolucao-lote-7/README.md) e [roteiro definitivo](../frontend-evolucao-lote-7/ROTEIRO.md).

- **Crescimento do banco:** parou na homologação depois do Lote 6. O Lote 7 fecha os dois caminhos que ainda gravavam a cada ciclo.
- **Limpeza:** script com relatório, travas e lotes. No ensaio sintético, 997 mil linhas em 56 s e banco de 1.738 para 23 MB. Não executada em dados reais.
- **Backup:** um comando copia, restaura sem rede e prova que o conteúdo é igual. Não executado em dados reais.
- **Publicação:** Web de produção com API nova ensaiada; um erro na fila do Dashboard corrigido. Nenhum papel ganhou acesso.
- **Produção:** **NO-GO** até as autorizações B1 a B8. Meta de 21 a 23/12/2026; contenção pronta se atrasar.

### 16.16. Registro de decisão — Menu em grade e Luma Orbital (18/12/2026)

Referência visual aprovada pelo William na conversa de 18/12/2026: menu Premium com todos os módulos em uma única grade de três colunas (sem lista expansível, sem seção duplicada de favoritos, sem Criar dentro do menu); a preferência de ordem existente por empresa/usuário é reaproveitada. A busca, troca de tema, barra V9 e regras de acesso/comerciais permanecem. O Criar universal continua onde já existe no cabeçalho.

- **Luma.** Página dedicada Premium de chat, com assinatura branca e ponto laranja, símbolo original formado por estrela e órbita vetorial, rotação de 18 s, pulsação/brilho de 5 s e respeito a movimento reduzido. O Dashboard conserva o card compacto com a marca atualizada; a página própria ocupa o espaço útil com rolagem independente, compositor e fontes oficiais.
- **Modo:** seletor de Consultora; Engenharia é explicitamente indisponível/restrita e aguarda a integração de leitura técnica autorizada. WhatsApp, Analista e Executa continuam planejados e bloqueados (§15). Não adicionar encaminhamento de perguntas de um modo indisponível para o motor da Consultora. Nenhuma chamada paga, serviço, flag, mudança de API/BFF/banco, alteração comercial ou publicação em produção.
- **Fidelidade:** tema escuro aprovado (#131517, #1C1F22, #222529, #FF921F); demais temas existentes mantêm seus tokens. No celular, Luma tem cabeçalho próprio; demais páginas preservam o cabeçalho global. Teclado e safe area devem ser verificados no Safari/iPhone real.
- **Aceitação:** testar estado vazio, chat habilitado/desligado/erro, envio e nova tentativa, fontes e permissões, nova conversa, limite de uso, rolagem, teclado, redução de movimento, grade/ordem/busca e alternância de tema. A aprovação visual não representa autorização de merge, deploy ou mudança operacional.

### 16.17. Refinamento — Luma imersiva e órbita persistente (18/12/2026)

Decisão de William após a PR #1425: na rota Premium /luma, remover a navegação inferior móvel (Início, Luma, Atividade, Financeiro/O.S. e Menu) e a reserva de espaço correspondente, respeitando a área segura do aparelho e o teclado. Nome Luma. à esquerda, Nova conversa e seta de retorno ao Dashboard à direita; retorno restaura a navegação usual. O símbolo orbital existente permanece montado numa região não rolável, acima das mensagens, tanto nas boas-vindas como na consulta e resposta; compacta durante a conversa e pulsa mais rápido durante a consulta, respeitando movimento reduzido. Apenas as sugestões/boas-vindas cedem lugar ao histórico; o campo de pergunta e seletor ficam no rodapé. Card Dashboard, tema, modos disponíveis, fontes, permissões, limites e motor permanecem inalterados. Nenhuma alteração na API, banco, Railway ou produção. Validar em Safari/iPhone real.

### 16.18. Luma — integridade financeira e períodos (18/12/2026)

[PR #1427](https://github.com/machado470/NexoGestao/pull/1427) sobre `main` em `b07a3845` (#1426), branch `fix/luma-l1-l2-finance`. Escopo de Consultoria L1 e Engenharia L2. Frontend aprovado e modos preservados, L3–L5 desativados. Sem migração, IA paga, publicação, mudança no Railway ou produção.

**Decisões e evidências**

- `3d6fa876` corrige o P1 do líquido. Só `netWeeklyRevenueInCents` inteiro seguro pode ser citado como líquido de estornos. Zero e negativos são válidos. Ausência, nulo ou valor inválido não autorizam usar o bruto. O painel mede o fluxo desde domingo no fuso da empresa. A Agenda desta semana cobre de hoje até domingo. Depois de amanhã, intervalos sem fonte e saldos semanais não recebem números de outro período.
- `cfc754d9` e `0f553d86` implementam `GET /finance/open-balances` para ADMIN e MANAGER, com organização da sessão, sob a regra comercial do Financeiro. A Luma exige gestão de serviços e, para o saldo agregado, também Financeiro em enforcement. O inventário bloqueou a primeira versão da rota. O ajuste mantém as 11 rotas aprovadas pela FI-1. A consulta agrega cobranças PENDING e OVERDUE, desconta pagamentos da mesma empresa por cobrança e limita cada saldo a zero no mínimo. O estorno afeta o caixa sem reabrir automaticamente a dívida. Uma cobrança só entra no atraso se venceu antes do início do dia local. O BFF só mostra valores em BRL e informa moedas excluídas.
- O saldo dispensa os itens de alertas, nomes e contatos. Um pedido só de saldo ou só de fluxo faz uma leitura de negócio em vez de duas. Uma situação específica da Agenda faz uma em vez de três. Direitos e fuso são leituras separadas quando necessários. O cache continua limitado à pergunta. Direitos ilegíveis, inclusive HTTP 403, bloqueiam dados fora do Core. Testes cobrem isolamento entre sessões, papéis, modo sombra, enforcement e contexto sem texto ou valores.
- Publicar a API antes do BFF em eventual implantação autorizada. A rota nova precisa estar disponível para consultas de saldo. Reverter o BFF primeiro em caso de rollback.

**Testes locais com dados sintéticos**

| Execução | Evidência |
| --- | --- |
| Vitest em `apps/web`, filtro `server/luma` | 248/248 em 15 arquivos |
| `scripts/luma-native-eval.ts` | Correspondência exata em 69/69 de desenvolvimento e 75/75 de teste, zero erros de segurança na bateria |
| Jest da API, Luma e direitos comerciais | 123/123 em 11 suítes, inclusive Redis 7 real |
| Jest financeiro, painel e exposição por papel | 98/98 em 13 suítes com PostgreSQL 15 descartável e migrações aplicadas. Inclui `src/finance/*.postgres.spec.ts`, `financial-exposure`, `dashboard.service`, `finance-timezone`, `payment-refunds` e `gaps-financial` |
| Regressões de banco | Parcial de 4.000 sobre 10.000 centavos deixa 6.000 vencidos. Outra moeda e outra empresa não alteram o total. Em São Paulo, a contagem muda de uma para quatro cobranças na virada do dia |

**Carga e resiliência**

O build de `tools/luma-scale/run.sh` parou em `SELF_SIGNED_CERT_IN_CHAIN` ao instalar pnpm. Executamos `seed.mjs`, `load.mjs` e a sonda do repositório com API e BFF locais e PostgreSQL/Redis descartáveis. Ambiente com 2 vCPU e 8 GiB, 1.000 usuários sintéticos e 60 usuários de sonda. Não equivale ao runner de 4 vCPU da §4 de [luma-escala.md](../operations/luma-escala.md) nem comprova capacidade em produção.

O ensaio acelerado exploratório (10 s por etapa, pausa nominal de 5 s, com outras validações concorrentes) parou em 500 usuários. O p95 do painel passou de 148 para 2.280 ms. Das 901 chamadas da Luma, 755 foram recusadas por proteção, 390 por concorrência e 365 por atraso no processamento. O p95 voltou a 237 ms. A medição abaixo usa o perfil padrão isolado e os limites de interrupção do roteiro.

| Usuários | Perguntas | p95 Luma (ms) | Indisponíveis | p95 painel (ms) |
| --- | --- | --- | --- | --- |
| Base | — | — | — | 62 |
| 10 | 33 | 175 | 0 | 44 |
| 50 | 174 | 174 | 0 | 56 |
| 100 | 340 | 134 | 0 | 54 |
| 500 | 1.682 | 580 | 241 | 187 |
| 1.000 | 3.384 | 530 | 879 | 360 |

Perfil padrão de 60 s por etapa e pausa nominal de 20 s, sem interrupção ou erro HTTP. O limite de concorrência do processo protegeu o painel recusando 14,3% das perguntas em 500 usuários e 26,0% em 1.000. HTTP 200 inclui respostas indisponíveis. Medição em `3d6fa876`, antes do ajuste FI-1. O gerador consulta o fluxo semanal, sem exercitar a nova rota de saldo.

O p95 do painel recuperou para 64 ms (limite de 93 ms). Redis pausado resultou em `unavailable` e HTTP 200. PostgreSQL pausado ou API parada resultaram em 401 no painel e na Luma, conforme o achado anterior da §5 do roteiro. Após a volta, a Luma respondeu em 178 ms, 331 ms e 6,6 s, respectivamente. Reinícios do BFF e API recuperaram em 3,6 s e 7,1 s. Zero vagas globais ocupadas ao fim. [Resultados agregados e sondas](../audits/2026/2026-12-18-luma-carga.json).

**Achados restantes e decisão**

| Prioridade | Achado e decisão |
| --- | --- |
| P0 | Nenhum confirmado nas verificações executadas. |
| P1 | Nenhum financeiro aberto nos casos cobertos. O 401 indevido durante falhas de infraestrutura foi corrigido e revalidado na §16.19. |
| P2 | Saturação em rajadas. Medir novamente no runner isolado e testar a rota agregada com alta cardinalidade antes de revisar limites. Preservar as proteções. |
| P3 | Automatizar no relatório de carga a separação de recusas funcionais e disponibilidade HTTP e registrar o percentil por intenção. |

O [CI inicial](https://github.com/machado470/NexoGestao/actions/runs/50399035796) detectou a classificação de rota e a ausência no inventário. Após o ajuste, 74 testes de inventário e direitos passaram localmente, incluindo o snapshot. A decisão após a revalidação consta na §16.19.

### 16.19. Luma — P1 de resiliência do BFF (19/12/2026)

Na [PR #1427](https://github.com/machado470/NexoGestao/pull/1427), o commit `32604e25` preserva o resultado de `/me` durante a requisição. A consulta `session.me` reutiliza essa validação sem expor o token. O BFF não concede acesso nem apaga o cookie quando a validação fica indisponível. A guarda de sessão interrompe a consulta antes do motor e do consumo de cota. Apenas `luma.ask` traduz essa falha para a resposta segura `unavailable`, sem fontes. A recusa real por sessão inválida continua em 401 nas operações protegidas. As recusas 403 e 429 também são preservadas.

**Verificação** — TypeScript web aprovado e 1.049 testes em 88 arquivos de `apps/web/server` passaram. Os casos HTTP incluem falhas 500, 502, 503 e 504, recuperação com o mesmo cookie, isolamento e ausência de leituras de negócio durante a falha.

| Sonda local | Luma | Painel | Tempo até a sonda voltar a responder |
| --- | --- | --- | --- |
| PostgreSQL 15 parado | 200 unavailable | 503 | 3,28 s |
| API parada | 200 unavailable | 503 | 3,32 s |

[Resultados da sonda](../audits/2026/2026-12-19-luma-resiliencia.json) com `tools/luma-scale/probe.mjs`, caminho de tokens ajustado para a execução local, API e BFF locais, PostgreSQL e Redis descartáveis. Os tempos incluem a espera entre tentativas. Na rodada com Redis pausado, a Luma também respondeu `unavailable` e o painel manteve HTTP 200. A rodada de carga da §16.18 é anterior a esta correção.

**Decisão** — P1 encerrado nos cenários reproduzidos. GO para revisão. NO-GO para ampliação de escala enquanto persistir a saturação P2. Nenhuma mudança em produção, frontend, níveis da Luma ou serviços externos.

### 16.20. Luma L1/L2 — P2 de carga e resiliência (19/12/2026)

Base confirmada em `3ceb65df` (#1427). [Roteiro e reprodução](../operations/luma-escala.md)
e [amostras agregadas por etapa, intenção e capacidade](../audits/2026/2026-12-19-luma-p2.json).
As referências anteriores de 0%, 14,3% e 26% de indisponibilidade e P95 do painel
de 62/360/64 ms (base/mil/recuperação) são de outra execução. A comparação abaixo
usa a mesma máquina de 2 vCPU e 8 GiB, Node 24, PostgreSQL 15 e Redis 7 locais,
106 empresas sintéticas, um BFF e uma API, dados reinicializados e semente 1427.
Só o gerador e a instrumentação foram atualizados na medição da main.

| Usuários | Perguntas antes → depois | Recusas locais antes → depois | P95 Luma (ms) | P95 painel (ms) | Respondidas / sem dados / limite depois |
|---|---:|---:|---:|---:|---:|
| Base | — | — | — | 37 → 48 | — |
| 10 | 32 → 32 | 0 → 0 | 83 → 108 | 32 → 36 | 25 / 7 / 0 |
| 50 | 169 → 169 | 0 → 0 | 93 → 70 | 33 → 30 | 132 / 37 / 0 |
| 100 | 342 → 342 | 0 → 0 | 62 → 69 | 27 → 29 | 272 / 70 / 0 |
| 500 | 1.707 → 1.707 | 121 → 48 | 391 → 308 | 122 → 98 | 1.310 / 349 / 0 |
| 1.000 | 3.409 → 3.412 | 675 → 640 | 448 → 376 | 164 → 155 | 2.212 / 559 / 1 |
| Recuperação | — | — | — | 28 → 28 | — |

- Em 500, 7,09% → 2,81% (−60,33% relativos). Em mil, 19,80% → 18,76%
  (−5,27%). As recusas ocorreram por `process_inflight`. Houve ainda um
  `busy_organization` na base com 500 e um no final com mil. Contando ambos
  os tipos de proteção, 122 → 48 e 675 → 641. Sem erro HTTP, timeout,
  falha de etapa, bloqueio comercial ou abertura do disjuntor no perfil.
  Citações verificadas em 959 e 1.578 perguntas finais de 500 e mil.
  O perfil sintético não comprova correção semântica de toda resposta.
- O pico de entrada explica 47/48 e 622/640 recusas nos primeiros 5 s do motor.
  Em mil, API passou de 62,02% para 46,13% de um núcleo em média, BFF de
  16,94% para 18,34%. Picos finais de RSS de 502/646 MiB e pior P99 de
  event loop de 76/57 ms respectivamente. Nove conexões PostgreSQL observadas,
  Redis até 6.526 KiB e 16 vagas globais ocupadas nas amostras de mil.
  Sem evidência de saturação do pool ou Redis. Série curta não exclui
  vazamento de memória em uso prolongado.
- A fila experimental de até 128 esperas por 2 s, junto da agregação de
  Agenda, produziu 144/1.692 e 623/3.378 recusas e P95 de 1.337 e 2.231 ms.
  Foi descartada. Preservados os limites de 16 por processo, 32 globais,
  4 por empresa e 1 por usuário. Sem elevar tetos ou adicionar controle
  adaptativo sem evidência. P95 do painel em mil ficou em 3,23× a base,
  sem ultrapassar a condição conjunta de interrupção. Após drenagem,
  voltou a 28 ms na janela de recuperação (teto 72 ms).
- Agenda agrega por status em uma leitura, sem buscar linhas com dados pessoais.
  Com direitos e fuso caiu de cinco para três. Clientes e OS usam uma consulta
  parametrizada agregada no lugar do cálculo financeiro e de governança.
  Perguntas combinadas com recebimentos reutilizam o painel oficial. A memória
  de leitura vive só na pergunta. Não há novo cache de sessão, empresa ou papel.
  Na rodada final, as maiores somas de tempo SQL incluíram validação de usuário
  (22.589 chamadas, 458 ms), catálogo comercial (2.857, 317 ms) e pessoa
  (22.736, 311 ms). Esses totais incluem as sondas. Mantidas as validações.
- Redis conserva operações atômicas por grupo de chaves, cotas, concessão
  de 30 s e remoção de expiradas. O BFF agora devolve a concessão que chegou
  depois do prazo sem salvar contexto. Sinais de JWT, cookie, Bearer, e-mail
  sintético e perguntas amostradas não apareceram nos logs inspecionados.
- Saldos com 10.001 cobranças, 10.000 parciais, 1.000 estornos e BRL/USD.
  Cinco ondas de seis usuários validaram 30 saldos e 30 painéis. Em centavos,
  saldo 60.000.000, vencido 30.000.000 (5.000 títulos), bruto semanal
  39.996.000, estornos 333.000 e líquido 39.663.000. Pagamento de 14 dias
  atrás excluído da semana. Zero divergência, outra empresa zerada e 403
  para STAFF/VIEWER em saldos. P50/95/99 do endpoint 168/298/302 ms.
  EXPLAIN ANALYZE com corte diário no servidor, 17,08 ms, 346 blocos em
  memória, junção e agregação hash em um lote. Varredura sequencial coerente
  com uma empresa concentrando todas as linhas. Sem índice ou migração novos.
- Sondas com Redis, PostgreSQL e API fora retornaram Luma 200 indisponível e
  painel 200/503/503. Recuperação em 3.205/3.427/3.355 ms respectivamente,
  sem falso 401. O perfil de 60 s e as sondas de falha são etapas distintas.
- Reinícios do BFF e da API recuperaram em 3.606 e 3.500 ms. Zero vagas
  globais após expiração. Avaliação nativa 69/69 e 75/75, 1.051 testes do
  servidor web, tipagem web e compilação da API passaram. Na API passaram
  180 testes focados com Redis real e 98 de finanças com PostgreSQL descartável.

**Decisão e riscos**

- P0 e P1 — nenhum novo confirmado nos cenários exercitados. Preservar
  os testes financeiros, de autorização, isolamento, contexto e indisponibilidade da #1427.
- P2 — persistem recusas na entrada de mil usuários. O maior patamar dentro
  das metas foi 500 neste perfil de um minuto, com 19,22 perguntas/s incluindo
  drenagem. Até 100 sem recusa. Sem prova de capacidade contínua ou em produção.
  Próximo ensaio deve medir custo por rota e validação de sessão sob rajadas,
  repetir amostras e executar carga prolongada com múltiplas réplicas locais.
- P3 — automatizar amostragem contínua e medir dispersão entre rodadas. Houve
  aumento do P95 da Luma em 10 e 100 usuários com amostra pequena. A variação
  de base impede atribuir causalidade a diferenças pequenas.
- GO para revisão do P2 parcial. NO-GO para ampliar escala ou liberar produção
  com base neste teste. Sem mudança de frontend, planos ou níveis ativos.
  Em implantação futura, atualizar a API antes do BFF. Para rollback, reverter
  o BFF primeiro e a API depois. A versão antiga da API não oferece o contrato
  agregado de Agenda. Nenhuma mudança de esquema ou chaves Redis.

### 16.21. Luma L1/L2 — P2.1, dois BFFs e carga sustentada (20/12/2026)

[Resultados das quatro execuções](../audits/2026/2026-12-20-luma-p21.json)
e [procedimento local](../operations/luma-escala.md). Mesma PR #1428.
Referência `9f417524`, candidato `01a7ac7d`. Dois processos web com
alternância de turno, uma API, PostgreSQL 15 e Redis 7 em 2 vCPU e 8 GiB.
Cada processo admite até 16 perguntas, Redis até 32 no total. Comparar
as versões nesta topologia. A §16.20 usa um único BFF e distingue recusas
locais. Aqui a taxa inclui também todas as recusas por concorrência do livro.

**Mudanças.** Em POST isolado de luma.ask, a vista mínima de /me devolve
identidade, empresa e papel já revalidados no banco pelo JwtAuthGuard.
Evita buscar novamente perfil, pessoa e organização. Requisições simultâneas
do perfil completo e da vista mínima não compartilham respostas. Não há
cache de autorização após o término. No Redis a admissão por empresa lê o
contexto no mesmo script da reserva e o encerramento sem gravação remove
apenas o vínculo da própria pergunta. Uma ida ao Redis a menos na admissão
com conversa e outra a menos no encerramento sem gravação. Mantidos prazo,
validade, cotas, checagem global, RBAC e direitos comerciais.

| Etapa | Recusas antes → depois | P95 Luma ms | P95 painel ms | Experimento 2 × 8, recusas / P95 painel ms |
|---|---:|---:|---:|---:|
| Base | — | — | 45 → 64 | — / 47 |
| 10 | 0 → 0 | 110 → 133 | 29 → 37 | 0 / 30 |
| 50 | 0 → 0 | 82 → 99 | 33 → 50 | 0 / 36 |
| 100 | 0 → 0 | 72 → 78 | 26 → 33 | 0 / 32 |
| 500 | 171/1.699 → 188/1.700 | 892 → 977 | 292 → 361 | 195/1.708 / 166 |
| 1.000 | 681/3.401 → 626/3.399 | 750 → 653 | 255 → 247 | 818/3.408 / 268 |
| Recuperação | — | — | 34 → 28 | — / 30 |

- Mil passou de 20,02% a 18,42% (queda relativa de 8,02%). As 626
  recusas incluem 549 locais, 76 globais e uma da empresa. Em 500, a taxa
  piorou de 10,06% para 11,06% (+9,88% relativos). Os tempos de base também
  variaram. Uma rodada por configuração não permite atribuir a diferença
  exclusivamente ao código. O ensaio de oito vagas por processo melhorou
  latências em 500 e elevou recusas a 24% em mil. Configuração descartada.
- P95 de /me completo na rodada antiga, 104 ms com tráfego misto. Na nova,
  65 ms na vista mínima e 25 ms no perfil das sondas. O P95 da validação
  persistida em mil foi de 24,37 a 27,88 ms. Não há evidência de ganho
  nessa validação em si. Mantida a consulta em cada requisição.
- Ensaio adicional de cinco minutos, entrada direta de mil após base do
  painel. A primeira tentativa interrompida pela reinicialização do ambiente
  foi descartada. A repetição integral teve 942/15.305 recusas (6,15%),
  861 por atraso do event loop e 81 por processo. No primeiro minuto
  935/3.396 (27,53%), nos três seguintes zero e no último 7/2.985.
  O pior P99 de um segundo chegou a 395 ms em um BFF. P95 do painel
  46 → 180 → 26 ms. A média longa não atende à meta de entrada em rajada.
- Nenhum critério de parada acionado, nenhuma falha HTTP na carga nem vaga
  presa. Nos dois BFFs a sessão revogada recebeu 401 e indisponibilidade
  de Redis, banco ou API resultou em HTTP 200 com Luma indisponível, seguida
  de recuperação. Uma continuação entre réplicas usou a Agenda. Outra empresa
  recebeu pedido de esclarecimento sem fontes nem turnos anteriores. A sonda
  inicial esperava no_data. Conferido o contrato de clarify, que retorna
  answered sem fontes, e repetido com outro usuário. Sem indício de vazamento.
  Passaram 199 testes web focados e 140 da API com Redis real, além de 30
  saldos e 30 painéis da massa financeira da §16.20 (P95 dos saldos 188 ms).

**Decisão.** GO para revisão técnica. NO-GO para promover a configuração
distribuída ou ampliar escala. Até 100 usuários sem recusa na rampa de
dois BFFs. Sem comprovação para 500 ou mil nessa topologia. Nenhum P0 ou
P1 novo confirmado. P2 aberto para a piora em 500, pressão do event loop
e contenção global na entrada. P3 para repetir amostras e medir hosts
separados, distinguindo a disputa por CPU da latência de rede. Próximo
experimento local deve separar gerador e aplicação e repetir a referência
antes de recomendar capacidade. Rollback pelo BFF seguido pela API. Sem
mudança de formato das chaves, dados, esquema, frontend ou níveis ativos.

### 16.22. Luma L1/L2 — P2.2, admissão na entrada do BFF (20/12/2026)

[Resultados](../audits/2026/2026-12-20-luma-p22.json) e [reprodução](../operations/luma-escala.md).
PR #1428, referência `ead7ccc8`, experimento `8765956d`. Revisão de sessão,
Redis e concorrência. A aplicação e os bancos usaram CPUs lógicas 0–1 e o
gerador usou a CPU 2. O ambiente forneceu uma máquina e uma cota compartilhada
de dois núcleos. A separação física solicitada permanece pendente.

O experimento limita o trabalho simultâneo desde antes do /me até a conclusão
HTTP da pergunta isolada. A sessão continua obrigatória para executar o motor.
As recusas antecipadas entram no total do cliente. Os limites do motor e do
livro continuam 16 por processo, 32 globais, 4 por empresa e 1 por usuário.
**Desligado por padrão.** Todos os valores da candidata abaixo exigem ativação
explícita em ensaio. O comportamento padrão conserva a admissão da P2.1.

| Usuários | Recusas de proteção antes → experimento | P95 Luma ms | P95 painel ms |
|---|---:|---:|---:|
| Base | — | — | 55 → 71 |
| 10 | 0/32 → 0/32 | 144 → 152 | 44 → 54 |
| 50 | 0/169 → 0/169 | 94 → 160 | 38 → 70 |
| 100 | 0/342 → 0/342 | 88 → 172 | 37 → 53 |
| 500 | 218/1.702 → 133/1.648 | 1.010 → 3.195 | 380 → 181 |
| 1.000 | 754/3.390 → 466/3.314 | 811 → 3.094 | 488 → 155 |
| Recuperação | — | — | 34 → 43 |

- Em 500, 12,81% → 8,07% (queda relativa de 36,99%). Em mil, 22,24% →
  14,06% (queda de 36,78%). As metas de 5% e 10% continuam abertas.
  Antes, 178 locais, 34 globais e 6 da empresa em 500, 723 locais e 31
  globais em mil. Depois, as 133 recusas em 500 foram por espera vencida.
  Em mil, 244 esperas venceram e 222 chegaram com a fila cheia.
- A espera reduziu o volume no perfil de ciclo fechado. As respostas
  answered passaram de 1.170 para 1.189 em 500 e de 2.115 para 2.263 em
  mil. Mais 326 e 585 sem dados na candidata. Em mil, o P95 da validação
  persistida passou de 30,80 a 12,01 ms. Uma rodada por variante e diferença
  entre bases limitam conclusões sobre causalidade e repetibilidade.
- Entrada direta de mil em cinco minutos com o experimento ligado. Das
  15.221 perguntas, 11.131 answered, 3.444 sem dados e 646 recusadas
  (4,24%). Todas as recusas ocorreram no primeiro minuto (646/3.310,
  19,52%). Demais minutos com 2.969, 2.972, 2.980 e 2.990 perguntas sem
  recusa. P95 Luma 996 ms, painel 52 → 123 → 30 ms. Sem parada pelos
  critérios, erro HTTP na carga ou falha de etapa. O ensaio longo não é
  uma comparação pareada com a §16.21.
- A suíte focada de admissão e sessão passou em 18 casos. Na massa financeira,
  30 saldos e 30 painéis sem divergência, P95 dos saldos 196 ms. Nas duas réplicas, 401 após
  revogação real e HTTP 200 com Luma indisponível nas quedas de Redis,
  PostgreSQL e API. Resposta normal após cada retorno. Continuação entre
  processos preservada, outra empresa sem fontes da primeira. Zero vagas
  residuais após a concessão. Nenhuma ocorrência dos padrões de JWT, cookie,
  Bearer, e-mail sintético e perguntas amostradas nos 12 logs inspecionados.

**Decisão.** GO para revisão do experimento desligado. NO-GO para ativação,
ampliação de escala ou produção. Até 100 usuários sem recusa na rampa.
Sem P0 ou P1 novo confirmado. P2 aberto pelas recusas em rajadas, regressão
de latência da Luma, disputa entre empresas antes da validação e necessidade
de testar limpeza de conversa em uma réplica com espera pendente em outra.
O cancelamento da fila hoje é local. P3 para automatizar repetições com
intervalos de confiança. Próximo passo em infraestrutura isolada já disponível
é repetir com gerador em máquina distinta e validar cancelamento distribuído.
Rollback por remoção de LUMA_INGRESS_ENABLED e reinício dos BFFs, sem migrações.

### 16.23. Luma L1/L2 — P2.2, limpeza entre réplicas e nova rampa (20/12/2026)

PR #1428, base `f06cfa26`, correção `5770c7c8`, main `3ceb65d` (#1427).
[Resultados agregados](../audits/2026/2026-12-20-luma-p22-replicas.json)
e [roteiro](../operations/luma-escala.md). Pilhas locais descartáveis,
PostgreSQL 15 e Redis 7, dois BFFs, uma API, mesma massa e semente 1427.
As duas versões foram medidas com admissão ligada, seis vagas por BFF e
192 esperas de até três segundos. Segue desligada por padrão. Os cenários
históricos de 14,3% e 26% tinham outra topologia. O comparativo direto usa
apenas as rampas desta rodada, após reinicialização do ambiente.

**Correção.** Uma conversa apagada em outro processo poderia ser recriada
por uma pergunta ainda na fila. A limpeza agora grava no Redis uma barreira
de 30 s por empresa, usuário e sessão. Antes da cobrança e do vínculo, o
script de admissão consulta a barreira para conversas que esperaram.
A vaga global é devolvida na recusa. A autenticação continua obrigatória.
A limpeza remota não esvazia a fila local imediatamente. Nesse intervalo,
outra conversa da mesma sessão também pode sofrer recusa se entrar na fila.
Sem novo cache de direitos, mudança no frontend ou ativação de L3–L5.

| Etapa | Indisponíveis antes → final | P95 Luma, ms | P95 painel, ms |
|---|---:|---:|---:|
| Base | — | — | 84 → 55 |
| 10 | 0/32 → 0/32 | 193 → 239 | 38 → 51 |
| 50 | 0/169 → 0/169 | 110 → 105 | 36 → 40 |
| 100 | 0/342 → 0/342 | 172 → 150 | 45 → 47 |
| 500 | 0/1.682 → 0/1.670 | 1.871 → 2.670 | 86 → 123 |
| 1.000 | 441/3.319 → 564/3.316 | 3.086 → 3.121 | 170 → 172 |
| Recuperação | — | — | 41 → 39 |

**Diagnóstico.** Em mil, 13,29% → 17,01% (+3,72 pontos percentuais,
piora relativa de 28,01%). A rampa final teve 2.178 respostas, 574 casos
sem dados e 564 recusas, todas HTTP 200. Fila cheia em 255 e espera
expirada em 309. Pico amostrado de nove das 32 vagas globais, nove conexões
PostgreSQL e 6.472 KiB no Redis. API com CPU média de 50,02%, pico de 306 MiB
de RSS e pico do P99 de atraso do event loop de 45 ms. Validação persistida
com P95 de 13,86 ms. Na rampa inteira, as consultas de identidade de User e
Person somaram 19.650 e 19.793 chamadas respectivamente. O limite observado
foi a admissão local. Não há evidência de esgotamento do limite global.
Recuperação do painel em 39 ms, teto de 82,5 ms. A variabilidade da base,
uma repetição por variante e a cota compartilhada de dois núcleos impedem
atribuir a piora somente à mudança. A 500, a regressão de recusas anterior
não se repetiu na referência, mas o P95 final da Luma piorou 42,7%.

**Experimentos descartados.** No JSON, `before` e `final` são as rampas
comparadas. Em `after`, a reserva das leituras trouxe os direitos comerciais
do próprio serviço, sem cache. Eliminou 2.942 GET separados no comparativo
e a CPU média da API em mil caiu de 60,84% para 56,16%. A indisponibilidade
chegou a 15,00%, apesar da média de 3,98% em cinco minutos (`sustained`,
606 recusas no primeiro minuto). Com a mesma reserva e quatro vagas por
BFF (`four`), houve 13,06% em mil e 4,15% em 500, com P95 de 3.053 ms em
500. Nenhuma dessas variantes foi mantida. Sem alteração de carga ou limites
do motor. Os detalhes por intenção, capacidade, recurso e minuto estão no JSON.

**Sustentação e falhas.** Na versão final (`long`), mil usuários em cinco
minutos produziram 15.227 pedidos, 11.136 respostas, 3.445 sem dados e
646 recusas (4,24%). Todas no primeiro minuto (646/3.314, 19,49%).
Foram 252 por fila cheia, 349 por prazo e 45 por atraso do event loop.
P95 da Luma de 946 ms e do painel de 123 ms, base de 63 ms e recuperação
em 38 ms. Zero vagas globais remanescentes em todas as rodadas.

- Passaram 204 testes focados do BFF e motor, 183 da API e a compilação da
  API. Dois BFFs reais com espera forçada de 1.293 ms confirmaram a recusa da
  pergunta após limpeza remota e a resposta seguinte. Redis real com duas
  instâncias do livro validou limpeza, logout, isolamento, TTL e liberação.
- Após a carga, 30 leituras financeiras e 30 do painel com a massa de alta
  cardinalidade conferiram saldos parciais, vencidos, moedas, estornos,
  líquido semanal e acesso por empresa e papel. P95 dos saldos de 151 ms.
  Redis indisponível preservou o painel em 200. Queda da API ou PostgreSQL
  produziu 503 no painel. Luma indisponível nos três casos sem falso 401.
  As sondas voltaram a responder entre 3,19 e 3,44 s incluindo a pausa de 3 s.
- **P0/P1.** Nenhum novo confirmado nos cenários validados.
- **P2.** Rajadas de mil acima de 10%, latência em 500, justiça entre
  empresas na fila e recusa conservadora após limpeza. Repetir rampas
  intercaladas e carga prolongada com gerador em máquina independente.
- **P3.** Automatizar repetição e intervalos de confiança, acompanhar a
  distribuição por réplica e a duração das recusas após limpeza.
- **GO para revisão com opção desligada. NO-GO para ativação ou escala.**
  Houve rampa sem recusa até 500, sem comprovação sustentada em máquina
  independente. Para reverter, desligar a opção e drenar primeiro os BFFs,
  depois desligar na API. Reverter `5770c7c8` se necessário, sem migração.

### 16.24. Luma L1/L2 — P2.3, rajada inicial e repetição (20/12/2026)

[Seis ensaios e sondas](../audits/2026/2026-12-20-luma-p23.json) ·
[Reprodução](../operations/luma-escala.md) · PR #1428, main `3ceb65d`.
A é o motor de `66e58eee`, mantido ao final. B foi uma experiência local
descartada. Dois BFFs, uma API, Redis 7 e PostgreSQL 15, semente 1427.
Admissão experimental ligada só no ensaio. Afinidade 0–1 na aplicação
e nos bancos, 2 no gerador, cota comum de dois núcleos. Mesmas etapas,
sondas e critérios de parada. Pilha recriada em cada rodada.

**Hipótese.** B substituiu a consulta separada de pessoa por um filtro
relacional no usuário, exigindo pessoa ativa, mesmo ID e mesma empresa
no /me mínimo e em begin, reads e finish da Luma. Sem cache ou remoção de
guardas. Em B1 o PostgreSQL executou 18.135 validações com JOIN. Passaram
a identidade válida e oito recusas em transação descartável. A melhora
inicial de 15,26% para 14,34% em mil não se repetiu. Somando as duas
rampas por versão, A teve 878/6.649 recusas (13,20%) e B, 1.013/6.630
(15,28%). A candidata também ultrapassou 5% em 500. A autenticação ficou
inalterada na entrega. O lote acrescenta instrumentos de medição e testes.

| Etapa | A1 | B1 | B2 | A2 |
|---|---:|---:|---:|---:|
| Base, P95 painel em ms | 60 | 66 | 62 | 47 |
| 10, P95 Luma / painel em ms | 156 / 41 | 172 / 36 | 108 / 37 | 158 / 39 |
| 50 | 92 / 40 | 92 / 34 | 145 / 44 | 118 / 37 |
| 100 | 91 / 36 | 87 / 32 | 82 / 39 | 151 / 44 |
| 500 | 1.442 / 88 | 2.041 / 105 | 3.120 / 151 | 1.595 / 85 |
| 1.000 | 3.045 / 119 | 3.068 / 112 | 3.106 / 157 | 3.023 / 91 |
| Recuperação, P95 painel em ms | 34 | 41 | 39 | 46 |
| Recusas até 100 | 0% | 0% | 0% | 0% |
| Recusas em 500 | 0% | 0% | 5,55% | 0% |
| Recusas em 1.000 | 15,26% | 14,34% | 16,22% | 11,15% |
| Fila cheia / espera vencida em mil | 226 / 281 | 220 / 257 | 221 / 315 | 219 / 152 |

**Janela crítica.** Nos primeiros dez segundos de cada etapa de mil,
o motor concluiu respectivamente 493, 523, 464 e 629 perguntas.
Todas as recusas dessa etapa ocorreram nessa janela. A diferença entre
A1 e A2 veio sobretudo das expirações (281 → 152). Os picos amostrados
ficaram em até 11/32 vagas globais e duas conexões PostgreSQL ativas.
A fila local saturou antes do limite global. O custo da validação sozinho
não explica a variação. As janelas medem conclusões no servidor e o
relatório do cliente contabiliza todas as respostas, inclusive HTTP 200
sem resposta funcional. Não houve interrupção, falha HTTP ou recuperação
acima de 1,5 vez a base nas rampas.

**Cinco minutos com mil usuários.** A teve 530/15.255 recusas (3,47%),
todas no primeiro minuto (530/3.322, 15,95%). Houve 11.252 respostas e
3.473 casos sem dados, P95 da Luma de 558 ms e P99 de 3.078 ms. Painel
com P95 de 53 ms na base, 92 ms sob carga e 30 ms na recuperação.
B teve 547/15.232 (3,59%) e 16,53% no primeiro minuto. Nenhuma vaga
global remanescente ao fim das seis rodadas.

**Validação final.** Foram 204 testes focados do servidor web, 183 da API,
dois do comparador e compilação da API. A verificação da sessão no PostgreSQL
descartável passou e confirmou a reversão. Limpeza em outra réplica e pergunta
seguinte passaram. A massa financeira conferiu 30 saldos e 30 painéis
(P95 dos saldos de 249 ms). Redis fora manteve o painel em 200. API e
PostgreSQL fora produziram 503 no painel, sem falso 401. Nas três falhas
a Luma respondeu indisponível. Recuperação observada em 3,18–3,26 s,
incluindo a espera de três segundos entre tentativas.

- **P0/P1** sem novo achado confirmado nos testes.
- **P2** em aberto. Na versão mantida, duas rampas sem recusa até 500,
  sem garantia sustentada. Rajada de mil acima de 10% nas duas rampas,
  com variação entre rodadas no mesmo host. Pendente medir em duas
  máquinas independentes e avaliar equidade entre empresas na admissão.
- **P3** automatizar coleta de cotas de CPU e sincronização dos relógios.
- **GO para revisão. NO-GO para ativação da fila ou escala.** Preservar
  a configuração padrão. O P2.3 não altera a execução dos servidores.
  Para reverter o lote, retirar as ferramentas e a documentação deste
  incremento. A reversão da admissão experimental segue o §16.23.

### 16.25. Luma L1/L2 — P2.4, admissão em duas etapas (20/12/2026)

- **Diagnóstico (P2.3, A1).** As 507 recusas com 1.000 usuários vieram da
  fila de entrada; a vaga local ficava presa até o fim da resposta e só 12
  das 32 vagas globais podiam ser usadas.
- **Mudança.** Etapa A devolve a vaga após o /me; nova etapa B, justa entre
  empresas, antes do begin, com teto derivado dos limites existentes,
  concorrência adaptativa e recusa antecipada. Tudo atrás de
  `LUMA_INGRESS_ENABLED`, desligada. Motor, cotas, scripts Lua, autenticação,
  RBAC, disjuntor e frontend sem alteração. L3–L5 seguem desativados.
- **Protocolo e critérios.** Ver `docs/operations/luma-escala.md`, P2.4.
- **Estado.** Pendente de ensaio. Nenhuma medição nova; escalabilidade não
  comprovada. **NO-GO para ativação** até cumprir os critérios em todas as
  execuções. Rollback: desligar a opção nos BFFs, drenar, depois na API.
- **Execução no runner (pendente).** `luma-scale.yml` ganhou o perfil `p24`
  por `workflow_dispatch` (manual), com `tools/luma-scale/run-p24.sh`: dois
  BFFs em loopback, API, PostgreSQL e Redis descartáveis, ordem A (`f187d427`),
  B (`def2084`), B, A, ensaios opcionais de 5 min, `report.mjs` por rodada,
  `compare.mjs`, `session-check.mjs` e artifacts por 14 dias. O perfil P1
  (push em `claude/luma-scale-run`) segue igual. Nenhum ambiente real é tocado.
  O runner padrão tem dois núcleos: aplicação e gerador dividem as CPUs, e
  isso é registrado em `host.txt`. Resultado não comparável ao host da P2.3
  sem nova referência; a própria rodada traz a referência A.

#### 16.25.1. Executor P2.4.1 e resultado oficial (21/12/2026)

- **Executor.** `run-p24.sh` reescrito:
  - cada serviço roda em grupo de processos próprio e o encerramento mata o grupo inteiro (antes, o `node` sobrevivia ao `kill` do subshell e podia manter as portas 3000, 3010 e 3011 ocupadas);
  - toda espera tem prazo e falhas ficam registradas por rodada em `status.tsv`, `run.log` e `diagnostics/`, com o código e o sinal do gerador e `/usr/bin/time`;
  - `session-check.mjs` usa a árvore compilada (`LUMA_API_DIR`) e a URL local sem parâmetros;
  - perfil `reduced` para validar o executor;
  - agregados também no log do job.
- **Interrupção da A1 no WSL.** Causa não determinada. Não se reproduziu no runner: rodadas reduzida e oficial completas, gerador sempre com código 0 e no máximo 143 MiB. Candidatos plausíveis, não comprovados: processos órfãos e esperas sem prazo do executor anterior, ou encerramento da sessão WSL. O executor novo registra sinal, código e estado final. As correções locais do WSL não estão no GitHub e precisam ser comparadas com esta versão.
- **Execução oficial** (Actions run 50775761109, 4 núcleos, aplicação em 0–1 e gerador em 2–3, semente 1427, `f187d427` contra `def2084`, A/B/B/A mais dois ensaios de 5 min): `falhas=0`, `compare.mjs` ok e sessões equivalentes nas 6 rodadas. Evidências em `docs/audits/2026/2026-12-21-luma-p24.json`.
  - **1.000 usuários:** referência com 16,83% e 18,51% de indisponibilidade; candidata com 23,98% e 26,20%.
  - **500 usuários:** referência com 3,44% e 7,92%; candidata com 10,77% e 5,53%.
  - **Até 100 usuários:** 0% nas duas.
  - **P95 do painel com 1.000 usuários:** referência com 110 e 123 ms; candidata com 236 e 229 ms (+90%).
  - **Sustentado 5 min:** referência com 4,53%, candidata com 5,29% (critério: < 2%). Todas as recusas da candidata caíram no primeiro minuto.
- **Gargalos comprovados.**
  1. A etapa A deixou de recusar (0 contra 556), mas 765 das 803 recusas da candidata foram recusas antecipadas (`estimated`) na etapa B. O teto adaptativo chegou no máximo a 9 de 16, e as vagas globais a 9 de 32.
  2. Admitir mais perguntas (1.266 contra 551 no patamar) levou a CPU média da API de 54% para 66%, o begin de P95 43 para 66 ms e o `/me?view=luma` de 20 para 39 ms. O painel, que divide os mesmos dois núcleos, piorou cerca de 90%.
  3. PostgreSQL não limita: as consultas mais pesadas custam de 0,03 a 0,27 ms em média, com no máximo 2 conexões ativas. As validações de sessão persistida (User e Person a cada chamada BFF→API) são as consultas mais frequentes.
- **Conclusão.** Neste ambiente, afinar a etapa B para recusar menos admitiria mais trabalho na API e pioraria o painel, que já viola o critério de +20%. Os dois critérios conflitam enquanto o custo de API por pergunta e a divisão de CPU continuarem iguais. **NO-GO**: a P2.4 não deve ser ativada e a capacidade de 1.000 usuários não está comprovada. A fila segue desligada em todos os ambientes reais.
- **Pendências para a decisão da P2.5** (não iniciada): reduzir o custo de API por pergunta (por exemplo, a revalidação de sessão a cada chamada), avaliar a recusa antecipada e a subida do teto só junto com uma proteção explícita do painel, e repetir o protocolo no host da P2.3 para comparar ambientes.

### 16.26. Luma L1/L2 — P2.5: eficiência da API, proteção do sistema principal e admissão adaptativa (21/12/2026)

**Escopo aprovado:** A1, A2, B1, B2, C1, C2 e D. A3 (tirar o `/me` do caminho da pergunta) ficou fora. Tudo atrás de opções desligadas por padrão; nenhuma ativação em ambiente real.

**Decisões e implementação**
- **A1 + A2, reserva composta (`LUMA_COMPOSITE_READS`, BFF).** `POST /luma/usage/native/reads` aceita `include: ["entitlements","timeZone"]`.
  - Só depois da reserva concedida, com a mesma sessão validada e o papel dela (`forTenant(orgId, role)`), e sem cache.
  - Direitos comerciais vêm resumidos (`enforcement` + `{id, allowed}`), em vez da resposta completa com rotas.
  - As duas leituras já estavam contadas em `count`, então a reserva antes da leitura e a contagem de leituras continuam idênticas.
  - Falha numa delas volta `null` e o BFF falha fechado, como antes. Com a API anterior, o BFF volta às chamadas separadas.
- **B1, orçamento da Luma na API (`LUMA_API_BUDGET_ENABLED`, API).**
  - No máximo 8 chamadas de trabalho da Luma em andamento por processo (`reads` e leituras marcadas `x-luma-traffic: 1`). O excedente espera até 1 s e então segue: trabalho nunca é recusado.
  - `finish`, cancelamento e limpeza de contexto ficam fora do orçamento.
  - Painel, financeiro, agenda, estoque e O.S. sem a marca nunca entram na fila.
  - O BFF só marca leituras feitas dentro do escopo do motor. Forjar a marca só restringe quem forja; escrita marcada é ignorada.
  - O `begin` é recusado antes de contar a pergunta (`api_pressure`, sem consumo de cota) quando há pressão. Na 1ª rodada, pressão incluía o teto ocupado; na 2ª, só fila maior que o teto ou event loop acima de 60 ms.
- **B2, sinal de pressão.** O `begin` devolve `{inflight, waiting, limit, lagMs}`, que alimenta a etapa B.
- **C1 + C2, etapa B v2 (`LUMA_GATE_MODE=v2`, BFF).**
  - Recusa antecipada pela vazão real de admissões, com folga de 1,5×.
  - Partida rápida (dobra até o primeiro corte) e corte pela metade com pressão da API.
  - O event loop do BFF virou proteção secundária: corta só acima de 200 ms.
  - Teto inalterado (16, 32, 4). A v1 continua o padrão.

**Validação**
- **Testes:** unitários do orçamento (classificação, ordem, sem admissão a mais, trabalho nunca recusado, finish fora), da reserva composta (só após a concessão, papel da sessão, falha fechada, pipe recusa `include` inválido), do motor (contagem de leituras idêntica, falha fechada, API anterior, recusa por pressão sem leitura e sem `finish`) e da marca do tráfego. CI verde.
- **Ensaios oficiais no runner** (A = main `6d3b421`, todas com a fila da P2.4 ligada nos dois lados; 5 execuções, 30 rodadas, `falhas=0`, sessão equivalente e oito recusas em todas): variantes `a`, `ab`, `abc` na 1ª rodada e `abc` duas vezes na 2ª. Evidências em `docs/audits/2026/2026-12-21-luma-p25.json`.

**Resultados**
- **Comprovado:** a reserva composta eliminou 100% das chamadas de direitos comerciais (2.509 a 2.888 por rodada de referência) e de fuso horário (499 a 569), cerca de 2 chamadas a menos por pergunta com leitura. A CPU média da API no sustentado de 5 min com 1.000 usuários caiu nas 5 comparações: −12,2%, −2,2%, −6,0%, −3,5% e −3,4%.
- **Não comprovado:**
  - A disponibilidade com 1.000 usuários ficou no mesmo patamar da referência em todas as execuções (ex.: `abc` da 2ª rodada: referência 25,22/17,03% e 20,76/22,02%; candidata 24,70/24,93% e 22,31/21,59%).
  - Com 500 usuários a candidata piorou: na 1ª rodada `abc`, 4,39/1,46% contra 0/0%.
  - Sustentado acima de 2% nos dois lados (candidata de 3,23% a 6,03%).
  - O P95 do painel teve melhora inconsistente: −24% numa execução e neutro nas demais.
- **Causa das reprovações, medida:**
  - O orçamento recusou admissões sem pressão real. Na 1ª rodada, cerca de 54 recusas com 500 usuários, com CPU da API em 33% e loop em 30 ms.
  - Nos runners mais lentos, o loop da API passa de 60 ms já com 500 usuários. Isso dispara a recusa por pressão e o corte da etapa B, e as recusas antecipadas voltaram (421 e 644).
  - A etapa B v2 em si eliminou as recusas antecipadas quando não houve corte (549 → 9).
- **Variância do ambiente, medida:** a referência, com o mesmo código e a mesma semente, variou de 11,37% a 27,03% com 1.000 usuários, de 0% a 15,85% com 500, e o painel de 133 a 232 ms. Isso limita a precisão de efeitos pequenos, mas não explica as reprovações, já que A e B rodam no mesmo runner.

**Conclusão: NO-GO.** Nenhum critério de aprovação foi cumprido para 500 ou 1.000 usuários, e a capacidade de 1.000 usuários não está comprovada. A redução de chamadas (A1/A2) é real, mas pequena demais para mudar a disponibilidade. O orçamento e a etapa B v2 não mostraram proteção mensurável do painel com ganho de disponibilidade. Todas as opções seguem desligadas e nada foi ativado.

**Pendências** (sem iniciar a P2.6):
- os limiares de pressão (60 ms) estão mais restritos que o próprio critério de aprovação (loop da API P99 ≤ 100 ms) e precisam ser recalibrados com medição;
- capacidade de API por pergunta ainda alta (as 4 a 5 chamadas restantes por pergunta);
- medir no host da P2.3 para reduzir a variância;
- decidir se a A1 entra ligada em homologação, como ganho de eficiência isolado.
- **Revisão Codex da #1432 (3 achados, corrigidos com teste):** vaga do orçamento devolvida quando a requisição desconecta na espera; reserva repetida sem `include` quando a API anterior recusa com 400 (validação, antes de reservar); vazão da etapa B v2 zerada em janelas sem demanda. São casos de borda, fora do caminho medido sob carga contínua; os resultados acima continuam válidos, mas essas correções não foram ensaiadas sob carga.
- **Reensaio do commit final `a50ede8`** (runs 50881452379, 50881481761, 50881510964; `falhas=0`, 18/18 sessões equivalentes):
  - **Opções desligadas (`none`):** equivalente à main. 1.000 usuários: referência 25,27/24,42%, candidata 25,13/23,14%. A chamada de direitos comerciais continua igual.
  - **Só A1 (`a`):**
    - 500 usuários: referência 5,43/5,42%, candidata 2,87/2,32%;
    - 1.000 usuários: referência 23,81/22,93%, candidata 22,18/21,24%;
    - sustentado: CPU da API 81,3% → 71,1% (−12,6%), indisponibilidade 5,25% → 4,75%, P95 do painel 136 → 83 ms.
  - **P2.5 completa (`abc`):** pior que a referência no sustentado (CPU +6,7%, indisponibilidade 4,55% → 5,17%, painel 62 → 83 ms) e com 500 usuários (0,3/0% → 0,54/1,37%).
- **B1 é teto suave (comprovado por simulação com a classe real):** sob demanda de 1,5× a capacidade, pico de 13 chamadas simultâneas e 76% passando acima do teto depois de 1 s; a 3×, pico de 26 e 94%. Sob sobrecarga sustentada o orçamento vira um atraso de 1 s, não um limite; o limite efetivo é o das perguntas (≤ 32 globais). Não protege a API como pretendido e deve ser redesenhado na P2.6.
- **A1 isolada:** redução determinística de cerca de 2 chamadas por pergunta e queda de CPU repetida nas duas execuções isoladas (−12,2% e −12,6%), com disponibilidade igual ou um pouco melhor e sem efeito de segurança novo. Ainda assim, não cumpre nenhum critério sozinha. É candidata a ativação controlada em homologação mediante decisão do proprietário. **NO-GO da P2.5 mantido.**

### 16.27. Luma L1/L2 — P2.6: lote de leituras, admissão firme e capacidade operacional (21/12/2026)

**Antes da P2.6:** a #1432 (P2.5) foi mergeada em `845dd01` com todas as opções desligadas; CI pós-merge verde e homologação com deploy bem-sucedido. **A1 ativada só na homologação** (`LUMA_COMPOSITE_READS=true` no web): a API já aceitava `include` desde `845dd01`, e o BFF repete a reserva sem `include` se receber 400. O web subiu sem erros; até 00h33 UTC não houve nenhuma pergunta à Luma, então o comportamento sob uso real ainda não foi observado. Rollback: remover a variável do web na homologação (provoca redeploy). Produção não foi tocada.

**Decisões e implementação** (tudo atrás de opções desligadas por padrão)
- **R1, lote de leituras (`LUMA_BATCH_READS`, BFF; `POST /luma/usage/native/batch`, API).**
  - Leituras GET do motor disparadas no mesmo ciclo viram uma chamada. Cada item é executado na API pelo pipeline completo da rota original (`ExternalContextCreator`): guards de classe e de método, guards e interceptadores globais, pipes e filtro de exceções.
  - Nenhuma regra de autorização foi reescrita: a sessão é revalidada por item.
  - Lista fechada de 5 rotas GET. O módulo do controller é resolvido explicitamente porque, sem isso, o Nest descartaria em silêncio os guards de controllers.
  - Rota sem suporte (404/400): cada item é refeito separadamente. Leitura isolada vai direto, sem lote.
  - Teste de equivalência HTTP × lote com pilha Nest real, para ADMIN, MANAGER, STAFF e VIEWER, cobrindo RBAC (403), dados financeiros ocultados, outra organização (403), sessão revogada (401) e rota fora da lista (400). Rota adicionada ao inventário de permissões.
- **R2 (`begin` + `reads` numa chamada): avaliado e não implementado.** O plano da pergunta depende do contexto de conversa que o `begin` devolve, então só valeria para perguntas sem contexto, com um segundo caminho de código. Isso duplicaria o R1 sem evidência de ganho.
- **Admissão firme (`LUMA_API_ADMISSION_ENABLED`, API).** Substitui o B1 da P2.5, que foi removido.
  - Limite de perguntas ativas por processo, com reserva síncrona no `begin`. Sem vaga, recusa (`api_pressure`) antes de contar a pergunta. Nada passa por tempo esgotado.
  - Teto = teto global ÷ `LUMA_API_REPLICAS`, para não multiplicar o limite entre réplicas.
  - Histerese: entra em pressão após 2 janelas ruins seguidas e sai após 3 boas; no máximo um corte a cada 2 s; recuperação +1 por janela.
  - Sinais: loop da API P99 > 100 ms (critério oficial; saudável < 50 ms) e P95 das rotas essenciais acima de 1,2× a linha de base, que só aprende com pouca Luma ativa, loop saudável e latência dentro do alvo.
  - Liberação no `finish` (sempre fora do limite, chave presa ao usuário), na recusa ou falha do livro, na expiração da concessão (varredura) e no reinício do processo.
- **Etapa B v2:** segue o estado `pressured` da API (com histerese). Sem ele, vale o critério de 100 ms. O event loop do BFF continua como proteção secundária (200 ms).
- **Executor:** variantes `r1`, `adm` e `full` (a referência recebe tudo o que vem antes da evolução medida), perfil `capacity` (100, 200, 300, 400, 500, 700 e 1.000) e `capacity.mjs`, que separa usuários cadastrados, usuários simultâneos, perguntas simultâneas (pico de vagas globais) e vazão por minuto.
- **Worker threads: investigado e não implementado.** O loop da API ficou com P99 ≤ 100 ms em todas as rodadas medidas (máximo 92 ms). O limite observado é a disputa de CPU nos dois núcleos compartilhados, que threads não acrescentam, enquanto duplicariam o Nest e o Prisma por thread.

**Validação:** CI verde, com testes da admissão, do lote (equivalência HTTP), do lote no BFF e de capacidade. 15 execuções no runner, todas com `falhas=0` e sessão equivalente com oito recusas em todas as rodadas. Evidências em `docs/audits/2026/2026-12-21-luma-p26.json`.

**Resultados**
- **Tudo desligado:** equivalente à main.
- **R1:**
  - na 1ª rodada (lote também com 1 leitura), a CPU da API no sustentado subiu cerca de 10% nas duas réplicas, porque o pipeline externo somava ao interno;
  - na 2ª rodada, com o lote só a partir de 2 leituras, **nenhum lote se formou** e a CPU ficou igual (64 → 65% e 65 → 66%).
  - **Conclusão: o R1 não reduz chamadas nesta carga.** Permanece desligado.
- **Admissão firme + v2 (`adm`):** recusas iguais ou maiores (sustentado 2,18% → 3,28% e 5,19% → 5,91%). O painel melhorou na réplica rápida (1.000 usuários: 117/117 → 81/57 ms) e ficou neutro na lenta.
- **P2.6 completa contra a main (4 execuções oficiais):**
  - com 1.000 usuários, a disponibilidade ficou no patamar da referência;
  - com 500 usuários, pior em 3 de 4 (ex.: 2,86/0% → 15,23/0,89%);
  - o painel melhorou na maioria (ex.: 134/238 → 66/72 ms e 160/132 → 120/63 ms);
  - sustentado: CPU de −19% a +5%, indisponibilidade de −0,15 a +1,24 ponto.

**Capacidade operacional comprovada** (pior caso entre 4 execuções de capacidade, critérios oficiais por patamar):

| | Sem recusas (loop ≤ 100 ms) | Abaixo de 10% |
|---|---|---|
| Configuração atual (main) | **300 usuários simultâneos** | **400** |
| P2.6 completa | 200 | 200 (melhor caso 500 e 1.000) |

- Com 300 usuários simultâneos, a referência atendeu cerca de 690 perguntas por minuto, com pico de 5 a 15 perguntas simultâneas.
- Cadastrados (1.000 por organização de teste, 10 organizações) não equivalem a simultâneos.
- A variância entre runners é grande (a referência fez 300/400 numa execução e 500/700 noutra), por isso só o pior caso é declarado.

**Conclusão: NO-GO.** Nenhuma evolução da P2.6 cumpre os critérios para 500 ou 1.000 usuários. O R1 não reduz chamadas nesta carga, e a admissão protege o painel com mais recusas e resultados instáveis. **A capacidade de 1.000 usuários não está comprovada; a capacidade operacional comprovada da configuração atual é de 300 usuários simultâneos sem recusas.** Todas as opções seguem desligadas; só a A1 está ligada, e apenas na homologação.

**Rollback:** remover `LUMA_BATCH_READS`, `LUMA_API_ADMISSION_ENABLED` e `LUMA_GATE_MODE` (nenhuma está ligada em ambiente real) e `LUMA_COMPOSITE_READS` do web da homologação. Não há migração nem mudança de dados.

**Limitações:** o runner compartilhado tem variância alta; não houve ensaio no host da P2.3; a A1 na homologação ainda não teve uso real; liberação por reinício e expiração foi coberta por testes, não por falha provocada sob carga.
- **Revisão Codex da #1433 (2 achados, corrigidos com teste):**
  - a admissão firme se desliga sozinha, com aviso, quando `LUMA_API_REPLICAS > 1`, porque sem roteamento do `finish` para a réplica dona a vaga só voltaria pela expiração; o teto global no Redis continua valendo entre réplicas;
  - `capacity.mjs` invalida o patamar com resposta não-200 (Luma ou painel) ou resultado fora do esperado, e conta a recusa por limite existente (`busy_organization`) como recusa.
  - A capacidade recalculada das 4 execuções com essas validações é idêntica à reportada.

### 16.28. Encerramento do ciclo de escalabilidade da Luma P2 (21/12/2026)

**Estado:** ciclo P2 **concluído em desenvolvimento**, com **NO-GO para ativar as otimizações experimentais**. Nenhuma delas cumpriu os critérios oficiais para 500 ou 1.000 usuários. A capacidade de 1.000 usuários não está comprovada. A P2.7 não foi iniciada.

**Resultados por etapa**

| Etapa | O que foi feito | Resultado medido | Decisão |
|---|---|---|---|
| P2.4 (#1429) | Admissão em duas etapas (A antes do `/me`, B justa por empresa antes do `begin`) | 1.000 usuários: 16,8/18,5% → 24,0/26,2%; painel +90%; etapa B recusou cedo demais (765 de 803 recusas) | NO-GO, fila desligada |
| P2.4.1 (#1430, #1431) | Perfil P2.4 no runner e executor confiável (grupos de processos, prazos, diagnóstico, limpeza só das próprias árvores) | Execuções reprodutíveis com `falhas=0`; interrupção da A1 no WSL não reproduzida | Concluído |
| P2.5 (#1432) | A1 reserva composta; B1 orçamento suave; B2 sinal de pressão; C1/C2 etapa B v2 | A1: −2 chamadas por pergunta e CPU da API −12% no sustentado; B1 se revelou teto suave (ultrapassado 76–94% sob sobrecarga); disponibilidade sem ganho | NO-GO; A1 aprovada só para a homologação |
| P2.6 (#1433) | R1 lote pelo pipeline das rotas; admissão firme com histerese (B1 removido); perfil de capacidade | R1 sem ganho nesta carga; admissão protege o painel com recusas iguais ou maiores; capacidade medida | NO-GO |

**Capacidade comprovada no ambiente de ensaio** (runner GitHub, pior caso entre 4 execuções de capacidade, critérios oficiais por patamar, configuração atual):
- **300 usuários simultâneos sem recusas**, com o loop da API ≤ 100 ms;
- **400 usuários simultâneos abaixo de 10%** de indisponibilidade;
- **cerca de 690 perguntas por minuto** atendidas no patamar de 300 usuários, com 5 a 15 perguntas simultâneas;
- usuários cadastrados (1.000 por organização de teste, 10 organizações) não equivalem a usuários simultâneos.

**Limitações dos testes e diferenças para a infraestrutura real**
- O runner tem 4 núcleos compartilhados: aplicação (API, dois BFFs, PostgreSQL, Redis) em 2 e gerador em 2. A variância entre runners é alta: com o mesmo código, a referência fez de 11% a 27% com 1.000 usuários, por isso só se declara o pior caso.
- Tudo roda em loopback, sem latência de rede, TLS, proxy da Railway nem limites de CPU e memória dos serviços reais. Os números não se transferem diretamente para a homologação ou a produção.
- A carga é sintética (semente 1427, espera de 20 s entre perguntas, chegada inicial em 0–5 s) e dez organizações de teste.
- Não houve ensaio no host da P2.3 nem em infraestrutura equivalente à real.
- A recuperação por reinício, expiração e queda do BFF foi coberta por testes unitários e pela conciliação de vagas ao fim de cada rodada, não por falha provocada sob carga.
- A A1 na homologação ainda não teve uso real observado.

**Recursos experimentais que devem permanecer desligados**

| Variável | Onde | Efeito | Estado exigido |
|---|---|---|---|
| `LUMA_INGRESS_ENABLED` | BFF e API | Fila em duas etapas (P2.4) | Desligada |
| `LUMA_GATE_MODE=v2` | BFF | Etapa B v2 | Desligada (padrão v1) |
| `LUMA_BATCH_READS` | BFF | Lote de leituras (R1) | Desligada |
| `LUMA_API_ADMISSION_ENABLED` | API | Admissão firme | Desligada (desliga sozinha com `LUMA_API_REPLICAS > 1`) |
| `LUMA_COMPOSITE_READS` | BFF | Reserva composta (A1) | **Ligada só no web da homologação**; desligada na produção |

O B1 (`LUMA_API_BUDGET_ENABLED`) foi removido e não existe mais. Em 21/12, a produção não tinha nenhuma variável da Luma, nem `LUMA_CHAT_ENABLED`.

**Monitoramento** (homologação; na produção, só após decisão do proprietário)
- Logs do web: `luma.ask` (status, motivo, latência), `luma.ingress` (só com a fila ligada) e erros `BAD_REQUEST` na reserva. O BFF repete sem `include`; um aumento desses erros indica API desatualizada.
- Métricas da API: P95 das rotas essenciais (painel, financeiro, agenda, O.S.), atraso do event loop (alerta acima de 100 ms) e respostas 5xx.
- Luma: proporção de `unavailable`/`resource_protection`, `reads_limit`, disjuntor e vagas globais ao fim do dia.
- Linha de corte para desfazer a A1: qualquer aumento sustentado de 5xx, `usage_unavailable` ou P95 essencial acima de 1,2× o anterior.

**Ativação** (só por decisão registrada do proprietário, um recurso por vez)
1. API primeiro, sempre na versão que entende o recurso; depois o BFF.
2. Homologação antes de produção, com observação de uso real.
3. Rodar o protocolo oficial e o de capacidade no mesmo host, comparando com a referência.
4. Nunca ligar a admissão firme com mais de uma réplica da API sem liberação coordenada.

**Rollback:** remover a variável do serviço, o que provoca redeploy. A ordem é BFF antes da API. Não há migração nem dado a desfazer. A1 na homologação: remover `LUMA_COMPOSITE_READS` do web.

**Pendências de segurança operacional e recuperação sob carga**
- Liberação coordenada de vagas entre réplicas da API (hoje a admissão firme se desliga nesse caso).
- Ensaio de falha provocada sob carga: matar um BFF e reiniciar a API no meio das perguntas, verificando concessões, `finish` e vagas globais.
- Observação da A1 com uso real na homologação.
- Ensaio em infraestrutura equivalente à real (mesmos limites de CPU e memória, rede da Railway) ou no host da P2.3.

**Critérios objetivos para retomar a otimização**
- Necessidade real: uso medido em homologação ou produção perto de 300 usuários simultâneos na Luma, ou exigência comercial registrada acima disso.
- Ambiente de ensaio estável: variância da referência entre execuções de no máximo 5 pontos percentuais no patamar de 1.000 usuários, ou host dedicado.
- Hipótese com ganho esperado mensurável antes de implementar, por exemplo redução do custo de API por pergunta comprovada em perfil, ou mais capacidade de processamento na API.
- Critérios de aprovação inalterados: 1.000 usuários abaixo de 10% em toda execução, 500 usuários com 0%, primeiro minuto abaixo de 10%, sustentado abaixo de 2%, painel até a referência +20%, loop da API P99 ≤ 100 ms, cotas conciliadas e memória ≤ 1,2× a inicial.

### 16.29. F2 · Lote 7.1 — Integridade e evolução financeira (22/12/2026; PR #1435, rascunho)

**Pagamentos parciais (aprovado pelo responsável em 22/12).**
- A regra de valor exato (desde 15/08/2026) foi trocada por: uma cobrança aceita vários pagamentos; cada um vai de 1 centavo até o saldo restante. Acima do saldo → `PAYMENT_AMOUNT_EXCEEDS_BALANCE`.
- A cobrança fica pendente (ou vencida) até o saldo chegar a zero; o pagamento que zera o saldo marca PAID e `paidAt`. Novo pagamento manual numa cobrança paga → `CHARGE_ALREADY_PAID`; repetição do provedor pela mesma referência continua idempotente.
- Idempotência por chave (mesma chave = mesma resposta); parcelas reais usam chaves diferentes. Concorrência: a baixa é condicionada à versão da cobrança (`updatedAt`), e cada parcial muda a versão — duas baixas de 600 numa cobrança de 1.000 deixam uma só.
- Cancelamento de cobrança com pagamento → `CHARGE_HAS_PAYMENTS`. Alterar o valor para igual ou abaixo do já pago → `CHARGE_AMOUNT_BELOW_PAID`.
- Estorno do provedor continua por pagamento e limitado a ele; afeta o caixa sem reabrir a dívida (regra existente, mantida).
- Rastreabilidade: cada pagamento gera lançamento no razão de recebimentos e evento na linha do tempo, com `settlesCharge` indicando a quitação.
- Indicadores: "a receber" e "vencido" passam a somar saldos (não o valor bruto das cobranças pagas em parte); "recebido" soma pagamentos menos estornos ativos.
- Limitação conhecida: a mensagem de confirmação por WhatsApp usa uma chave por cobrança; só o primeiro pagamento parcial envia mensagem.

**Compras → contas a pagar (decisão).**
- Auditoria: o recebimento já é idempotente (`entryKey`), único por NF-e e limitado ao pedido; a ordem pode ser cancelada enquanto nada foi recebido. Por isso a obrigação nasce **no recebimento, pelo valor recebido**, não na criação da ordem.
- Condição na compra: `PREPAID` (já paga, nunca gera obrigação) ou `ON_RECEIPT` (parcelas 1–60, primeiro vencimento 0–365 dias após o recebimento, intervalo 1–180 dias). Sem condição, nada é gerado (compras antigas inalteradas).
- Chave `purchase-receipt:<recebimento>` por parcela (`TreasuryPayable_batch_key`) e vínculo `purchaseReceiptId`: recebimento repetido, concorrente ou parcial não duplica a obrigação. Vencimentos civis no fuso da empresa.
- O lançamento só ocorre com a escrita da tesouraria liberada. Enquanto o portão está fechado, a compra guarda a condição e a tela informa que a conta ainda não foi lançada. Recebimentos feitos com o portão fechado não geram obrigação retroativa (exigirá rotina revisada).

**Tesouraria.** A recusa de novos lançamentos (403 "Tesouraria em conferência…") é o portão de liberação versionado (`TREASURY_WRITE_RELEASE_ENABLED = false` na API e no BFF), não um defeito. Não foi alterado. Entradas, saídas, saldos, baixas parciais de contas a pagar, estornos (só ADMIN, uma vez), idempotência, papéis e isolamento foram validados no serviço com banco isolado. Liberar exige aprovação do responsável (medição, ciclo de vida, integração com origens e QA autenticado).

**O.S. pela API.** A O.S. era gravada e a resposta voltava 503 porque o enfileiramento do WhatsApp (desativado) lançava erro depois do commit. O enfileiramento das mensagens de O.S. criada/concluída passou a ser isolado e registrado em log (`service_order_whatsapp_enqueue_failed`); a criação responde 201.

**Validação.** Banco isolado: 8 suítes, 42 testes (pagamentos parciais, compras → contas a pagar, tesouraria, compras, auditoria financeira, pedidos, reposição, devoluções). Interface e API na pilha descartável: parcial pelo diálogo, bloqueio acima do saldo, condição na compra, O.S. criada, isolamento (404) e VIEWER (403).


### 16.30. F2 · Lote 8 — Ordens de Serviço e Agenda (23/12/2026; PR #1435, rascunho)

**Auditoria (código `6345bb2`, pilha descartável e leitura do código).** Defeitos confirmados:
- Agenda: marcar durante a ausência registrada, fora da jornada ou no intervalo era aceito. A jornada e as ausências só alimentavam a leitura de disponibilidade.
- A capacidade diária de visitas era só informativa.
- Remarcar com término antes do início respondia 500.
- Confirmar visita com WhatsApp desativado respondia 503 depois de gravar a confirmação.
- Remarcar um horário cancelado para o mesmo cliente e responsável era recusado (400), porque a chave derivada repetia a do agendamento cancelado.
- O.S.: prioridade, prazo, motivo do cancelamento e resumo da conclusão eram enviados pela tela e aceitos pelo DTO, mas descartados pelo serviço.
- O.S.: início e fim reais não eram gravados pela edição.
- O.S. concluída ou cancelada deixava a visita vinculada em aberto, ocupando o horário.
- A cobrança automática nascia com vencimento "agora" e aparecia vencida logo após a conclusão.
- Automação e mensagens depois da conclusão podiam devolver erro com a O.S. já concluída.
- Se a cobrança falhava, a repetição não a criava.

Já correto, mantido sem alteração:
- conflito de horário por responsável (restrição do banco);
- isolamento entre empresas;
- papéis (VIEWER sem escrita);
- liberação automática das peças reservadas sem consumo ao concluir ou cancelar a O.S. (gatilho do banco);
- visões dia, semana e mês.

**Decisões e correções.**
- Disponibilidade real ao marcar e remarcar com responsável. Considera a jornada semanal (incluindo intervalos), as ausências e a capacidade diária de visitas. Os códigos de recusa são `APPOINTMENT_OUTSIDE_AVAILABILITY` (motivos INACTIVE, ABSENCE e OFF_HOURS) e `APPOINTMENT_CAPACITY_REACHED`.
- Pessoa sem jornada configurada não é restringida (comportamento anterior). Visita sem responsável continua aceita, para a fila de triagem.
- ADMIN e MANAGER podem confirmar a exceção ("Marcar mesmo assim"), registrada na auditoria (`availabilityOverride`). STAFF e pessoa inativa não têm exceção.
- Remarcação: o intervalo final é validado (`APPOINTMENT_INVALID_INTERVAL`) e a própria visita não conta na capacidade. A chave derivada usa uma janela de 10 minutos e nunca devolve um agendamento cancelado.
- O.S.: prioridade (1–5), prazo, motivo do cancelamento (obrigatório, mínimo de 3 caracteres; `SERVICE_ORDER_CANCELLATION_REASON_REQUIRED`) e resumo da conclusão passam a ser gravados. Início e fim são registrados nas transições.
- A visita vinculada em aberto acompanha a O.S. na mesma transação: vira concluída com a O.S. concluída e cancelada com a O.S. cancelada, o que libera o horário.
- A cobrança automática usa a regra da geração manual: o vencimento da O.S., se futuro, ou hoje + 3 dias. A repetição da conclusão completa a cobrança de forma idempotente.
- Notificações e automações depois do commit (confirmação de visita, mudança de status, conclusão da O.S.) viram log estruturado (`*_failed`) e não devolvem erro.
- Materiais: a tela explica que as peças sem consumo confirmado voltam ao estoque no encerramento (regra existente).
- Celular: os quatro indicadores da agenda ficam numa linha compacta. A página do dia caiu de 3484 px para 2957 px a 390 px de largura.
- Limitação: séries recorrentes ainda verificam só os conflitos, não a jornada.

**Pendências financeiras do Lote 7.1.**
- Regularização das contas a pagar de recebimentos feitos com a tesouraria fechada (`/commerce/purchase-payables/regularization`, somente ADMIN):
  - a prévia lista recebimentos e parcelas, com vencimentos contados da data original do recebimento;
  - aplicar é recusado com `TREASURY_RELEASE_CLOSED` enquanto o portão estiver fechado;
  - liberado, aplica sob trava do pedido, com a mesma chave por recebimento e parcela, sem duplicar mesmo em chamadas simultâneas.
- O portão continua fechado (`TREASURY_WRITE_RELEASE_ENABLED = false`).
- Recibo por pagamento: cada pagamento gera sua própria mensagem. Um pagamento parcial informa o valor recebido e o saldo; o pagamento que quita a cobrança informa a quitação.
- Revisados sem mudança de regra:
  - estornos: por pagamento, sem reabrir a dívida;
  - pagamentos parciais e conciliação: suítes do Lote 7.1 reexecutadas.

**Validação.** Banco isolado: 10 suítes e 52 testes, todos aprovados (O.S. e Agenda, séries, pagamentos parciais, tesouraria, compras → contas a pagar e regularização, pedidos, reposição, devoluções). CI: API com 2585 testes unitários e 346 de integração; web com 263 arquivos e 2415 testes. Pilha descartável: fluxos pela API e pela interface com ADMIN, MANAGER, STAFF, VIEWER e empresa B, desktop e celular, temas claro e escuro.

### 16.31. F2 · Lote 9 — Equipe e operação integrada (23/12/2026; PR #1435, rascunho)

**Auditoria (código `e57dc43`, `audit/f2-l9-antes`).**
- Séries recorrentes aceitavam visitas fora da jornada, em ausência e acima da capacidade (pendência do Lote 8).
- A capacidade diária era conferida fora da transação. Marcações simultâneas podiam, em tese, passar juntas na última vaga.
- Desligar uma pessoa só era bloqueado por O.S. ativa: as visitas futuras ficavam presas à pessoa inativa (7 visitas no teste).
- Não havia transferência de responsabilidades. A mensagem pedia "reatribua", mas era preciso editar cada O.S. e cada visita.
- Registrar uma ausência sobre visitas já marcadas não avisava nada.
- O resumo da equipe não mostrava trabalho sem responsável.
- `GET /people/:id` de outra empresa respondia 200 vazio, sem vazar dados, e carregava todo o histórico da pessoa.
- Já corretos, mantidos:
  - edição simultânea de O.S. e de visita (409 para a segunda);
  - papéis (STAFF e VIEWER sem escrita na Equipe);
  - isolamento entre empresas;
  - proteção do último administrador;
  - leitura de disponibilidade por jornada e ausência.

**Decisões e correções.**
- Séries: prévia, criação e reagendamento das próximas visitas usam as mesmas validações da visita individual (jornada com intervalos, ausências, capacidade).
  - A prévia mostra o motivo por visita.
  - A recusa lista as posições afetadas.
  - A exceção de ADMIN/MANAGER fica na auditoria da série.
- Concorrência: criar e remarcar travam o responsável (`FOR NO KEY UPDATE`, a mesma trava das séries) e reconferem a capacidade na transação.
- Transferência de responsabilidades (`/people/:id/responsibilities`, somente ADMIN):
  - a prévia mostra O.S. em aberto e visitas futuras, com o motivo quando a visita não cabe no destino (conflito, ausência, jornada, capacidade);
  - a transferência trava as duas pessoas e só move itens ainda com a origem e em aberto;
  - visitas que não cabem só ficam "sem responsável" (triagem) se isso for pedido; caso contrário, nada muda (`RESPONSIBILITY_TRANSFER_BLOCKED`);
  - cada item gera evento `RESPONSIBILITY_TRANSFERRED` na linha do tempo e há auditoria `RESPONSIBILITIES_TRANSFERRED`;
  - o histórico (O.S. concluídas) permanece com quem fez.
- Desligamento:
  - Extensão de regra existente (justificativa: atividades pendentes não podem ser perdidas). Visitas futuras também bloqueiam, com o código `PERSON_HAS_PENDING_RESPONSIBILITIES`.
  - A tela leva à transferência.
- Ausência registrada sobre visitas já marcadas:
  - Não remarca nem cancela sozinha, para manter a decisão com a equipe.
  - A API devolve as visitas afetadas, a tela avisa e o resumo conta `appointmentsInAbsenceCount`.
- Equipe ("Pede ação agora"), só com dados reais da API e sem itens zerados:
  - O.S. sem responsável (com atrasadas, abrindo a lista filtrada);
  - visitas sem responsável;
  - visitas durante ausência;
  - pessoa inativa com pendências;
  - capacidade cadastrada ultrapassada;
  - O.S. atrasadas por pessoa.
- `GET /people/:id` de outra empresa responde 404; o histórico é limitado a 50 eventos.
- Sem mudança:
  - O.S. sem responsável mantém a situação (`ASSIGNED` não volta para `OPEN`; a transição não existe e mudar exigiria aprovação).
  - O resumo da equipe continua só para ADMIN. Liberar para gestores é sugestão pendente de aprovação.
- Os dois pontos acima foram aprovados e aplicados em 23/12 (ver §16.32).

**Validação.**
- Banco isolado: 11 suítes e 58 testes, todos aprovados, incluindo a nova `team-operations`:
  - séries (validações e exceção auditada);
  - corrida de 3 marcações na última vaga (1 aceita);
  - ausência sobre visitas;
  - transferência bloqueada e com triagem;
  - 2 transferências simultâneas sem duplicar movimentos;
  - desligamento;
  - isolamento.
- CI: API com 2589 testes unitários e 346 de integração; web com 264 arquivos e 2419 testes.
- Pilha descartável (`audit/f2-l9-depois`):
  - desktop 1440, tablet 820 e celular 390, temas claro e escuro;
  - perfis ADMIN, MANAGER, STAFF e empresa B;
  - sem rolagem horizontal.

### 16.32. F2 · Ajustes do Lote 9 e Lote 10 — Clientes, fornecedores e relacionamento (23/12/2026; PR #1435, rascunho)

**Ajustes aprovados do Lote 9 (commits `44fa4b5` e `f76e4fd`).**
- Resumo da equipe liberado para gestores (`GET /people/operational-summary`, ADMIN e MANAGER).
  - Para o gestor, a API retira as observações de carga, o motivo das ausências e as notas de risco. A informação financeira segue a matriz atual (gestor já lê o Financeiro).
  - A tela Pessoas usa a nova permissão `people:read`. Cadastrar, editar, convites, jornada e transferência continuam só para ADMIN.
  - A consulta de disponibilidade da agenda por pessoa continua só para ADMIN.
- O.S. que perde o responsável volta para aberta.
  - Vale para a edição da O.S. e para a transferência com triagem. Só `ASSIGNED` volta para `OPEN`; O.S. em execução ou concluída não retrocede.
  - O histórico registra a situação anterior e a nova.
- O bloqueio de desligamento com pendências foi mantido.

**Auditoria do Lote 10 (código `44fa4b5`, `audit/f2-l10-antes`).**
- Clientes:
  - telefone e e-mail repetidos já eram recusados, mesmo com outra formatação ou maiúsculas;
  - o mesmo CPF/CNPJ era aceito em dois clientes;
  - não havia conferência dos dígitos do CPF/CNPJ nem do tamanho do telefone;
  - não havia como encontrar possíveis duplicados.
- Fornecedores:
  - CNPJ inválido era aceito; telefone ficava gravado com a máscara;
  - não havia detalhe nem edição (para corrigir ou desativar um fornecedor);
  - papéis e isolamento corretos.
- Relacionamento:
  - o histórico do cliente não trazia pedidos de venda;
  - não havia um resumo do que pede ação (cobrança vencida, O.S. sem responsável, venda sem entrega ou sem cobrança);
  - O.S. e visitas no detalhe não abriam o registro;
  - telefone exibido sem máscara.
- Desempenho: histórico do cliente em cerca de 25 ms e resumo em cerca de 20 ms nos dados de teste.

**Correções (reaproveitando as estruturas existentes).**
- Validação de documentos e telefones em um só módulo (`common/br-documents.ts`), usado por clientes e fornecedores.
- Clientes:
  - CPF/CNPJ com dígitos conferidos e único por empresa, na criação e na edição;
  - telefone com DDD (10 a 15 dígitos) e único também na edição;
  - `GET /customers/duplicates` (ADMIN e MANAGER) agrupa possíveis duplicados por documento e por nome. Mostra só o final do telefone e se há e-mail, nunca o documento ou o telefone completo.
- Histórico do cliente (`/customers/:id/workspace`):
  - últimos pedidos de venda, com a situação da cobrança;
  - bloco `pending`: cobranças vencidas (valor oculto para quem não lê o Financeiro), O.S. abertas e sem responsável, próxima visita, vendas aguardando entrega e vendas entregues sem cobrança.
- Tela do cliente: seção "Pede ação", pedidos de venda, O.S. e visitas que abrem o registro, telefone com máscara.
- Fornecedores:
  - detalhe com produtos, últimas compras e compras em aberto;
  - edição com controle de concorrência (409 para a segunda edição);
  - documento só pode ser informado se estiver vazio;
  - desativar bloqueia novas compras (regra existente) e a tela mostra "inativo".

**Sem mudança (propostas para aprovação).**
- Ocultar CPF/CNPJ para perfis Leitura e Operador (hoje o perfil Leitura vê o documento).
- Ferramenta para unir clientes duplicados. Hoje: editar e desativar o duplicado.
- Consulta da linha do tempo do cliente por campo JSON: rápida nos dados de teste; acompanhar em volumes reais antes de criar índice.

**Validação.**
- Banco isolado (`audit/f2-l10-depois`): 12 suítes e 64 testes aprovados, incluindo a nova `relationship` e a reabertura da O.S.
- CI: API com 2589 testes unitários e 346 de integração; web com 266 arquivos e 2424 testes.
- API na pilha descartável:
  - duplicidades e validações recusadas na criação e na edição;
  - relatório de duplicados (STAFF recebe 403);
  - histórico com vendas e pendências (Leitura sem valores, empresa B com 404);
  - gestor lê o resumo da equipe sem observações; O.S. sem responsável volta para aberta.
- Telas em 1440, 820 e 390, temas claro e escuro, perfis ADMIN, MANAGER, STAFF e VIEWER, sem rolagem horizontal.
- Imagens enviadas na conversa (o envio privado ao Notion segue bloqueado, 403).

### 16.33. F2 · Complemento do Lote 10 e Lote 11 — Automações, notificações e central de atividades (23/12/2026; PR #1435, rascunho)

**Complemento do Lote 10 (aprovado em 23/12; commits `7ef6a3d`, `f32423f`, `b4acca3`).**
- CPF/CNPJ por papel, na API e na tela:
  - número completo só para ADMIN e MANAGER, os mesmos papéis que leem o Financeiro;
  - Operador e Leitura recebem o número mascarado, com os dois últimos dígitos (ex.: `***.***.***-05`), na lista, na ficha, no histórico do cliente e nas respostas de criação e edição;
  - quem não lê o documento pode informá-lo num cadastro que ainda não tem, mas não pode trocá-lo nem apagá-lo (`CUSTOMER_DOCUMENT_FORBIDDEN`); na tela, o campo fica bloqueado e nunca é reenviado;
  - a conversa do WhatsApp deixou de carregar o documento do cliente;
  - a auditoria da edição registra quais campos mudaram, nunca o documento.
- Unificação de clientes duplicados (só ADMIN):
  - prévia mostra o que muda de dono (O.S., agenda, cobranças, vendas, orçamentos, faturas, notas em preparo, conversas, mensagens e histórico), o que completa o cadastro principal e o que impede;
  - CPF/CNPJ diferentes bloqueiam a unificação (provavelmente são pessoas diferentes);
  - a confirmação exige as versões vistas na prévia (409 se alguém editou depois) e trava os dois cadastros na mesma ordem, o que serializa unificações cruzadas;
  - orçamentos mudam antes das O.S. e das cobranças, então os gatilhos que protegem o vínculo comercial continuam valendo;
  - nada é apagado: o duplicado fica inativo, aponta para o principal (`mergedIntoId`, `mergedAt`), recebe uma nota e não pode ser reativado (verificação na aplicação e restrição no banco);
  - fica um evento `CUSTOMER_MERGED` no histórico e uma auditoria sem dados pessoais;
  - repetir a mesma unificação devolve o resultado sem mexer em nada;
  - na tela: "Possíveis duplicados" na carteira (gestor e administrador), prévia e confirmação; a ficha do duplicado leva ao cliente principal.
- Telefone compartilhado:
  - a unicidade obrigatória foi trocada por alerta com confirmação: a API devolve quem já usa o número (`CUSTOMER_PHONE_SHARED`) e a tela pergunta antes de salvar com `allowSharedPhone`;
  - o índice único virou índice comum equivalente, porque a busca do WhatsApp por telefone continua precisando dele (não é índice novo);
  - mensagem recebida de um número usado por mais de um cliente ativo fica para triagem, em vez de cair num cliente qualquer.
- Cadastros antigos:
  - reenviar o documento antigo, mesmo que não passe na conferência atual, não bloqueia a edição dos outros campos;
  - telefone e documento só são conferidos quando mudam;
  - documentos repetidos antigos aparecem nos possíveis duplicados, sem bloqueio retroativo.
- Nenhum índice novo.

**Auditoria do Lote 11 (código `f32423f`, `audit/f2-l11-antes`).**
- Medição na pilha descartável (22 empresas, Postgres e Redis isolados, pilha parada por 120 s):
  - 23,4 transações/s no banco, 1,8% de CPU da API, 183 MB de memória, 8 comandos/s no Redis;
  - quase toda a carga vinha do executor de ações: a cada cerca de 10 s, ele carregava os candidatos de todas as empresas (8 consultas por empresa), inclusive das que estão em modo manual, onde nunca age;
  - a fila de saída (Outbox) faz 1 leitura por segundo; com a tabela pequena, o banco escolhe leitura sequencial, o que é esperado.
- Notificações:
  - "Nova O.S." e "Novo cliente" iam para quem tinha acabado de criar; quem recebia a O.S. não era avisado;
  - nenhuma visita atribuída, confirmada ou com falta gerava aviso: a aba "Atendimentos" da central ficava sempre vazia;
  - notificações financeiras continuavam visíveis depois que o papel deixava de ler o Financeiro (a regra existia, mas não estava ligada);
  - a API já tinha "marcar todas como lidas", mas a central não oferecia.
- Já corretos: idempotência por `eventKey` (repetir não duplica), isolamento entre empresas (404), crescimento por operação (1 evento de histórico por edição de cliente), avisos de bloqueio do executor já limitados a 1 por hora e por item (Lote 6).
- Automações configuráveis: não há tabela de regras no esquema atual. As rotas respondem vazio ou "indisponível", sem custo de banco. Implementar regras é um projeto próprio, a decidir.

**Correções.**
- Avisos para quem recebe o trabalho (`notifyPerson`), nunca para quem fez a própria ação nem para pessoa sem usuário ativo:
  - "O.S. atribuída a você", na criação e na troca de responsável;
  - "Visita atribuída a você", "Visita confirmada" e "Cliente não compareceu", para quem atende;
  - "Trabalho transferido para você", um aviso só por transferência (não um por item);
  - os atalhos abrem o registro (a agenda ganhou o atalho `/appointments?appointmentId=`); os avisos entram em "Atendimentos".
- Fim dos avisos "Novo cliente" e "Nova O.S." para quem criou.
- Notificações financeiras filtradas pelo papel atual na lista, no contador e em "marcar todas" (proposta P6 ligada; nada é apagado).
- Central de atividades: "Marcar todas como lidas" (a pendência de origem continua em "Exigem ação").
- Executor: o ciclo automático não varre empresas em modo manual (uma consulta por ciclo decide quais varrer). A execução pedida pela própria empresa continua igual.

**Resultado (código `ddfdca6`, `audit/f2-l11-depois`, mesma pilha e mesmo roteiro).**
- Pilha parada: 1,4 transação/s (antes 23,4, cerca de 94% a menos), CPU da API 0,2% (antes 1,8%), memória e Redis estáveis.
- O.S. atribuída ao operador: o aviso chega ao operador e não ao administrador que criou.
- Visita atribuída e confirmada: os dois avisos chegam a quem atende, na aba "Atendimentos".

**Validação.**
- Banco isolado: 14 suítes e 80 testes aprovados, incluindo:
  - `relationship`: documento por papel, cadastros antigos, unificação completa, unificações cruzadas;
  - `quote-order`: unificação do cliente de um orçamento convertido, com O.S. e cobranças;
  - `notifications-relevance`: destinatário certo, repetição, papel, isolamento.
- CI: API com 2594 testes unitários e 346 de integração; web com 268 arquivos e 2431 testes; esquema sem divergência das migrações.
- Telas: central de atividades em 1440, 820 e 390, temas claro e escuro, ADMIN e STAFF; possíveis duplicados, prévia da unificação e confirmação de telefone compartilhado.
- Imagens enviadas na conversa (o envio privado ao Notion segue bloqueado, 403).

**Para decidir.**
- Regras de automação configuráveis (hoje não existem no esquema).
- Política de retenção para notificações lidas e eventos de saída já processados. Hoje nada é apagado; o crescimento medido é pequeno e não pede ação agora.

### 16.34. F2 · Lote 12 — Administração, configurações, segurança e integrações (23/12/2026; PR #1435, rascunho)

**Auditoria (código `778ccb9`, `audit/f2-l12-antes`).**
- Matriz de acesso da API por papel (ADMIN, MANAGER, STAFF, VIEWER) em 20 leituras administrativas, conferida com as telas.
- Defeitos:
  - `GET /commercial/context` respondia 500 para gestor, operador e leitura quando várias pessoas abriam o sistema ao mesmo tempo numa empresa ainda sem assinatura: a assinatura FREE era criada em paralelo e a segunda gravação violava a chave única;
  - Meu perfil lia o resumo da equipe, que operador e leitura não podem ler (403), e o "Contexto operacional" ficava sempre indisponível para eles;
  - não havia como encerrar sessões nem trocar a senha logado. "Sair" só apagava o cookie: um token copiado continuava válido até expirar (7 dias);
  - a área sem permissão abria uma tela solta, sem menu, como se o sistema tivesse saído do ar;
  - "Conexões e integrações" não mostrava situação nenhuma ("acompanhada na integração") e o resumo administrativo da API respondia "não avaliado", embora os dados existissem (falhas do WhatsApp, entregas de webhook, configuração dos provedores).
- Consistência tela × API: 29 pares de permissão e rota conferidos. Uma única diferença: excluir cobrança é só do administrador na tela, mas a API aceita gestor (a tela é mais restrita; fica como proposta).
- Já corretos:
  - limites entre empresas: a empresa B não lê membros nem auditoria da A;
  - planos e módulos: direitos por papel e situação da assinatura coerentes;
  - leituras administrativas rápidas (4 a 12 ms nos dados de teste).
- Custo medido: cada `/me` gera cerca de 17 transações no banco, e o BFF valida a sessão com `/me` em cada requisição (com deduplicação das chamadas simultâneas). Mudar exige decidir quanto atraso de revogação é aceitável (ver propostas).

**Correções.**
- Assinatura FREE sem corrida: a segunda gravação relê a assinatura que venceu.
- `GET /people/me/operational-summary` (todos os papéis): resumo só da própria pessoa, sem observações administrativas para quem não é ADMIN. O perfil passou a usá-lo.
- Segurança da conta em Meu perfil:
  - "Encerrar sessões em todos os aparelhos" (`POST /auth/sessions/revoke-all`) incrementa a versão da sessão e invalida todos os tokens;
  - "Trocar senha" (`POST /auth/change-password`) confere a senha atual e recusa a mesma senha; conta sem senha (Google) recebe orientação;
  - nos dois casos a pessoa entra de novo, há auditoria `SESSIONS_REVOKED` / `PASSWORD_CHANGED` sem dados sensíveis e limite de 5 tentativas por minuto.
- Área sem permissão: a recusa aparece dentro do layout, com orientação para pedir acesso a um administrador.
- Integrações com situação real (resumo administrativo, últimos 7 dias, só contagens e configuração presente ou ausente):
  - WhatsApp, Webhooks, Assinatura (Stripe), E-mail e Entrar com Google, cada um como conectado, pede atenção, não configurado ou desligado;
  - cada item traz o motivo e onde resolver: reprocessar eventos do WhatsApp, entregas de webhook com falha no cockpit, assinatura;
  - o mapa de conexões mostra esses estados; continua sem conectar ou testar credenciais.
- Contrato automatizado tela × API (`rbac-api-consistency.test.ts`): cada permissão da interface com os papéis da rota que ela libera; diferenças só entram listadas com motivo e sempre mais restritas na tela.

**Evolução futura registrada.**
- Automações configuráveis: regras por evento (gatilho, condições, ações), com execução assíncrona, idempotente e com limite por empresa. Hoje não há tabela de regras; as rotas existentes respondem vazio, sem custo.
- Retenção de dados: proposta por categoria em `docs/product/PROPOSTA_RETENCAO_DADOS.md`, sem nenhuma exclusão automática implementada.

**Propostas para decisão.**
- Alinhar `DELETE /finance/charges/:id` ao administrador, como a tela.
- Microcache de sessão no BFF (ex.: 5 s por token) para reduzir as cerca de 17 transações por requisição; em troca, a revogação de sessão passaria a valer com até 5 s de atraso.
- Sessões por aparelho (listar e encerrar uma a uma) exigem guardar sessões no banco; hoje o token não tem estado e só é possível encerrar todas.

**Validação.**
- Banco isolado: 15 suítes e 83 testes aprovados, incluindo `account-security`: sessões, troca de senha e assinatura criada uma só vez com 6 acessos simultâneos.
- Pilha descartável (`audit/f2-l12-depois`):
  - `/commercial/context` com 200 para os quatro papéis;
  - token encerrado passa a receber 401;
  - perfil do operador com contexto operacional;
  - recusa dentro do layout;
  - integrações com estado.
- Telas: 7 áreas por papel em 1440; perfil, configurações, plano e auditoria em 390 e no tema claro.
- CI (`aa29b2d`): API com 2594 testes unitários e 346 de integração; web com 270 arquivos e 2466 testes, incluindo os contratos novos de permissões e do Lote 12.
- Imagens enviadas na conversa (o envio privado ao Notion segue bloqueado, 403).


### 16.35. F2 · Lote 12.1 — Segurança, sessões e desempenho (23/12/2026; PR #1435, rascunho)

**Permissões.**
- `DELETE /finance/charges/:id` passa a exigir administrador, igual à tela. A exclusão física continua desativada (405): o caminho real segue sendo o cancelamento, com as proteções financeiras do Lote 7.1 intactas.
- Consistência tela × API: os 31 pares conferidos coincidem; a lista de diferenças conhecidas ficou vazia, e o teste falha se uma nova aparecer.
- Auditoria: gestor recebe 403 na exclusão; antes recebia 405.

**Sessões por aparelho (PostgreSQL; Redis sem mudança).**
- Tabela nova `UserSession`: aparelho, criação, último acesso, validade e encerramento. Migração `20270106090000_user_sessions`, somente aditiva.
- Cada entrada cria uma sessão, e o token passa a carregar o identificador dela (`sid`).
- O último acesso é gravado no máximo a cada 5 minutos, na mesma consulta que valida a sessão.
- Meu perfil › Segurança da conta lista as sessões abertas ("Chrome no Windows · Este aparelho", entrada e último acesso), com Encerrar e Sair deste aparelho, sempre com confirmação.
- "Sair da conta" agora encerra a sessão no servidor (`POST /auth/logout`) antes de apagar o cookie. Na auditoria, o mesmo token passa a receber 401 logo depois.
- "Encerrar todas" e a troca de senha continuam revogando tudo (`sessionVersion`) e também marcam as sessões como encerradas.
- Isolamento e concorrência:
  - encerrar a sessão de outra conta responde 404;
  - dois encerramentos simultâneos produzem um só registro;
  - uma sessão vencida é recusada.
- Tokens antigos, sem `sid`, continuam válidos até expirar, e "Encerrar todas" também os derruba. A tela avisa quando o aparelho atual é um desses.
- Revogação imediata: nenhum cache foi colocado na validação.

**Desempenho (pg_stat_statements, mesma máquina; antes `c888c2a`, depois `7dc41b5`).**

| Requisição | Consultas antes → depois | Média | p95 | CPU da API por requisição |
|---|---|---|---|---|
| API /me | 5,1 → 2 | 6,0 → 3,3 ms | 12,7 → 6,9 ms | 5,7 → 2,4 ms |
| API /customers | 4 → 3 | 4,5 → 3,6 ms | — | 4,6 → 3,5 ms |
| BFF customers.list | 9,1 → 5 | 15,1 → 10,6 ms | — | 11,7 → 9,7 ms |
| BFF lote de 4 consultas | 18,1 → 11,2 | 21,8 → 15,7 ms | 34,1 → 34,3 ms | 24,8 → 17,3 ms |

- Memória da API: 184–208 MB depois, contra 187 MB antes. Varia com o aquecimento, sem tendência de alta.
- Origem das "17 consultas": a estimativa vinha do pg_stat_database. Com contagem exata, o lote de 4 fazia 18:
  - a validação da sessão em cada chamada (usuário e pessoa);
  - o /me do BFF (usuário com a senha, pessoa e empresa);
  - o ActiveUserGuard repetindo a leitura do usuário.
- Correções, sem cache:
  - a validação virou uma consulta;
  - o /me virou uma consulta e deixou de ler o hash da senha;
  - o ActiveUserGuard não repete a leitura quando a validação já foi feita.
- Cache avaliado e não adotado: um microcache no BFF atrasaria a revogação. Fica como proposta, que depende de aprovação.

**Retenção.**
- Configurações › Retenção de dados (`/settings/retention`, só administrador, `GET /organization-settings/retention-report`) mostra, por categoria, o volume e quantos registros seriam elegíveis pela proposta de `PROPOSTA_RETENCAO_DADOS.md`.
- O relatório é somente leitura: o serviço não apaga, não altera e não anonimiza nada, e um teste confere isso.
- Gestor vê a área como Acesso restrito.

**Consolidação.**
- Migrações da PR, todas novas:
  - `20270104090000_purchase_payment_terms`: colunas opcionais, CHECK e FK;
  - `20270105090000_customer_shared_phone_and_merge`: troca o índice único do telefone por um comum. O `CREATE INDEX` não é concorrente e bloqueia a escrita em clientes por instantes, por isso deve rodar fora do pico;
  - `20270106090000_user_sessions`.
- Nenhuma migração existente foi alterada.
- Atualização de uma instalação anterior, em Postgres isolado:
  - aplica as 135 migrações da main `3b4dd62` e grava dados antigos (CPF que não passa na conferência atual, telefone com máscara, cliente inativo, cobrança);
  - depois aplica as 3 migrações da PR;
  - resultado: diferença zero para o esquema da PR; os dados foram preservados; telefone compartilhado é aceito; reativar um cliente unificado é bloqueado pelo banco.
- Testes:
  - specs de banco: 15 suítes e 87 testes, com sessões, concorrência, isolamento, /me sem senha e relatório por empresa;
  - CI completa na PR;
  - contrato `F2Lote121.contract.test.ts`.

### 16.36. F2 · Lote 13 — Auditoria integrada, estabilização e preparação para publicação (23/12/2026; PR #1435, rascunho)

Último lote de desenvolvimento da PR. Nenhuma funcionalidade nova. Roteiro de publicação, backup, recuperação e volta em `docs/product/PUBLICACAO_F2.md`.

**Escopo da publicação.**
- Produção: `e84109a` (07/12).
- Ao publicar, saem juntos 811 commits da `main` ainda não publicados e os 73 da PR, com 9 migrações novas (6 da `main` e 3 da PR).
- A tesouraria segue bloqueada.

**Defeitos encontrados e corrigidos.**
1. **Ensaio de promoção vermelho.** Três expectativas desatualizadas, nenhuma falha do produto:
   - o número de migrações novas estava fixo em 6 e agora é calculado;
   - o ensaio recusava o pagamento parcial aprovado no Lote 7.1. Agora aceita uma parte, recusa o que passa do saldo e quita o restante, nas duas versões;
   - a abertura do resumo da equipe para gestor (ajuste aprovado no Lote 9) passou a constar nominalmente. Qualquer outra abertura continua reprovando.
2. **Compatibilidade entre publicações (alta, corrigida).**
   - Com a Web antiga e a API nova (os minutos entre publicar uma e outra), `finance.charges.list` respondia 500. O cliente embutido na cobrança trazia `mergedIntoId`/`mergedAt` (Lote 10), e a Web antiga valida com esquema estrito.
   - Correção: os campos de unificação saem da resposta enquanto são nulos (`CustomerMergeShapeInterceptor`, mesmo princípio do interceptor de O.S.).
   - O ensaio seguinte passou nas três combinações: Web e API antigas, Web antiga com API nova, e Web e API novas.
3. **Conferência de sessão do teste de escala.** Exigia igualdade exata e não conhecia a marca `activeVerified` do Lote 12.1. Ajustada; as recusas voltaram a ser testadas na candidata.

**Ensaio de promoção (verde, `e99982c7` sobre `e84109a`, banco de 2 GB com 1 milhão de eventos).**
- Backup e restauração conferidos em 102 a 111 tabelas.
- As 9 migrações levaram 51 ms de banco com a versão antiga no ar (0 falhas, pior resposta 5 ms); dados anteriores iguais.
- A candidata lê o que a versão antiga gravou.
- Páginas por papel iguais nas três combinações: ADMIN 69/73, MANAGER 41/73, STAFF 26/73, VIEWER 29/73.
- Limpeza de 997 mil eventos sem falhas na API.
- Volta para `e84109a` pronta em 2,4 s, lendo e gravando sobre o banco migrado.

**Regressão completa (código `a456178`, pilha limpa por auditoria).**
- As 15 auditorias dos lotes 3 a 12.1, além de Luma, navegação e captura geral, foram repetidas sobre o código final.
- Resultado: 0 passos reprovados por regressão, 0 telas com erro de console, 0 respostas 5xx, 0 deadlocks e nenhuma consulta acima de 50 ms em média.
- Uma etapa do roteiro do Lote 7 foi recusada por regra de negócio já existente na `main` ("cobrança só para O.S. finalizada"). No Lote 7 a criação de O.S. falhava (defeito corrigido no 7.1) e a etapa era pulada; agora a O.S. é criada e a regra vale. É expectativa do roteiro, não regressão.
- Specs de banco: 15 suítes e 87 testes em cada execução (sessões, concorrência de pagamentos, unificação, compras, equipe, notificações, isolamento).
- CI completa verde.

**Desempenho e recursos.**
- Teste de escala P2.4 oficial, main `3b4dd62` (A) contra a PR (B), de 10 a 1.000 usuários, mais 5 min sustentados com 1.000:
  - 0 erros nos dois;
  - p95 da aplicação com 1.000 usuários: A 267–270 ms, B 226–231 ms;
  - sustentado: A 205 ms, B 147 ms;
  - Luma equivalente (p95 de 1,0 a 2,8 s nos estágios de 500 e 1.000, nos dois).
- Nas auditorias:
  - API entre 180 e 218 MB de memória;
  - Web entre 117 e 156 MB;
  - Redis com pico de 2,3 MB, sem conexões recusadas nem chaves despejadas;
  - PostgreSQL com 7 conexões e 99,6–99,7% de leitura em cache.
- Consultas por requisição: ver §16.35 (/me de 5,1 para 2).
- Microcache não implementado.

**Segurança.**
- Tela × API coincidem nos 31 pares conferidos.
- Isolamento entre empresas conferido nos specs e nas auditorias (empresa B recebe 403/404).
- Sessões revogam na hora, sem cache.
- Concorrência com versão ou bloqueio de linha em pagamentos, unificação, compras e encerramento de sessões.
- Integridade financeira: conferência de pagamentos manuais no backup; a tesouraria segue com escrita bloqueada no código.

**Parecer: GO condicionado**, sem pendência crítica ou alta aberta. Condições:
- backup provado imediatamente antes;
- horário fora do pico;
- API antes da Web;
- aprovação do proprietário.

**Pendências.**

| Gravidade | Pendência | Tratamento |
|---|---|---|
| Média | A execução de regressão do perfil ui-luma publicou capturas sintéticas na branch pública `audit-f2-l13-regressao-capturas`: o workflow antigo faz isso nos perfis `ui` e `ui-luma` | Passo desligado na branch de auditoria. A exclusão da branch é bloqueada pelo acesso automatizado e precisa ser feita pelo proprietário |
| Média | Escopo grande: 811 commits da `main` vão junto | Coberto pelo ensaio; acompanhar 30 min depois da publicação |
| Média | Na volta, sessões encerradas uma a uma voltariam a valer na versão antiga | SQL no roteiro (incrementa `sessionVersion` desses usuários) |
| Baixa | `UserSession` sem limpeza automática | Visível no relatório de Retenção; limpeza depende de decisão |
| Baixa | Índice de telefone sem `CONCURRENTLY` (347 ms no ensaio) | Publicar fora do pico |
| Baixa | Tokens anteriores valem até 7 dias, fora da lista de sessões | "Encerrar todas" os derruba |
| Baixa | O tempo de uma migração apareceu negativo no relatório de backup (relógio do runner) | Cosmético; não afeta a prova |
| Info | ADMIN recebe 403 em `operations.*` no ensaio | Igual em produção; área da plataforma |

**Checklist de publicação.**
1. Aprovação final do proprietário e merge da PR #1435.
2. `production-db.sh check` e `production-db.sh backup`. Guardar SHA-256 e horário.
3. Publicar a API, que aplica as migrações no pré-deploy, e conferir readiness, login, sessões, clientes e cobrança.
4. Publicar a Web.
5. Acompanhar por 30 min: 5xx, /v1/me, TimelineEvent, memória e conexões.
6. Em problema, voltar para `76c5e1c5…` (API, depois Web) e rodar o SQL de sessões.

### 16.37. F2 · Encerramento — revisão final do Codex e prontidão para merge (23/12/2026; PR #1435 fora do rascunho)

Fase de desenvolvimento encerrada com a aprovação do proprietário (23/12, 15:34). A PR saiu do rascunho e passou por nove rodadas de revisão do Codex. Nenhuma funcionalidade nova, nenhuma publicação, nenhum dado real alterado, tesouraria bloqueada.

**Apontamentos: 16, todos procedentes, todos corrigidos e resolvidos.** Cada correção tem teste.

| Rodada | Gravidade | Apontamento | Correção |
|---|---|---|---|
| 1 | P1 | O checkout Stripe cobrava o valor integral de uma cobrança já paga em parte | Checkout bloqueado (`CHARGE_PARTIALLY_PAID`); o webhook manda para conciliação, nunca registra acima do saldo |
| 1 | P1 | O workspace do cliente quebrava a Web antiga durante a publicação | `salesOrders`/`pending` só vêm com `include=relationship`; o ensaio passou a cobrir consultas de detalhe |
| 1 | P1 | CONTRACTOR recebia 403 nas rotas de segurança da própria conta, e o "Sair" não encerrava a sessão no servidor | As rotas declaram os cinco papéis |
| 1 | P2 | Com número compartilhado, a mensagem recebida caía na conversa já vinculada a outro cliente | Número ambíguo só reaproveita conversa sem cliente |
| 2 | P2 | A repetição de um agendamento que ocupou a última vaga devolvia "capacidade atingida" | O replay é tratado antes da disponibilidade |
| 2 | P2 | Na transferência, uma visita em conflito ocupava a vaga de outra que cabia | Conflitos identificados antes da capacidade |
| 3 | P2 | O envio para B reaproveitava a conversa de A pelo telefone | Com o cliente conhecido, só conversa do próprio cliente ou sem vínculo |
| 4 | P2 | Recriar uma visita cancelada gerava uma chave nova a cada tentativa | Chave estável derivada do agendamento cancelado |
| 4 | P2 | As próximas ações somavam moedas diferentes num total só | Valores agrupados por moeda |
| 4 | P2 | Vendas do PDV contavam como entregues sem cobrança | O canal entra na leitura; PDV fica fora |
| 5 | P2 | O Dashboard mostrava o valor integral de cobrança vencida paga em parte | Itens e total pelo saldo |
| 5 | P2 | O lembrete de pagamento ignorava o valor já recebido | Informa o recebido e o saldo |
| 6 | P1 | O resumo operacional da própria pessoa mostrava valores financeiros a STAFF e VIEWER | `finance: null` para quem não lê o Financeiro |
| 6 | P2 | "Nada pendente" aparecia com a carteira incompleta | Cobertura da leitura (`complete`/`partial`/`loading`) |
| 7 | P2 | Vencidas em outra moeda não geravam ação | Com a carteira completa, vencidas de todas as moedas |
| 8 | P2 | O resumo financeiro da equipe somava o valor integral | Saldo por cobrança |
| 9 | — | "Didn't find any major issues" no commit `f0766cf7` | — |

**Validação final (commit `f0766cf7`).**
- Checks: CI (tipos, integração, unitários da API e da Web, drift), validação do Compose de produção e do Railway descartável, base de conhecimento e ensaio de promoção, todos verdes.
- A PR não tem conflitos com a `main` (`mergeable_state: clean`) e não tem conversas de revisão abertas.
- Specs de banco: 88/88.

**Volta com sessões encerradas: validada.**
- O ensaio de promoção encerra uma sessão na candidata, volta para `e84109a` e aplica `scripts/db/rollback-revoked-sessions.sql`.
- Sem o procedimento, a sessão encerrada voltou a valer (200).
- Com ele:
  - a sessão encerrada é recusada (401);
  - as demais sessões da mesma pessoa pedem novo login;
  - a sessão de outra empresa continua válida.
- O ensaio falha se esse resultado mudar.

**Pendência registrada (proprietário).**
- Excluir a branch pública `audit-f2-l13-regressao-capturas`. Ela contém capturas com dados fictícios, publicadas por uma execução de regressão do perfil `ui-luma`.
- O passo de publicação em branch já está desligado na branch de auditoria. O acesso automatizado não permite excluir branches.
- As branches antigas de capturas não foram tocadas.

**Pronta para autorização do merge.** Depois do merge, a publicação segue `docs/product/PUBLICACAO_F2.md` e o checklist do §16.36, e também depende de autorização.


## 17. Timeline, retenção por empresa e recuperação seletiva (27/12/2026)

**Status: ferramentas implementadas e desligadas (§17.6 a §17.8); prazos, piloto e operação pendentes de aprovação.** Frente posterior à publicação e estabilização da F2, à limpeza seletiva autorizada e à validação dos backups. Não altera a candidata `c721fe00`, não autoriza deploy, exclusão de registros, nova infraestrutura paga ou alteração de contratos/planos. Complementa `PROPOSTA_RETENCAO_DADOS.md` e o relatório somente leitura do §16.35; os prazos abaixo são uma hipótese comercial a validar, não uma política em vigor.

### 17.1. Diagnóstico e objetivo

- Na medição de produção de 26/12 (27/12 00:08 UTC), o PostgreSQL ocupava 2.608 MB: 1.406 MB de dados da Timeline e 1.185 MB de índices. Juntos, aproximadamente 99% do tamanho medido do banco. Trata-se de espaço em disco, não de RAM.
- Havia 1.418.698 registros em `TimelineEvent`, dos quais 1.418.626 eram bloqueios repetitivos `EXECUTION_BLOCKED / feature_not_in_plan`. O relatório somente leitura indicou 1.371.337 repetições antigas elegíveis pelo critério seletivo (24 h). Esses valores são históricos, não uma autorização nem uma contagem atual.
- O executor antigo produz cerca de 43.200 eventos/dia; a candidata contém a correção da repetição. O detalhe de cliente também apresentou degradação em três das seis empresas; a limpeza ensaiada em clone isolado reduziu o banco de aproximadamente 2.208 MB para 24 MB. Não projetar essa redução como garantia para produção.
- Objetivo: manter a Timeline útil para explicar quem fez o quê e quando, com consultas rápidas, isolamento entre empresas, custo previsível e recuperação de períodos específicos sem restaurar o banco inteiro. Corrigir a geração excessiva na origem é indispensável: expiração por idade sozinha não basta.

### 17.2. Arquitetura proposta: separar finalidades e ciclos de vida

| Camada | Conteúdo | Tratamento |
|---|---|---|
| Timeline operacional | Criação e alterações relevantes de clientes, O.S., agenda, estoque e demais ações de negócio | Histórico detalhado consultável por empresa, usuário, entidade e período, sujeito à janela comercial quando elegível |
| Auditoria protegida | Autor, data, ação, entidade, mudança relevante, segurança, permissões, alterações críticas e trilha financeira | Registro íntegro e acesso autorizado, separado logicamente da política comercial; preservar evidências e vínculos necessários |
| Diagnóstico técnico | Tentativas automáticas, bloqueios repetidos, falhas e contadores | Deduplicação/idempotência na origem; agregação por empresa, ação, motivo e janela (primeira/última ocorrência, total); retenção curta do detalhe elegível, proposta inicial de 7–30 dias |
| Arquivo histórico | Eventos operacionais elegíveis fora da janela ativa | Avaliar exportação comprimida e cifrada por empresa/período, com manifesto, versão do formato, hash, contagem, política de expiração e possibilidade de consulta/restauração seletiva |

Não duplicar dados indiscriminadamente entre camadas. Inventariar antes as escritas e leituras de `TimelineEvent`, `AuditEvent`, Atividade, detalhe de cliente, Luma, automações, notificações e integrações. Reutilizar as estruturas existentes quando comportarem os requisitos; separar tabelas apenas quando a medição e a semântica justificarem. Preservar identificadores de organização, autor e entidade sem expor segredos ou armazenar payloads desnecessários. A Timeline não substitui o registro de negócio, o razão financeiro ou o backup.

### 17.3. Retenção por empresa e plano (proposta comercial)

| Plano | Janela de histórico operacional detalhado na Timeline |
|---|---:|
| Free | 7 dias |
| Starter | 30 dias |
| Pro | 90 dias |
| Business | 365 dias |
| Personalizado | Conforme direitos contratados; avaliar extensão de histórico ou arquivo como adicional |

- Resolver a janela na API a partir dos direitos da organização (Nexo Modular, §12); nunca confiar em um plano ou `orgId` informado pelo cliente. Isolamento obrigatório nas consultas, rotinas, arquivos, exportações e restaurações.
- Essas janelas definem o acesso ao histórico operacional elegível, não o prazo de vida de todo o banco, nem limitam acesso aos registros próprios essenciais ou à auditoria exigida. Não expirar pagamentos, documentos, contratos, dados de negócio ativos ou evidências críticas pela assinatura. Revisar exigências de retenção, minimização, eliminação e privacidade com responsáveis jurídico/contábil antes de definir política definitiva.
- Distinguir janela online, retenção do arquivo, exportação e descarte definitivo. Avaliar período de carência e aviso em caso de downgrade/cancelamento; upgrade só recupera períodos que ainda existirem. Não prometer recuperar dados expirados ou excluídos legitimamente. Preservar direitos contratados e fluxos de exportação/privacidade independentemente do adicional pago.
- Medir por organização quantidade, bytes estimados, crescimento, custo, arquivo e previsão de saturação. Definir quotas/alertas graduais para diagnóstico e histórico elegível; nenhuma quota pode bloquear uma operação legítima ou suprimir auditoria obrigatória. Preços, prazos definitivos e carência dependem de aprovação.

### 17.4. Recuperação e segurança

- Separar recuperação de desastre (backup integral e RPO/RTO validados) de recuperação seletiva do histórico de uma única empresa.
- Arquivar/devolver apenas o intervalo e a empresa autorizados: validar manifesto, hash, quantidade e formato; restaurar em área isolada/somente leitura ou reimportar de forma idempotente e controlada, sem sobrescrever dados atuais, ressuscitar dados eliminados por política válida ou afetar outra organização.
- Arquivo cifrado com controle de acesso, chaves e ciclo de vida; não confundir o arquivo primário com uma segunda cópia de segurança. Testar leitura de arquivos e recuperação antes de qualquer expiração na base ativa. Escolher armazenamento e orçamento em etapa própria, reaproveitando infraestrutura existente quando viável; sem criar serviço Railway ou assumir despesa sem autorização.
- Acesso por administrador autorizado da empresa conforme permissões, com registro de exportações/recuperações e autorização especial quando necessária. Testar tentativa de acessar arquivo de outra empresa, corrupção, indisponibilidade, repetição, interrupção e retomada.
- Dados reais permanecem em ambiente autorizado, protegido e isolado; testes em CI usam dados sintéticos. Evitar arquivos ou informações pessoais em GitHub/logs.

### 17.5. Lotes de execução e portões de aprovação

| Lote | Entrega | Critério de saída |
|---|---|---|
| TL-01 | Auditoria somente leitura e baseline por empresa/categoria; mapear dependências e a proposta de retenção já existente | Relatório de volumes, custo, crescimento, índices, plano de consulta, endpoints e riscos |
| TL-02 | Separação de eventos operacionais e técnicos; deduplicação e agregação; preservar auditoria crítica | Prova de que repetição não gera crescimento descontrolado, inclusive após reinício e concorrência; autoria e histórico úteis preservados |
| TL-03 | Consulta eficiente com filtro por empresa/entidade/período, paginação por cursor, índices medidos; integrar direitos dos planos | Medição antes/depois, testes de isolamento e permissões, planos e downgrade/upgrade; nenhum acesso cruzado |
| TL-04 | Arquivamento e recuperação seletiva em homologação/clone isolado | Arquivo verificado, recuperação fiel, idempotente, teste de falhas e sem impacto nas demais empresas |
| TL-05 | Relatório de retenção evoluído, simulação por empresa, quotas/alertas e interface administrativa com histórico, arquivo e exportação | Diferenciar ativo/arquivado/expirado; contagens conferidas; planos e regras definitivos aprovados |
| TL-06 | Rotina de retenção por categoria/empresa, desligada por padrão; piloto e operação | Backup/arquivo restaurável verificado, dry-run, autorização separada, lotes pequenos auditados, limites/pausa/retomada, monitoramento e rollback documentados |

**Aceite transversal:** preservar 100% dos eventos críticos sujeitos à preservação, isolamento entre organizações, consistência dos registros de negócio, ausência de regressão no detalhe de cliente/Atividade/Luma e comprovação de recuperação seletiva. Medir p95 e crescimento por dia com cargas realistas antes de estabelecer metas numéricas definitivas; monitorar tamanho de tabela/índices, espaço livre, falhas e atraso de arquivamento. Nenhuma exclusão automática ampla antes da aprovação explícita, simulação e restauração comprovada. Planejar o trabalho em uma frente consolidada, com PR revisável, sem misturar com a publicação F2 em andamento.

### 17.6. Registro de execução: primeira entrega (27/12/2026; PR aberta para revisão)

A missão que abriu esta entrega numerou os lotes de outra forma. A correspondência é:

| Lote da missão | Entrega | Lote do §17.5 |
|---|---|---|
| TL-00 | Auditoria de produção, scripts de limpeza reforçados e ensaio; procedimento em `docs/operations/timeline-limpeza-producao.md` | Pré-requisito |
| TL-01 | `MATRIZ_TIMELINE_AUDITORIA.md`: produtores, consumidores e dependências | TL-01, sem baseline exato por empresa em produção |
| TL-02 | Relatório de retenção corrigido e proposta reconciliada, com simulação das janelas por plano | Parte do TL-05 |
| TL-03 | Repetições do executor persistidas em `ExecutionDiagnostic`, válidas entre réplicas e reinícios | TL-02 |
| TL-04 | Executor com rotação de empresas, direito conferido antes, limites por tentativa e ciclos sem sobreposição | Fora do §17.5 |

- **Nada foi apagado em produção.** Limpeza e recuperação de espaço dependem de duas autorizações separadas.
- **Decisão técnica:** o estado das repetições fica no PostgreSQL, na mesma transação do evento. Redis foi descartado porque uma queda dele voltaria a encher a Timeline.
- **Achado:** a janela de 7 dias do Free não pode ser aplicada à tabela inteira. A franquia mensal, o estado das pessoas e a proteção contra repetição leem a Timeline. O relatório já separa esses eventos.

### 17.7. Registro de execução: segunda entrega (27/12/2026; mesma PR)

| Lote da missão | Entrega | Lote do §17.5 |
|---|---|---|
| TL-05 | Limpeza emergencial apaga a quantidade exata autorizada; `ExecutionDiagnostic` com crescimento limitado; validador do executor corrigido e no CI | Pré-requisito e TL-02 |
| TL-06 | Consultas e índice medidos com 100, 1.000 e 10.000 empresas (`docs/operations/timeline-desempenho.md`) | TL-03, sem os direitos dos planos |
| TL-07 | Descarte por empresa e categoria, desligado por padrão | TL-06, sem piloto |
| TL-08 | Arquivo cifrado por empresa e mês, conferência e recuperação seletiva (`docs/operations/retencao-e-arquivo.md`) | TL-04, com dados sintéticos |
| TL-09 | Central de Armazenamento, somente leitura | TL-05, sem quotas nem exportação |

- **Nada foi apagado, arquivado ou ligado em produção.** O descarte exige variável, política da empresa e comando do operador; não há agendamento nem rota HTTP.
- **Decisão técnica:** o histórico só é descartado a partir do arquivo, comparando linha a linha. Evento alterado depois de arquivado fica no banco.
- **Achado:** idempotência de dinheiro e de mensagens, chaves de relatórios financeiros e entregas de webhook ainda repetíveis não podem vencer por idade. O relatório as contava como elegíveis e foi corrigido.
- **Pendente:** quantidade exata elegível em produção; prazos e janelas aprovados; aplicação das janelas por plano na consulta; anonimização de clientes, mensagens e auditoria; agregação de métricas; quotas; local definitivo dos arquivos e guarda da chave; piloto com uma empresa.

### 17.8. Registro de execução: preparo da limpeza emergencial (27/12/2026; mesma PR)

Etapa operacional autorizada pelo proprietário, só com banco descartável. **Nada foi apagado, publicado ou configurado em produção ou homologação.** Procedimento e números: `docs/operations/timeline-limpeza-producao.md`.

- **Achado:** o relatório anterior ordenava a tabela em disco. No ensaio, com a ocupação de produção, encheu o volume e falhou. O volume real chegou a 4.856 de 5.004 MB na madrugada de 27/12. O script antigo não deve mais ser usado.
- **Relatório:** por empresa, categoria e mês, hora a hora, quase sem arquivo temporário.
- **Limpeza:** o backup provado gera um manifesto com quantidade e hash por hora e empresa. Só sai linha idêntica à do backup, no total exato autorizado. Interrompida, retoma com o mesmo comando.
- **Volta:** `production-db.sh restore`, de todas ou de uma empresa. Só insere o que falta; não altera nem duplica o que existe.
- **Travas:** esquema esperado, espaço livre lido no Railway, crescimento máximo do disco, backup do mesmo dia e conferência antes da recuperação física.
- **CI:** um ensaio com 300 mil linhas (parcial, derrubada, retomada, recuperação física e volta) roda a cada mudança em `scripts/db`.
- **Primeira execução real (27/12):** backup e comparação de 111 tabelas passaram; o relatório parou no limite de temporários, na cópia. Consulta corrigida, limite mantido. Uma falha depois da prova não apaga mais o backup: `production-db.sh resume` continua dele.
- **Pendente:** concluir o ensaio na cópia e obter a contagem exata, no computador do proprietário. Depois, três autorizações separadas: limpeza, recuperação física e, se for preciso, volta.

## 18. Consolidação da navegação (28/12/2026; PR #1441, integrada)

Autorizada pelo proprietário em 28/12/2026. Referência técnica: `docs/frontend/navigation.md`. Dashboard, Timeline e Luma não foram alterados.

- **Resultado:** o menu do ADMIN passa de 26 para 18 itens. MANAGER vai de 16 para 15; STAFF e VIEWER, de 13 para 12.
- **Agenda, Comercial e Conta e configurações** reúnem páginas que já tinham abas. O PDV continua direto. Nenhuma página, rota ou permissão foi removida.
- **Fonte única:** menu lateral, menu do celular e abas leem `navigation-areas.ts`. As abas do Comercial, antes sempre completas, agora respeitam papel e plano.
- **Busca:** a do menu do celular encontra as páginas internas e ignora acentos. A global passou a incluir Assinatura, Auditoria e Cockpit, só para ADMIN.
- **Ordem salva:** migrada na leitura, sem trocar a chave.
- **Limpeza:** removidos `finance-navigation.ts` e `toggleFavoriteId`, sem consumidores.

**Oportunidades, sem mudança até aprovação:**

| Área | Observação | Proposta |
|---|---|---|
| Governança, Timeline, Auditoria e Cockpit | Governança já abre a Timeline filtrada; Auditoria e Cockpit são só de ADMIN; as demais têm permissões diferentes | Área "Controle" com abas, mantendo cada permissão: ADMIN cairia de 18 para 15 |
| Orçamentos e Catálogo de serviços | Mesma permissão de leitura, diferente da de O.S. | Área "Serviços"; manter O.S. direta, porque é o atalho do celular para quem não lê o Financeiro |
| Pessoas e Equipe e acessos | Pessoas já leva a `/settings/access`; uma trata da equipe, a outra do login | Manter separadas |
| WhatsApp e integrações | Conversas são de uso diário; conexões ficam em Configurações | Manter separadas |
| Atividade e Timeline | Atividade já leva ao histórico completo | Manter; Atividade é da barra V9 |

**Pendente:**
- validação autenticada na homologação;
- textos de orientação da Luma: citam caminhos antigos do menu (parte já estava desatualizada antes desta entrega). A correção depende de autorização, porque a Luma ficou fora do escopo.

## 19. Evolução do Comercial, Lote 1 (28/12/2026; PR #1442, integrada)

Correções funcionais e desempenho, sem redesenho. Dashboard, Timeline e Luma não foram alterados.

- **Formulários:** só o botão de confirmação grava. "Adicionar item" e "Remover item" enviavam pedidos de venda e compras; Enter em um campo, que o leitor de código de barras envia sozinho, também. Um teste cobre todos os formulários do app.
- **Produtos escolhidos** ficam no pedido ao mudar a busca, como já acontecia em Compras. A edição de pedido passa a buscar no catálogo inteiro.
- **Separação:** a fila tem páginas de 50 e busca no servidor, inclusive por componente de kit. `GET /commerce/sales-orders/:id/picking` abre qualquer pedido e informa a situação registrada. A conferência em andamento continua ao trocar de página ou de busca.
- **Listas:** pedidos e compras devolvem `totals` por situação em uma agregação, e cada pedido traz `pendingUnits`. A lista não depende mais da fila para mostrar "Separar".
- **Consultas ao abrir a tela:** Pedidos, de 9 para 1; Estoque, de 5 para 3; Compras, de 6 para 2. Monitor, Curva ABC, Movimentos, Reposição e Fornecedores consultam só com a aba aberta.
- **Endereços aceitos:** `/sales-orders?order=`, `?status=`, `?view=abc&month=`; `/inventory?view=radar`; `/purchases?view=restock`; `/picking?order=` e `?q=`.
- **CI:** as suítes comerciais com PostgreSQL, antes executadas só em máquina local, rodam em banco descartável.

**Validação autenticada (30/12/2026):** API e Web em `0f7babd` na homologação, com login e dados `TESTE-L5`.

- Pedido de venda: com um item válido, Enter na busca, "Adicionar item" e "Remover item" não gravaram. O pedido só foi criado por "Registrar e reservar", uma vez. O produto escolhido continuou no pedido ao mudar a busca.
- Compra: Enter e "Adicionar item" não acionaram a gravação; só "Registrar compra", que apontou o fornecedor em falta. A conta não tem fornecedor, então gravar uma compra não foi validado aqui.
- Endereços diretos, contagens por situação, Monitor, Curva ABC e Reposição abriram corretamente.

## 20. Evolução do Comercial, Lote 2 (28/12/2026; PR #1443, integrada)

Modernização visual de Pedidos de venda. Dashboard, Timeline, Luma e as demais telas do Comercial não mudaram.

- **Cabeçalho:** título, abas (Pedidos, Monitor e Curva ABC) e "Novo pedido" na mesma faixa.
- **Carteira em uma única superfície:** as contagens por situação são o próprio filtro, com uma régua proporcional às contagens reais. Saíram os cartões de indicador e o seletor de situação, que repetiam a mesma função.
- **Busca e cobrança no servidor:** `GET /commerce/sales-orders` aceita `q` (identificador do pedido, cliente, produto, SKU ou código de barras) e `charge` (`NONE`, `OVERDUE`, `PENDING`, `PAID`). `totals` segue os dois, nunca a situação. O endereço `/sales-orders?q=` também funciona.
- **Lista em linhas:** cliente e identificador do pedido (`#` e os 8 primeiros caracteres, como na nota da cobrança e no recibo do PDV), situação, o que falta fazer, total e a ação da etapa. A cobrança aparece em qualquer situação, inclusive antes do envio.
- **Detalhe sem sair da lista:** ao lado, a partir de 1280 px; em janela, abaixo disso.
- **Edição de pedido:** fechar com alterações não salvas pede confirmação. Era a pendência registrada no Lote 1.
- **Limpeza:** saiu a versão antiga da tela, do detalhe e do monitor. Não há opção para alternar entre modelos.

**Validação autenticada (30/12/2026):** mesma versão e mesmos dados do Lote 1.

- Contagens como filtro, busca por código de barras, filtro "Sem cobrança" e `?q=`, `?status=` e `?order=` conferidos.
- Detalhe ao lado em 1352 px e em janela no celular. Tema claro e escuro.
- Editar e sair sem salvar pediu confirmação; o descarte não alterou o pedido. Cancelar liberou a unidade reservada e o estoque voltou ao valor anterior.
- Os filtros por cobrança vencida, a receber e paga não têm dados nessa conta: seguem cobertos só pelos testes PostgreSQL.
- Ajuste visual encontrado: em algumas larguras de celular, "Qualquer cobrança" quebrava em duas linhas e "Cancelados" aparecia cortado. A causa era a regra que deixa os botões quebrarem linha no celular, aplicada também às caixas de seleção. Corrigido na regra, com o mesmo efeito na Separação ("Toda cobrança"), e conferido em nove larguras, de 320 a 1366 px.

## 21. Evolução do Comercial, Lote 3 (28/12/2026; PR #1445, integrada)

Modernização do Estoque, pelo modelo aprovado pelo proprietário. Sem migração. Dashboard, Timeline e código da Luma não mudaram.

- **Um modelo só:** saiu a interface anterior, que só aparecia com `VITE_PREMIUM_SKIN=false`, e o radar que baixava o catálogo inteiro. Lista, galeria e colunas continuam, com as escolhas já salvas no aparelho.
- **Produtos:** as contagens (a repor, sem saldo, com reserva, com avaria) são o próprio filtro. Cada produto tem uma régua com livre, reservado, avariado e o estoque mínimo. O filtro de cadastro abre em "Ativos".
- **Detalhe pelo identificador:** `/inventory?product=` abre um produto. O detalhe e os formulários não dependem mais da página da lista.
- **Reposição:** janela de 14, 30, 60 ou 90 dias, com grupos por fornecedor. "Comprar N itens" leva ao formulário de Compras todas as sugestões do fornecedor (`/purchases?buySupplier=`), até 100 itens por compra. Nada é gravado sem confirmar.
- **Movimentos:** histórico completo, com filtros por texto, entrada ou saída, origem, período e produto, além do autor e do link para a origem. Antes eram só os 50 mais recentes.
- **API (ADMIN):** `GET /commerce/stock/products`, `/stock/products/:id`, `/stock/situations`, `/stock/restock` e `/stock/movements`. Filtros, contagens, grupos e páginas são calculados sobre todos os registros. Quando a página pedida deixa de existir, a resposta é a última página válida, e a tela acompanha sem perder os filtros.
- **Inativos fora da reposição:** `GET /commerce/restock` passa a considerar só produtos ativos. O formato da resposta é o mesmo para Compras e Luma; os números delas deixam de contar itens que não podem ser comprados.
- **CI:** 11 suítes de estoque entraram no PostgreSQL descartável, incluindo a nova `stock-overview`, que cobre isolamento entre empresas, permissões, concorrência, páginas, inativos e volume.

**Validação autenticada (29/12/2026):** API e Web em `2875923` na homologação. Abas, contagens, filtros, busca por link, detalhe por identificador e estados vazios conferidos com login, sem gravar nada. A conta de teste não tem produtos: linhas e saldos foram cobertos pelos testes PostgreSQL. Em entrega separada: "Abaixo do mínimo" do Dashboard e de Indicadores ainda conta produtos inativos (`commercial-insights.ts`).

### 21.1. Publicação separada da API e da Web

- **API nova, Web anterior:** `GET /commerce/movements` continua atendendo a Web anterior. É só a tradução da primeira página do histórico novo, sem consulta própria. O procedimento `commerce.movements` do BFF atende as telas que já estavam abertas.
- **Web nova, API anterior:** o servidor da Web só abre a porta quando a API já tem `/commerce/stock/movements` (`apps/web/server/_core/apiVersionGate.ts`). Até lá o healthcheck não responde e o Railway mantém a Web anterior no ar. Só o 401 da própria API para essa rota comprova a versão; nenhuma outra resposta HTTP libera. Se a API não vier em 300 s, a publicação da Web falha sem trocar a versão, e em 10 minutos o processo encerra com erro. Uma queda depois da primeira resposta não libera. A Web só sobe sem a API quando ela não deu nenhuma resposta nos primeiros 30 s.
- **Retorno de versão:** primeiro a Web, depois a API. Voltar só a API deixa o Estoque sem leitura até a Web voltar.
- **Remoção do que é temporário:** no primeiro lote depois que a Web da PR #1445 estiver na homologação e na produção, sem previsão de retorno. Apagar `apps/api/src/commerce/legacy-stock-movements.ts` e o registro no módulo, `commerce.movements` no BFF, os dois testes de compatibilidade e a linha do inventário de permissões. A espera pela API é permanente: basta trocar a rota exigida quando a Web passar a depender de outra. No Lote 4 a rota exigida passou a ser `/commerce/stock/restock/draft`.

## 22. Evolução do Comercial, Lote 4 (29/12/2026; PR #1446, integrada)

Modernização de Compras, pelo modelo aprovado pelo proprietário. Sem migração. As regras de recebimento, custo médio, NF-e, contas a pagar e condição de pagamento não mudaram, nem a trava da tesouraria, o Dashboard, a Timeline e a Luma.

- **Um modelo só:** saíram o visual anterior de Compras, que só aparecia com `VITE_PREMIUM_SKIN=false`, e `RestockSection`, a segunda tela de reposição, que baixava todos os produtos. Compras usa a reposição paginada do Estoque.
- **Peças únicas:** o detalhe ao lado da lista (`components/commerce/BesideDetail.tsx`) atende Pedidos, Estoque e Compras. O filtro com contagens (`SituationFilter.tsx`) atende Estoque e Compras.
- **Pedidos:** busca por fornecedor, documento, produto, SKU, NF-e e código. Filtros por situação, entrega (atrasadas, próximos 7 dias, sem previsão), período e fornecedor. As contagens valem para o recorte inteiro da busca, e "Receber" abre direto o recebimento.
- **Detalhe pelo identificador:** `/purchases?order=` e `/purchases?supplier=`. A compra mostra valor recebido e a receber, os itens e o autor de cada recebimento e a condição de pagamento.
- **Fornecedores:** a lista traz contagens, não os produtos. Eles são lidos no detalhe, 10 por página, com busca. Inativos ficam fora de compras novas, e a API recusa vínculo novo com fornecedor inativo.
- **Links diretos:** movimento do Estoque para a compra que o criou; reposição e detalhe do produto para o fornecedor; itens da compra e produtos vinculados para o Estoque.
- **Consultas sob demanda:** abrir Compras lê só a lista. Cada aba, o detalhe e o formulário leem quando são abertos. A compra sugerida (`?buy=` e `?buySupplier=`) lê só os itens dela, até 100.
- **API (ADMIN):** filtros em `GET /commerce/purchase-orders`; novas `GET /commerce/suppliers/directory`, `GET /commerce/suppliers/:id/products` e `GET /commerce/stock/restock/draft`. Página que deixou de existir responde a última válida. `GET /commerce/restock` não mudou e segue atendendo a Luma.
- **CI:** entraram no PostgreSQL descartável a suíte nova `purchase-lists` e a `purchase-payables`, que existia mas não rodava.

**Publicação separada:** ver 22.2.

**Integrado em 29/12/2026** (`main` `e7654b0`), com CI da `main` verde e API e Web publicadas na homologação. Compras foi conferida com login, só em leitura; a conta não tem produtos, então recebimento e reposição com dados reais continuam por validar.

### 22.1. Oportunidade: encerrar o saldo de uma compra recebida em parte

Fora do Lote 4 por decisão do proprietário. Hoje só é possível cancelar uma compra que não recebeu nada. Quando o fornecedor não vai entregar o restante, ela continua "Recebida em parte": o saldo conta como entrega a caminho, aparece como atrasado e reduz a sugestão de reposição.

A decidir em entrega própria:

- situação própria de "encerrada" (exige migração) ou outra forma de registrar motivo, autor e data;
- efeito em reposição, indicadores e valor da compra, sem alterar entradas, custo médio e contas a pagar já registrados;
- possibilidade de reabrir, e o que fazer se a mercadoria chegar depois.

### 22.2. Publicação separada da API e da Web

A primeira versão desta PR tirava `products` de `GET /commerce/suppliers`. A Web anterior lê `s.products.length` e `s.products.map`: as abas que já estavam abertas quebrariam em Fornecedores depois da publicação. O contrato anterior foi mantido, e a lista compacta ganhou rota e procedimento próprios.

| Situação | Comportamento |
|---|---|
| API nova, Web anterior | `GET /commerce/suppliers` responde o formato anterior, com todos os produtos vinculados. `purchase-orders` só ganhou campos. |
| Web nova, aba anterior aberta | `commerce.suppliers` e `commerce.purchaseOrders` aceitam o pedido antigo e devolvem os campos que aquela tela lê. |
| Web nova, API anterior | A Web não abre a porta até a API ter `/commerce/stock/restock/draft` (21.1). Se a API voltar depois, Compras mostra erro de leitura com nova tentativa, nunca uma lista que ignorou os filtros. |
| Web voltou, aba nova aberta | A aba reconhece a consulta que o servidor não tem e recarrega uma vez por minuto, no máximo. Com uma janela aberta não recarrega, para não perder o que foi digitado, e mostra erro de leitura. |

**Retorno de versão:** primeiro a Web, depois a API.

**Mudanças sem consumidor ou intencionais:** `GET /commerce/suppliers/:id` mudou de formato, e nenhuma Web, nem a de produção (`c721fe0`), a consulta. Vincular produto a fornecedor inativo passou a ser recusado com mensagem, também para abas antigas.

**Remoção do que é temporário.** Só quando as três condições forem verdadeiras:

1. a Web desta PR, ou posterior, está publicada na homologação e na produção, e não há previsão de retorno;
2. passaram 7 dias da publicação em produção, a duração padrão da sessão (`JWT_EXPIRES_IN`; se o ambiente usar outro valor, vale ele);
3. nesses 7 dias, os registros da API de produção não têm nenhuma linha `GET /commerce/suppliers` ou `GET /commerce/suppliers?…` (sem `/directory` nem identificador). É a prova de que nenhuma aba antiga restou.

Apagar então `apps/api/src/commerce/legacy-suppliers.ts` e o registro no módulo; `commerce.suppliers` no BFF; `legacySuppliersInput` e `legacySuppliersSchema`; os testes marcados com esta seção; e a linha do inventário de permissões. A recuperação de abas (`stale-build.ts`) é permanente.

## 23. Evolução do Comercial, Lote 5 (29/12/2026; PR #1447, integrada em 30/12/2026)

Modernização de Separação e envio, pelo modelo aprovado pelo proprietário. Sem migração. As regras de envio, reserva, baixa de estoque, kits e cobrança não mudaram, nem o Dashboard, a Timeline e a Luma.

- **Fila compacta:** a lista traz só o resumo de cada pedido, 30 por página, com contagens do recorte inteiro da busca. Filtros por situação, espera (dias do calendário da empresa) e cobrança. Os itens são lidos ao abrir o pedido.
- **Bancada ao lado da lista:** `BesideDetail` e `SituationFilter`, os mesmos de Pedidos, Estoque e Compras. Uma lista só, na ordem dos endereços, com observação do pedido, quantidade digitável e envio em um segundo passo.
- **Conferência guardada no aparelho:** isolada por empresa, usuário e pedido, só com identificadores e quantidades. Expira em 7 dias e é apagada ao sair da conta. Ao restaurar, recomeça do zero o item cuja quantidade, envio ou composição mudou.
- **Kits:** o leitor aceita o código do componente. O componente usado em mais de um item do pedido é distribuído entre eles, e o kit só pode ser enviado completo.
- **Código de barras repetido:** a API informa os códigos que mais de um produto da empresa usa, mesmo fora do pedido, e a tela pede para identificar o produto. Nenhum é escolhido automaticamente.
- **Conferir tudo:** pede confirmação e não envia.
- **Envios:** histórico com autor, itens, transportadora e rastreio, com busca e filtros. Vendas do balcão ficam fora.
- **Correção de transportadora e rastreio:** grava só esses dois campos e um evento `SHIPMENT_TRACKING_UPDATED` na Auditoria, com o valor anterior. Não cria movimento, cobrança ou envio, e repetir o envio original continua reconhecido pela mesma chave. Quem corrige a partir de um valor já alterado por outra pessoa recebe conflito.
- **Pedidos:** "Expedir pedido" saiu. O envio é feito só na bancada, pelo atalho da próxima ação.
- **API (ADMIN):** `GET /commerce/shipping/queue`, `orders/:id`, `shipments` e `shipments/:id`, e `PATCH /commerce/shipping/shipments/:id`. O envio continua em `POST /commerce/sales-orders/:id/shipments`, com dois acréscimos descritos abaixo.
- **Envio só com leitura atual (revisão de 30/12/2026):** se a consulta do pedido falhar ou estiver sem internet, a bancada bloqueia o envio e oferece "Atualizar pedido". A conferência continua na tela e no aparelho. Uma cópia em cache não abre a bancada nem apaga a conferência, e um 404 que não seja do pedido é tratado como falha de leitura.
- **Uma tentativa, um envio:** a chave é guardada no aparelho antes de enviar, por empresa, usuário e pedido, sem nenhum dado do envio. Ela só muda depois que a API disser o que houve. `GET /commerce/shipping/orders/:id?attempt=` responde se a tentativa foi registrada, e a tela reconhece o envio ao voltar.
- **Tela desatualizada recusada pela API:** cada item leva o `shippedQuantity` que a tela mostrava. Se outro envio saiu depois, a resposta é 409 e nada é registrado, mesmo com outra chave, em outro aparelho ou sem armazenamento.
- **Envio identificado pela API:** a resposta traz `shipmentId`, o envio que aquela tentativa registrou. A tela não usa mais o primeiro envio da lista do pedido.
- **CI:** entraram no PostgreSQL descartável a suíte nova `shipping` e sete que existiam mas não rodavam: `sales-orders`, `sales-returns`, `order-edit`, `sales-monitor`, `quote-order`, `pos` e `pos-refunds`.

**Integração (30/12/2026):** merge `401aab3`, CI da `main` verde, API e Web publicadas na homologação. A produção continua em `c721fe0`.

**Validação na homologação (30/12/2026), com login e dados `TESTE-L5`:**

| Verificação | Resultado |
|---|---|
| Envio parcial, com clique duplo em "Registrar envio parcial" | Um envio só: 3 de 10. |
| Duas abas da versão nova no mesmo pedido | A segunda foi recusada pela API. Nada saiu, e a tela releu as 7 unidades que faltavam. |
| Código de barras em dois produtos | A tela pediu para identificar o produto e não contou nada antes da escolha. |
| Cabo avulso e no kit, no mesmo pedido | As leituras foram distribuídas entre os dois. O kit incompleto ficou fora do envio e continuou reservado. |
| Recarga no meio da conferência | As 6 peças conferidas voltaram. |
| Conferir tudo | Marcou as peças e não enviou. |
| Correção de rastreio | Gravada com autor e valor anterior, sem criar movimento de estoque. |
| Correção de rastreio na Auditoria | **Defeito encontrado:** aparecia como "Não reconhecido" e "Ator não identificado", porque o registro guardava só o usuário e a Auditoria identifica o autor pela pessoa. Corrigido na mesma PR das abas anteriores; o registro de teste já gravado continua sem nome. |
| Estoque | Cabo: 100 de entrada, 12 enviados, 88 no físico, 4 reservados. Plugue: 50, 2 enviados, 48. Os 4 envios e os 6 movimentos de saída somam o mesmo. |
| Aba aberta antes do Lote 5 | **Falha confirmada:** ver 23.1. Corrigida na PR #1448. |

**Correção das abas anteriores (PR #1448, integrada em 30/12/2026):** merge `0f7babd`, CI da `main` verde, API e Web publicadas na homologação. Conferido com login:

| Verificação | Resultado |
|---|---|
| Aba real da Web anterior, aberta antes da publicação: envio parcial na Separação | Recusado, com a mensagem de 23.1. Nenhum envio novo. |
| A mesma aba em Pedidos, "Enviar o restante" | Recusado, com a mesma mensagem. |
| Correção de rastreio | Auditoria mostra "Rastreio do envio corrigido, william". O registro anterior à correção continua sem nome. |
| Integridade depois das tentativas | 4 envios, 8 movimentos, 6 de 10 unidades enviadas no pedido 1 e 4 reservadas. Cabo 88 no físico, Plugue 48, 42 kits. |

**Lote 5 encerrado em 30/12/2026.** Ficam registrados, sem impedir o encerramento: as duas situações não reproduzidas abaixo, a remoção das compatibilidades (23.1) e as oportunidades de 23.2.

**Não reproduzido na homologação:** perda da resposta depois de registrar o envio e queda da internet. A resposta chegou antes de a página ser fechada. As duas situações estão cobertas pelas verificações de tela com servidor simulado, e a repetição da mesma chave e os envios simultâneos, pela suíte `shipping` no PostgreSQL.

Os dados de teste continuam na homologação: três produtos `TESTE-L5`, um pedido concluído, um com 4 unidades a enviar e um cancelado, criado para validar os Lotes 1 e 2.

### 23.1. Publicação separada da API e da Web

| Situação | Comportamento |
|---|---|
| API nova, Web anterior | `picking-queue`, `:id/picking` e `:id/fulfill` continuam no formato anterior. |
| API nova, Web de produção (`c721fe0`) | Essa Web chama `picking-queue` sem página e lê uma lista simples. O Lote 1 tinha mudado a resposta para uma página, e a Separação de produção mostraria erro de leitura. Sem `page`, a API voltou a responder a lista. |
| Web nova, aba anterior aberta | `commerce.pickingQueue` e `pickingOrder` continuam: a aba lê a fila e o pedido. **Enviar é recusado**, em `shipSalesOrder` e em `fulfillSalesOrder`, e a aba mostra "Esta tela é de uma versão anterior. Nada foi enviado agora. Recarregue a página e confira o pedido antes de enviar." |
| Web nova, API anterior | A Web não abre a porta até a API ter `/commerce/shipping/queue`, que passa a ser a rota exigida no lugar da citada em 21.1 e 22.2. Se a API voltar depois, a tela mostra erro de leitura com nova tentativa. |
| Web voltou, aba nova aberta | A aba recarrega na versão anterior. A conferência guardada continua no aparelho e é retomada quando a Web nova voltar. |

**Por que a aba anterior não envia mais.** Ela não informa o que a tela mostrava. Na homologação, uma aba aberta antes da publicação ainda mostrava 10 unidades pendentes quando já eram 7, e o envio de mais 3 foi aceito sem aviso. O saldo impediu passar do total do pedido e o estoque fechou, mas as mesmas peças podiam ser registradas duas vezes. A recusa fica no BFF (`refuseOutdatedTab`), antes de chegar à API, e vale para a Web anterior ao Lote 5 e para a de produção.

**Risco que resta:** entre a publicação da API e a da Web, a Web anterior ainda atende, e o envio dela depende só do saldo. Recusar na API pararia a separação nesse intervalo e em um retorno da Web. O procedimento está em [Publicação da API e da Web em produção](../operations/publicacao-comercial-producao.md): pausa nos envios, API, Web no mesmo commit e página recarregada.

**Retorno de versão:** primeiro a Web, depois a API.

A lista simples cobre os 50 pedidos mais antigos, como a produção já fazia. Em 30/12/2026 a comparação com a produção foi estendida a Pedidos, Estoque e Compras, pela leitura do código: nenhuma rota ou procedimento foi removido.

**Remoção do que é temporário.** Só quando as três condições forem verdadeiras:

1. a Web desta PR, ou posterior, está publicada na homologação e na produção, e não há previsão de retorno;
2. passaram 7 dias da publicação em produção, a duração padrão da sessão (`JWT_EXPIRES_IN`; se o ambiente usar outro valor, vale ele);
3. nesses 7 dias, os registros da API de produção não têm nenhuma linha `GET /commerce/sales-orders/picking-queue`, `GET /commerce/sales-orders/:id/picking` ou `POST /commerce/sales-orders/:id/fulfill`.

Tornar então obrigatório o `shippedQuantity` de cada item do envio, que é opcional na API só para a Web anterior continuar funcionando durante a publicação e em um retorno. E apagar, na API, as três rotas, `pickingQueue`, `pickingOrder` e o método que atende `fulfill` (`fulfillInTx` fica: o PDV usa); no BFF, `pickingQueue`, `pickingOrder`, `fulfillSalesOrder` e `refuseOutdatedTab`; em `shared/commerce.ts`, `pickingQueueSchema`, `pickingListSchema`, `pickingQueueInput` e `pickingLookupSchema`; os testes marcados com esta seção; e as três linhas do inventário de permissões.

### 23.2. Oportunidades fora do lote

- **Auditoria com eventos sem nome em português:** `EXECUTION_STARTED`, `QUOTE_UPDATED`, `ORGANIZATION_MEMBER_ACCESS_UPDATED`, `INVITE_ACCEPTED` e `SERVICE_CATALOG_CHANGED` aparecem como "Não reconhecido". Já era assim antes deste lote.
- **Pedido enviado em parte cujo cliente desistiu do restante:** hoje não há como encerrar o saldo. É o equivalente, na venda, a 22.1, e as duas podem ser decididas juntas.
- **Perfil próprio para quem separa:** a tela exige ADMIN. Um perfil de separação precisa esconder valores e cobrança.
- **Aviso do Financeiro "vendas enviadas sem cobrança":** olha só os 30 pedidos mais recentes.
- **Outras suítes PostgreSQL do Comercial fora da CI:** `commercial-insights`, `abc-customer`, `abc-tree`, `category-snapshot`, `margin-integrity`, `product-content`, `service-catalog`, `service-quotes` e `technical-sheet`.

## 24. Evolução do Comercial, Lote 6: Indicadores comerciais (30/12/2026; integrado, publicado na homologação e encerrado)

Escopo, regras (24.3) e modelo foram aprovados pelo proprietário em 30/12/2026, que autorizou a implementação em uma única PR. A PR #1451 foi integrada em 30/12/2026 (`87709a9`) com autorização dele, e o lote foi encerrado após a validação com login (24.9).

O Plano Mestre não definia o conteúdo do Lote 6. Foi escolhida a próxima aba do Comercial ainda não revista. Notas fiscais e PDV ficam para lotes próprios.

### 24.1. Diagnóstico

1. **"Expedidas" ignora envio parcial.** O valor só conta pedidos enviados por completo. Na homologação a tela mostra R$ 66,00, mas saíram também 6 unidades, R$ 60,00, de um pedido em aberto. O mesmo cartão mostra 6 unidades e, logo abaixo, 4 envios com 12.
2. **"Recebidas" deixa o PDV de fora.** Registradas, expedidas e Curva ABC incluem as vendas do balcão; os recebimentos do balcão não entram.
3. **"Abaixo do mínimo" usa regra própria.** Conta produtos inativos e matérias-primas, e por isso diverge do "A repor" do Estoque.
4. **O número não leva aos pedidos.** Não há como ver quais vendas formam o valor, e os mesmos totais aparecem até três vezes.
5. **Leituras demais.** Abrir a tela faz 5 consultas à API. Indicadores é pedido duas vezes, com cerca de 14 leituras do banco em cada uma, e carrega os pedidos do mês inteiro na memória.
6. **Estoque parado** divide a página com as vendas, sem busca nem páginas, e mostra percentual com ponto.
7. **Duplicação:** ainda existe a interface anterior, que só aparece com `VITE_PREMIUM_SKIN=false`.
8. **CI:** a suíte `commercial-insights` não roda no PostgreSQL descartável.

O Dashboard lê a mesma consulta (`registered`, `daily`, `today` e `stock.belowMinimum`). Ela não pode mudar: a tela precisa de leituras próprias.

### 24.2. Proposta do modelo

- **Vendas do mês** e **Estoque parado** em abas separadas, cada uma com a sua leitura.
- Quatro números que são o próprio seletor: Registradas, Enviadas, Recebidas e Devolvidas, comparadas com o mesmo período do mês anterior. Filtro por Pedidos e PDV.
- Um gráfico por dia. Tocar em um dia filtra a lista.
- A lista abaixo mostra os pedidos que formam o número e sempre soma o valor dele. O detalhe conta em que mês cada fato entrou.
- Estoque parado com busca, categoria, ordenação, planilha e detalhe ao lado.

### 24.3. Regras aprovadas

| Indicador | O que conta | Data | Registro de origem |
|---|---|---|---|
| Registradas | Total dos pedidos e das vendas do PDV não cancelados, com desconto e frete. Regra atual, sem mudança. | Registro | Pedido ou venda no PDV |
| Enviadas | Peças que saíram, inclusive em envio parcial, menos a parte do desconto que cabe a elas. Sem frete. | Cada envio | Envio |
| Recebidas | Pagamentos de cobranças de pedidos e recebimentos do PDV, menos os estornos efetivados. | Cada pagamento e cada estorno | Pagamento, recebimento do PDV ou estorno |
| Devolvidas | Crédito sugerido das devoluções. Regra atual, sem mudança. | Registro da devolução | Devolução |

Conferido no código em 30/12/2026:

- **Estorno efetivado:** no PDV, só `PosRefund` com situação `CONFIRMED`, na data da confirmação. Em cobrança, `PaymentRefund` sem `reversedAt`. A confirmar e cancelado não descontam.
- **Sem duplicidade:** a API já recusa gerar cobrança para venda do PDV. Um teste deve garantir que nenhuma venda entre pelos dois caminhos. A devolução não reduz Recebidas; só o estorno reduz.
- **Rateio do desconto:** proporcional ao valor das peças. O último envio recebe a diferença de centavos, para a soma dos envios ser igual aos itens menos o desconto.
- **Pedidos concluídos antes de 02/12/2026** não têm registro de envio (`20261202100000_shipments` só marcou as quantidades). Entram pela data de conclusão, com o próprio pedido como origem. Sem isso, os meses anteriores ficariam zerados.
- **Rastreabilidade:** cada número abre a lista que o forma, a soma da lista é o número, e cada linha mostra a conta e leva ao registro de origem.
- **Servidor:** totais, dias e páginas são calculados no banco. A tela não recebe o mês inteiro.
- **Dashboard:** `GET /commerce/insights` e o que o Dashboard lê não mudam. A tela tem leituras próprias, e a suíte `commercial-insights` fixa o contrato e os valores que o Dashboard lê.
- **CI:** a suíte `commercial-insights` está no PostgreSQL descartável, junto com a suíte das leituras novas.
- **Curva ABC não muda:** ela conta pedidos concluídos, sem desconto. Por isso "Mais vendidos" deixa de mostrar a letra da classe: os totais podem ser diferentes.

### 24.4. Pendências mantidas

1. Gravar uma compra com login (falta fornecedor na conta de teste) e conferir os filtros de cobrança vencida, a receber e paga (seção 19 e 20).
2. Perda de resposta e queda de internet no envio, cobertas só por testes automatizados (seção 23).
3. Remoção das compatibilidades temporárias (21.1, 22.2 e 23.1) e oportunidades de 22.1 e 23.2.
4. Antes da produção: backup do dia e ensaio da volta em cópia do banco (`docs/operations/publicacao-comercial-producao.md`).

### 24.5. Implementação

- **API (ADMIN, sem migração):** `GET /commerce/sales-indicators` (os quatro números, dias, mês anterior, mais vendidos), `/records` (lista paginada de um número, por dia e origem) e `/orders/:id` (conta e história do pedido). Uma só definição SQL por indicador alimenta total, dias, lista e detalhe.
- **Estoque parado:** `GET /commerce/stock-aging` ganhou busca, página e o valor do estoque ao custo no mesmo recorte.
- **Tela:** duas abas, uma leitura de resumo e uma de lista ao abrir (eram 5). O detalhe só é lido quando alguém o abre. "Abaixo do mínimo" saiu daqui: a contagem oficial é "A repor", no Estoque.
- **Removido:** `StockAgingSection`, `SalesReading`, `sales-comparison` e a interface anterior de `VITE_PREMIUM_SKIN=false` nesta página.
- **Dashboard:** nenhum arquivo dele nem `commercial-insights.ts` mudou.
- **Limite conhecido:** só o PDV tem estorno a confirmar. Em cobrança, o estorno nasce efetivado pelo provedor.

### 24.6. Verificação

- Um banco descartável recebeu as 163 vendas fictícias do modelo aprovado: os 36 totais (4 números, 3 meses, 3 recortes de origem) saíram iguais aos do modelo, que calcula por outro código.
- Volume: 120 mil pedidos em duas empresas, 5 mil no mês. Resumo em 0,6 s e lista entre 0,05 e 0,4 s na máquina de desenvolvimento; a resposta do resumo tem 8 KB, qualquer que seja o número de vendas.
- Tela real ligada a essas leituras: 111 verificações, em 11 larguras de 320 a 1920 px e nos dois temas, sem rolagem lateral nem texto cortado.
- CI: as suítes comerciais no PostgreSQL descartável passaram com 221 testes e nenhum pulado, já com `commercial-insights` e `sales-indicators`.
- A conferência com login na homologação está em 24.9.

### 24.7. Compatibilidade temporária

| Situação | Comportamento | Remoção |
|---|---|---|
| Aba aberta antes do Lote 6 | `stockAging` sem `page` devolve a lista inteira, como antes. `insights` continua existindo para o Dashboard. | Tornar `page` obrigatória na consulta do estoque parado quando não houver mais abas anteriores: 30 dias após a publicação em produção. |
| Web nova, API anterior | A Web não abre a porta até a API ter `/commerce/sales-indicators`, que passa a ser a rota exigida no lugar da citada em 23.1. | Trocar a cada lote que criar rota nova. |

### 24.8. Oportunidades fora do lote

- `PosPayment` não tem índice por data. No volume medido não faz falta; avaliar com uma migração se uma empresa passar de centenas de milhares de vendas no balcão.
- Categoria no Estoque parado filtra só a categoria exata, como antes, sem incluir as subcategorias.

### 24.9. Validação com login e encerramento (30/12/2026)

CI da `main` verde e API e Web publicadas na homologação no mesmo commit, `87709a9`. Produção continua em `c721fe0`.

| Verificação | Resultado |
|---|---|
| Envio parcial do `#4B23D85A` | Enviadas passou de R$ 66,00 para R$ 126,00. São dois envios de R$ 30,00, 3 de 10 unidades cada, e cada um abre o próprio envio. |
| Totais depois de duas vendas de teste no PDV (R$ 25,00 em dinheiro e R$ 36,00 em Pix) | Registradas R$ 227,00, Enviadas R$ 187,00. A soma de cada lista é o número. |
| Devoluções | R$ 10,00 e R$ 18,00. Devolvidas R$ 28,00, e o estoque voltou às quantidades certas. |
| Estorno em dinheiro, já confirmado | Desconta na hora: Recebidas R$ 51,00. |
| Estorno em Pix, a confirmar | Aparece como "Ainda não conta" e não desconta. Depois de confirmado, Recebidas vai a R$ 33,00. |
| Filtro Só PDV e mês sem vendas | R$ 61,00, R$ 61,00, R$ 51,00 e R$ 28,00 antes da confirmação do Pix. Novembro zerado, com aviso. |
| Dashboard | Os mesmos valores antes e depois da publicação, conferidos antes de criar os dados de teste. |
| Aba aberta antes da publicação | Atualizou os indicadores e o estoque parado contra a API nova. |

Dados criados na homologação, todos identificados com `TESTE-L6`: um caixa, já fechado sem diferença, as vendas `#B4DAA8A4` e `#9E2EA582`, duas devoluções e dois reembolsos. Nenhum dinheiro real foi movimentado.

**Conferido só pelos testes automáticos, sem repetição com login:**

- Recebimento e estorno por cobrança de pedido. Criar cobrança ou registrar pagamento tenta enviar WhatsApp ao cliente, e esse envio não foi autorizado.
- Lista e planilha do Estoque parado com produtos. Na homologação todo produto com saldo teve venda recente, e a tela mostrou o aviso de lista vazia.

**Detalhe visual pendente:** na venda do PDV, a história mostra "Recebido" antes de "Registrado" (a lista segue o horário gravado em cada fato). Os valores não mudam. Corrigir junto com o Lote 7.

## 25. Evolução do Comercial, Lote 7: PDV (30/12/2026; publicado na homologação pelas PRs #1453, #1454 e #1455, `3395740`; **aberto**, ver 25.12)

O PDV foi escolhido porque movimenta dinheiro todo dia. Notas fiscais dependem do contador e do provedor, e a emissão segue indisponível.

### 25.1. Diagnóstico

Conferido no código e, quando indicado, na homologação com login.

**Risco de erro com dinheiro**

1. **Resposta perdida.** Se a internet cai no meio do registro, a tela pode dizer que nada foi registrado, mesmo com a venda gravada.
2. **Venda repetida ou travada.** Recarregar a página perde o carrinho e a chave da tentativa, e o operador pode registrar de novo. Esvaziar o carrinho mantém a chave antiga, e a próxima venda pode ser recusada até recarregar.
3. **Estoque desatualizado na tela.** Depois de vender, a vitrine continua com o saldo anterior até recarregar a página (visto na homologação). A API confere o saldo, então não há venda sem estoque, mas o operador vê um número errado.
4. **Fechamento que não é cego.** A tela pede para contar antes de ver o esperado, mas o supervisor vê o esperado logo acima.
5. **Caixa esquecido.** A API permite que o supervisor feche o caixa de outra pessoa, mas a tela não tem esse botão.

**Trabalho a mais**

6. A quantidade só muda de um em um.
7. Devolver exige cinco passos até a venda, dois formulários e até três listas que, na maioria das vezes, têm uma única opção.
8. O operador não tem lista das próprias vendas e só imprime o comprovante logo após vender.
9. No computador, a barra "Finalizar venda" cobre as formas de pagamento.
10. A vitrine mostra os 20 primeiros por ordem alfabética.
11. As mesmas sessões aparecem em mais de uma lista na Supervisão, e Pedidos não informa que a venda teve devolução.

**Técnico**

12. O supervisor dispara cinco leituras ao abrir. A lista de sessões para em 50 e a de reembolsos em 100, sem aviso.
13. A interface antiga (`VITE_PREMIUM_SKIN=false`) ainda duplica a página.
14. `pos-reports` só é testado em `financial-reports.postgres.spec.ts`, que não roda na CI.

**Preservar:** proteção contra repetição na API, caixa que nunca fica negativo, sessão fechada imutável, estornos por novo lançamento, razão única de recebimentos e comprovante não fiscal.

### 25.2. Modelo proposto

- **Vender:** produtos e venda lado a lado, quantidade digitável, saldo atualizado após cada venda e formas de pagamento sempre visíveis. No celular, produtos e fechamento viram dois passos.
- **Internet caiu:** o carrinho trava e o único caminho é "Conferir esta venda", que usa a mesma chave e nunca registra duas vezes. A tentativa sobrevive a recarregar a página.
- **Vendas:** lista com busca por comprovante, cliente ou produto. O operador vê as do próprio caixa.
- **Devolver:** um formulário só. O sistema calcula o valor com o desconto e divide pela forma em que a venda foi paga. Pix e cartão continuam a confirmar.
- **Meu caixa:** entradas, retiradas e fechamento cego para todos os perfis. O esperado e a diferença aparecem depois.
- **Caixas da equipe:** caixas abertos primeiro, diferenças, planilha e fechamento de caixa esquecido, com motivo.

### 25.3. Regras aprovadas

Aprovadas pelo responsável em 30/12/2026, junto com a implementação em uma única PR.

| Regra | Decisão |
|---|---|
| Quem devolve e dá desconto | Só gerente e administrador, como hoje. |
| Fechamento cego | Vale também para o supervisor. O esperado de um caixa aberto não aparece. |
| Caixa de outra pessoa | O supervisor fecha com motivo obrigatório, registrado na Auditoria. |
| Devolver e reembolsar | Uma operação única na API: ou grava tudo, ou nada. Hoje são duas chamadas. |
| Mais vendidos na vitrine | Unidades vendidas nos últimos 30 dias, com saldo primeiro. |

### 25.4. Fora do lote

- Nota fiscal, integração com maquininha e Pix automático.
- Vender sem internet. A proposta só evita a repetição quando a resposta se perde.

### 25.5. Implementação

- **Venda:** a tentativa é gravada no navegador antes do envio, por pessoa e empresa. Sem resposta, a única saída é conferir com a mesma chave (`GET /commerce/pos/attempts/:key`). Se a chave já registrou outra venda, a tela mostra qual foi e só então libera uma chave nova.
- **Devolução:** `POST /commerce/pos/sales/:id/return-refund` grava devolução, estoque, reembolsos, razão e auditoria em uma transação. O servidor calcula o valor e divide pelas formas pagas, dinheiro primeiro, e recusa se o valor mostrado na tela mudou. Pix, cartão e transferência nascem a confirmar e só saem dos recebidos na confirmação. Cancelar um estorno devolve o valor à fila, em "Falta reembolsar".
- **Caixa:** o esperado de um caixa aberto não sai da API para nenhum perfil. Fechar o caixa de outra pessoa exige motivo e grava na Auditoria quem fechou.
- **Listas no servidor:** vendas (`GET /commerce/pos/sales`) e caixas da equipe (`GET /commerce/pos/sessions`) com busca, filtro, totais e página. O operador recebe só as próprias vendas.
- **Pedidos:** venda do PDV não é mais devolvida por Pedidos, porque ali o reembolso ficava de fora. O pedido leva à venda no PDV.
- **Indicadores Comerciais:** a história da venda do PDV segue a ordem dos fatos (registrada, recebida, devolvida, reembolsada). O banco carimba pagamento e reembolso no início da transação, alguns milissegundos antes do pedido, e a lista ordenava só por esse horário.
- **Removido:** interface de `VITE_PREMIUM_SKIN=false` no PDV, relatório de caixa separado, reembolso em dois formulários e as rotas que só eles usavam.
- **Dashboard:** nenhum arquivo dele mudou.

### 25.6. Falha encontrada durante a implementação

Dois reembolsos em dinheiro feitos ao mesmo tempo, na mesma gaveta, passavam os dois: em 8 de 8 repetições o caixa ficou com R$ 10,00 negativos. A checagem lia o saldo antes de travar o caixa. Agora a gaveta é travada antes da conta, e um teste no PostgreSQL cobre o caso.

### 25.7. Migração

Nenhuma. As regras usam as tabelas e as travas que já existiam. Com 60 mil vendas por empresa, a consulta mais lenta foi a busca do comprovante em qualquer data, com 0,58 s; as listas do dia ficaram em até 5 ms. Índice novo não se justificou.

### 25.8. Verificação

- **API no PostgreSQL descartável:** PDV, reembolsos, vendas e indicadores somam 42 testes, com repetição da mesma chave, pedidos simultâneos, falha no meio da devolução, isolamento entre empresas e papéis.
- **CI:** passam a rodar `pos-sales`, `financial-reports` (relatórios de caixa), `financial-ledger` e `financial-audit`, que antes não rodavam.
- **Tela real com BFF, API e banco reais, só com dados fictícios:** 52 conferências de fluxo, entre elas clique duplo, duas abas com a mesma venda, resposta perdida na venda e na devolução, e internet fora do ar.
- **Larguras:** 12, de 320 a 1920 px, nos dois temas, 216 telas, sem rolagem lateral nem texto cortado.
- **Com login na homologação:** resultado em 25.11.

### 25.9. Compatibilidade temporária

| Situação | Comportamento | Remoção |
|---|---|---|
| Web anterior, API nova | Vender, caixa e comprovante continuam. Reembolsar e o relatório de caixa antigos respondem "não encontrado" até recarregar a página; nada é gravado pela metade. A API ainda envia `sales: null` no caixa, campo que a Web anterior exige. | Tirar `sales: null` de `pos.ts` 30 dias após a publicação em produção. |
| Web nova, API anterior | A Web não abre a porta até a API ter `/commerce/pos/sales`, que substitui a rota citada em 24.7. | Trocar a cada lote que criar rota nova. |

### 25.10. Oportunidades fora do lote

- Os alertas de reembolso do Financeiro listam os pendentes, mas não levam à venda no PDV.
- Relatório consolidado de caixa por operador: a planilha por período cobre a necessidade atual.

### 25.11. Validação com login na homologação (30/12/2026)

PR #1453 integrada em `3445711`, com CI verde, sem conflito e sem migração. API e Web publicadas na mesma versão. Produção segue em `c721fe0`.

| Item | Resultado |
|---|---|
| Aba aberta antes da publicação | Aprovado: abriu o caixa com a API nova |
| Venda (dinheiro + Pix, cartão, Pix, dinheiro) | Aprovado: 4 vendas, R$ 63,00 |
| Recuperação do carrinho ao recarregar | Aprovado |
| Mesma venda enviada por duas abas | Aprovado: uma só venda, com o mesmo comprovante |
| Perda real de conexão | **Não conferido com login:** o navegador de teste não corta a rede. Coberto nos testes automáticos |
| Fechamento cego | Aprovado: contado R$ 54,00, esperado R$ 55,00, falta de R$ 1,00 só revelada depois |
| Devolução parcial, reembolso e estoque | Aprovado: R$ 28,00 (dinheiro confirmado, Pix a confirmar); as unidades voltaram ao estoque |
| Confirmação do reembolso nos Indicadores | Aprovado: "Recebidas" foi de R$ 76,00 para R$ 68,00 só depois de confirmar; eventos em ordem |
| Dashboard | Aprovado: valores coerentes, layout igual |
| Fechamento por supervisor com auditoria | **Não conferido com login:** falta uma segunda pessoa com caixa aberto. Coberto nos testes automáticos |
| Permissões por perfil | **Não conferido com login:** os dois acessos da empresa são de administrador. Coberto nos testes automáticos |

**Falha encontrada na Auditoria.** Os eventos do PDV eram gravados, mas apareciam como "Não reconhecido (POS_SALE_COMPLETED)" e "Ator não identificado". Causa: faltavam os nomes em português, e a Auditoria só buscava o autor pela pessoa, enquanto o PDV grava o usuário.

**Correção.** Os eventos do PDV e do caixa ganharam nome. A Auditoria encontra a pessoa ligada ao usuário, só dentro da empresa, na lista, no detalhe, no resumo, no filtro e na planilha. Vale também para o que já foi gravado, sem migração. Usuário sem pessoa ligada continua "Ator não identificado".

**Dados de teste** marcados "TESTE-L7" na homologação: um caixa fechado, 4 vendas, 1 devolução e 2 reembolsos.

### 25.12. Auditoria conferida com login e cenário das validações pendentes (30/12/2026)

PR #1454 integrada em `0e2d376`, com CI verde e sem conflito. API e Web na mesma versão. Produção segue em `c721fe0`.

**Auditoria, com login de administrador**

| Item | Resultado |
|---|---|
| Eventos do PDV gravados antes da correção | Aprovado: os 17 registros dos testes dos Lotes 6 e 7 mostram o nome do evento e quem agiu |
| Resumo por pessoa | Aprovado: 34 e 10 registros, um total para cada acesso |
| Filtro por pessoa | Aprovado: o segundo acesso traz só os 10 registros dele |
| Detalhe do registro | Autor e motivo corretos; os campos apareciam em inglês e em centavos |
| Eventos fora do PDV | 5 tipos ainda apareciam como "Não reconhecido", entre eles a troca de acesso de um membro |
| Registro novo, gravado depois da correção | **Não conferido:** será o primeiro evento do roteiro abaixo |

**Ajuste integrado na PR #1455 (`3395740`) e publicado na homologação.** Nomes em português para os demais eventos auditados e para os campos do PDV no detalhe, com valores em dinheiro ("Diferença: -R$ 1,00") e papéis por nome. Só apresentação: nada muda no que é gravado.

**Cenário preparado**

- Nenhum caixa aberto na homologação. Vendas, devoluções e caixas "TESTE-L6" e "TESTE-L7" preservados.
- Operador do teste: `nexogestao@gmail.com`, passado a Operador em 30/12/2026 com autorização do William, só na homologação. Volta a administrador no fim ou se o teste for interrompido.
- Supervisor: `williammachado5525@gmail.com`, que segue administrador.

**Roteiro no celular, como Operador**

1. Entrar e abrir o PDV. Esperado: só "Vender", "Vendas" e "Meu caixa"; sem "Caixas da equipe".
2. Abrir o caixa com R$ 50,00. Montar uma venda: não há campo "Desconto".
3. Com a venda montada e o Pix escolhido, ligar o modo avião e tocar em "Finalizar venda". Esperado: "Não deu para confirmar a venda", com a venda preservada.
4. Tocar em "Conferir esta venda" ainda sem internet. Esperado: "Ainda não deu para conferir".
5. Desligar o modo avião e conferir de novo. Esperado: "Esta venda não tinha entrado", e então finalizar; ou "A venda já estava registrada". Nos dois casos, uma venda só.
6. Em "Vendas", abrir a venda. Esperado: "Para devolver, chame um supervisor" e nenhuma venda de outra pessoa.
7. Deixar o caixa aberto.

**Depois, como supervisor:** conferir se a venda é única, fechar o caixa do operador sem motivo (deve recusar) e com motivo, e conferir na Auditoria quem fechou, o motivo e a diferença.

O Lote 7 continua aberto até esse roteiro ser concluído.

## 26. Auditoria integrada do Comercial, Lotes 1 a 7 (30/12/2026; somente leitura)

**Parecer:** estoque, reservas e caixa estão corretos. O que falta corrigir está no fim do pedido de venda: cobrança depois de devolução, reembolso e pedidos sem saída. Nenhum achado P0: não foi encontrado dado corrompido nem acesso de uma empresa aos dados de outra.

Auditoria somente leitura dos Lotes 1 a 7, feita em 30/12/2026 sobre a `main` em `3395740`, com reprodução em bancos descartáveis. Repositório, homologação e produção não foram alterados.

| Prioridade | O que significa | Achados |
|---|---|---|
| P0 | Perda de dados, vazamento ou parada | 0 |
| P1 | Valor errado ou operação sem saída | 3 |
| P2 | Falha em situação específica, controle ou rastreio incompleto | 9 |
| P3 | Limpeza, texto, desempenho futuro e melhorias | 10 |

### 26.1. P1: corrigir primeiro

Os três valem para pedidos fora do PDV. No PDV, devolução e reembolso já saem juntos e corretos.

| Nº | Achado | Evidência | Efeito |
|---|---|---|---|
| P1-1 | A cobrança ignora o que foi devolvido | `sales-orders.ts:1028` usa sempre o total do pedido. Pedido de R$ 19,00 devolvido por inteiro ainda gerou cobrança de R$ 19,00. `sales-journey.ts:46` segue sugerindo "Gerar a cobrança", e `FinanceNextActions.tsx:65` lista o pedido devolvido como "venda enviada sem cobrança". | Cobrança indevida. Cobrança aberta antes da devolução mantém o valor cheio; hoje só se corrige à mão no Financeiro. |
| P1-2 | Não há como registrar reembolso de pedido pago manualmente | `CommercePages.tsx:898` manda reembolsar no Financeiro, mas a função não existe. O único registro está em `payment-refunds.service.ts:25`, chamado só pelo aviso do Stripe. | "Recebidas" e o Financeiro ficam acima do real. |
| P1-3 | Há pedidos que não podem ser concluídos nem cancelados | Envio parcial com tudo devolvido: cancelamento recusado (`sales-orders.ts:963`), 3 unidades seguiram reservadas no teste. Pedido pago antes do envio: `sales-orders.ts:970` manda cancelar a cobrança, e o Financeiro recusa cobrança paga. | Estoque preso e mensagens que indicam um caminho que não resolve. |

### 26.2. P2: corrigir em seguida

| Nº | Achado | Evidência | Efeito |
|---|---|---|---|
| P2-1 | Operações simultâneas nos mesmos produtos podem travar entre si | 7 casos em cerca de 800 operações aleatórias. Criar pedido ou compra bloqueia os produtos na ordem digitada, em conflito com `purchases.ts:707` e `stock-adjustments.ts:131`. Não há nova tentativa. | Uma das operações falha com erro interno (500). Nada é gravado pela metade. |
| P2-2 | Custo desconhecido entra na média como zero | `purchases.ts:243`: 10 un. sem custo + 10 un. a R$ 10,00 resultam em R$ 5,00. | Margem acima da real. |
| P2-3 | A Auditoria não mostra boa parte do Comercial | Sem evento para criar, cancelar, enviar, devolver ou cobrar pedido; criar, receber ou cancelar compra; e movimentar estoque. | O autor fica no próprio registro, mas não aparece na Auditoria. |
| P2-4 | Fornecedor não guarda quem criou ou alterou | `commerce.service.ts:293`, `369` e `398` não recebem o usuário. | Não dá para saber quem mudou o cadastro. |
| P2-5 | Pedido enviado sem cliente nunca pode ser cobrado | A edição do pedido não aceita cliente (`order-edit.ts:38`). | A venda fica fora do Financeiro. |
| P2-6 | Compra recebida em parte não pode ser encerrada | Situações possíveis: aberta, parcial, recebida ou cancelada. | O saldo que não virá segue como "a chegar" e reduz a sugestão de reposição. |
| P2-7 | Compras não chegam ao resultado financeiro | `treasury-release.ts:5` está desligado; compra paga antecipadamente não gera lançamento. | O resultado não considera compras. **Decisão de 30/12/2026: permanecem desligadas.** |
| P2-8 | Testes importantes fora da verificação automática | Seis conjuntos do Comercial (Curva ABC, margem, categorias e ficha técnica), dois de serviços e seis do Financeiro. | Uma quebra nessas áreas pode passar despercebida. |
| P2-9 | Produção distante da `main` | 15 integrações, 301 arquivos e 3 migrações de diferença. | Publicação mais arriscada; as compatibilidades temporárias não podem sair. |

### 26.3. P3: limpeza e melhorias

| Nº | Tema | Achado |
|---|---|---|
| P3-1 | Rótulos da Auditoria | Categoria, marca e tesouraria ainda aparecem como "Não reconhecido": o nome previsto não corresponde ao gravado (`product-categories.ts:142`). |
| P3-2 | Texto da devolução | A tela diz que avariados ficam "sem entrada no estoque" (`CommercePages.tsx:918`), mas eles entram no saldo de avariados. |
| P3-3 | Legado na API | Rotas antigas de movimentações, fornecedores, separação e envio, mantidas até a produção ser publicada. |
| P3-4 | Código sem uso na web | Sete consultas da camada intermediária e sete tipos compartilhados sem uso. |
| P3-5 | Arquivos grandes | `CommercePages.tsx` tem 1.685 linhas e `sales-orders.ts`, 1.714. |
| P3-6 | Desempenho com muito volume | Com 120 mil pedidos por empresa: busca em Pedidos 1,2 s; em Envios 2,3 s; Estoque parado 2,4 s. Reposição devolve 2,7 MB com 5 mil produtos. Não é urgente hoje. |
| P3-7 | Perfis | Fora do PDV, só o Administrador acessa o Comercial. Não há perfil para separação nem para compras. |
| P3-8 | Compras | O recebimento não registra preço diferente do pedido, frete ou impostos. Não há devolução ao fornecedor. |
| P3-9 | Telas de 768 px ou mais | Alguns botões e campos do PDV têm 40 px de altura, abaixo dos 44 px usados no celular. |
| P3-10 | Leitura entre módulos | "Saúde financeira" exclui o PDV e explica a diferença; o alerta "sem cobrança" do Financeiro só olha a primeira página de pedidos; o filtro de categoria do Estoque parado não inclui subcategorias. |

### 26.4. O que está correto

O ensaio fez cerca de 800 operações aleatórias e simultâneas (218 vendas e pedidos, 102 devoluções, 772 movimentos de estoque). Todas as contas fecharam.

| Área | Conferido |
|---|---|
| Estoque e reservas | Saldos iguais à soma dos movimentos; reservado igual às reservas ativas e nunca acima do saldo |
| Envios e devoluções | Iguais à soma dos registros; crédito nunca acima do cobrado do cliente |
| PDV e caixa | Pago igual ao total da venda; reembolso nunca acima do devolvido; gaveta nunca negativa |
| Compras | Recebido nunca acima do pedido |
| Indicadores | Registradas, devolvidas e recebidas iguais à soma direta no banco |
| Empresas e permissões | Pedido de outra empresa responde "não encontrado"; todas as rotas do Comercial exigem login e perfil |
| Telas do PDV | 216 combinações, de 320 a 1.920 px, claro e escuro: sem rolagem lateral nem corte |

### 26.5. Ordem de correção

| Ordem | Lote | Inclui |
|---|---|---|
| 1 | A. Fechamento do pedido | P1-1, P1-2, P1-3 e P2-5 |
| 2 | B. Segurança da operação | P2-1, P2-2 e P2-8 |
| 3 | C. Rastreio e compras | P2-3, P2-4, P2-6, P3-1 e P3-2 |
| 4 | D. Publicação e limpeza | P2-9 e, depois dela, P3-3 a P3-5 |
| Depois | E. Evolução | P3-6 a P3-10 |

### 26.6. Limites

- A fila de Separação e a lista de vendas do PDV não foram medidas com muito volume. Os demais tempos são aproximados.
- Só as telas do PDV foram repetidas nesta auditoria. A faixa de 320 a 430 px foi conferida em navegador simulado.
- Dois conjuntos de testes de serviços não rodaram por completo no ambiente local, por falha do próprio ambiente.

## 27. Evolução do Comercial, Lote A: fechamento do pedido (31/12/2026; PR #1457, em homologação com a chave desligada)

**Situação:** desenho revisado e implementação autorizados pelo William em 31/12/2026. Uma única PR em rascunho, com as gravações novas **desligadas por padrão**. Sem merge, sem publicação e sem mudança em produção. O Lote 7 continua aberto (25.12).

Todo pedido passa a ter saída, e nenhuma cobrança fica acima do que o cliente deve. Corrige os achados P1 da auditoria (26.1).

### 27.1. Os seis valores

Uma só conta no servidor (`common/finance/order-money.ts`), lida por Pedidos, Financeiro, lembretes, links e telas. A Web não recalcula.

| Valor | Conta |
|---|---|
| Original | Total do pedido no registro |
| Líquido | Original − cancelado − devolvido. Pedido cancelado por inteiro vale zero |
| Recebido | Pagamentos de todas as cobranças do pedido, inclusive as canceladas |
| Reembolsado | Reembolsos não desfeitos |
| A cobrar | Líquido − recebido, quando positivo, sem passar da cobrança ativa. Reembolso não reabre a dívida |
| A devolver | (Recebido − reembolsado) − líquido, quando positivo |

A cobrança ativa fica **suspensa** quando passa do correto. A suspensão é calculada, nunca gravada: sem recebimento manual, lembrete ou link novo até o ajuste.

### 27.2. Regras

1. Cancela-se só o que não foi enviado, tudo ou parte, por item, com motivo. Sem envio, o pedido fica Cancelado; com envio, cancelar o restante o deixa Enviado. A reserva é liberada na mesma operação.
2. Pedido pago pode ser cancelado; o recebido vira saldo a devolver.
3. Cancelar ou devolver com cobrança aberta pede a escolha: ajustar junto, ou deixar a cobrança suspensa.
4. Reembolso manual só por Administrador e Gerente, depois de devolvido o dinheiro, com motivo, data e autor. Erro é desfeito com motivo, sem apagar.
5. Pagamento pelo Stripe é reembolsado no Stripe. O registro manual é recusado.
6. Pedido sem cliente pode receber um, uma única vez, enquanto não houver cobrança.
7. O frete não é devolvido quando houve envio.
8. Venda do PDV fica fora: devolução e reembolso continuam no PDV.
9. Compras no resultado financeiro permanecem desligadas.

### 27.3. Matriz de cenários

Itens de R$ 200,00, desconto de R$ 20,00 e frete de R$ 10,00: total de R$ 190,00. Cobrança já ajustada.

| Nº | Antes | Ação | Vale hoje | Cobrança | A devolver |
|---|---|---|---|---|---|
| 1 | Nada enviado, sem cobrança | Cancelar tudo | R$ 0,00 | Nenhuma | R$ 0,00 |
| 2 | Nada enviado, aberta | Cancelar tudo | R$ 0,00 | Cancelada | R$ 0,00 |
| 3 | Nada enviado, R$ 70,00 pagos | Cancelar tudo | R$ 0,00 | Paga, R$ 70,00 | R$ 70,00 |
| 4 | Nada enviado, paga | Cancelar tudo | R$ 0,00 | Paga, R$ 190,00 | R$ 190,00 |
| 5 | Nada enviado, aberta | Cancelar parte | R$ 118,00 | Aberta, R$ 118,00 | R$ 0,00 |
| 6 | Nada enviado, paga | Cancelar parte | R$ 118,00 | Paga, R$ 190,00 | R$ 72,00 |
| 7 | Enviado em parte, sem cobrança | Cancelar o restante | R$ 118,00 | Gerar por R$ 118,00 | R$ 0,00 |
| 8 | Enviado em parte, aberta | Cancelar o restante | R$ 118,00 | Aberta, R$ 118,00 | R$ 0,00 |
| 9 | Enviado em parte, R$ 70,00 pagos | Cancelar o restante | R$ 118,00 | Aberta, faltam R$ 48,00 | R$ 0,00 |
| 10 | Enviado em parte, R$ 150,00 pagos | Cancelar o restante | R$ 118,00 | Paga, R$ 150,00 | R$ 32,00 |
| 11 | Enviado em parte, paga | Cancelar o restante | R$ 118,00 | Paga, R$ 190,00 | R$ 72,00 |
| 12 | Enviado, sem cobrança | Devolver parte | R$ 136,00 | Gerar por R$ 136,00 | R$ 0,00 |
| 13 | Enviado, aberta | Devolver parte | R$ 136,00 | Aberta, R$ 136,00 | R$ 0,00 |
| 14 | Enviado, R$ 70,00 pagos | Devolver parte | R$ 136,00 | Aberta, faltam R$ 66,00 | R$ 0,00 |
| 15 | Enviado, R$ 150,00 pagos | Devolver parte | R$ 136,00 | Paga, R$ 150,00 | R$ 14,00 |
| 16 | Enviado, paga | Devolver parte | R$ 136,00 | Paga, R$ 190,00 | R$ 54,00 |
| 17 | Enviado, aberta | Devolver tudo | R$ 10,00 (frete) | Aberta, R$ 10,00 | R$ 0,00 |
| 18 | Enviado, paga | Devolver tudo | R$ 10,00 (frete) | Paga, R$ 190,00 | R$ 180,00 |
| 19 | Enviado em parte, paga | Devolver o enviado e cancelar o restante | R$ 10,00 (frete) | Paga, R$ 190,00 | R$ 180,00 |

Operações sucessivas; cada linha mostra os valores depois do passo.

| Nº | Passo | Líquido | Recebido | Reembolsado | A cobrar | A devolver |
|---|---|---|---|---|---|---|
| 20 | Pago e enviado; devolve 3 de 10 | R$ 136,00 | R$ 190,00 | R$ 0,00 | R$ 0,00 | R$ 54,00 |
| | Reembolsa R$ 54,00 | R$ 136,00 | R$ 190,00 | R$ 54,00 | R$ 0,00 | R$ 0,00 |
| | Devolve mais 2 | R$ 100,00 | R$ 190,00 | R$ 54,00 | R$ 0,00 | R$ 36,00 |
| | Reembolsa R$ 20,00 e depois R$ 16,00 | R$ 100,00 | R$ 190,00 | R$ 90,00 | R$ 0,00 | R$ 0,00 |
| | Devolve os 5 restantes | R$ 10,00 | R$ 190,00 | R$ 90,00 | R$ 0,00 | R$ 90,00 |
| | Reembolsa R$ 90,00 | R$ 10,00 | R$ 190,00 | R$ 180,00 | R$ 0,00 | R$ 0,00 |
| 21 | Cobrança aberta; cancela 2 | R$ 154,00 | R$ 0,00 | R$ 0,00 | R$ 154,00 | R$ 0,00 |
| | Envia 5 e devolve 1 | R$ 136,00 | R$ 0,00 | R$ 0,00 | R$ 136,00 | R$ 0,00 |
| | Cancela os 3 restantes | R$ 82,00 | R$ 0,00 | R$ 0,00 | R$ 82,00 | R$ 0,00 |
| | Recebe R$ 82,00 | R$ 82,00 | R$ 82,00 | R$ 0,00 | R$ 0,00 | R$ 0,00 |
| 22 | R$ 100,00 + R$ 50,00 pagos, 6 enviados; cancela 4 | R$ 118,00 | R$ 150,00 | R$ 0,00 | R$ 0,00 | R$ 32,00 |
| | Reembolsa R$ 32,00 | R$ 118,00 | R$ 150,00 | R$ 32,00 | R$ 0,00 | R$ 0,00 |
| | Devolve 2 | R$ 82,00 | R$ 150,00 | R$ 32,00 | R$ 0,00 | R$ 36,00 |
| | Reembolsa R$ 36,00 | R$ 82,00 | R$ 150,00 | R$ 68,00 | R$ 0,00 | R$ 0,00 |
| 23 | Devolveu 3, reembolsou R$ 54,00 e desfez | R$ 136,00 | R$ 190,00 | R$ 0,00 | R$ 0,00 | R$ 54,00 |
| | Reembolsa R$ 50,00 e depois R$ 4,00 | R$ 136,00 | R$ 190,00 | R$ 54,00 | R$ 0,00 | R$ 0,00 |
| 24 | Devolveu 3; cliente paga R$ 190,00 pelo link antigo | R$ 136,00 | R$ 190,00 | R$ 0,00 | R$ 0,00 | R$ 54,00 |
| 25 | Cobrança cancelada e outra gerada; cliente paga o link da primeira | R$ 190,00 | R$ 190,00 | R$ 0,00 | R$ 0,00 | R$ 0,00 |
| 26 | Pago no Pix e também pelo link | R$ 190,00 | R$ 380,00 | R$ 0,00 | R$ 0,00 | R$ 190,00 |
| 27 | Pedido cancelado; cliente paga pelo link antigo | R$ 0,00 | R$ 190,00 | R$ 0,00 | R$ 0,00 | R$ 190,00 |
| 28 | Pago pelo link; reembolso de R$ 54,00 no Stripe; depois devolve 3 | R$ 136,00 | R$ 190,00 | R$ 54,00 | R$ 0,00 | R$ 0,00 |

No cenário 25, a segunda cobrança fica suspensa e é cancelada no ajuste: o cliente não paga duas vezes.

Bloqueios:

| Nº | Situação | Resultado |
|---|---|---|
| 29 | Reembolso acima do limite, ou com data fora do intervalo | Recusado, mostrando o limite |
| 30 | Reembolso manual de pagamento do Stripe | Recusado; fazer no Stripe |
| 31 | Vendável + avariado acima do que pode voltar | Recusado |
| 32 | Pedido enviado sem cliente | Informar o cliente e gerar a cobrança |
| 33 | Venda do PDV | Nada muda: devolução e reembolso continuam no PDV |

### 27.4. Links do Stripe

- O link emitido para cobrança de pedido fica registrado, com no máximo um aberto por cobrança.
- Quando a cobrança muda, é paga, cancelada ou suspensa, o link passa a "sendo encerrado" na mesma transação, e a fila existente o encerra no Stripe, com novas tentativas. Até lá, nenhum link novo é emitido.
- Se o cliente pagar um link antigo, o dinheiro é registrado uma única vez, mesmo com a cobrança suspensa, ajustada, paga ou cancelada. O que passar do devido vira saldo a devolver.
- Links emitidos antes da migração não têm registro e não podem ser encerrados pelo sistema; expiram em até 24 horas. O pagamento por eles também é reconhecido.

### 27.5. Técnica

- **Trava:** pedido, cobrança, pagamentos e produtos, sempre nessa ordem.
- **Repetição:** chave e resumo do conteúdo em cancelamento e reembolso. Valor visto na tela no ajuste: se mudou, nada é gravado e a tela mostra o novo.
- **Tudo ou nada:** estoque, cobrança, link e Auditoria na mesma transação.
- **Permissões:** cancelar, devolver e informar cliente, só Administrador. Ajustar e reembolsar, Administrador e Gerente. Operador é recusado na API e na camada intermediária.
- **Módulos:** as rotas do Financeiro nascem na mesma área da cobrança. Em Pedidos, o ajuste usa a rota de Vendas (`POST /commerce/sales-orders/:id/charges/:chargeId/reconcile`), que chama o mesmo serviço.
- **Contratos:** os da carteira e do detalhe da cobrança não mudaram. Os dados novos têm leituras próprias, e a Web anterior continua lendo a API nova.
- **Dashboard:** nenhum arquivo de tela mudou. Vendas registradas e expedidas descontam o cancelado; sem cancelamento parcial, os números são idênticos.
- **PDV:** nenhuma tela mudou. Na API, `pos-refunds.ts` só passou a importar a conta de crédito do novo arquivo.

### 27.6. Migração

`20270110090000_sales_order_closing`, que só acrescenta: quantidade cancelada e pendente no item, duas tabelas de cancelamento, tabela de links e colunas de origem e autoria em `PaymentRefund`. As travas do banco recusam enviar item cancelado, cobrar ou receber acima do correto e reembolsar acima do pago, em qualquer versão do código.

Não há migração de volta: o retorno é pela chave e pela versão mínima (27.7).

### 27.7. Chave e retorno de versão

`COMMERCIAL_CLOSING_WRITES_ENABLED`, desligada quando ausente. Desligada, recusa cancelar itens, cancelar pedido com cobrança, informar cliente e registrar ou desfazer reembolso. Continuam ativos, por serem proteção: suspensão, ajuste, encerramento de link e registro de pagamento atrasado.

1. Publicar com a chave desligada (**versão mínima**) e comparar os totais.
2. Ligar na homologação, com autorização. Na produção, só com autorização própria e backup do dia.
3. Depois do primeiro registro novo, voltar só até a versão mínima.

**Além da versão mínima**, o banco segura o principal, mas a versão antiga ainda enviaria lembrete e link com o valor antigo de uma cobrança suspensa. Antes de um retorno assim, ajustar as suspensas e desligar os lembretes.

### 27.8. Verificação

| O quê | Resultado |
|---|---|
| `order-closing.postgres.spec.ts`, no CI com PostgreSQL | 52 testes: 33 cenários, Stripe depois da suspensão e com falha no encerramento, repetição, concorrência, isolamento, papéis, Auditoria e conferência integrada |
| Ensaio de versões com o código real das duas versões, em banco descartável | 37 conferências: migração sobre banco com dados sem alterar nenhuma linha existente, versão mínima, gravações, retorno, retorno além da mínima e novo avanço |
| Telas com a API e o banco reais, no computador e no celular | 29 conferências em cada percurso, sem falha |
| Responsividade | 160 telas, de 320 a 1.920 px, nos temas claro e escuro, sem estouro |
| Dashboard antes e depois, com os mesmos dados | Idêntico, pixel a pixel, em 1.440 e 390 px, claro e escuro |

As imagens foram entregues ao William em privado, fora do repositório.

### 27.9. Compatibilidade temporária

| O quê | Quando remover |
|---|---|
| A chave, `closing-writes.ts` e a resposta "ainda não liberada" | Com as gravações ligadas em produção e estáveis |
| `CancelWholeOrderButton` e o ramo de tela com a chave desligada | Junto com a chave |
| `adjustCharge` opcional em devolução e cancelamento inteiro, para a Web anterior | Quando nenhuma aba anterior à PR #1457 estiver aberta em produção |

### 27.10. Limites e pendências

1. Validação na homologação com a chave ligada: depende de autorização própria. Com ela desligada, está em 27.11.
2. "A receber" e "Vencido" mostram o valor registrado da cobrança até o ajuste ser confirmado. A suspensa aparece em destaque nas próximas ações.
3. O Stripe foi testado com um substituto, inclusive nas falhas. Falta um pagamento em modo de teste na homologação.
4. Fora do lote: reembolso de O.S. ou cobrança avulsa, fechamento mensal (ADR 0007), documento fiscal e o cabeçalho do Financeiro, que quebra palavras em 320 px (já era assim).

### 27.11. Publicação em homologação (31/12/2026)

**Versão.** API e Web no commit `07cefea`, com o CI da `main` verde. A migração `20270110090000_sales_order_closing` foi aplicada às 06:56 (Brasília), de 141 encontradas. A chave não existe entre as variáveis da API: está desligada. A produção continua em `c721fe0`.

**Totais antes e depois da publicação, sem nenhum teste no meio.** Dashboard e Indicadores ficaram iguais. Uma diferença esperada: pedido cancelado por inteiro aparece na lista por R$ 0,00 (valor líquido), e não mais pelo valor original.

**Fluxos exercitados com login, com dados de teste e a chave desligada:**

| Fluxo | Resultado |
|---|---|
| Pedido `#3A4D6D72`, 4 un. e frete, R$ 45,00: registrar, conferir, enviar, cobrar | Reserva, baixa e cobrança certas |
| Devolver 1 un. sem ajustar | Líquido R$ 35,00; cobrança suspensa em Pedidos e no Financeiro, sem botão de receber |
| Ajustar e receber R$ 35,00 | Cobrança paga, saldos zerados, ajuste na Auditoria |
| Pedido `#33B0E292`, um kit: registrar e cancelar inteiro | Formulário anterior; reservas dos componentes devolvidas |
| PDV: abrir, vender R$ 5,00, devolver com reembolso, fechar | Esperado e contado R$ 10,00, sem diferença; cinco eventos na Auditoria |
| Estoque | Cabo 79 → 76 (−4, +1); Plugue 44; Kit 38 |
| Indicadores | Registradas 290 → 340; Enviadas 250 → 295; Recebidas 68 → 103; Devolvidas 56 → 71 |
| Dashboard e Curva ABC | Pagamentos 839 → 874; ticket R$ 34,00; os mesmos três produtos e valores nas duas telas |
| Ações novas (cancelar o restante, reembolso manual) | Não aparecem |

O único erro no log da API foi a recusa esperada de um envio automático: o WhatsApp está desativado na homologação, e nada saiu.

**Versão mínima segura: `07cefea` com a chave desligada.** Enquanto a chave nunca tiver sido ligada, ainda é possível voltar a `74ae48c` sem desfazer a migração: o ajuste feito com ela desligada muda só o valor da cobrança. Nesse retorno valem os cuidados de 27.7 com cobranças suspensas.

**Falha intermitente do ensaio de promoção.** Ocorreu uma vez, no commit `599ad6d`, ao devolver ao banco as linhas retiradas da Timeline (`timeline-restore.sh`, passo 3), antes de o aplicativo candidato subir. Não tem relação com o Lote A.

- Erro: JSON inválido na linha 1.000.516 de 1.000.558 esperadas. Faltaram as últimas, cerca de 40 KB.
- Causa provável: o fim da saída de `docker exec` se perdeu no caminho entre os dois contêineres, sem código de erro. O mesmo corte, repetido em banco local, produz a mesma mensagem. A perda em si não foi reproduzida com Docker.
- Efeito: o script parou com erro e a hora incompleta não foi gravada. Repetir continua de onde parou.
- Correção: em 27.12.

**Achados da validação:**

1. Tela: depois de receber em "Cobrança selecionada", no Financeiro, o quadro "Dinheiro do pedido" mantém os valores antigos até reabrir a tela. O registro está certo. `refresh()` de `FinancesPage` não relia `finance.orderSettlement`. Correção em 27.12.
2. Tela: em Pedidos, o aviso "Pedido registrado" continua visível depois de cancelar o mesmo pedido. Correção em 27.12.
3. Venda do PDV devolvida segue na lista de Pedidos pelo valor original, porque o PDV foi preservado. A devolução aparece no PDV.
4. Já era assim: o recebimento manual de cobrança fica na Timeline, e não na Auditoria.
5. O banco da homologação não tem backup nem agenda de backup. Causa e alternativas em 27.13.

### 27.12. Correções depois da validação (31/12/2026)

| Ponto | O que mudou | Regressão |
|---|---|---|
| Quadro "Dinheiro do pedido" | `refreshOrderMoney` relê o quadro e o pedido. A atualização do Financeiro passa por ela, então vale para recebimento, ajuste, cancelamento de cobrança e reembolso | `FinancesPage.navigation.test.tsx` |
| Aviso "Pedido registrado" | Sai da tela quando um pedido muda no detalhe | `SalesOrdersPage.premium.contract.test.ts` |
| Volta da Timeline (`timeline-restore.sh`) | O roteiro é gravado em arquivo dentro do contêiner, conferido e só então executado no destino | `timeline-restore.test.mjs`, no CI |

**Como o roteiro da Timeline é conferido.** Hash igual dos dois lados, marca de fim na última linha e contagem de horas e de linhas igual à declarada pelo banco. O que não passa é refeito, até três vezes, sem que o destino seja tocado. Erro do próprio SQL não se repete: para na hora. A conferência por hora que já existia no destino continua. O arquivo ocupa espaço em `TMPDIR` enquanto a volta roda e é apagado no fim.

As duas telas foram conferidas no navegador com API e banco locais, em 1.440 e 390 px, com e sem a correção. A volta da Timeline rodou em PostgreSQL local com um corte proposital na primeira tentativa: a segunda ficou inteira e as 3.990 linhas voltaram. O ensaio com Docker e PostgreSQL 18 roda no CI.

**Conferido na homologação (31/12/2026, PR #1459, `e09a2ad`),** com a chave do Lote A ausente e a produção em `c721fe0`:

- Pedido `#C25C6150`: o aviso "Pedido registrado" saiu ao cancelar, e a reserva do Cabo voltou a 76 disponíveis.
- Pedido `#6F1B63A4`: com a cobrança aberta no Financeiro, o recebimento de R$ 10,00 atualizou o quadro na hora. Recebido foi de R$ 0,00 a R$ 10,00 e saldo a cobrar, de R$ 10,00 a R$ 0,00.
- Volta da Timeline: não roda no servidor. A evidência é o CI da PR, com Docker e PostgreSQL 18.

O pedido `#6F1B63A4` ficou pago e por enviar, com 1 unidade reservada.

### 27.13. Backup da homologação

**Situação.** Banco de 122 MB, volume de 5 GB, nenhum backup e nenhuma agenda. O espaço de trabalho está no plano Hobby. Em 04/12/2026, no QA, o Railway recusou o backup manual por exigir o plano Pro (11.9). A documentação de hoje só garante agenda inicial nos planos Pro e Enterprise e não diz se o Hobby pode ativá-la. O consumo previsto do mês, US$ 7,26, já passa dos US$ 5 incluídos: qualquer uso novo no Railway é cobrado.

| Alternativa | Custo novo | Protege contra | Limites |
|---|---|---|---|
| **A. Cópia provada no computador do William**, com `production-db.sh` e `backup-and-prove.sh`, que já existem, apontados para a homologação | Nenhum serviço; só o tráfego da cópia, menos de um centavo | Migração ruim, exclusão e perda do volume | Precisa do computador ligado, da chave SSH e de uma mudança pequena no script, hoje fixo em produção |
| B. GitHub Actions agendado | Nenhum no GitHub; mesmo tráfego | O mesmo, sem depender do computador | O repositório é público: a cópia teria de sair cifrada, e uma credencial do banco ficaria no GitHub |
| C. Cópia dentro do mesmo PostgreSQL, antes de cada mudança | Centavos de volume | Migração ruim e exclusão | Não protege contra perda do volume |
| D. Backup do volume ou recuperação por instante, no Railway | Centavos por mês, cobrados | Tudo, e é automático | Depende de o plano aceitar. A recuperação por instante cria um bucket e republica o banco |

**Recomendação: A**, antes de ligar a chave e antes de cada migração. Os dados da homologação são de teste, então a cópia por evento basta. Nada foi criado nem ativado.

### 27.14. Alternativa A implementada (31/12/2026)

William autorizou a alternativa A. O motor passou a ser `scripts/db/nexo-db.sh`, com o ambiente obrigatório no primeiro argumento. `production-db.sh` continua com os mesmos comandos e só chama o motor com `producao`. Uso em `docs/operations/backup-homologacao.md`.

| Requisito | Como ficou |
|---|---|
| Ambiente explícito | Sem ele, nada começa. O alvo é conferido no Railway antes de ler o endereço do banco |
| Destinos separados | `~/nexo-backup` e `~/nexo-backup-homologacao`; cada pasta recusa o outro ambiente |
| SHA-256 e restauração isolada | O mesmo `backup-and-prove.sh`: restaura sem rede e compara todas as tabelas |
| Retenção | Homologação: 3 cópias completas, só depois de um backup provado. Produção: 7 dias, sob comando |
| Produção preservada | Os 20 testes anteriores passam sem mudança nas verificações |
| Credenciais | Endereço só na memória; testes conferem tela, chamadas e relatórios |

**Diferenças na produção:** o relatório ganha a linha `Ambiente`, existe o comando `prune` e o fim do backup avisa sobre cópias com mais de 7 dias.

**Como é provado:** testes com ferramentas simuladas no CI principal e `rehearse-staging-backup.sh`, com Docker e PostgreSQL 18 de verdade, no ensaio de promoção. O primeiro backup real depende do William. Não há volta automática por cima da homologação.

**Instabilidade do CI corrigida junto:** o teste de volume dos Indicadores estourou 5 s duas vezes. Ele consultava 5.000 pedidos recém-inseridos sem estatísticas do PostgreSQL. Medido localmente, o resumo levava 1,7 s sem elas e 0,2 s com elas. O teste agora as atualiza após a carga, como o autovacuum faz em uso; o limite de tempo não mudou.

## 28. Conta, empresa e configurações (frente CFG; aberta em 31/12/2026)

**Situação em 02/01/2027:** CFG-01 autorizado pelo William em 31/12/2026, implementado e integrado pela #1461, com correções integradas pela #1467 (sessão, fuso e limite de leituras) e pela #1468 (saída entre abas), sem migração. Publicado em homologação. Ali foram conferidos, só em leitura, as telas, o fuso da empresa e a recusa de página aberta antes da atualização. Faltam as gravações, a troca de conta e de empresa, os papéis, a entrada com Google na versão atual e os critérios de 28.5. **Não está encerrado nem publicado em produção.** Frente independente do Comercial: Dashboard, PDV, Lote A, Luma e Timeline V2 ficam fora.

### 28.1. Escopo

Minha conta (perfil, senha e sessões), Minha empresa (dados, equipe e convites) e Configurações (preferências e automações).

### 28.2. Etapas

| Etapa | Conteúdo | Situação |
|---|---|---|
| CFG-00 | Inventário, reconciliação, matriz e plano | Recebido e cruzado com o CFG-01 em 31/12/2026 |
| CFG-01 | Segurança, integridade e consistência | Integrado e em homologação; validação completa em andamento (28.5) |
| CFG-02 | Navegação, busca e layout pessoal e administrativo | Não iniciado; protótipo primeiro |
| CFG-03 | Perfil e preferências pessoais | Não iniciado |
| CFG-04 | Segurança, dispositivos e privacidade | Não iniciado |
| CFG-05 | Dados da empresa e identidade dos documentos | Não iniciado |
| CFG-06 | Usuários, acessos e permissões | Não iniciado |
| CFG-07 | Configurações por módulo | Não iniciado |
| CFG-08 | Automações: políticas existentes com prévia, autor e histórico | Não iniciado |
| CFG-09 | Integrações e desenvolvedores, com diagnóstico de saúde e reconciliação dos webhooks sobre a caixa de saída existente | Não iniciado |
| CFG-10 | Planos, direitos, limites e assinatura | Não iniciado |
| CFG-11 | Dados, armazenamento, auditoria e suporte | Não iniciado |
| CFG-12 | Auditoria integrada e limpeza | Não iniciado |

As pendências de cada lote ficam no repasse privado da frente. Nenhum lote começa sem autorização própria.

### 28.3. Regras

1. Toda mudança administrativa vale inteira ou não vale: dado, sessões e Auditoria com autor na mesma transação.
2. Perder ou recuperar o acesso encerra as sessões anteriores.
3. Só conta com e-mail comprovado concede acesso ou configura integração que envia dados. Trocar de papel conta como conceder sempre que o papel novo abre alguma rota que o anterior não tinha. Reduzir de fato ou retirar acesso nunca é barrado.
4. Confirmar o e-mail exige a sessão ou a senha da própria conta, ainda válida na hora de gravar. A entrada com Google vale para Gmail e para empresas gerenciadas pelo Google; os demais endereços entram com senha.
5. Acessos e webhooks anteriores à comprovação aparecem para revisão, sem o endereço completo do webhook. Concluir vale só para a lista exibida. Nada é removido automaticamente.
6. O limite de usuários conta quem consegue entrar e os convites válidos. Vale para convite, reenvio de convite vencido e reativação. Quem já tem acesso não é bloqueado.
7. Convite revogado libera o e-mail; o registro fica na Auditoria.
8. Tela desatualizada não desfaz a alteração de outra pessoa: mostra o valor atual e o digitado, e a pessoa escolhe.
9. Só administrador altera automações. Mudar uma chave preserva as demais, e o valor gravado é conferido na mesma ordem em que as ações são reservadas, em qualquer réplica. A tela mostra o modo que vale e de onde ele vem.
10. As gravações administrativas desta frente reconferem quem pede depois de esperar a vez: papel, conta e pessoa ativos, e a sessão ainda aberta e dentro do prazo. São elas: acessos, convites, revisão de acessos, dados da empresa, modo e políticas de automação, ativação, desativação e jornada de pessoas, e webhooks. Encerrar as próprias sessões segue a mesma regra. A troca de senha é provada pela senha atual. Edição comum de perfil, assinatura e outros módulos ficam nos lotes próprios.
11. Reenviar um webhook exige administrador com e-mail comprovado e endereço ativo. A Auditoria registra o pedido de reenvio; a entrega aparece só quando acontece. Entrega com sucesso registrado não é reenviada nem volta a aparecer como falha. A mesma entrega pode chegar mais de uma vez, com identificador estável para o destino descartar repetidas, ou não chegar se o destino continuar indisponível.
12. O que não funciona responde que está indisponível. Nenhuma tela ou rota informa sucesso sem ter feito nada. Integração configurada sem prova de uso aparece como "Configurado, não verificado". Prova é recente, do provedor atual e do endereço atual; referência gravada não é prova.
13. API e web podem ser publicadas em momentos diferentes. Campo novo só vai para quem pede, e a tela que não recebe uma informação diz que não sabe, sem supor.
14. Regras configuráveis de automação seguem indisponíveis. Antes de ligar, criação e edição precisam da reconferência de sessão, da política comercial e da Auditoria na mesma transação.

### 28.4. Aceite

Cada correção com teste em PostgreSQL real, que falha antes e passa depois. HTTP para os cinco papéis e entre empresas. Uma PR em rascunho só depois da revisão de segurança; merge só mediante autorização.

### 28.5. Encerramento do CFG-01

O CFG-01 só encerra com prova em homologação, usando contas e empresa fictícias, de:

1. os cinco papéis: o que cada um pode e o que o servidor recusa;
2. troca de papel, desativação e reativação, com a sessão anterior recusada;
3. isolamento entre duas empresas, em leitura e gravação;
4. convite, aceite e limite de usuários;
5. entrada com senha, troca e recuperação;
6. encerrar outra sessão e todas as sessões;
7. revisão de acessos;
8. correções indicadas pela validação, cada uma em PR própria.

Exceção só com aceite expresso do William, item a item. A situação de cada item fica no repasse privado da frente. A publicação em produção tem autorização própria, e o CFG-02 não começa sem a dele.

# Luma — auditoria independente do lote §15.9 (15/12/2026)

Escopo: o que o lote §15.9 (cota de teste, Laboratório, Consultora, Engenharia) pode ter deixado de
fora, mais a investigação do 401 generalizado quando a API ou o PostgreSQL ficam indisponíveis.
Somente leitura do código e da homologação; nenhuma alteração em produção.

## 1. Achados por classe

| # | Classe | Achado | Risco | Tratamento |
|---|---|---|---|---|
| A1 | Crescimento de memória/armazenamento | Registros do Laboratório no Redis: até 500 por empresa, retenção de 30 dias (máx. 90), só de testadores no modo de teste. ~3 KB por registro → ~1,5 MB por empresa de teste. | Baixo | Limites no código e no `.env` de exemplo; contador `lab.stored` no `luma_usage_summary`. |
| A2 | Crescimento de memória | Sem Redis (desenvolvimento/testes), o Laboratório guarda em `Map` do processo; expirados são filtrados na leitura e removidos só quando o teto da empresa transborda. | Baixo (não roda assim em homologação/produção) | Registrado; varredura periódica fica para quando houver uso real sem Redis. |
| A3 | Custo indireto de infraestrutura | Cota de testador de 5.000/dia; o teto da empresa sobe para `max(limite, cota × 10)` e as leituras na mesma proporção. Dez testadores na mesma empresa podem gerar dezenas de milhares de leituras na API de homologação num dia. | Médio (só homologação) | O Resource Guardian, o disjuntor, a concorrência por usuário/empresa/global e o teto de memória continuam valendo para testadores (testes em `luma-lab.store.spec.ts`). Cota e lista de testadores são configuráveis. |
| A4 | Isolamento | Registros do Laboratório por empresa (`lab:{org}`), usuário só por digest, rota de gravação só pelo BFF assinado (C7.2d). Leitura/feedback da própria empresa; caso de regressão só ADMIN ou testador. | Baixo | Testes de isolamento entre empresas no spec da API. |
| A5 | Proteção de dados | A pergunta digitada pelo testador é guardada como veio (pode conter nome de cliente). | Médio | Só no modo de teste, com retenção limitada e teto. Orientação no runbook: testar com empresas e dados fictícios (bootstrap de demonstração). |
| A6 | Ativação indevida em produção | Modo de teste exige `LUMA_TEST_MODE=true` **e** projeto diferente do de produção (ID fixo) **e** nome de ambiente que não seja de produção **e** `LUMA_TEST_MODE_ENVIRONMENT` igual a `RAILWAY_ENVIRONMENT_NAME`. Qualquer falha desliga e registra o motivo no log de inicialização. | Baixo | `luma-test-mode.spec.ts` cobre cada combinação. Se o projeto de produção for recriado com outro ID, a trava por nome de ambiente e a variável explícita continuam. |
| A7 | Exposição de conhecimento técnico | `docs/engineering-kb/kb.json` lista rotas, módulos e **nomes** de variáveis (nunca valores; nomes de segredo marcados). O repositório já é público, então nada novo é exposto; o gerador nunca abre `.env*`, chaves ou certificados. | Baixo | Testes do gerador. Servir a base a pessoas fica para a L2 completa, só para o administrador da plataforma. |
| A8 | Respostas desatualizadas | A orientação operacional ("como cadastro um cliente?") cita rota e rótulo de botão. Se a tela mudar, a resposta envelhece. | Médio → Baixo | `consultora.test.ts` confere que cada rota e rótulo continuam no código do cliente: a mudança quebra o teste no mesmo PR. |
| A9 | Documentação desatualizada | A primeira geração da base técnica achou 108 citações de arquivos que não existem mais (quase todas em auditorias antigas). | Baixo | Inventário em `kb.json → divergences`; limpeza em lote próprio. |
| A10 | Componentes duplicados | Dois planos mestres (`PLANO_MESTRE_PRODUTO.md` e `PLANO_MESTRE_NEXO.md`); o fluxo antigo com modelo (`engine-model.ts`, `eval-set.ts`) segue no código em desativação controlada (§15). | Baixo | Registrado para a remoção definitiva já prevista no §15. |
| A11 | Dependência oculta | O teste da orientação lê arquivos do cliente a partir do servidor (acoplamento intencional, para a orientação não mentir). | Baixo | Documentado no próprio teste. |
| A12 | Recuperação | Gravação no Laboratório é "dispara e esquece": falha não afeta a resposta nem o consumo. Feedback e métricas falham com 503/erro genérico, sem detalhe interno. | Baixo | Teste de roteador. |
| A13 | Lacunas de interpretação | (a) comparação com um período sem fonte ainda responde "um período por vez" em vez de dizer que a fonte não tem aquele período; (b) "o que é uma ordem de serviço" lê dados em vez de explicar o conceito; (c) os dois erros conhecidos do conjunto de contexto (ct14/ct15, 97% no teste) continuam. | Médio | Próximo lote da Consultora; casos entram na base de aprendizados quando corrigidos. |
| A14 | Inconsistência entre ambientes | Homologação com `LUMA_MAX_QUESTIONS_PER_USER_PER_DAY=10` bloqueou a validação M9 do lote anterior; a cota de testador resolve sem mexer no limite comum. | — | Depende de ligar o modo de teste na homologação (autorização do responsável). |
| A15 | Custo de CI | Novo workflow `engineering-kb` (~30 s por PR, sem segredos). O `kb.json` (~300 KB) muda quando rotas/banco/telas mudam. | Baixo | Workflow só avisa, não bloqueia merge. |

## 2. 401 generalizado durante indisponibilidade da API/PostgreSQL

**Causa.** `apps/web/server/_core/context.ts` chama `fetchNexoMe` para montar a sessão. Quando a API
não responde (ou responde 5xx porque o PostgreSQL caiu), `fetchNexoMe` lança `NexoBootstrapError`
("unavailable"/"upstream"). `createContext` captura esse erro e devolve `user: null`. Em seguida, o
middleware `requireUser` de `apps/web/server/_core/trpc.ts` vê usuário nulo e lança `UNAUTHORIZED`
para **toda** procedure protegida. O cliente trata 401 como sessão inválida e desconecta a pessoa.

**Impacto.** Uma queda curta da API ou do banco vira "sessão expirada" para todos: logout em massa,
perda de rascunhos que dependem da sessão, pico de logins ao voltar (mais carga justamente na
recuperação) e um sinal enganoso nos logs (parece problema de autenticação, não de disponibilidade).
O cliente já sabe tratar indisponibilidade sem logout: `AuthContext.tsx` reconhece
`SERVICE_UNAVAILABLE`/503/`SESSION_UPSTREAM_UNAVAILABLE`. Falta o servidor mandar isso.

**Proposta (PR separada, fora do escopo da Luma).**
1. Em `createContext`, quando há token e o erro é `NexoBootstrapError` de indisponibilidade, marcar
   `ctx.sessionUnavailable = true` em vez de só `user: null`.
2. Em `requireUser`, se `sessionUnavailable`, lançar `TRPCError({ code: "SERVICE_UNAVAILABLE", message: "SESSION_UPSTREAM_UNAVAILABLE" })`.
   Sem token, ou com token recusado pela API (401/403 de verdade), continua `UNAUTHORIZED`.
3. Testes: API fora do ar com token → 503 sem logout; token inválido → 401; sem token → 401.
4. Validar na homologação derrubando só a API (nunca em produção) e conferir que a sessão sobrevive.

Risco da correção: baixo (muda só o código do erro no caso de indisponibilidade); exige aprovação
própria porque toca a autenticação de todo o app.

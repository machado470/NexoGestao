# Produção: diferenças, plano e GO/NO-GO (16/12/2026)

> Substituído pelos documentos do [Lote 6](../frontend-evolucao-lote-6/README.md). Duas correções: publicar a API em produção **já aplica** as migrações, e os dois backups existentes são automáticos do Railway, não manuais.

**Recomendação: NO-GO.** O código pode seguir para revisão e homologação. A promoção depende dos itens marcados como bloqueio. Nada aqui foi executado em produção; a consulta foi só de leitura.

## Bloqueios

| # | Falta | Quem | Pronto quando |
|---|---|---|---|
| B1 | Backup novo e restauração provada. Há 2 backups manuais (28/11 e 12/12; vencem em 19/12/2026 e 11/01/2027) e nenhum agendado | William autoriza; operação executa | Restauração em ambiente descartável, com contagens conferidas |
| B2 | Ensaio das 6 migrações em cópia da base real, no PostgreSQL 18, e `e84109a` rodando sobre o banco migrado | William autoriza | Tempo medido e versão antiga funcionando |
| B3 | QA autenticado na homologação, por papel e com duas empresas | William ou testador | Roteiro abaixo sem falha |
| B4 | E-mail: produção não tem `RESEND_API_KEY` nem `EMAIL_FROM`, então nova senha e convite não chegam | William | Configurado e testado, ou aceite por escrito |
| B5 | Alertas e responsável. `SENTRY_DSN` ausente nos dois ambientes; RPO, RTO e responsável por desastre sem definição | William | Alguém recebe alerta de 5xx e de readiness |
| B6 | Aprovação por escrito de um commit determinado | William | Commit registrado |

## Homologação

| Item | Resultado em 16/12/2026 |
|---|---|
| Versão | API e Web em `cb1e300`, `SUCCESS` (22:35 de Brasília): contém os Lotes 1 a 4 |
| Readiness | `ready` |
| HTTP na borda, 24 h | 404: 7; 499: 1; 503: 29. Os 503 ocorreram todos às 12:31, pelo defeito de notificações corrigido no Lote 3 |
| Logs da API | 35 erros: 29 daquele minuto e os demais pelo limite de 500 linhas por segundo na subida |
| PostgreSQL | 1.762 linhas "error", de conexões encerradas. Sem indicação de perda de dados nas linhas lidas |

O Lote 5 só chega à homologação depois do merge.

## Homologação × produção

| Item | Homologação | Produção |
|---|---|---|
| Commit | `cb1e300` | `e84109a` (07/12/2026) |
| Distância | — | 710 commits, 129 integrações, 581 arquivos |
| Migrações | Todas | Faltam 6, de `20261222090000` a `20270103090000` |
| E-mail | — | `RESEND_API_KEY` e `EMAIL_FROM` ausentes |
| Fotos do catálogo | Configuradas | `CATALOG_PHOTO_*` ausentes: envio de foto indisponível |
| Stripe | Checkout simulado ligado | Só `STRIPE_ENABLED`; sem chave, preço ou webhook. Não alterar |
| Luma | — | Sem `LUMA_*`: fica desligada |
| Limite de requisições | Sem `THROTTLE_STORAGE` | Com `THROTTLE_STORAGE` |
| Enforcement comercial | `off` | Conferir antes da janela |
| Publicação do catálogo | — | Decidir `COMMERCIAL_CATALOG_PUBLISHING_ENABLED`; o exemplo traz `false` |
| Variável com nome errado | — | `RAILWAY_DOCKERFILE_PATH` precedida de espaços. Conferir antes de publicar |

Foram lidos só os **nomes** das variáveis.

## Ensaio local das migrações

PostgreSQL 16.15, dados sintéticos: 200 mil linhas em cada uma de quatro tabelas afetadas.

- As 6 migrações levaram entre 28 e 346 ms cada.
- Nenhuma coluna, restrição, índice ou gatilho existente foi removido ou alterado. Isso **indica**, sem provar, que a versão antiga funciona no banco novo.
- Backup em 1,1 s e restauração em 4,3 s, com conteúdo igual, em uma base de 15 MB.

Não substitui B1 e B2.

## Checklist de promoção

**Antes**

1. B1 a B6 resolvidos.
2. CI verde no commit escolhido e homologação estável por 24 h nele.
3. Conferir Luma, Stripe, enforcement e catálogo sem copiar valores da homologação.
4. Janela de pouco uso, usuários avisados, uma pessoa para executar e outra para conferir.

**Durante**

1. Backup novo, com horário registrado.
2. Aplicar as migrações uma vez, pelo comando do runbook.
3. Publicar a API e esperar `/v1/health/readiness`.
4. Publicar a Web no mesmo commit, logo em seguida. Há alguns minutos de convivência entre versões.
5. Quem estiver com o site aberto precisa recarregar: a recuperação automática só vale a partir desta versão.

**Testes rápidos, sem gravar**

| Teste | Esperado |
|---|---|
| Readiness da API | `ready` |
| Abrir `/` e `/login` | Carregam com `X-Frame-Options: DENY` |
| Abrir `/assets/nao-existe.js` | 404 |
| Entrar como administrador | Dashboard com a empresa certa |
| Clientes, Agenda, O.S., Financeiro, Estoque, Planos | Abrem sem erro |
| Busca | Só dados da própria empresa |
| Entrar como operador | Sem Financeiro gerencial nem Configurações |
| Log da Web após abrir um link de convite de teste | Endereço sem o código |

## Volta

**Voltar se:** falha de entrada, erro em gravação financeira ou de estoque, dado de outra empresa, ou 5xx acima de 1% por 5 minutos.

1. Republicar `e84109a` na Web e na API, em sequência.
2. Manter as migrações: só acrescentam estrutura.
3. Restaurar o backup só em último caso. Perde tudo o que foi gravado depois dele.

Acompanhar por 1 h e depois por 24 h: 5xx por rota, 429, readiness, conexões do PostgreSQL, filas e memória.

## Roteiro do QA autenticado (B3)

Usar uma empresa de teste e repetir como Administrador, Gestor, Operador e Leitura, em iPhone, Android e computador, nos dois temas.

- Todos os fluxos de [validação do Lote 3](../frontend-evolucao-lote-3/PLANO_VALIDACAO_E_PROMOCAO.md#1-validação-em-homologação).
- Pagamento manual de teste: digitar `150` e conferir **R$ 150,00** no recibo e na razão.
- Calendário e Governança: selos com a situação certa.
- Login: digitar logo ao abrir; o texto não some.
- Janelas de criação: Fechar visível e tocável no celular.
- Planos: módulos e limites iguais aos contratados.
- Busca, na empresa A, por nome que só existe na B: nenhum resultado.

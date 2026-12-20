# Promoção para produção

> Sequência e matriz atualizadas no [roteiro do Lote 7](../frontend-evolucao-lote-7/ROTEIRO.md).

Nada aqui foi executado em produção.

## Commit candidato

O candidato é o **commit de merge da PR #1422**, depois de publicado e estável na homologação. Hoje ele não existe, então não há commit aprovado. O `939c2c3`, que está na homologação, não deve ser promovido: com ele o banco continuaria enchendo.

## Diferenças acumuladas

De `e84109a` (produção, 07/12) até `939c2c3`: 715 commits, 130 integrações e 621 arquivos.

| Área | O que chega |
|---|---|
| Site e aplicativo | Lotes 1 a 5 |
| Financeiro | Tesouraria, razão e conciliação novas |
| Comercial | Nexo Modular, com enforcement `off` |
| Luma | Código novo; sem `LUMA_*` em produção, continua desligada |
| Banco | 6 migrações, todas só de acréscimo |
| Variáveis lidas pelo código | `ENFORCEMENT_LOCK_MAX_MS` (opcional) e `RAILWAY_GIT_COMMIT_SHA` (o Railway fornece) |
| Dockerfile e início da API | Sem mudança |

| Migração | Efeito |
|---|---|
| `20261222090000` | Troca funções do retrato comercial da assinatura |
| `20261223090000` | Função de troca de política comercial |
| `20261230090000` | Coluna opcional em `Person` |
| `20270101090000` | Tabelas da tesouraria |
| `20270102090000` | Estornos da tesouraria |
| `20270103090000` | Vínculos de recebimentos e despesas; cria índices únicos em `Expense`, `FinancialReceiptEntry` e `ReceiptSettlement` |

Nenhuma toca `TimelineEvent`, a única tabela grande.

## Ensaio

`scripts/rehearse-promotion.sh`, no workflow `Promotion rehearsal`. Usa as imagens reais das duas versões, com o mesmo Dockerfile do Railway, PostgreSQL 18.7 e Redis 8.2, tudo descartável. **Os dados são sintéticos.** O volume imita o de produção.

| Verificação | Resultado (execução 50029549020) |
|---|---|
| Banco | 2.062 MB, 1 milhão de linhas em `TimelineEvent` |
| Backup | 8,6 s, 56 MB |
| Restauração | 23,9 s, conteúdo igual em 102 tabelas |
| Migrações | 128 → 134. As 6 novas levaram 45 ms no banco; 1,8 s com a inicialização |
| Versão antiga durante a migração | 7 consultas, nenhuma falha, pior resposta 17 ms |
| Dados anteriores | Iguais depois da migração |
| Esquema | Igual ao declarado no código |
| Versão nova | Lê o que a antiga gravou e repete o fluxo |
| Volta | Versão antiga pronta em 2,5 s, lendo e gravando no banco migrado |

**O que isso não prova:** dados reais, carga, a Web antiga conversando com a API nova e o tempo do Railway. O conteúdo sintético também comprime mais, então o backup real será maior.

## Sequência

**Atenção: em produção, publicar a API já aplica as migrações.** O serviço roda `prisma migrate deploy` antes de iniciar. Não é preciso um passo separado, e o backup tem de estar pronto **antes** de publicar a API.

1. Confirmar B1 a B8 da matriz.
2. Conferir no painel que não há mudança pendente e que os serviços seguem sem gatilho automático.
3. Anotar a versão atual de API e Web, para a volta.
4. Fazer o backup e conferir o tamanho e o checksum.
5. Publicar a **API** no commit aprovado. Esperar `SUCCESS` e readiness.
6. Publicar a **Web** no mesmo commit, em seguida. Entre as duas, algumas telas podem dar erro.
7. Rodar os testes rápidos.
8. Acompanhar por 1 hora; depois, por 24 horas.

Não mudar variáveis na mesma janela: isso também publica o serviço e confunde a causa de um problema. O e-mail (B5) deve ser configurado antes, em janela própria.

## Testes rápidos

Com uma empresa de teste, sem cobrança real.

| Teste | Esperado |
|---|---|
| Readiness | `ready` |
| `/` e `/login` | Abrem no celular e no computador |
| `/assets/nao-existe.js` | 404 |
| Entrar como administrador | Empresa certa no Dashboard |
| Clientes, Agenda, O.S., Financeiro, Estoque, Planos | Abrem sem erro |
| Busca por nome de outra empresa | Nenhum resultado |
| Entrar como operador | Sem Financeiro gerencial e sem Configurações |
| Novos `EXECUTION_EVENT` em 10 min | No máximo 5 por reinício e por hora, com as 5 ações atuais. Antes eram 300 |

## Interrupção e volta

**Parar antes da Web se** a API não ficar pronta em 4 minutos ou a migração falhar. O Railway mantém a versão anterior no ar.

**Voltar se** houver falha de entrada, erro em gravação financeira ou de estoque, dado de outra empresa, ou 5xx acima de 1% por 5 minutos.

1. Voltar a **Web** e depois a **API** pela opção Rollback do Railway, para as versões anotadas.
2. Manter as migrações. O ensaio mostrou a versão antiga funcionando com elas.
3. Restaurar o backup só em último caso: perde tudo o que foi gravado depois dele.

Voltar traz de volta os eventos repetidos, cerca de 90 MB por dia. Não é permanente.

## Matriz GO/NO-GO

| # | Requisito | Evidência | Estado |
|---|---|---|---|
| 1 | CI completa no candidato | PR #1422 | Depende do merge |
| 2 | Homologação saudável | README, seção Homologação | GO |
| 3 | Migrações em PostgreSQL 18 | Ensaio com dados sintéticos | GO com ressalva |
| 4 | Volta da versão antiga | Ensaio com dados sintéticos | GO com ressalva |
| 5 | Códigos nos logs | Nenhum encontrado, nenhum válido | GO |
| 6 | Pagamentos em centavos | Regra da API; falta a consulta real | GO com ressalva |
| 7 | Crescimento do banco | Correção nesta PR | Depende do merge |
| B1 | Backup atual com restauração provada | Nenhum recente | **NO-GO** |
| B2 | Ensaio com cópia do banco real | Sem autorização | **NO-GO** |
| B3 | QA com login, por papel e com duas empresas | Sem credenciais | **NO-GO** |
| B4 | Consulta financeira em produção | Sem autorização | **NO-GO** |
| B5 | E-mail de produção, ou aceite escrito de ficar sem | Variáveis ausentes | **NO-GO** |
| B6 | Alertas com alguém recebendo | Nenhum monitor nos dois ambientes | **NO-GO** |
| B7 | RPO, RTO e responsável | Propostos em OPERACAO.md | **NO-GO** |
| B8 | Commit aprovado por escrito | — | **NO-GO** |

**Urgência:** o NO-GO não pode durar indefinidamente. Se a promoção não ocorrer até o começo de janeiro, é preciso decidir outra saída para o disco.

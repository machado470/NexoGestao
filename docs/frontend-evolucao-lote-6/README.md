# Lote 6 — preparação operacional para produção (17/12/2026)

Base: `main` em `939c2c3` (Lotes 1 a 5). Uma única PR, a #1422, sem merge sem aprovação do William.

**Recomendação para produção: NO-GO por enquanto.** O código e o caminho de ida e volta foram ensaiados. Faltam itens que só o William pode liberar, na [matriz GO/NO-GO](PROMOCAO.md#matriz-gono-go).

Nada mudou em produção, Railway, variáveis, Stripe, preços, assinaturas, catálogo, enforcement, flags ou Luma. Nenhum dado real foi alterado, copiado ou restaurado. Nenhuma mensagem foi enviada.

| Documento | Conteúdo |
|---|---|
| Este | Achados, evidências, autorizações pedidas |
| [PROMOCAO.md](PROMOCAO.md) | Ensaio, diferenças, sequência, testes rápidos, volta e matriz |
| [OPERACAO.md](OPERACAO.md) | Backup, RPO/RTO, e-mail, alertas e incidentes |

## Achado principal: o banco de produção enche sozinho

O volume do PostgreSQL de produção passou de 1,81 GB em 10/12 para 2,38 GB em 17/12, cerca de **80 a 90 MB por dia**, com poucas centenas de acessos na semana. O volume tem 5 GB. **No ritmo atual, enche por volta de meados de janeiro de 2027** e o banco para de aceitar gravações.

- **Onde:** `TimelineEvent` tem 1.004.894 linhas e responde por 99% do banco.
- **Causa:** o executor de automações avalia as ações a cada 10 segundos e gravava um evento a cada tentativa bloqueada. Os logs mostram 5 ações, todas de envio de link de pagamento, bloqueadas em todo ciclo porque o plano Free não inclui automação. São 5 × 8.640 = 43.200 linhas por dia.
- **Prova:** no ensaio, a versão de produção gravou 30 eventos em 60 segundos, exatamente 5 por ciclo. A versão desta PR gravou 5, os primeiros de cada ação.
- **Correção:** o primeiro bloqueio é gravado na hora. Depois, um por hora enquanto o motivo for o mesmo, com a quantidade repetida. O que o executor faz ou deixa de fazer não mudou.
- **Homologação:** tinha o mesmo problema, com 46 mil linhas.

A correção só vale em produção depois da promoção. As linhas antigas continuam lá; a limpeza é uma das autorizações pedidas.

## Segurança: códigos nos logs

**Não há sinal de código exposto nos logs que ainda existem, e nenhum código antigo continua válido.** Não é preciso invalidar nada.

| Pergunta | Resposta |
|---|---|
| Que logs existem? | O Railway guarda 7 dias. Antes disso, não há como consultar nem quem consultar |
| Apareceu algum código? | Não. Zero linhas com `token=` nos dois ambientes, no texto e no campo de rota da API |
| Alguém abriu esses links? | Nenhum acesso a nova senha, convite ou confirmação nos 7 dias, nos dois ambientes |
| A busca funciona? | Sim: ela encontra outros endereços com parâmetros nos mesmos logs |
| Um código mais antigo ainda vale? | Não. Nova senha vale 1 hora, confirmação 24 horas e convite 7 dias. Código usado deixa de valer |
| Quem acessa os logs? | Só quem tem acesso ao projeto no Railway. A lista de membros precisa ser conferida pelo William |
| Produção gerou códigos? | Não pelo e-mail: sem `RESEND_API_KEY`, o envio nem começa |

**Depois do Lote 5**, abri na homologação um endereço de nova senha com um código inventado. O acesso ficou registrado, e o código não. Produção continua com a versão antiga até a promoção.

**Correção ao Lote 5:** os 632 registros citados lá são o total de páginas servidas, não links com código.

**Se surgir suspeita futura:** pedir nova recuperação troca o código anterior; reenviar ou revogar o convite, em Configurações, invalida o antigo.

Também foi revisado:

| Item | Situação |
|---|---|
| Cabeçalhos | Nesta PR entra o HSTS, por 30 dias e só no próprio endereço |
| Corpo de requisição | O site aceitava 50 MB sem sessão. Agora, 10 MB; a maior foto aceita usa 6,7 MB |
| CSP de scripts | Continua parcial. Restringir exige testar Google, Sentry e o script inicial na homologação |
| Limite de tentativas | Entrada, cadastro, recuperação, convite e links públicos têm limite por conta e por origem. Produção usa `THROTTLE_STORAGE`; a homologação, não |
| Autenticação | Nenhuma regra mudou |

## Financeiro: pagamentos digitados em centavos

**O erro de tela não gerou pagamento errado.** O relatório do Lote 5 dizia que digitar 150 registrava R$ 1,50. **Estava errado.** Era para ter sido conferido na API, e não foi.

- A API recusa pagamento diferente do valor da cobrança (`PAYMENT_AMOUNT_MISMATCH`) desde 15/08/2026. O projeto de produção foi criado em 13/11/2026, e a regra está na versão publicada.
- Quem digitava 150 em uma cobrança de R$ 150,00 recebia um erro. O campo já vinha preenchido com o saldo certo.
- O ensaio confirma: 150 é recusado e 15.000 é aceito, nas duas versões.
- O banco também impede alterar valor, data, forma e cobrança de um pagamento registrado.

A gravidade correta é P2: pagamento bloqueado com mensagem confusa, não valor errado.

**Conferência nos dados reais:** não foi feita, por falta de acesso autorizado ao banco. A consulta está em `scripts/audits/manual-payments-consistency.sql`: roda em transação somente leitura e mostra só identificadores e valores. Ela foi testada com dados sintéticos e encontrou as divergências plantadas.

**Se algo aparecer:**

1. Não editar o pagamento nem o razão.
2. Conferir o comprovante com a empresa.
3. Classificar: valor da cobrança errado na origem, pagamento sem registro ou registro a mais.
4. William aprova a correção caso a caso, com motivo e responsável. O lançamento original fica preservado.

## Homologação

| Item | Evidência em 17/12/2026 |
|---|---|
| CI pós-merge | Todos os workflows com sucesso em `939c2c3` |
| Publicação | API e Web em `939c2c3`, `SUCCESS` |
| Readiness | A API só é publicada com ela pronta: PostgreSQL, Redis e filas |
| Erros HTTP, 24 h | 29 respostas 503, todas do defeito de notificações anterior ao Lote 3 |
| Erros da API após a publicação | 1 aviso: 8 linhas de log descartadas na subida por excesso |
| Conexões do PostgreSQL | 48 de 100 logo após a publicação. Duas versões convivendo podem chegar perto do limite; acompanhar |
| Resposta do site | 95% em até 285 ms em 7 dias, sem contar o canal de notificações |
| Endereço inexistente em `/assets` | 404, como esperado |

**QA autenticado: não feito.** Não tenho credenciais e não criei contas. O que existe é um fluxo automático com sessão, no ensaio descartável: cadastro, entrada, cliente, cobrança, pagamento e bloqueio de acesso entre duas empresas. Isso não substitui pessoas usando a homologação.

## Outras correções

- Timeline mostra `R$ 150,00` em vez de `15000` em "Valor (centavos)". Eventos novos de cobrança e pagamento guardam a moeda; nos antigos, aparece só o número.

## Testes

Ver o resultado final da CI na PR #1422. Localmente, 1.134 testes da Web passaram; 37 falham por falta de pacotes neste ambiente, como na `main`.

Novos: `execution.runner.blocked-events.spec.ts`, casos em `Timeline.test.ts` e `httpHardening.test.ts`, e o workflow `Promotion rehearsal`.

## Autorizações pedidas ao William

| # | Autorização | Para quê |
|---|---|---|
| A1 | Contas de teste na homologação: duas empresas e quatro papéis, sem enviar senha por mensagem | QA autenticado |
| A2 | Um caminho de backup: plano Pro do Railway, ou cópia lógica feita por operador em local protegido | Backup atual e restauração provada |
| A3 | Copiar os dados reais para um ambiente isolado e descartável | Ensaio com o banco real |
| A4 | Rodar a consulta financeira em produção, só leitura | Fechar a auditoria |
| A5 | Chave do Resend e remetente de produção | Nova senha e convites |
| A6 | Enviar e-mails de teste na homologação para um endereço seu | Provar os três fluxos |
| A7 | Alertas de disco, memória e falha de publicação, e quem recebe | Monitoramento |
| A8 | Apagar os eventos repetidos antigos, depois do backup | Liberar cerca de 2 GB |
| A9 | RPO, RTO e responsável por recuperação | Política de backup |
| A10 | Commit candidato, por escrito | Promoção |

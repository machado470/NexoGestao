# Política comercial — proposta de lançamento (2026-12-06 BRT)

Status: proposta, não tabela vigente. Não ativar checkout, alterar assinaturas existentes ou publicar novos valores até homologação econômica, técnica e comercial.

## Catálogo
FREE (avaliação proposta de 15 dias, cartão opcional), STARTER R$79,90/mês, PRO R$139,90/mês, BUSINESS R$299,90/mês. Valores vigentes continuam vindo da tabela Plan. A definição padrão atual é R$0/99/199/399; verificar produção. Uma fonte oficial para site e app.

| Limite proposto | FREE | STARTER | PRO | BUSINESS |
|---|---:|---:|---:|---:|
| Usuários | 1 | 3 | 10 | 25 |
| Clientes cadastrados | 30 | 1000 | 10000 | 50000 |
| Agendamentos/mês | 30 | 300 | 3000 | 15000 |
| Ordens/mês | 20 | 150 | 1500 | 10000 |
| Produtos | 0 | 500 | 10000 | 50000 |
| Pedidos/mês | 0 | 0 | 2000 | 15000 |
| Armazenamento MB (decimal) | 100 | 1000 | 5000 | 20000 |

Proposta de direitos: FREE clientes, orçamento, agenda, OS e baixa manual; STARTER adiciona equipe, contas a pagar/receber, caixa, produtos e estoque básico; PRO adiciona estoque avançado, variações, kits, compras, pedidos, expedição, devoluções, custos, ABC, relatórios e integrações homologadas; BUSINESS acrescenta governança e suporte prioritário. Segurança básica, isolamento, permissões e auditoria interna para todos. Disponibilidade real e enforcement devem ser verificados; automações configuráveis indisponíveis, fiscal, marketplaces, pagamentos integrados e WhatsApp tarifado dependem de homologação/configuração/contrato. Não anunciar direitos não implementados.

## Custos de referência (não faturas contratadas)
- https://stripe.com/br/pricing : cartão nacional 3,99% + R$0,39; Billing 0,7%. Modelo: 4,69% + R$0,39, excluindo impostos adicionais do fornecedor.
- https://docs.railway.com/pricing : RAM US$10/GB-mês, volume US$0,15/GB-mês, egress US$0,05/GB. Medir CPU, RAM, volume, tráfego e todos ambientes; fatura real ainda não obtida.
- https://resend.com/pricing : gratuito 3000/mês, Pro US$20/50000 e-mails/mês; validar limites diários, excedentes e fornecedor escolhido.
- https://whatsappbusiness.com/products/platform-pricing/ : tarifas por categoria e destino; referência BRL de outubro de 2026 (https://rexenda.com/whatsapp/pricing/brazil): marketing R$0,3217, utilidade/autenticação tarifada R$0,035. Confirmar rate card, impostos e condições de gratuidade na conta. 500 mensagens marketing = R$160,85.
- https://focusnfe.com.br/precos/ : fiscal por documentos/CNPJ; cotar contrato SaaS antes de definir franquia.
- Não incluir IA, fiscal, campanhas WhatsApp ou APIs pagas ilimitadas na assinatura. Separar consumo com orçamento/limite e autorização; não ativar cobrança agora.

## Modelo econômico ilustrativo
Câmbio de planejamento R$5,50/USD (não cotação). Custos fixos de cenário R$500/mês; reserva tributária 6% apenas hipótese; custos variáveis internos hipotéticos por cliente STARTER R$8, PRO R$15, BUSINESS R$35. APIs externas tarifadas excluídas (cobradas separadamente após homologação). Taxa Stripe calculada sobre mensalidade.
| Plano | Taxa Stripe estimada | Reserva tributos | Custo interno hipotético | Contribuição antes de fixos |
|---|---:|---:|---:|---:|
| STARTER | 4,14 | 4,79 | 8 | 62,97 |
| PRO | 6,95 | 8,39 | 15 | 109,56 |
| BUSINESS | 14,46 | 17,99 | 35 | 232,45 |

Mix 40/50/10%, ticket médio R$131,90; contribuição média aproximada R$103,21. Cenários 1/10/50/100/500/1000 clientes: receita 131,90/1319/6595/13190/65950/131900; resultado aproximado -397/532/4661/9821/51105/102710 antes de custos não modelados e escalonamento. Não é previsão: medir suporte, trial, impostos, câmbio, armazenamento, custos de aquisição, chargebacks, crescimento e fatura real. 

## Implementação
1. Corrigir chamada pública BFF de GET /billing/plans sem afrouxar endpoints protegidos; verificar catálogo persistido e teste anônimo.
2. Manter preços e quotas existentes até aprovação econômica. Não reduzir direitos atuais silenciosamente.
3. Revisar quotas cumulativas x mensais, período, concorrência, armazenamento, grandfathering e políticas de trial/downgrade/cancelamento.
4. Implementar matriz de direitos no backend e refletir somente direitos efetivos em ambas as interfaces. Testes de tenant e plano.
5. Atualizar catálogo persistido por migração controlada e validar valores Stripe antes de habilitar checkout. Não alterar assinaturas existentes sem política.
6. Homologar, medir custos reais, aprovar oferta e publicar. Sem API paga ou transação real nesta PR.

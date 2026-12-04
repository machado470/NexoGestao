# Roteiro de demonstração isolada · §39

Use uma instância local descartável com PostgreSQL e Redis exclusivos, a partir da revisão candidata. Use um banco vazio e uma rede sem saída para provedores após a instalação das dependências. Confira o destino do banco, o ambiente e o ID da organização antes de gerar dados. Deixe as credenciais de e-mail, Stripe, WhatsApp e Sentry ausentes e verifique o readiness da API. Use apenas contas e clientes fictícios.

## Demonstração

1. Crie uma organização vazia com nome `Nexo Demo QA` e entre com um ADMIN de teste. Registre o ID da organização.
2. Execute o bootstrap pelo fluxo existente da interface ou por `POST /demo/bootstrap/live` com a sessão do ADMIN. Registre o resultado e confira que cobranças e recebimentos fictícios estão vinculados à organização de demonstração. Em uma segunda chamada, espere `DEMO_ALREADY_GENERATED`.
3. Com outro cliente fictício na mesma organização, crie um orçamento em BRL, aprove pelo link e converta em O.S. Repita a conversão e confirme que retorna a mesma O.S.
4. Vincule o agendamento, conclua a O.S. e localize a cobrança gerada automaticamente. Confira uma única cobrança, com valor e moeda iguais ao orçamento.
5. Faça a baixa manual no ambiente descartável. Confira saldo zero, um único recebimento no razão e conciliação `MATCHED`. Registre os IDs de cliente, orçamento, O.S., agendamento e cobrança.
6. Descarte a instância ao fim do ensaio. Guarde somente evidências com dados fictícios.

## Revisão visual

Percorra onboarding, clientes, orçamentos, O.S., agenda e financeiro em desktop (1440 px) e celular (390 px), nos temas claro e escuro. Confira acesso à ação principal, rolagem, sobreposição de diálogos, legibilidade das tabelas e feedback de sucesso e erro. Para cada falha, registre rota, largura, tema, passos e captura. Registre separadamente o aceite do proprietário.

A execução da demo e a revisão visual ainda estão pendentes. O roteiro não comprova rollback da versão nem entrega de alertas externos, que têm evidências próprias no checklist de homologação.

# Evolução do front-end — Lote 5: auditoria global e preparação para produção (16/12/2026)

Base: `main` em `cb1e300` (Lote 4 integrado pela PR #1420). Uma única PR, sem merge sem aprovação do William.

Nada mudou em produção, Railway, Stripe, assinaturas, catálogo comercial, preços, enforcement, flags ou Luma. Não há migração. Nenhuma cobrança, mensagem ou operação real foi feita.

**Recomendação para produção: NO-GO por enquanto.** Motivos, critérios e plano em [PRODUCAO_GO_NO_GO.md](PRODUCAO_GO_NO_GO.md).

## Que tipo de evidência é cada uma

| Tipo | O que cobre aqui | O que não prova |
|---|---|---|
| Testes automatizados | Suíte local parcial e CI do GitHub no commit da PR | Uso por pessoas reais |
| Imagens com dados fictícios (`01` a `09`) | Componentes e CSS reais, no Chromium, com bibliotecas de interface simuladas | Homologação, Safari ou Android físicos |
| Captura real (`10`) | Login, landing e cadastro da homologação, **antes** desta PR, sem sessão | Páginas internas |
| Leitura do Railway | Publicações, logs, nomes de variáveis e lista de backups. Nenhum valor foi lido | Comportamento com carga |
| Ensaio de migrações | PostgreSQL 16 local com dados sintéticos | Produção, que usa PostgreSQL 18 e dados reais |
| **Validação autenticada** | **Não foi feita.** Não há credencial disponível para o agente | — |

## Achados e correções

Gravidade: P0 parada ou perda de dados; P1 segurança ou erro de valor; P2 defeito visível ou fluxo prejudicado; P3 melhoria.

| # | Grav. | Achado | Situação |
|---|---|---|---|
| 1 | P1 | O servidor do site registrava o endereço completo, com o código de nova senha, convite e confirmação de e-mail. *Corrigido no Lote 6:* os 632 registros da homologação eram páginas servidas em geral, e nenhum tinha código. A versão em produção tem o mesmo comportamento | Corrigido no site e no log de requisições da API |
| 2 | P2 | Pagamento manual pedia o valor **em centavos**. *Corrigido no Lote 6:* a API recusava o valor diferente da cobrança; não chegava a registrar R$ 1,50 | Corrigido: digita-se em reais. O serviço continua recebendo centavos |
| 3 | P2 | O selo de situação trocava textos livres por "Aguardando ação" em Calendário, Governança e outras | Corrigido |
| 4 | P2 | O botão Fechar ficava atrás do cabeçalho nas janelas de formulário | Corrigido, com 44 px |
| 5 | P2 | "Falha mais antiga" do WhatsApp dizia sempre "Sem falhas" | Corrigido: mostra a data, ou "Não informada" |
| 6 | P2 | Login, cadastro e onboarding eram remontados quando a sessão terminava de ser verificada, apagando o que foi digitado | Corrigido |
| 7 | P2 | Depois de uma publicação, quem estava com o site aberto podia cair em tela quebrada ao mudar de página | Corrigido: recarrega sozinho, no máximo uma vez por minuto; arquivo inexistente responde 404 em vez de HTML |
| 8 | P2 | Erro de tela mostrava detalhe técnico ao usuário | Corrigido: detalhe só em desenvolvimento |
| 9 | P2 | O site não enviava cabeçalhos de proteção e podia ser aberto dentro de outro site | Corrigido: bloqueio de enquadramento, `nosniff`, política de referência, de permissões e CSP parcial |
| 10 | P2 | Arquivos do site sem compressão própria nem cache longo | Corrigido: gzip e cache imutável em `/assets`; HTML sempre revalidado |
| 11 | P2 | Aprovação de orçamento, aceite de serviço e página não encontrada com contraste entre 2,7 e 4,0 | Corrigido, acima de 4,5 |
| 12 | P2 | Cada módulo tinha um cabeçalho e uma margem diferentes | Um só componente, `ModuleBanner`, e uma só margem |
| 13 | P2 | Carregamento inicial com caixa clara sobre fundo escuro (visto na homologação) | Corrigido, no tema da pessoa |
| 14 | P2 | Textos técnicos na tela ("backend", "payload", "BFF", `2026-12`) | Reescritos nos pontos encontrados |
| 15 | P3 | Botões "Executar" e "Configurar" sem ação em dois componentes | Componentes não eram usados; removidos |

Nenhum P0 foi encontrado. Não restou P1 ou P2 conhecido no código do escopo. Os impedimentos de produção são de operação e estão no documento de GO/NO-GO.

## Auditoria por página

"Auditada" quer dizer: 390, 768 e 1280 px, claro e escuro, sem rolagem lateral, sem botão sem nome, sem alvo menor que 24 px e com contraste conferido, **com dados fictícios**. Os estados de erro, carregamento e vazio foram vistos a 390 px. Falta a validação autenticada em todas as páginas internas.

| Área | Rota | O que mudou no Lote 5 |
|---|---|---|
| Início | `/executive-dashboard` | Nada; V5 preservado |
| Luma e Atividade | `/luma`, `/activity` | Nada na Luma; margem comum |
| Clientes | `/customers` | Risco em português; composição preservada |
| Agenda | `/appointments`, `/calendar` | Selo fiel e cabeçalho único no Calendário; contraste dos dias de outro mês |
| Serviços | `/service-orders`, `/quotes`, `/service-catalog` | Cabeçalho único em Orçamentos; margem comum |
| Estoque e compras | `/inventory`, `/purchases`, `/picking` | Cabeçalho único |
| Vendas | `/pos`, `/sales-orders` | Cabeçalho único; alvos de toque do PDV |
| Financeiro | `/finances`, `/financial-ledger`, `/financial-health`, `/fiscal` | Valor em reais no pagamento manual; V9 preservado |
| Equipe | `/people`, `/profile` | Cabeçalho único; "E-mail" padronizado |
| Controle | `/commercial-insights`, `/governance`, `/audit`, `/cockpit/operations`, `/timeline` | Selo fiel; cabeçalho e textos |
| Mensagens | `/whatsapp`, `/whatsapp/webhooks` | Recuperação com nome e textos em português, filtros responsivos e data certa |
| Conta | `/settings`, `/settings/access`, `/billing`, `/onboarding` | Margem comum; onboarding não perde o digitado |
| Administração da plataforma | `/admin/ip-diagnostic`, `/admin/luma-laboratorio`, `/admin/commercial-catalog` | Nada; acesso restrito conferido no código |
| Entrada | `/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth/accept-invite`, `/auth/confirm-email`, `/auth/callback` | Não perde o digitado; alvos e contraste |
| Links do cliente | `/quote-approval`, `/service-acceptance` | Contraste |
| Site público | `/`, `/sobre`, `/produto`, `/funcionalidades`, `/precos`, `/contato`, `/privacidade`, `/termos` | Carregadas sob demanda |
| Endereços antigos | `/dashboard`, `/finance`, `/launches`, `/invoices`, `/expenses`, `/referrals`, `/operations`, `/executive-dashboard-new`, `/dashboard/operations` | Redirecionam; nenhum leva a rota inexistente |

Também foram auditadas 24 janelas de criação, edição e confirmação, a 390 px nos dois temas e a 1280 px.

**Tema legado** (desligado por padrão, só com `VITE_PREMIUM_SKIN=false`): abre em 390 e 1280 px, mas vários textos têm contraste abaixo de 4,5. Não foi corrigido.

## Funções, permissões e dados

- **Ações:** a varredura do código não achou botão em uso sem ação nem link para rota inexistente. "Recorrência", em Nova cobrança, aparece desabilitada e explicada.
- **Dados de exemplo:** só na landing, com o rótulo "Dados fictícios".
- **Autorização da API:** 315 rotas lidas. As 51 sem papel explícito são públicas por natureza, exigem sessão ou têm guarda na classe. Nenhuma regra mudou.
- **Isolamento, planos, módulos e limites:** cobertos pela suíte da CI, inclusive a de isolamento entre empresas. Não foram exercitados com contas reais.
- **Decisões P1 a P6 da matriz de acesso** (§38) seguem abertas, entre elas Timeline e risco de pessoas para papéis de menor acesso.

## Testes

Suíte local: 165 arquivos, 1133 testes passaram e 37 falharam. São as mesmas 37 da `main`, por pacotes que não existem neste ambiente. A validação completa é a CI do GitHub.

CI da PR #1421 no commit `ba53e7f`, com todos os gates verdes: Web com 2273 testes; API com 2537, mais 312 que a própria suíte pula; isolamento entre empresas com 346, mais 33 pulados. A primeira rodada falhou por um teste novo com expectativa errada, também apontado pelo Codex. Corrigido; a segunda revisão não trouxe apontamento.

## Tamanho do site

| Arquivo | `main` | Esta PR |
|---|---|---|
| Código inicial (`index.js`) | 354 kB (85 kB com gzip) | 283 kB (70 kB com gzip) |
| Bibliotecas (`vendor-misc`) | 535 kB (174 kB) | igual |
| Estilos | 393 kB (60 kB) | 394 kB (61 kB) |

Antes, o servidor do site não comprimia os arquivos por conta própria. Os tempos de carregamento reais não foram medidos. Reduzir `vendor-misc` fica como dívida.

Novos: `lib/lote5.test.ts` e `server/_core/httpHardening.test.ts`.

## Riscos e dívida registrados

- CSP só parcial: restringir scripts exige mapear Google, Sentry e estilos embutidos. HSTS depende do domínio final.
- O site aceita corpo JSON de até 50 MB sem sessão (P3). Reduzir pode afetar o envio de fotos.
- Registros de depuração no navegador em produção (P3).
- 14 arquivos sem uso, cerca de 3 mil linhas (P3). Ficaram, para não misturar remoção com correção.
- Links já registrados nos logs continuam lá até expirar a retenção do Railway.

**Correção ao Lote 4:** aquele documento diz que o Google não aparece na homologação. Aparece, como mostra a imagem `10`. O login com Google não foi testado até o fim.

## Decisões do William ainda abertas

Aprovação visual; D4, D5 e D6; colaborador iniciar e concluir a própria O.S.; convite ligado a pessoa já cadastrada; "Caixa em risco" descontar pagamento parcial; P1 a P6 da matriz de acesso.

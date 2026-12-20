# Evolução do front-end — Lote 4: gestão, controle, planos e entrada (16/12/2026)

Base: `main` em `92e00ba6` (Lote 3 integrado pela PR #1419). Entrega em uma única PR, a #1420, sem merge sem aprovação do William.

Nada mudou em produção, Railway, Stripe, assinaturas, preços, catálogo comercial, enforcement, flags ou Luma. Não há mudança de API, BFF ou banco, nem migração. Nenhuma cobrança, mensagem ou operação real foi feita.

As imagens desta pasta são os componentes reais com o CSS real, renderizados no Chromium com **dados fictícios** e bibliotecas de interface simuladas. Não são capturas da homologação.

## Fechamento do Lote 3

| Item | Resultado em 16/12/2026 |
|---|---|
| PR #1419 | Integrada às 21:17 (Brasília). `main` em `92e00ba6` |
| CI pós-merge | `ci`, `api-docker`, `pages`, `Production Compose validation` e `engineering-kb` com sucesso |
| Homologação | API e Web em `92e00ba`, `SUCCESS`, após o Wait for CI |
| Readiness | `ready`: PostgreSQL, Prisma, filas e pub/sub respondendo |
| Erros HTTP | Nenhuma resposta 4xx ou 5xx registrada na borda na hora anterior à consulta (21:31). A Web chama a API pela rede interna, que esse registro não cobre |
| Logs | O nível "error" trouxe quedas de conexão no PostgreSQL às 21:29, no horário da troca de versão da API. Só as 30 linhas mais recentes foram lidas |

Nenhuma regressão do Lote 3 foi identificada nessa conferência. O QA autenticado do Lote 3 continua pendente.

## O que mudou em cada página

| Página | Antes | Agora |
|---|---|---|
| Indicadores `/commercial-insights` | Tabelas do mês, sem leitura | Navegação por mês, vendas registradas e expedidas comparadas com **o mesmo número de dias** do mês anterior, caminho da venda, melhor dia e classe A da curva ABC |
| Governança `/governance` | Página única e longa | Três áreas: **Radar** (situação, próxima ação e sinais filtráveis por gravidade), **Acessos** (o que cada papel pode fazer e quem tem cada papel) e **Histórico** |
| Auditoria `/audit` | Lista com evidência técnica | Períodos prontos, rankings que filtram, registros por dia, histórico de um mesmo registro e **o que mudou**, com valor antes e depois |
| Cockpit `/cockpit/operations` | Seções soltas de diagnóstico | Falhas e atrasos primeiro, com atalho para a fila; registros da empresa; caminhos para Governança, Auditoria e Configurações. Diz o que não conseguiu ler |
| Configurações `/settings` | Cartões repetidos e sem busca | Índice com busca em quatro grupos, aparência do aparelho e sugestões de fuso. Três cartões duplicados saíram |
| Planos `/billing` | Textos longos por módulo | Módulos com as telas que cada um abrange, barra de uso e aviso "Perto do limite" a partir de 80% |
| Onboarding `/onboarding` | Todas as etapas abertas, com cliente fictício preenchido | Uma etapa por vez, progresso visível, campos em branco e aviso de que cada etapa cria um registro real |
| Login, cadastro, recuperação, nova senha, convite e confirmação | Marca ausente no celular, erros sem anúncio, Google sempre visível | Marca no celular, mostrar senha, requisitos da senha ao digitar, erros anunciados a leitores de tela e convite no mesmo visual |

Dashboard V5, Financeiro V9, Clientes e Agenda não foram reconstruídos. O tema legado mantém a composição anterior dessas páginas. As telas de entrada, os rótulos e a correção do onboarding valem para os dois temas.

## Decisões

- **Comparação justa:** mês em andamento é comparado com os mesmos primeiros dias do mês anterior. Sem base, não há percentual.
- **Papéis e acessos é consulta.** A lista vem da mesma regra que a interface usa (`can`). A API continua decidindo cada operação. Nenhuma permissão mudou.
- **Nomes dos papéis unificados:** Administrador, Gestor, Operador, Leitura e Prestador terceirizado.
- **Cockpit não repete o Dashboard:** mostra falha, atraso e volume de registros, sem faturamento, nota de saúde ou prioridade inventada.
- **Aviso de 80%** é só visual. Não bloqueia nem altera limite.
- **Google oculto sem configuração:** o botão só aparece quando o provedor está configurado. A homologação mostra o botão (conferido no Lote 5); o login completo com Google não foi testado.
- **Onboarding:** se o WhatsApp da empresa estiver ativo, a cobrança criada pode avisar o cliente. A tela agora diz isso.

## Rotas e permissões

| Rota | Estado | Lacuna ou próximo passo |
|---|---|---|
| `/commercial-insights` | Concluída em código | Série de vários meses precisa de API; aprovação visual do William |
| `/governance` (`?area=access`, `?area=history`) | Concluída em código | Alterar a matriz de papéis é decisão de produto |
| `/audit` | Parcial | Antes e depois só aparecem quando o registro guarda os dois valores |
| `/cockpit/operations` | Concluída em código | — |
| `/settings` | Concluída em código | Conectar provedores depende de frente própria |
| `/billing` | Concluída em código | Contratação online segue desligada |
| `/onboarding` | Concluída em código | Demonstração em empresa separada (D3 do §11) |
| Telas de entrada | Concluída em código | Login com Google depende de configuração |

As guardas de rota e de papel não mudaram. A empresa continua vindo da sessão; nenhuma tela nova envia identificador de empresa.

## Testes

| Tipo | Resultado |
|---|---|
| Automatizado local | Suíte do Web com executor reduzido: 1.123 aprovados e **nenhuma falha nova** em relação à `main`. As 38 falhas e os 17 arquivos não executados existem também na `main`, por pacotes ausentes neste ambiente |
| Testes novos | `lib/lote4.test.ts`, 17 casos: evidência de auditoria, matriz de acessos, atenção do Cockpit, comparação de vendas, busca de configurações e senha |
| Testes alterados | Dois contratos de Configurações foram atualizados, porque citavam os cartões duplicados que saíram |
| TypeScript local | Comparado com a `main`, sem erro novo atribuível ao lote |
| GitHub Actions | Testes, lint, typecheck, build e integração na PR. Vale o resultado do último commit |
| Imagens com dados fictícios | 390 px e 1280 px, sem rolagem horizontal nas telas renderizadas. Claro e escuro alternados entre elas |

**Não validado:** uso autenticado na homologação, papéis diferentes com sessão real, dados representativos, aparelho físico, leitor de tela, tema legado em imagem e a confirmação de e-mail em imagem.

## Riscos e impactos

| Ponto | Contenção |
|---|---|
| Cockpit faz uma leitura a mais, a da fila | Falha dela não derruba a página; aparece como "Sem informação nesta leitura" |
| Guia de acessos é feito à mão sobre `can` | Teste confere a derivação; regra nova de papel precisa entrar no guia |
| Cadastro de cliente no onboarding exige digitar | Antes, um cliente fictício podia virar registro real por engano |
| Reversão | Só Web. Reverter a PR basta; não há dado nem contrato a desfazer |

## Checklist de validação na homologação

- [ ] Indicadores: trocar de mês e conferir a comparação com os pedidos
- [ ] Governança: abrir as três áreas com ADMIN e com Gestor
- [ ] Auditoria: alterar o nome de um cliente de teste e achar o antes e depois
- [ ] Auditoria: filtrar por período, pessoa e registro; exportar CSV
- [ ] Cockpit: abrir a fila pelo atalho
- [ ] Configurações: buscar "fuso", salvar e desfazer; trocar o tema
- [ ] Planos: conferir plano, uso e módulos, sem contratar
- [ ] Onboarding: percorrer em empresa de teste, com WhatsApp desligado
- [ ] Entrada: senha errada, recuperação, nova senha e convite
- [ ] iPhone e computador, claro e escuro

## Decisões pendentes do William

1. Aprovação visual das oito frentes.
2. **D4:** só "Agenda" no Menu.
3. **D5 e D6:** visual da Atividade e posição do Criar.
4. Colaborador iniciar e concluir a própria O.S.
5. Convite ligado a uma pessoa já cadastrada.
6. "Caixa em risco" descontar pagamentos parciais.

Nenhuma foi tratada como aprovada.

## Proposta de Lote 5 (não iniciado)

Sem telas novas. Só começa com autorização.

| Etapa | Conteúdo | Saída |
|---|---|---|
| 1. Auditoria integral | QA autenticado dos lotes 1 a 4 por papel, em celular e computador | Lista de defeitos com gravidade |
| 2. Estabilização | Correção dos defeitos, testes instáveis e desempenho | CI verde repetida |
| 3. Segurança | Papéis, isolamento entre empresas, sessões, segredos e dependências | Relatório com achados corrigidos |
| 4. Restauração de backup | Restaurar cópia em banco descartável e medir o tempo (B2 do §11) | Evidência de restauração |
| 5. Ensaio de migrações | Aplicar em cópia as migrações que faltam na produção | Tempo, travas e plano de retorno |
| 6. Promoção | Roteiro, janela, conferências e retorno de versão | Pacote para decisão do William |

As etapas 4 e 5 dependem de autorização para o local do ensaio e para o acesso a uma cópia do banco. A promoção continua manual.

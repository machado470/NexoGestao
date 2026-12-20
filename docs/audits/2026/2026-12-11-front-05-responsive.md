# FRONT-05 — Revisão responsiva Premium

Base: `63dbb3a` (FRONT-04.10). Esta entrega trata a fundação compartilhada. Não constitui homologação visual ou aprovação das jornadas.

## Achados estáticos e correções

- Cabeçalhos operacionais com padding fixo e ações longas: largura limitada, quebra de texto e toque de 44 px nas ações selecionadas em telas estreitas.
- Cabeçalhos de seção truncados e subtítulos limitados a duas linhas: texto completo e quebra de linha no Premium.
- Filtros e cartões: restrições de largura; tabelas preservadas com rolagem horizontal local, sem ocultar colunas.
- Modais canônicos: limite de altura dinâmica, rodapé com quebra de ações, corpo com rolagem local; janela muito baixa permite rolar o próprio modal. Mantidos foco, confirmação, descarte e bloqueio durante envio.

As regras novas estão restritas a `data-skin="premium"`. Nenhuma mudança de contrato, rota, autorização, chamada ou mutação. A sidebar continua usando os breakpoints existentes 768/1280. A landing e o login não devem receber essas regras.

## Matriz de aceitação — FRONT-06 (pendente, não executada)

| Viewport CSS | Foco |
| --- | --- |
| 320 × 568, 375 × 667, 390 × 844, 430 × 932 | Navegação inferior, menus, busca, filtros, cabeçalhos, ações e modais |
| 844 × 390 | Paisagem, modais baixos, acesso às ações |
| 768 × 1024, 1024 × 768 | Sidebar overlay, foco, listas e tabelas |
| 1280 × 720, 1440 × 900, 1920 × 1080 | Sidebar expandida/recolhida, carteiras, gráficos, painéis e tabelas |

Repetir em claro/escuro, e conferir fallback legado com a flag desativada em build local. Usar dados fictícios/fixtures ou conta de teste isolada, sem executar cobrança, envio real ou mutação de produção.

Rotas a verificar: Dashboard, Clientes, Financeiro, Saúde financeira, Razão, Estoque, Compras, Vendas, Monitor, Catálogo de serviços, O.S., Agenda/Calendário, Equipe, Governança, Configurações/Conexões, Inteligência comercial, Cockpit, Assinatura, WhatsApp, Perfil e demais rotas autenticadas inventariadas no App.tsx.

Critérios: não haver transbordamento horizontal da página; tabelas largas devem rolar localmente por teclado e toque; títulos/valores legíveis; todas as ações autorizadas acessíveis; foco retorna ao gatilho; formulários não perdem conteúdo ao redimensionar; menus e overlays permanecem dentro do viewport; dados e permissões preservados. Conferir erros de console e requisições, guardar evidências por rota/viewport/tema. Registrar P0/P1 e corrigir antes de aprovação final. Usar scripts existentes em `scripts/audits/` como apoio, verificando seus fixtures e expectativas contra a versão atual.

## Evidência disponível nesta PR

Inspeção estática e teste de contrato novo. CI, testes de navegador, screenshots e conferência em dispositivos reais pendentes. Não declarar conclusão de responsividade até executar a matriz.

# FRONT-06 — Homologação final Premium (em andamento)

Data: 11/12/2026. Base de implementação: `5c67ae8ebb748317d613635f8d3f0576c462a002`.

## Evidência confirmada

- GitHub: PRs #1351–#1364 mergeadas; 14 de 15 lotes de entrega integrados.
- PR #1364, HEAD `b6cece68122a550201c34c95eddb6a45135418cc`: [CI aprovado](https://github.com/machado470/NexoGestao/actions/runs/48765609553), lint/typecheck/build aprovados, 196 arquivos e 1.789 testes web aprovados. Bateria principal da API: 274 suítes e 2.404 testes aprovados, 39 suítes e 296 testes pulados; integrações reais executadas em etapas próprias do CI. Não somar baterias sobrepostas.
- Pages, Production Compose validation e CI do push da PR aprovados. Main `5c67ae8`: na consulta inicial, Pages aprovado, CI/API Docker/Compose em execução; Railway Web/API aguardando o CI. Último deploy confirmado Web/API: `63dbb3a`.
- O navegador autenticado de homologação não estava acessível nesta sessão. Nenhuma captura atual, comparação visual ou jornada de homologação foi executada. A aprovação do proprietário permanece pendente.

## Coleta executável

`scripts/audits/premium-visual-matrix.cjs` inventaria 27 rotas reais de `App.tsx`, 10 viewports e 2 temas: 540 combinações de navegação/captura. Não é uma suíte de aceite integral.

Requisitos: checkout atualizado; dependências do repositório instaladas; Playwright/Chromium disponíveis localmente (mesmo modelo dos scripts anteriores); frontend local e BFF/API/banco **isolados de produção e de serviços externos pagos**, tenant ADMIN exclusivamente fictício. Preparar a autenticação local em Playwright e guardar seu storage state fora do repositório. Confirmar previamente que a sessão pertence ao tenant de teste. Não executar contra homologação remota com este script.

```bash
node scripts/audits/premium-visual-matrix.cjs --list
NEXO_QA_ISOLATED=1 NEXO_QA_STORAGE_STATE=/caminho/privado/qa-state.json \
  node scripts/audits/premium-visual-matrix.cjs --route=/executive-dashboard --viewport=1440x900 --theme=dark
# Depois da validação do ambiente e de uma execução pequena, repetir sem filtros.
```

Opcional: NEXO_QA_ORIGIN (apenas localhost/127.0.0.1 HTTP); CHROMIUM_EXECUTABLE. O script bloqueia requisições externas e métodos diferentes de GET/HEAD no navegador; isso não substitui isolamento do servidor. Bloqueio de fontes externas, refresh de sessão ou consentimento pode afetar a captura; classificar e investigar. Evidência JSON/PNG em pasta temporária; nunca publicar dados reais nem storage state. Registrar commit do servidor testado junto ao relatório. O status NO_AUTOMATIC_FINDING significa somente ausência dos problemas automatizados medidos; não prova carregamento completo dos dados, fidelidade visual, contraste ou ausência de falhas em chamadas que respondem HTTP 200.

## Portões restantes

| Portão | Estado |
|---|---|
| Inventário e código FRONT-01–05 | Mergeado |
| CI da PR #1364 | Aprovado |
| CI da main e deploy de FRONT-05 | Pendente de confirmação |
| Execução da matriz automatizada local | Pendente |
| Comparação antes/depois com esboços aprovados | Pendente |
| Temas, sidebar aberta/fechada, teclado, foco e modais | Pendente |
| Jornadas reais em tenant de teste; ADMIN, STAFF, VIEWER, CONTRACTOR | Pendente |
| Estados de carregamento/vazio/erro/parcial e fallback legado | Pendente |
| Dispositivos físicos e aprovação visual do proprietário | Pendente |
| Produção | Não autorizada |

Além da matriz ADMIN, inventariar onboarding, login, site público, rotas administrativas específicas, O.S. atribuídas e recuperação de webhooks conforme respectivos acessos. Reexecutar scripts existentes de mobile, formulário/descarte, navegação, permissões, cobranças e comércio em ambiente descartável após revisar fixtures e expectativas. Conferir cada evidência e classificar P0/P1/P2, registrar reprodução, screenshot, correção, PR e reexecução. Conferir os fluxos e os dados reais de teste, não apenas ausência de overflow. Não liberar se houver bloqueadores ou divergências funcionais.

## Escopo futuro não entregue nesta renovação

Mapa de Conexões: versão conceitual somente leitura; drag/zoom, testes de conexão e logs específicos pendentes. Luma/Nexo Agente: entrada visual e atalhos; chat, comandos e execução por IA não ativados. Nexo Modular: apresentação dos direitos oficiais; sem mudança de enforcement, preços ou cobrança. Esses itens não devem ser declarados concluídos.

## Segurança e fechamento

Sem novas rotas, alterações operacionais, serviços Railway, credenciais, flags comerciais, IA paga, Stripe ou produção. Esta PR prepara coleta e registra evidências existentes; não encerra FRONT-06. Aprovação visual e funcional exige evidências executadas, correção dos bloqueadores e aceite do proprietário. Deploy de produção continua sujeito a autorização separada.

# Guia de linguagem do NexoGestão (F2 · Lote 4)

A interface fala com o dono e a equipe de uma pequena empresa de serviços. Escreva como um
colega experiente explicaria: frases curtas, palavras do dia a dia, sem termos de sistema.

## Princípios

1. **Diga o que a pessoa pode fazer agora.** Estado vazio = o que vai aparecer aqui + a ação (se o perfil puder).
2. **Seja honesto sem jargão.** Dado indisponível nunca vira zero; diga "indisponível agora" ou
   "não foi possível consultar" — não "nenhum valor foi presumido/fabricado/inferido".
3. **Nada de bastidor na tela.** Não usar: *oficial*, *recorte*, *contrato*, *fonte*, *backend*, *BFF*,
   *endpoint*, *payload*, *tenant*, *workflow*, códigos internos (P0–P3, chaves de política, versões de catálogo, UUID).
   Exceções: telas da plataforma (diagnóstico de IP, cockpit operacional, catálogo comercial, laboratório da Luma).
4. **Uma palavra para cada coisa.** Empresa (não organização), situação (não estado/status na frase),
   automação (não workflow), período (não recorte), histórico (não timeline na frase), modelo de mensagem (não template).

## Padrões

| Situação | Padrão | Exemplo |
| --- | --- | --- |
| Sucesso | "<Coisa> <particípio>." — sem "com sucesso" | "O.S. criada." · "Pessoa cadastrada." |
| Erro de ação | "Não foi possível <verbo> <o objeto>." + próximo passo quando houver | "Não foi possível salvar o agendamento." |
| Erro de leitura | "Não foi possível consultar <x> agora." + botão **Tentar novamente** | "Não foi possível consultar os indicadores." |
| Carregando | "Carregando <x>" / "Consultando <x>" | "Carregando cobranças" |
| Vazio (primeira vez) | Título "Nenhum(a) <x> ainda/cadastrado(a)" + o que aparece aqui + botão igual ao do cabeçalho | "Nenhum serviço cadastrado" · **Novo serviço** |
| Vazio (filtro) | "Nenhum resultado para os filtros" + **Limpar filtros** | — |
| Sem permissão | Explique quem faz, sem botão | "A criação fica com quem tem permissão de abrir atendimentos." |
| Botões | Verbo no infinitivo ou "Novo/Nova <x>" | **Nova O.S.** · **Tentar novamente** · **Limpar filtros** |
| Prioridade | Agir agora · Resolver hoje · Acompanhar · (sem urgência não vira selo) | — |
| Apenas consulta | "Apenas consulta" / "Este campo não pode ser alterado." | — |

A regra 3 é verificada por `client/src/components/F2Lote4.contract.test.ts`.

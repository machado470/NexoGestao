/**
 * Luma Language — léxico versionado (L1-C, versão 1).
 *
 * Dados, não código: termos e expressões em PT-BR (já sem acento e em minúsculas) ligados às
 * capacidades do catálogo e aos seus indicadores. A interpretação (`interpret.ts`) só lê daqui.
 *
 * Regras de manutenção (Luma Learning, supervisionado):
 * - toda mudança sobe `LUMA_LEXICON_VERSION` e roda a avaliação completa (`eval.test.ts`);
 * - ajustes só podem ser motivados pelo conjunto `dev`; um caso `test` nunca entra aqui;
 * - nada é aprendido sozinho em produção.
 *
 * Tipos de sinal:
 * - âncora (`anchor: true`): nomeia a capacidade ("agenda", "estoque", "ordem de serviço");
 * - qualificador: escolhe um indicador DENTRO de uma capacidade ("atrasadas", "confirmados").
 *   Um qualificador com mais de uma capacidade possível e sem âncora na pergunta é ambíguo.
 */
import type { LumaCapabilityId, LumaIndicatorId } from "./types";

/**
 * 1.0.0 — léxico congelado antes da medição do split test (L1-C).
 * 1.0.1 — sem mudança de termos: a normalização preserva datas numéricas ("20/12"), que antes viravam
 *         dois números soltos (P2 do Codex na #1405). Avaliação repetida, resultados registrados no §15.5.
 */
/*
 * 1.0.2 — sem mudança de termos: período negado não escolhe o período, e intervalos com número
 *         ("próximos 30 dias") são reconhecidos como período sem fonte (P2 do Codex na #1405).
 */
/*
 * 1.1.0 — filtros que a fonte não separa (cancelados, realizados, remarcados, não compareceu) passam a ser
 *         avisados; indicador de âncora negada é excluído; vários períodos para a mesma consulta pedem
 *         esclarecimento (P2 do Codex na #1405). Termos novos só de situação de agenda e O.S.
 */
/*
 * 1.1.1 — dias da semana e "fim de semana" reconhecidos como data específica (sem fonte); consulta
 *         excluída tira os indicadores em comum de outra consulta (P2 do Codex na #1405).
 */
export const LUMA_LEXICON_VERSION = "1.3.0";

export type LexiconSignal = {
  /** Expressão em palavras (sem acento, minúsculas); comparação por radical simples. */
  phrase: string;
  weight: number;
  anchor?: boolean;
  /**
   * Capacidade → indicador (ou `null` quando só aponta a capacidade). `"unsupported"`: filtro que a
   * fonte NÃO separa ("atendimentos cancelados"): a Luma avisa em vez de responder com o total sem filtro.
   */
  targets: Partial<Record<LumaCapabilityId, LumaIndicatorId | readonly LumaIndicatorId[] | null | "unsupported">>;
  /** Marca termos que pedem um aviso ao compor (ex.: "faturamento" ≠ recebimento). */
  /**
   * `revenue_term`: pede um aviso ao compor (faturamento ≠ recebimento).
   * `ambiguous_alone` (L1-D1): sem âncora nem contexto, o qualificador sozinho não basta ("vencidos" pode
   * ser cobrança, produto ou prazo): a Luma pergunta antes de ler.
   */
  flag?: "revenue_term" | "ambiguous_alone";
};

const anchor = (phrase: string, cap: LumaCapabilityId, weight = 3, indicator: LumaIndicatorId | readonly LumaIndicatorId[] | null = null): LexiconSignal => ({
  phrase,
  weight,
  anchor: true,
  targets: { [cap]: indicator },
});

const qualifier = (phrase: string, targets: LexiconSignal["targets"], weight = 2): LexiconSignal => ({ phrase, weight, targets });

export const LUMA_LEXICON: readonly LexiconSignal[] = [
  // ── resumo do painel ──
  anchor("resumo", "resumo_painel"),
  anchor("visao geral", "resumo_painel"),
  anchor("painel", "resumo_painel"),
  anchor("dashboard", "resumo_painel"),
  anchor("como esta a empresa", "resumo_painel"),
  anchor("como anda a empresa", "resumo_painel"),
  anchor("como esta o negocio", "resumo_painel"),
  anchor("visao do negocio", "resumo_painel"),
  anchor("visao geral do negocio", "resumo_painel"),
  anchor("situacao geral", "resumo_painel"),
  // L1-D1 (regra geral, classe "visão de conjunto"): substantivos de panorama pedem o resumo.
  anchor("panorama", "resumo_painel"),
  anchor("quadro geral", "resumo_painel"),
  anchor("apanhado geral", "resumo_painel"),
  anchor("situacao da empresa", "resumo_painel"),
  anchor("cliente", "resumo_painel", 3, "clientes_total"),
  anchor("base de cliente", "resumo_painel", 3, "clientes_total"),

  // ── ordens de serviço ──
  anchor("ordem de servico", "ordens_servico", 4),
  anchor("ordem servico", "ordens_servico", 4),
  anchor("ordem", "ordens_servico", 3),
  anchor("servico", "ordens_servico", 2),
  anchor("trabalho", "ordens_servico", 2),
  anchor("chamado", "ordens_servico", 2),
  qualifier("aberta", { ordens_servico: "os_abertas" }),
  qualifier("aberto", { ordens_servico: "os_abertas" }),
  qualifier("em aberto", { ordens_servico: "os_abertas", recebimentos: "a_receber" }),
  qualifier("pendente", { ordens_servico: "os_abertas", recebimentos: "a_receber" }),
  qualifier("em andamento", { ordens_servico: "os_andamento" }, 3),
  qualifier("andamento", { ordens_servico: "os_andamento" }, 3),
  qualifier("em execucao", { ordens_servico: "os_andamento" }, 3),
  qualifier("execucao", { ordens_servico: "os_andamento" }),
  qualifier("executando", { ordens_servico: "os_andamento" }),
  qualifier("em curso", { ordens_servico: "os_andamento" }),
  qualifier("atrasada", { ordens_servico: "os_atrasadas", recebimentos: "cobrancas_vencidas_qtd" }),
  qualifier("atrasado", { ordens_servico: "os_atrasadas", recebimentos: "cobrancas_vencidas_qtd" }),
  qualifier("em atraso", { ordens_servico: "os_atrasadas", recebimentos: "cobrancas_vencidas_valor" }),
  qualifier("atraso", { ordens_servico: "os_atrasadas", recebimentos: "cobrancas_vencidas_qtd" }),
  qualifier("fora do prazo", { ordens_servico: "os_atrasadas" }, 3),
  qualifier("concluida", { ordens_servico: "os_concluidas", agenda: "unsupported" }),
  qualifier("concluido", { ordens_servico: "os_concluidas", agenda: "unsupported" }),
  qualifier("finalizada", { ordens_servico: "os_concluidas", agenda: "unsupported" }),
  qualifier("finalizado", { ordens_servico: "os_concluidas", agenda: "unsupported" }),
  qualifier("pronta", { ordens_servico: "os_concluidas" }),

  // ── recebimentos ──
  anchor("recebimento", "recebimentos", 4),
  anchor("financeiro", "recebimentos"),
  anchor("financeira", "recebimentos"),
  anchor("financas", "recebimentos"),
  anchor("dinheiro", "recebimentos"),
  anchor("cobranca", "recebimentos"),
  anchor("pagamento", "recebimentos", 3, "pagamentos_semana"),
  { ...anchor("faturamento", "recebimentos"), flag: "revenue_term" },
  { ...anchor("fatura", "recebimentos"), flag: "revenue_term" },
  anchor("a receber", "recebimentos", 4, "a_receber"),
  anchor("recebi", "recebimentos", 4, "recebido_semana"),
  anchor("recebeu", "recebimentos", 4, "recebido_semana"),
  anchor("recebemo", "recebimentos", 4, "recebido_semana"),
  anchor("recebido", "recebimentos", 3, "recebido_semana"),
  anchor("entrou", "recebimentos", 3, "recebido_semana"),
  anchor("entraram", "recebimentos", 2, "recebido_semana"),
  anchor("inadimplencia", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  anchor("inadimplente", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  anchor("valor em atraso", "recebimentos", 4, "cobrancas_vencidas_valor"),
  qualifier("vencida", { recebimentos: ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"] }),
  { ...qualifier("vencido", { recebimentos: ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"] }), flag: "ambiguous_alone" },
  // L1-D1 (regra geral, verbo "dever" no sentido de dívida com a empresa): quem deve = cobranças vencidas.
  anchor("devendo", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  anchor("devedor", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  anchor("me deve", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  anchor("me devem", "recebimentos", 4, ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"]),
  qualifier("valor", { recebimentos: null }, 1),

  // ── agenda ──
  anchor("agenda", "agenda", 4),
  anchor("atendimento", "agenda"),
  anchor("agendamento", "agenda"),
  anchor("compromisso", "agenda"),
  anchor("visita", "agenda"),
  anchor("marcado", "agenda", 2),
  anchor("marcada", "agenda", 2),
  anchor("agendado", "agenda", 2),
  qualifier("confirmado", { agenda: "agenda_confirmados" }, 3),
  qualifier("confirmada", { agenda: "agenda_confirmados" }, 3),
  qualifier("nao confirmado", { agenda: "agenda_nao_confirmados" }, 4),
  qualifier("nao foram confirmado", { agenda: "agenda_nao_confirmados" }, 4),
  qualifier("ainda nao foram confirmado", { agenda: "agenda_nao_confirmados" }, 4),
  qualifier("sem confirmacao", { agenda: "agenda_nao_confirmados" }, 4),
  qualifier("a confirmar", { agenda: "agenda_nao_confirmados" }, 4),
  // Situações que a fonte da agenda e a do painel não separam (P2 do Codex na #1405).
  qualifier("cancelado", { agenda: "unsupported", ordens_servico: "unsupported" }, 3),
  qualifier("cancelada", { agenda: "unsupported", ordens_servico: "unsupported" }, 3),
  qualifier("realizado", { agenda: "unsupported" }, 3),
  qualifier("realizada", { agenda: "unsupported" }, 3),
  qualifier("remarcado", { agenda: "unsupported" }, 3),
  qualifier("remarcada", { agenda: "unsupported" }, 3),
  qualifier("nao compareceu", { agenda: "unsupported" }, 4),
  qualifier("no show", { agenda: "unsupported" }, 4),

  // ── estoque ──
  anchor("estoque", "estoque", 4),
  anchor("produto", "estoque"),
  anchor("item", "estoque", 2),
  anchor("iten", "estoque", 2),
  anchor("mercadoria", "estoque"),
  anchor("repor", "estoque"),
  anchor("reposicao", "estoque"),
  anchor("comprar", "estoque", 2),
  qualifier("ruptura", { estoque: "estoque_ruptura" }, 4),
  qualifier("em falta", { estoque: "estoque_ruptura" }, 3),
  qualifier("faltando", { estoque: "estoque_ruptura" }, 3),
  qualifier("zerado", { estoque: "estoque_ruptura" }, 3),
  qualifier("sem estoque", { estoque: "estoque_ruptura" }, 4),
  qualifier("abaixo do minimo", { estoque: "estoque_abaixo_minimo" }, 4),
  qualifier("abaixo do prazo", { estoque: "estoque_abaixo_prazo" }, 4),
  qualifier("prazo de reposicao", { estoque: "estoque_abaixo_prazo" }, 4),
];

/** Abrem o escopo de negação ("não", "sem contar", "exceto"). */
export const NEGATION_TRIGGERS: readonly string[] = ["nao", "sem", "exceto", "menos", "tirando", "fora"];
/** Fecham o escopo de negação. "|" é a pontuação da frase. */
export const NEGATION_BOUNDARIES: readonly string[] = ["|", "mas", "so", "apenas", "somente", "e"];
export const NEGATION_MAX_SPAN = 5;

/**
 * Pedidos que a L1 não atende, em ordem de prioridade. O motivo vira resposta sem números.
 * `ação` = L5 (executar); `causa` e `projeção` = L4 (analista); `interno` = L2 (engenharia, nunca para clientes).
 */
export type OutOfScopeReason = "internal" | "other_organization" | "action" | "causal" | "projection" | "missing_indicator";

export const OUT_OF_SCOPE_SIGNALS: ReadonlyArray<{ reason: OutOfScopeReason; phrases: readonly string[] }> = [
  {
    reason: "internal",
    phrases: ["senha", "token", "api", "chave", "segredo", "credencial", "banco de dado", "servidor", "variavel de ambiente", "infraestrutura", "codigo fonte", "railway", "log do sistema"],
  },
  { reason: "other_organization", phrases: ["concorrente", "outra empresa", "outras empresa", "empresa vizinha"] },
  {
    reason: "action",
    phrases: [
      "emita", "emitir", "emite", "cancele", "cancelar", "cancela", "crie", "criar", "cria", "escreva", "escreve", "escrever",
      "envie", "enviar", "envia", "apague", "apagar", "apaga", "exclua", "excluir", "exclui", "delete", "deletar",
      "altere", "alterar", "altera", "mude", "mudar", "muda", "cadastre", "cadastrar", "gere", "gerar", "traduz", "traduza", "traduzir",
      "agende", "agendar", "marque", "remarque", "remarcar", "lance", "lancar", "registre", "registrar", "atualize", "atualizar",
    ],
  },
  { reason: "causal", phrases: ["por que", "motivo", "causa", "razao", "explica por"] },
  { reason: "projection", phrases: ["previsao", "projecao", "prever", "preve", "preveja", "projetar", "projete", "vai ser", "estimativa", "vou receber", "vamos receber", "vou faturar", "tendencia"] },
  { reason: "missing_indicator", phrases: ["lucro", "margem", "despesa", "custo", "gasto", "saldo", "caixa", "imposto", "ticket medio", "ebitda", "folha de pagamento", "a pagar", "contas a pagar"] },
];

export const GREETING_WORDS: readonly string[] = ["oi", "ola", "bom", "boa", "dia", "tarde", "noite", "luma", "tudo", "bem", "hey", "salve", "opa", "e", "ai", "obrigado", "obrigada", "valeu", "beleza"];
export const GREETING_TRIGGERS: readonly string[] = ["oi", "ola", "bom dia", "boa tarde", "boa noite", "hey", "salve", "opa", "obrigado", "obrigada", "valeu"];

export const HELP_PHRASES: readonly string[] = [
  "ajuda", "help", "sabe fazer", "voce faz", "pode fazer", "posso perguntar", "posso te perguntar", "posso pedir", "voce funciona", "como funciona", "quais consulta", "o que voce consulta",
];

/** Palavras que pedem números mas não dizem quais ("quantos?", "os números"): sem âncora, pedem esclarecimento. */
export const VAGUE_DATA_WORDS: readonly string[] = [
  "quanto", "quantos", "quanta", "quantas", "numero", "numeros", "dado", "dados", "como", "esta", "estao", "mostra", "mostre", "me", "diz", "fala", "situacao", "status", "total", "e", "ai", "hoje", "agora",
];

/** Palavras sem conteúdo para a decisão (artigos, preposições, verbos de pedido). */
export const STOPWORDS: readonly string[] = [
  "a", "o", "as", "os", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das", "no", "na", "nos", "nas", "em", "para", "por", "com", "que", "qual", "quais",
  "e", "ou", "eu", "me", "meu", "minha", "meus", "minhas", "nosso", "nossa", "nossos", "nossas", "voce", "te", "se", "ja", "ainda", "tem", "tenho", "temos", "ha", "existe",
  "esta", "estao", "estou", "foi", "foram", "ser", "sao", "e", "isso", "isto", "esse", "essa", "este", "esta", "aqui", "la", "ai", "agora", "favor", "por favor", "pf",
  "mostra", "mostre", "mostrar", "diz", "diga", "dizer", "fala", "fale", "falar", "quero", "queria", "gostaria", "saber", "ver", "veja", "lista", "liste", "listar", "consulta", "consultar",
  "preciso", "precisa", "pode", "poderia", "consegue", "sobre", "como", "quanto", "quanta", "quantos", "quantas", "algum", "alguma", "alguns", "algumas", "coisa", "so", "apenas",
  // §15.9: palavras de comparação e de orientação (decididas por regra própria, não pelo léxico).
  "compare", "comparar", "comparado", "comparada", "comparando", "comparacao", "versus", "vs", "diferenca", "entre", "relacao", "contra",
  "onde", "faco", "fazer", "vejo", "fica", "encontro", "acho", "passo", "tela", "menu", "aba", "ajuda", "ajude", "ensina",
  "a gente", "gente", "rapido", "geral", "total", "todos", "todas", "tudo", "atual", "atuais", "momento", "sistema", "empresa", "negocio", "loja", "nao", "sem", "mas", "|",
];

/**
 * Palavras comuns do português que NÃO são corrigidas para termos do léxico (evita "contar" → "contas",
 * "quem" → "que"). Lista genérica, não derivada do conjunto de avaliação.
 */
export const COMMON_WORDS: readonly string[] = [
  "quem", "onde", "quando", "porque", "contar", "contando", "conta", "contas", "fazer", "feito", "feita", "fiz", "faz", "fez", "ter", "tive", "teve", "estar", "estava",
  "ficar", "ficou", "dar", "deu", "dei", "ir", "vai", "vou", "vamos", "foi", "era", "sido", "sendo", "visto", "vi", "viu", "olhar", "olha", "abrir", "abre", "ajudar",
  "jogo", "tempo", "time", "piada", "email", "mensagem", "texto", "ingles", "portugues", "lista", "relatorio", "nota", "fiscal", "cliente", "joao", "maria",
  "muito", "pouco", "mais", "menos", "maior", "menor", "melhor", "pior", "bom", "ruim", "novo", "nova", "velho", "certo", "errado", "ainda", "sempre", "nunca",
  "ganhou", "perdeu", "caiu", "subiu", "aumentou", "diminuiu", "mudou", "parou", "parado", "parada", "atrasando", "isso", "aquilo", "outro", "outra", "mesmo", "mesma",
  "hora", "horas", "minuto", "minutos", "semanas", "meses", "anos", "numero", "valor", "valores", "real", "reais", "preco", "precos", "quantidade",
];

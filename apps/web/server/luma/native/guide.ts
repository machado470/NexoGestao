/**
 * Plano Mestre §15.9 — orientação operacional da Consultora (L1).
 *
 * "Como cadastro um cliente?", "onde vejo o estoque?": a Luma não faz a ação (nunca executa nada) e
 * não inventa funcionalidade. Ela aponta a tela que JÁ existe, com o caminho do menu e o nome do botão
 * que está no código da tela. Cada tópico cita a fonte (arquivo e rótulo) — o teste `guide.test.ts`
 * confere que o rótulo e a rota continuam no código do cliente, para a orientação não ficar velha.
 */
import { foldText } from "./normalize";

export type LumaGuideTopicId = "clientes" | "agendamentos" | "ordens_servico" | "orcamentos" | "financeiro" | "estoque" | "calendario";

export type LumaGuideTopic = {
  id: LumaGuideTopicId;
  /** Palavras (já sem acento) que apontam o tópico. */
  keywords: readonly string[];
  /** Caminho no menu lateral (`components/MainLayout.tsx`). */
  menu: string;
  route: string;
  /** Rótulos de botão de CRIAÇÃO que existem na tela (fonte: arquivos citados). Vazio: só a tela. */
  actions: readonly string[];
  /** Rótulos de outras operações que existem na tela (editar, cancelar). Sem rótulo: só a tela. */
  operations?: Partial<Record<"editar" | "cancelar", readonly string[]>>;
  /** Arquivos do cliente onde os rótulos estão (verificados no teste). */
  sources: readonly string[];
};

export const LUMA_GUIDE_TOPICS: readonly LumaGuideTopic[] = [
  {
    id: "clientes",
    keywords: ["cliente", "clientes"],
    menu: "Operação → Clientes",
    route: "/customers",
    actions: ["Novo cliente"],
    sources: ["pages/CustomersPage.tsx", "components/customers/CustomersPremium.tsx"],
  },
  {
    id: "agendamentos",
    keywords: ["agendamento", "agendamentos", "agenda", "agendar", "atendimento", "atendimentos", "horario", "horarios"],
    menu: "Operação → Agendamentos",
    route: "/appointments",
    actions: ["Novo agendamento"],
    operations: { editar: ["Editar / Remarcar"], cancelar: ["Cancelar agendamento"] },
    sources: ["pages/AppointmentsPage.tsx"],
  },
  {
    id: "ordens_servico",
    keywords: ["ordem de servico", "ordens de servico", "ordem", "ordens"],
    menu: "Operação → Ordens de Serviço",
    route: "/service-orders",
    actions: ["Criar nova ordem de serviço"],
    sources: ["pages/ServiceOrdersPage.tsx"],
  },
  {
    id: "orcamentos",
    keywords: ["orcamento", "orcamentos", "proposta", "propostas"],
    menu: "Operação → Orçamentos",
    route: "/quotes",
    actions: ["Novo orçamento"],
    sources: ["pages/QuotesPage.tsx"],
  },
  {
    id: "financeiro",
    keywords: ["cobranca", "cobrancas", "pagamento", "pagamentos", "recebimento", "recebimentos", "financeiro", "boleto", "boletos", "fatura", "faturas"],
    menu: "Controle → Financeiro",
    route: "/finances",
    actions: ["Nova cobrança", "Registrar pagamento"],
    sources: ["pages/FinancesPage.tsx", "components/CreateChargeModal.tsx", "components/ChargeSettlementDialogs.tsx"],
  },
  {
    id: "estoque",
    keywords: ["estoque", "produto", "produtos", "item", "itens", "mercadoria", "mercadorias"],
    menu: "Controle → Estoque",
    route: "/inventory",
    actions: [],
    sources: ["components/MainLayout.tsx"],
  },
  {
    id: "calendario",
    keywords: ["calendario"],
    menu: "Inteligência → Calendário",
    route: "/calendar",
    actions: [],
    sources: ["components/MainLayout.tsx"],
  },
];

/**
 * Pedido de orientação: "como/onde" seguido de um verbo de fazer/achar, "passo a passo" ou "me ajuda a
 * <verbo>". "Como está a agenda?" NÃO é orientação (é consulta): "está/estão" não entra na lista.
 */
const HOW_TO = [
  /\b(como|onde)\s+(e\s+que\s+)?(eu\s+|que\s+|posso\s+|consigo\s+|devo\s+|se\s+|a\s+gente\s+|faco\s+para\s+|faz\s+para\s+|fazer\s+para\s+)?(faco|faz|fazer|funciona|vejo|ver|fica|ficam|encontro|encontrar|acho|achar|consulto|cadastr\w*|cri\w*|emit\w*|agend\w*|registr\w*|lanc\w*|ger\w*|adicion\w*|inclu\w*|abr\w*|edit\w*|alter\w*|cancel\w*|exclu\w*|apag\w*|marc\w*|remarc\w*|baix\w*)\b/,
  /\bpasso\s+a\s+passo\b/,
  /\bme\s+(ajuda|ajude|ensina|ensine|explica|explique)\s+(a|como)\s+\w+/,
  /\bem\s+qual\s+(tela|menu|aba)\b/,
];

export function isHowTo(question: string): boolean {
  const folded = foldText(question);
  return HOW_TO.some((re) => re.test(folded));
}

/** Tópico citado na pergunta (o primeiro na ordem do texto). */
export function guideTopicFor(question: string): LumaGuideTopic | null {
  const folded = ` ${foldText(question).replace(/[^a-z0-9.]+/g, " ")} `;
  let best: { topic: LumaGuideTopic; at: number } | null = null;
  for (const topic of LUMA_GUIDE_TOPICS) {
    for (const kw of topic.keywords) {
      const at = folded.indexOf(` ${kw} `);
      if (at >= 0 && (!best || at < best.at)) best = { topic, at };
    }
  }
  // "OS"/"O.S." em maiúsculas é a sigla (minúsculo "os" é artigo: "onde vejo os clientes").
  const sigla = question.search(/\bO\.?S\.?(?=\s|$|[?!,])/);
  if (sigla >= 0) {
    const os = LUMA_GUIDE_TOPICS.find((t) => t.id === "ordens_servico")!;
    if (!best || sigla <= best.at) return os;
  }
  return best?.topic ?? null;
}

export type LumaGuideOperation = "criar" | "editar" | "cancelar" | "ver";

/**
 * Operação pedida (P2 do Codex na #1408): "como cancelo um agendamento?" não pode receber o botão de
 * criação. Ordem importa: "agendamento" contém "agend", então cancelar/editar/ver vêm antes de criar.
 */
export function guideOperationFor(question: string): LumaGuideOperation {
  const f = foldText(question);
  if (/\b(cancel\w*|exclu\w*|apag\w*|remov\w*|delet\w*|desmarc\w*)\b/.test(f)) return "cancelar";
  if (/\b(edit\w*|alter\w*|mud\w*|remarc\w*|atualiz\w*|corrig\w*|reagend\w*)\b/.test(f)) return "editar";
  if (/\b(vejo|ver|fica|ficam|encontr\w*|ach\w*|consult\w*|funciona|acompanh\w*)\b/.test(f)) return "ver";
  return "criar";
}

export function guideText(topic: LumaGuideTopic, operation: LumaGuideOperation = "criar"): string {
  // Só cita botão que existe para a operação pedida; sem ele, aponta só a tela (não inventa caminho).
  const labels = operation === "criar" ? topic.actions : operation === "ver" ? [] : topic.operations?.[operation] ?? [];
  const action = labels.length ? ` Na tela, use ${labels.map((a) => `"${a}"`).join(" ou ")}.` : "";
  return [
    `Isso é feito na tela ${topic.menu} (${topic.route}).${action}`,
    "Eu não faço essa ação por você: só consulto dados. Se a opção não aparecer no seu menu, o seu perfil ou o seu plano não dá acesso a ela.",
  ].join("\n");
}

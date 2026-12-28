import { availableCreateActions } from "./create-actions";
import { commercialRouteAccess } from "./commercial-route-access";
import type { TenantEntitlements } from "./commercial-navigation";
import { canVisitMobileRoute } from "./mobile-navigation";
import type { Role } from "./rbac";

export type SearchDestination = { key: string; label: string; route: string; kind: "page" | "create" };

/** Páginas do menu e das abas internas, com os nomes que as pessoas costumam digitar. */
const PAGES: readonly { label: string; route: string; words: string }[] = [
  { label: "Clientes", route: "/customers", words: "carteira contatos" },
  { label: "Agendamentos", route: "/appointments", words: "agenda horarios visitas" },
  { label: "Calendário", route: "/calendar", words: "agenda semana mes" },
  { label: "Ordens de Serviço", route: "/service-orders", words: "os o.s. servicos" },
  { label: "Orçamentos", route: "/quotes", words: "propostas" },
  { label: "Catálogo de serviços", route: "/service-catalog", words: "precos servicos" },
  { label: "Estoque", route: "/inventory", words: "comercial produtos itens" },
  { label: "PDV (caixa)", route: "/pos", words: "vendas balcao" },
  { label: "Pedidos de venda", route: "/sales-orders", words: "comercial vendas pedidos" },
  { label: "Separação e envio", route: "/picking", words: "comercial expedicao entrega picking" },
  { label: "Compras", route: "/purchases", words: "comercial fornecedores reposicao" },
  { label: "Indicadores comerciais", route: "/commercial-insights", words: "comercial vendas relatorios" },
  { label: "Financeiro", route: "/finances", words: "cobrancas receber pagamentos" },
  { label: "Conciliação", route: "/financial-ledger", words: "razao fechamento taxas" },
  { label: "Saúde financeira", route: "/financial-health", words: "despesas resultado" },
  { label: "Notas fiscais", route: "/fiscal", words: "nfse nf-e nota" },
  { label: "Pessoas", route: "/people", words: "equipe colaboradores" },
  { label: "Governança", route: "/governance", words: "risco" },
  { label: "Timeline", route: "/timeline", words: "historico eventos" },
  { label: "WhatsApp", route: "/whatsapp", words: "mensagens conversas" },
  { label: "Auditoria", route: "/audit", words: "registros historico alteracoes" },
  { label: "Cockpit operacional", route: "/cockpit/operations", words: "falhas filas webhooks" },
  { label: "Configurações", route: "/settings", words: "conta empresa ajustes" },
  { label: "Assinatura e planos", route: "/billing", words: "conta plano modulos" },
  { label: "Meu perfil", route: "/profile", words: "conta senha" },
];

export const plainText = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();

/** Cada palavra digitada precisa começar uma palavra do nome ou dos sinônimos. */
function matches(term: string, text: string) {
  const words = plainText(text).split(/[\s()]+/);
  return plainText(term).split(/\s+/).every(part => words.some(word => word.startsWith(part)));
}

export function searchDestinations(term: string, role: Role | null, entitlements: TenantEntitlements | null | undefined, limit = 5): SearchDestination[] {
  if (plainText(term).length < 2) return [];
  const pages = PAGES
    .filter(page => matches(term, `${page.label} ${page.words}`) && canVisitMobileRoute(role, page.route) && commercialRouteAccess(page.route, entitlements).kind === "allow")
    .map(page => ({ key: page.route, label: page.label, route: page.route, kind: "page" as const }));
  const create = availableCreateActions(role, entitlements)
    .filter(action => matches(term, `criar novo nova ${action.label}`))
    .map(action => ({ key: `create-${action.key}`, label: `Criar: ${action.label}`, route: action.route, kind: "create" as const }));
  return [...pages, ...create].slice(0, limit);
}

/** Nome da tela como aparece no menu; rotas sem tela própria não têm nome. */
export const pageLabel = (route: string): string | null => PAGES.find(page => page.route === route)?.label ?? null;

import { can, type Permission, type Role } from "./rbac";

/**
 * Leitura em linguagem comum do que `rbac.ts` já define. Nenhuma permissão nasce aqui:
 * mudar esta lista muda só o texto, nunca o acesso.
 */
export const ACCESS_AREAS: readonly { area: string; abilities: readonly { label: string; permission: Permission }[] }[] = [
  { area: "Clientes", abilities: [
    { label: "Consultar", permission: "customers:read" }, { label: "Cadastrar", permission: "customers:create" },
    { label: "Editar", permission: "customers:update" }, { label: "Excluir", permission: "customers:delete" } ] },
  { area: "Agenda", abilities: [
    { label: "Consultar", permission: "appointments:read" }, { label: "Agendar", permission: "appointments:create" },
    { label: "Remarcar", permission: "appointments:update" }, { label: "Excluir", permission: "appointments:delete" } ] },
  { area: "Ordens de serviço", abilities: [
    { label: "Consultar", permission: "orders:read" }, { label: "Abrir", permission: "orders:create" },
    { label: "Executar", permission: "orders:update" }, { label: "Excluir", permission: "orders:delete" } ] },
  { area: "Orçamentos e catálogo de serviços", abilities: [
    { label: "Consultar", permission: "catalog:read" }, { label: "Criar e editar", permission: "catalog:manage" } ] },
  { area: "Estoque, compras e pedidos", abilities: [{ label: "Administrar", permission: "inventory:manage" }] },
  { area: "PDV", abilities: [{ label: "Vender", permission: "pos:operate" }, { label: "Supervisionar", permission: "pos:supervise" }] },
  { area: "Financeiro", abilities: [
    { label: "Consultar", permission: "finance:read" }, { label: "Cobrar e receber", permission: "finance:update" },
    { label: "Excluir", permission: "finance:delete" }, { label: "Saúde financeira", permission: "financial-health:read" } ] },
  { area: "Notas fiscais", abilities: [{ label: "Preparar", permission: "fiscal:manage" }] },
  { area: "Pessoas", abilities: [{ label: "Consultar a equipe", permission: "people:read" }, { label: "Administrar a equipe", permission: "people:manage" }] },
  { area: "Governança", abilities: [{ label: "Consultar", permission: "governance:read" }, { label: "Atuar", permission: "governance:update" }] },
  { area: "Histórico e relatórios", abilities: [{ label: "Consultar", permission: "reports:read" }, { label: "Exportar", permission: "reports:export" }] },
  { area: "Configurações da empresa", abilities: [{ label: "Administrar", permission: "settings:manage" }] },
];

export const ACCESS_ROLES: readonly { role: Role; duty: string }[] = [
  { role: "ADMIN", duty: "Responde pela empresa: equipe, configurações, plano, auditoria e todas as áreas." },
  { role: "MANAGER", duty: "Conduz atendimento, vendas no caixa e financeiro do dia a dia, sem administrar a empresa." },
  { role: "STAFF", duty: "Atende clientes, agenda, executa O.S. e vende no PDV." },
  { role: "VIEWER", duty: "Acompanha a operação sem alterar registros." },
  { role: "CONTRACTOR", duty: "Vê e registra somente as O.S. atribuídas a ele, em tela própria." },
];

/** Telas que as rotas liberam só para administradores. */
export const ADMIN_ONLY_SCREENS = ["Configurações da empresa", "Auditoria", "Cockpit operacional"] as const;

export function roleAccess(role: Role) {
  return ACCESS_AREAS.map(({ area, abilities }) => ({
    area,
    allowed: abilities.filter(item => can(role, item.permission)).map(item => item.label),
    denied: abilities.filter(item => !can(role, item.permission)).map(item => item.label),
  }));
}

import { commercialRouteAccess } from "./commercial-route-access";
import type { TenantEntitlements } from "./commercial-navigation";
import { can, type Permission, type Role } from "./rbac";

/**
 * Criar universal: só ações cujo formulário oficial já existe e abre pela URL do próprio módulo
 * (`useCreateFromRoute`, consumido uma vez) — ou, no caso da venda, o PDV. Nenhuma mutação nova.
 */
export type CreateActionKey = "customer" | "appointment" | "order" | "quote" | "sale" | "charge" | "expense" | "purchase" | "product" | "service" | "person";
export type CreateGroup = "Atendimento" | "Vendas e dinheiro" | "Estoque e cadastros";
export type CreateAction = { key: CreateActionKey; label: string; hint: string; route: string; permission: Permission; group: CreateGroup };

export const CREATE_ACTIONS: readonly CreateAction[] = [
  { key: "customer", label: "Cliente", hint: "Novo cadastro", route: "/customers?action=create", permission: "customers:create", group: "Atendimento" },
  { key: "appointment", label: "Agendamento", hint: "Marcar atendimento", route: "/appointments?action=create", permission: "appointments:create", group: "Atendimento" },
  { key: "order", label: "O.S.", hint: "Ordem de serviço", route: "/service-orders?action=create", permission: "orders:create", group: "Atendimento" },
  { key: "quote", label: "Orçamento", hint: "Proposta ao cliente", route: "/quotes?action=create", permission: "catalog:manage", group: "Atendimento" },
  { key: "sale", label: "Venda", hint: "Abre o PDV", route: "/pos", permission: "pos:operate", group: "Vendas e dinheiro" },
  { key: "charge", label: "Cobrança", hint: "Valor a receber", route: "/finances?action=create", permission: "finance:update", group: "Vendas e dinheiro" },
  { key: "expense", label: "Despesa", hint: "Gasto já realizado", route: "/financial-health?action=create", permission: "financial-health:read", group: "Vendas e dinheiro" },
  { key: "purchase", label: "Compra", hint: "Pedido ao fornecedor", route: "/purchases?action=create", permission: "inventory:manage", group: "Estoque e cadastros" },
  { key: "product", label: "Produto", hint: "Item do estoque", route: "/inventory?action=create", permission: "inventory:manage", group: "Estoque e cadastros" },
  { key: "service", label: "Serviço", hint: "Item do catálogo", route: "/service-catalog?action=create", permission: "catalog:manage", group: "Estoque e cadastros" },
  { key: "person", label: "Pessoa", hint: "Membro da equipe", route: "/people?action=create", permission: "people:manage", group: "Estoque e cadastros" },
];

/** Mantém a ordem da lista e só devolve grupos com alguma ação disponível. */
export function groupCreateActions(actions: readonly CreateAction[]): { group: CreateGroup; actions: CreateAction[] }[] {
  const groups = new Map<CreateGroup, CreateAction[]>();
  for (const action of actions) groups.set(action.group, [...(groups.get(action.group) ?? []), action]);
  return [...groups].map(([group, items]) => ({ group, actions: items }));
}

export function availableCreateActions(role: Role | null, entitlements: TenantEntitlements | null | undefined): CreateAction[] {
  if (!role) return [];
  return CREATE_ACTIONS.filter(action => can(role, action.permission) && commercialRouteAccess(action.route, entitlements).kind === "allow");
}

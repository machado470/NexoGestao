import { commercialRouteAccess } from "./commercial-route-access";
import type { TenantEntitlements } from "./commercial-navigation";
import { can, type Permission, type Role } from "./rbac";

/**
 * Criar universal: só ações cujo formulário oficial já existe e abre pela URL do próprio módulo
 * (`useCreateFromRoute`, consumido uma vez) — ou, no caso da venda, o PDV. Nenhuma mutação nova.
 */
export type CreateActionKey = "customer" | "appointment" | "order" | "quote" | "sale" | "charge" | "purchase" | "product";
export type CreateAction = { key: CreateActionKey; label: string; hint: string; route: string; permission: Permission };

export const CREATE_ACTIONS: readonly CreateAction[] = [
  { key: "customer", label: "Cliente", hint: "Novo cadastro", route: "/customers?action=create", permission: "customers:create" },
  { key: "appointment", label: "Agendamento", hint: "Marcar atendimento", route: "/appointments?action=create", permission: "appointments:create" },
  { key: "order", label: "O.S.", hint: "Ordem de serviço", route: "/service-orders?action=create", permission: "orders:create" },
  { key: "quote", label: "Orçamento", hint: "Proposta ao cliente", route: "/quotes?action=create", permission: "catalog:manage" },
  { key: "sale", label: "Venda", hint: "Abre o PDV", route: "/pos", permission: "pos:operate" },
  { key: "charge", label: "Cobrança", hint: "Valor a receber", route: "/finances?action=create", permission: "finance:update" },
  { key: "purchase", label: "Compra", hint: "Pedido ao fornecedor", route: "/purchases?action=create", permission: "inventory:manage" },
  { key: "product", label: "Produto", hint: "Item do estoque", route: "/inventory?action=create", permission: "inventory:manage" },
];

export function availableCreateActions(role: Role | null, entitlements: TenantEntitlements | null | undefined): CreateAction[] {
  if (!role) return [];
  return CREATE_ACTIONS.filter(action => can(role, action.permission) && commercialRouteAccess(action.route, entitlements).kind === "allow");
}

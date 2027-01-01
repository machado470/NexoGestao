import type { UserRole } from '@prisma/client'

/**
 * CFG-01 — trocas de papel que só retiram acesso. Os papéis não formam uma escada: VIEWER lê rotas que STAFF e MANAGER
 * não leem, e CONTRACTOR tem rotas próprias. Fora desta lista, toda troca é concessão. O inventário de permissões
 * (`role-access.spec.ts`) confere que nenhuma destas trocas dá uma rota nova.
 */
export const STRICT_REDUCTIONS: Partial<Record<UserRole, readonly UserRole[]>> = {
  ADMIN: ['MANAGER', 'STAFF', 'VIEWER'],
  MANAGER: ['STAFF'],
}

export function grantsAccess(from: UserRole, to: UserRole): boolean {
  return from !== to && !STRICT_REDUCTIONS[from]?.includes(to)
}

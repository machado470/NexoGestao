/**
 * §34 — roles that read financial data (amounts, charges, receipts, ledger). Same rule as `/finance/*` and the web
 * `finance:read` permission: ADMIN and MANAGER. STAFF, VIEWER and CONTRACTOR never receive amounts from shared screens.
 */
export const FINANCE_READER_ROLES: ReadonlySet<string> = new Set(['ADMIN', 'MANAGER'])
export const canReadFinance = (role: string | null | undefined) => !!role && FINANCE_READER_ROLES.has(role)

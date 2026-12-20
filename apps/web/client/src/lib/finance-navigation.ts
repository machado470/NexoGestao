/** All finance workspaces keep their own authorized routes; only the main entry is in app navigation. */
export function isFinanceAreaRoute(location: string) {
  const path = location.split(/[?#]/)[0];
  return ["/finances", "/financial-health", "/financial-ledger"].some(route => path === route || path.startsWith(route + "/"));
}

import type { LedgerReconciliation } from "@shared/ledger";
export function reconciliationClean(r: LedgerReconciliation) {
  return r.status === "MATCHED" && r.totals.CHARGES.matches && r.totals.POS.matches && r.checks.every(c => c.count === 0) && r.byMethod.every(m => m.matches) && r.byCurrencyCompare.every(c => c.matches);
}

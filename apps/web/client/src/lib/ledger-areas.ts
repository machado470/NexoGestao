export type LedgerArea = "summary" | "recon" | "entries" | "closing";

/** Cada âncora da página pertence a uma área: os atalhos da conferência mensal abrem a área certa. */
const ANCHORS: Record<string, LedgerArea> = {
  "#monthly-result": "summary",
  "#ledger-summary": "summary",
  "#ledger-alerts": "recon",
  "#ledger-recon": "recon",
  "#ledger-monitor": "recon",
  "#ledger-settlements": "entries",
  "#finance-review": "closing",
  "#ledger-exports": "closing",
  "#ledger-retroactive": "closing",
};
export const ledgerAreaOf = (hash: string): LedgerArea | null => (Object.prototype.hasOwnProperty.call(ANCHORS, hash) ? ANCHORS[hash] : null);

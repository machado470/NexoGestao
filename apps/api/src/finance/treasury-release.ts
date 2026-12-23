// Versioned release gate for tenant-facing treasury writes (accounts, payables, payments, transfers, reversals)
// and for postings from other sources (F2 · Lote 7.1: payables from purchase receipts).
// No request, environment variable or tenant preference can activate it. Keep closed until metering, lifecycle,
// source integration and authenticated QA are approved by the owner.
export const TREASURY_WRITE_RELEASE_ENABLED: boolean = false

export function treasuryWritesReleased(): boolean {
  return TREASURY_WRITE_RELEASE_ENABLED
}

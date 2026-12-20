/**
 * Removes secrets and personal data from error messages before they are stored or displayed
 * (shared by the Outbox worker and the read-only tenant health panel).
 */
export function sanitizeOutboxError(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error)
  return value
    .replace(/https?:\/\/\S+/gi, '<redacted-url>')
    .replace(/(authorization|token|secret|password|api[-_]?key)\s*[:=]\s*(bearer\s+)?\S+/gi, '$1=<redacted>')
    .replace(/bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer <redacted>')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<redacted-email>')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '<redacted-number>')
    .slice(0, 1000)
}

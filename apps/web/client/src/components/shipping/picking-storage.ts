import { operationalMemoryKey, readOperationalMemory } from "@/lib/operational-memory";
import type { PickingDraft } from "./picking-rules";

/**
 * Conferência guardada neste aparelho, uma por empresa, usuário e pedido. Só identificadores internos e quantidades:
 * nenhum nome, endereço, observação, preço ou rastreio. Expira em 7 dias.
 */
export type Identity = { organizationId?: string; id?: string } | null | undefined;
const PREFIX = "picking:v1:";
const MAX_AGE_MS = 7 * 86_400_000;
const LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const keyOf = (identity: Identity, orderId: string) => operationalMemoryKey(identity?.organizationId, identity?.id, PREFIX + orderId);

function valid(value: unknown, now: number): value is PickingDraft {
  const draft = value as PickingDraft | null;
  return Boolean(draft) && typeof draft === "object" && draft!.v === 1 && typeof draft!.at === "number" && now - draft!.at < MAX_AGE_MS && draft!.at <= now + 60_000 &&
    Number.isInteger(draft!.total) && typeof draft!.lines === "object" && draft!.lines !== null && typeof draft!.counts === "object" && draft!.counts !== null &&
    Object.values(draft!.counts).every(count => Number.isInteger(count) && count > 0);
}
const drop = (key: string) => { try { window.localStorage.removeItem(key); } catch { /* sem armazenamento, nada a apagar */ } };

export function readPicking(identity: Identity, orderId: string, now = Date.now()): PickingDraft | null {
  const key = keyOf(identity, orderId);
  const draft = readOperationalMemory<unknown>(key, null);
  if (valid(draft, now)) return draft;
  if (key && draft !== null) drop(key);
  return null;
}
/** `false` quando o aparelho não guardou: a tela então avisa antes de sair. */
export function savePicking(identity: Identity, orderId: string, draft: PickingDraft | null): boolean {
  const key = keyOf(identity, orderId);
  if (!key) return false;
  if (!draft) { drop(key); return true; }
  try { window.localStorage.setItem(key, JSON.stringify(draft)); return true; } catch { return false; }
}

export type SavedPicking = { orderId: string; at: number; done: number; total: number };
/** Conferências desta empresa e deste usuário, da mais recente à mais antiga. As vencidas são apagadas. */
export function listPickings(identity: Identity, now = Date.now()): SavedPicking[] {
  const prefix = keyOf(identity, "");
  if (!prefix) return [];
  const found: SavedPicking[] = [];
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index)).filter((key): key is string => Boolean(key?.startsWith(prefix)));
    for (const key of keys) {
      const orderId = decodeURIComponent(key.slice(prefix.length));
      const draft = UUID.test(orderId) ? readPicking(identity, orderId, now) : null;
      if (draft) found.push({ orderId, at: draft.at, total: draft.total, done: Object.values(draft.counts).reduce((sum, count) => sum + count, 0) });
    }
  } catch { return []; }
  return found.sort((a, b) => b.at - a.at).slice(0, LIMIT);
}

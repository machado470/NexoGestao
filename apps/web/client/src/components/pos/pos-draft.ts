import { z } from "zod";
import { posPaymentMethod, posSaleInput } from "@shared/pos";
import { emptySale } from "./pos-rules";

/**
 * A venda em andamento, guardada neste navegador para sobreviver a recarregar a página ou fechar a aba.
 * - Uma cópia por pessoa e empresa; outra pessoa no mesmo computador nunca a recebe.
 * - `attempt` é gravado ANTES do envio. Se a resposta se perder, a mesma chave é conferida, nunca trocada.
 * - A chave não usa os prefixos que o logout limpa: uma tentativa sem resposta precisa sobreviver a uma sessão expirada.
 *   Sem tentativa pendente, a cópia vale por 12 horas.
 */
const PREFIX = "pdv-venda:";
const HOUR = 3_600_000;
const line = z.object({ productId: z.string().uuid(), sku: z.string(), name: z.string(), priceCents: z.number().int().min(0), available: z.number().int().min(0), quantity: z.string().max(7) });
const saleSchema = z.object({
  lines: z.array(line).max(100),
  customer: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  discount: z.string().max(20),
  method: posPaymentMethod.nullable(),
  tendered: z.string().max(20),
  split: z.partialRecord(posPaymentMethod, z.string().max(20)).nullable(),
});
const stored = z.object({
  v: z.literal(1),
  key: z.string().min(8).max(92),
  sale: saleSchema,
  attempt: z.object({ payload: posSaleInput, totalCents: z.number().int() }).nullable(),
  /** Uma tentativa com esta chave ficou sem resposta: ela só muda depois de uma venda registrada. */
  uncertain: z.boolean(),
  savedAt: z.number(),
});
export type StoredSale = Omit<z.infer<typeof stored>, "v" | "savedAt">;

export const newKey = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
export const freshSale = (): StoredSale => ({ key: newKey("sale"), sale: emptySale, attempt: null, uncertain: false });
export const draftKey = (organizationId: string, userId: string) => `${PREFIX}${organizationId}:${userId}`;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const browser = (): Store | null => { try { return window.localStorage; } catch { return null; } };

export function readDraft(key: string, store: Store | null = browser(), now = Date.now()): StoredSale | null {
  try {
    const found = stored.safeParse(JSON.parse(store?.getItem(key) ?? "null"));
    if (!found.success) return null;
    const { v: _v, savedAt, ...draft } = found.data;
    return draft.attempt || draft.uncertain || now - savedAt < 12 * HOUR ? draft : null;
  } catch { return null; }
}

/** false: o navegador não guardou (modo privado, espaço cheio). A venda segue, sem a recuperação. */
export function writeDraft(key: string, draft: StoredSale, store: Store | null = browser(), now = Date.now()) {
  try {
    if (!store) return false;
    if (!draft.sale.lines.length && !draft.attempt && !draft.uncertain) store.removeItem(key);
    else store.setItem(key, JSON.stringify({ v: 1, ...draft, savedAt: now }));
    return true;
  } catch { return false; }
}

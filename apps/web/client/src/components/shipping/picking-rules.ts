import type { BenchOrder } from "@shared/commerce";

/** Uma coleta: o produto que a mão pega, para um item do pedido. O mesmo componente em dois itens são duas coletas. */
export type Need = {
  key: string;
  lineId: string;
  productId: string;
  sku: string;
  name: string;
  barcode: string | null;
  binLocation: string | null;
  /** Peças por unidade vendida: 1 no produto avulso, a composição no kit. */
  per: number;
  need: number;
  kit: { sku: string; name: string } | null;
};
export type Counts = Readonly<Record<string, number>>;
type Lines = Pick<BenchOrder, "lines">;

/** O que falta coletar, na ordem dos endereços ("A-2" antes de "A-10"). Sem endereço fica por último. */
export function benchNeeds({ lines }: Lines): Need[] {
  const needs = lines.filter(line => line.pending > 0).flatMap((line): Need[] =>
    line.kind === "KIT" && line.components.length
      ? line.components.map(({ quantityPerKit, ...component }) => ({
          ...component, key: `${line.id}:${component.productId}`, lineId: line.id, per: quantityPerKit, need: line.pending * quantityPerKit, kit: { sku: line.sku, name: line.name },
        }))
      : [{ key: line.id, lineId: line.id, productId: line.productId, sku: line.sku, name: line.name, barcode: line.barcode, binLocation: line.binLocation, per: 1, need: line.pending, kit: null }]
  );
  const order = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
  return needs.sort((a, b) =>
    (a.binLocation && b.binLocation ? order.compare(a.binLocation, b.binLocation) : a.binLocation ? -1 : b.binLocation ? 1 : 0) ||
    order.compare(a.sku, b.sku) ||
    // O mesmo produto em dois itens: primeiro o avulso, depois os kits.
    Number(Boolean(a.kit)) - Number(Boolean(b.kit)) || order.compare(a.kit?.sku ?? "", b.kit?.sku ?? "")
  );
}

export const counted = (need: Pick<Need, "key" | "need">, counts: Counts) => Math.max(0, Math.min(Math.trunc(counts[need.key] ?? 0) || 0, need.need));
export const pieces = (needs: readonly Need[], counts: Counts) => ({
  done: needs.reduce((sum, need) => sum + counted(need, counts), 0),
  total: needs.reduce((sum, need) => sum + need.need, 0),
});

/** Unidades vendidas que podem sair agora. Kit só sai completo: vale o componente com menos conjuntos. */
export function readyUnits(needs: readonly Need[], counts: Counts) {
  const ready = new Map<string, number>();
  for (const need of needs) {
    const units = Math.floor(counted(need, counts) / need.per);
    ready.set(need.lineId, Math.min(ready.get(need.lineId) ?? Infinity, units));
  }
  return ready;
}
/** Há peças conferidas de um kit que ainda não formam um conjunto. */
export function hasLooseKitPieces(needs: readonly Need[], counts: Counts) {
  const ready = readyUnits(needs, counts);
  return needs.some(need => need.kit && counted(need, counts) > ready.get(need.lineId)! * need.per);
}

export type Candidate = { productId: string; sku: string; name: string };
export type ScanResult =
  | { kind: "counted"; counts: Record<string, number>; key: string; message: string }
  | { kind: "complete"; message: string }
  | { kind: "unknown"; message: string }
  /** Mais de um produto usa o código: ninguém é contado até a pessoa dizer qual está na mão. */
  | { kind: "choose"; code: string; candidates: Candidate[] };

const normalize = (code: string | null | undefined) => code?.trim().toUpperCase() ?? "";

/** Leitura de código de barras ou SKU. SKU é único na empresa; código de barras repetido nunca escolhe sozinho. */
export function scan(order: Pick<BenchOrder, "lines" | "sharedBarcodes">, needs: readonly Need[], counts: Counts, raw: string): ScanResult {
  const code = normalize(raw);
  const candidates = new Map<string, Candidate>();
  const add = ({ productId, sku, name }: Candidate) => candidates.set(productId, { productId, sku, name });
  for (const need of needs) if (normalize(need.sku) === code || normalize(need.barcode) === code) add(need);
  for (const line of order.lines) if (line.pending > 0 && (normalize(line.sku) === code || normalize(line.barcode) === code)) add(line);
  if (!candidates.size) return { kind: "unknown", message: `O código ${code} não está neste pedido.` };
  for (const shared of order.sharedBarcodes) if (normalize(shared.barcode) === code) shared.products.forEach(add);
  if (candidates.size > 1) return { kind: "choose", code, candidates: [...candidates.values()] };
  return countProduct(order, needs, counts, [...candidates.values()][0]);
}

/** Conta uma peça do produto identificado (ou um conjunto, quando o próprio kit foi lido). */
export function countProduct(order: Lines, needs: readonly Need[], counts: Counts, product: Candidate): ScanResult {
  const complete: ScanResult = { kind: "complete", message: `${product.name} já está completo.` };
  const kits = order.lines.filter(line => line.productId === product.productId && line.pending > 0 && needs.some(need => need.lineId === line.id && need.kit));
  if (kits.length) {
    const ready = readyUnits(needs, counts);
    const line = kits.find(item => ready.get(item.id)! < item.pending);
    if (!line) return complete;
    const next = ready.get(line.id)! + 1;
    const parts = needs.filter(need => need.lineId === line.id);
    // Peças soltas já conferidas contam para o conjunto: ler o kit completa, não soma em dobro.
    const updated = Object.fromEntries(parts.map(need => [need.key, Math.max(counted(need, counts), next * need.per)]));
    return { kind: "counted", counts: { ...counts, ...updated }, key: parts[0].key, message: `${line.name}: ${next} de ${line.pending}.` };
  }
  const uses = needs.filter(need => need.productId === product.productId);
  if (!uses.length) return { kind: "unknown", message: `${product.name} (${product.sku}) não está neste pedido.` };
  const need = uses.find(item => counted(item, counts) < item.need);
  if (!need) return complete;
  const next = counted(need, counts) + 1;
  return { kind: "counted", counts: { ...counts, [need.key]: next }, key: need.key, message: `${need.name}: ${next} de ${need.need}${need.kit ? `, para ${need.kit.name}` : ""}.` };
}

/** O que o pedido era quando a conferência foi feita: quantidade, enviado e composição. Só identificadores e números. */
export type LineMark = { q: number; s: number; c: string };
export type PickingDraft = { v: 1; at: number; total: number; lines: Record<string, LineMark>; counts: Record<string, number> };

const markOf = (line: BenchOrder["lines"][number]): LineMark => ({
  q: line.quantity, s: line.shippedQuantity,
  c: line.kind === "KIT" ? line.components.map(component => `${component.productId}x${component.quantityPerKit}`).sort().join() : line.productId,
});
export const lineMarks = ({ lines }: Lines) => Object.fromEntries(lines.map(line => [line.id, markOf(line)]));

export function toDraft(order: Lines, counts: Counts, now: number): PickingDraft | null {
  const needs = benchNeeds(order);
  const kept = needs.map(need => [need.key, counted(need, counts)] as const).filter(([, value]) => value > 0);
  return kept.length ? { v: 1, at: now, total: pieces(needs, counts).total, lines: lineMarks(order), counts: Object.fromEntries(kept) } : null;
}

/**
 * Traz a conferência para o pedido como ele está agora. O item que mudou (quantidade, envio de outra pessoa, composição
 * do kit) recomeça do zero: o que foi separado antes pode já ter saído. Os outros continuam.
 */
export function restoreDraft(order: Lines, draft: Pick<PickingDraft, "lines" | "counts">): { counts: Record<string, number>; discarded: boolean } {
  const needs = new Map(benchNeeds(order).map(need => [need.key, need]));
  const marks = lineMarks(order);
  const same = (id: string) => marks[id] && draft.lines[id] && marks[id].q === draft.lines[id].q && marks[id].s === draft.lines[id].s && marks[id].c === draft.lines[id].c;
  const counts: Record<string, number> = {};
  let discarded = false;
  for (const [key, value] of Object.entries(draft.counts)) {
    if (!(value > 0)) continue;
    const need = needs.get(key);
    if (need && same(need.lineId)) counts[key] = counted(need, draft.counts);
    if (counts[key] !== value) discarded = true;
  }
  return { counts, discarded };
}

/** O que dizer quando o pedido não tem o que separar: só a situação registrada, nunca uma suposição. */
export function pickingUnavailable(status: "OPEN" | "FULFILLED" | "CANCELED" | "NOT_FOUND") {
  if (status === "FULFILLED") return "Esse pedido já foi enviado por completo.";
  if (status === "CANCELED") return "Esse pedido foi cancelado. Não há nada a enviar.";
  if (status === "OPEN") return "Esse pedido está aberto, mas não tem unidades a enviar.";
  return "Pedido não encontrado nesta empresa. Confira o endereço ou abra Pedidos de venda.";
}

export const chargeFact = (charge: BenchOrder["charge"]) =>
  charge === "PAID" ? { text: "Cobrança paga", color: "var(--success)" }
  : charge === "OVERDUE" ? { text: "Cobrança vencida", color: "var(--danger)" }
  : charge === "PENDING" ? { text: "Cobrança a receber", color: "var(--text-secondary)" }
  : { text: "Sem cobrança", color: "var(--text-secondary)" };

/** Dias de espera no calendário da empresa. */
export const waitingDays = (createdDay: string, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(createdDay)) / 86_400_000));
export const waitingText = (days: number) => (!Number.isFinite(days) ? "Espera indisponível" : days === 0 ? "Chegou hoje" : `Há ${days} ${days === 1 ? "dia" : "dias"} na fila`);

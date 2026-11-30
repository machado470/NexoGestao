/**
 * Curva ABC por contribuição acumulada (ECOM-15).
 *
 * Política explícita:
 * - Ordena por valor decrescente; empates são desempatados pela chave (ordem estável e reproduzível).
 * - A classe é definida pela participação acumulada ANTES do item: o item que cruza a fronteira
 *   permanece na classe anterior (ex.: acumulado 70% → 85% fica em A com limite de 80%).
 * - Itens com valor zero ou negativo não entram no total nem recebem classe (`null`),
 *   evitando que devoluções/margens negativas distorçam a participação dos demais.
 * - Limites padrão 80/15/5 (A até 80%, B até 95%, C restante), configuráveis.
 */
export type AbcClass = "A" | "B" | "C";

export interface AbcInput {
  key: string;
  value: number;
}

export interface AbcRow<T extends AbcInput> {
  item: T;
  rank: number | null;
  sharePct: number | null;
  cumulativePct: number | null;
  abcClass: AbcClass | null;
}

export interface AbcThresholds {
  aPct: number;
  bPct: number;
}

export const DEFAULT_ABC_THRESHOLDS: AbcThresholds = { aPct: 80, bPct: 95 };

export function validateAbcThresholds({ aPct, bPct }: AbcThresholds) {
  if (
    !Number.isFinite(aPct) ||
    !Number.isFinite(bPct) ||
    aPct <= 0 ||
    bPct <= aPct ||
    bPct >= 100
  ) {
    throw new RangeError("Limites ABC inválidos: use 0 < A < B < 100.");
  }
}

const round = (value: number) => Math.round(value * 100) / 100;

export function classifyAbc<T extends AbcInput>(
  items: readonly T[],
  thresholds: AbcThresholds = DEFAULT_ABC_THRESHOLDS,
): { total: number; rows: AbcRow<T>[] } {
  validateAbcThresholds(thresholds);
  const positive = items
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const total = positive.reduce((sum, item) => sum + item.value, 0);
  let before = 0;
  const rows: AbcRow<T>[] = positive.map((item, index) => {
    const beforePct = (before / total) * 100;
    before += item.value;
    return {
      item,
      rank: index + 1,
      sharePct: round((item.value / total) * 100),
      cumulativePct: round((before / total) * 100),
      abcClass:
        beforePct < thresholds.aPct ? "A" : beforePct < thresholds.bPct ? "B" : "C",
    };
  });
  const excluded = items
    .filter((item) => !(Number.isFinite(item.value) && item.value > 0))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((item) => ({ item, rank: null, sharePct: null, cumulativePct: null, abcClass: null }));
  return { total, rows: [...rows, ...excluded] };
}

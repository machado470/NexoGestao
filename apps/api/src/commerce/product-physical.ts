import { BadRequestException } from "@nestjs/common";

/** ECOM-01/11 limits, mirrored by CHECK constraints in the database. */
export const WEIGHT_MAX_GRAMS = 1_000_000; // 1 t
export const DIMENSION_MAX_MM = 10_000; // 10 m

export type PhysicalSpec = { weightGrams: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null };

/**
 * Validates the packaged weight (grams) and package dimensions (millimetres).
 * Dimensions are all-or-nothing; parent products (never shipped) and raw materials (never sold) have none.
 */
export function validatePhysical(kind: string, spec: PhysicalSpec): string[] {
  const errors: string[] = [];
  const dims = [spec.lengthMm, spec.widthMm, spec.heightMm];
  const has = dims.filter((d) => d !== null).length;
  if (spec.weightGrams !== null && !(Number.isSafeInteger(spec.weightGrams) && spec.weightGrams >= 1 && spec.weightGrams <= WEIGHT_MAX_GRAMS)) {
    errors.push("Peso deve ser inteiro de 1 g a 1.000.000 g (1 t).");
  }
  if (has && has < 3) errors.push("Informe comprimento, largura e altura juntos, ou nenhum deles.");
  if (dims.some((d) => d !== null && !(Number.isSafeInteger(d) && d >= 1 && d <= DIMENSION_MAX_MM))) {
    errors.push("Dimensões devem ser inteiros de 1 mm a 10.000 mm (10 m).");
  }
  if ((spec.weightGrams !== null || has) && (kind === "PARENT" || kind === "RAW_MATERIAL")) {
    errors.push(kind === "PARENT" ? "Produto pai não tem peso nem dimensões; informe-os nas variações." : "Matéria-prima não é expedida; não tem peso nem dimensões de envio.");
  }
  return errors;
}

export function assertPhysical(kind: string, spec: PhysicalSpec) {
  const errors = validatePhysical(kind, spec);
  if (errors.length) throw new BadRequestException(errors.join(" "));
}

type Physical = { sku: string; weightGrams: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null };

/**
 * ECOM-11 — package estimate for the units still to ship, preparing freight quotes (no carrier is called).
 * Kits use their own packaged weight/dimensions when informed; otherwise their components'. Items without
 * data are listed instead of being guessed, and the totals are flagged as incomplete.
 */
export function packageEstimate(
  lines: Array<Physical & { pending: number; kind: string; components: Array<Physical & { quantityPerKit: number }> }>,
) {
  let weight = 0n;
  let volumeMm3 = 0n;
  let maxSideMm = 0;
  let weighed = 0;
  let measured = 0;
  const missingWeight = new Set<string>();
  const missingDimensions = new Set<string>();
  const add = (item: Physical, quantity: number) => {
    if (item.weightGrams === null) missingWeight.add(item.sku);
    else {
      weight += BigInt(item.weightGrams) * BigInt(quantity);
      weighed++;
    }
    if (item.lengthMm === null || item.widthMm === null || item.heightMm === null) missingDimensions.add(item.sku);
    else {
      volumeMm3 += BigInt(item.lengthMm) * BigInt(item.widthMm) * BigInt(item.heightMm) * BigInt(quantity);
      maxSideMm = Math.max(maxSideMm, item.lengthMm, item.widthMm, item.heightMm);
      measured++;
    }
  };
  let units = 0;
  for (const line of lines) {
    if (line.pending <= 0) continue;
    units += line.pending;
    const ownData = line.weightGrams !== null || line.lengthMm !== null;
    if (line.kind === "KIT" && !ownData && line.components.length) {
      for (const c of line.components) add(c, c.quantityPerKit * line.pending);
    } else add(line, line.pending);
  }
  const safe = (value: bigint) => (value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null);
  return {
    units,
    // null (not 0) when no pending item has the data: nothing is invented.
    weightGrams: weighed ? safe(weight) : null,
    /** Sum of item volumes in cm³ (rounded up); real boxes add packaging space. */
    volumeCm3: measured ? safe((volumeMm3 + 999n) / 1000n) : null,
    maxSideMm: maxSideMm || null,
    complete: units > 0 && missingWeight.size === 0 && missingDimensions.size === 0,
    missingWeight: [...missingWeight].sort(),
    missingDimensions: [...missingDimensions].sort(),
  };
}

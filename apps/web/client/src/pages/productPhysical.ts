/**
 * ECOM-01/11 — the API stores packaged weight in grams and package dimensions in millimetres (integers).
 * Forms use kg (up to 3 decimals) and cm (up to 1 decimal), the units carriers quote in.
 */

function parseScaled(value: string, decimals: number, label: string, max: number): number | null {
  const text = value.trim().replace(/\s/g, "");
  if (!text) return null;
  const match = new RegExp(`^(\\d{1,7})(?:[.,](\\d{1,${decimals}}))?$`).exec(text);
  if (!match) throw new Error(`${label}: use até ${decimals} casa(s) decimal(is), como ${decimals === 3 ? "1,250" : "30,5"}.`);
  const scaled = Number(match[1]) * 10 ** decimals + Number((match[2] ?? "").padEnd(decimals, "0"));
  if (scaled < 1 || scaled > max) throw new Error(`${label}: fora do limite permitido.`);
  return scaled;
}

/** "1,25" kg → 1250 g; empty → null. Limit 1 t. */
export const parseKgToGrams = (value: string) => parseScaled(value, 3, "Peso", 1_000_000);
/** "30,5" cm → 305 mm; empty → null. Limit 10 m. */
export const parseCmToMm = (value: string, label: string) => parseScaled(value, 1, label, 10_000);

/** Dimensions are all-or-nothing (same rule as the database). */
export function parseDimensions(length: string, width: string, height: string) {
  const dims = [parseCmToMm(length, "Comprimento"), parseCmToMm(width, "Largura"), parseCmToMm(height, "Altura")];
  const filled = dims.filter((d) => d !== null).length;
  if (filled && filled < 3) throw new Error("Informe comprimento, largura e altura juntos, ou deixe os três em branco.");
  return { lengthMm: dims[0], widthMm: dims[1], heightMm: dims[2] };
}

const trim = (text: string) => text.replace(/,?0+$/, "").replace(/,$/, "");
export const gramsToKgInput = (grams: number | null) => (grams === null ? "" : trim((grams / 1000).toFixed(3).replace(".", ",")));
export const mmToCmInput = (mm: number | null) => (mm === null ? "" : trim((mm / 10).toFixed(1).replace(".", ",")));

export function formatWeight(grams: number | null) {
  if (grams === null) return "—";
  return grams < 1000 ? `${grams} g` : `${gramsToKgInput(grams)} kg`;
}
export function formatDimensions(p: { lengthMm: number | null; widthMm: number | null; heightMm: number | null }) {
  if (p.lengthMm === null || p.widthMm === null || p.heightMm === null) return "—";
  return `${mmToCmInput(p.lengthMm)} × ${mmToCmInput(p.widthMm)} × ${mmToCmInput(p.heightMm)} cm`;
}
export function formatVolume(cm3: number | null) {
  if (cm3 === null) return "—";
  return cm3 >= 1_000_000 ? `${(cm3 / 1_000_000).toFixed(3).replace(".", ",")} m³` : `${cm3.toLocaleString("pt-BR")} cm³`;
}

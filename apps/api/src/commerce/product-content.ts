import { BadRequestException } from "@nestjs/common";
import { normalizeCategoryName } from "./product-categories";

/** ECOM-02 — limits mirrored by CHECK constraints in the database. */
export const CONTENT_LIMITS = {
  shortDescription: 280,
  description: 5000,
  additionalInfo: 2000,
  seoTitle: 70,
  seoDescription: 160,
} as const;
export type ContentField = keyof typeof CONTENT_LIMITS;
export const CONTENT_FIELDS = Object.keys(CONTENT_LIMITS) as ContentField[];
export const SHEET_MAX_ITEMS = 50;
const LABELS: Record<ContentField, string> = {
  shortDescription: "Descrição curta",
  description: "Descrição completa",
  additionalInfo: "Informações complementares",
  seoTitle: "Título SEO",
  seoDescription: "Descrição SEO",
};

/**
 * Plain text only: no HTML tags or comments, no script URLs and no control characters (line breaks and tabs are
 * allowed). The screen always renders these fields as text, never as HTML.
 */
export function unsafeTextReason(value: string) {
  if (/<\s*[a-z!/?]/i.test(value)) return "não aceita HTML (remova os sinais < e > de marcação)";
  if (/(javascript|vbscript|data\s*:\s*text\/html)\s*:/i.test(value) || /javascript\s*:/i.test(value)) return "não aceita endereços de script";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return "contém caracteres de controle";
  return null;
}

/** Normalizes one content field: trims, empty → null, validates size and safety. */
export function contentValue(field: ContentField, raw: string | null | undefined) {
  if (raw === undefined) return undefined;
  const value = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!value) return null;
  if (value.length > CONTENT_LIMITS[field]) throw new BadRequestException(`${LABELS[field]}: até ${CONTENT_LIMITS[field]} caracteres.`);
  const reason = unsafeTextReason(value);
  if (reason) throw new BadRequestException(`${LABELS[field]} ${reason}.`);
  if ((field === "seoTitle" || field === "seoDescription" || field === "shortDescription") && value.includes("\n")) {
    throw new BadRequestException(`${LABELS[field]}: use uma única linha.`);
  }
  return value;
}

export type SheetItem = { name: string; value: string; unit?: string | null };

/**
 * Technical sheet: ordered items {name, value, unit?}. Names are unique (ignoring accents and case); "|", "[", "]"
 * and ":" in names are refused so the CSV format stays unambiguous. For a variant, names cannot repeat its variation
 * attributes (those stay in `attributes`, never duplicated in the sheet). Empty list → null.
 */
export function normalizeSheet(items: SheetItem[] | null | undefined, variationAxes: string[] = []) {
  if (items === undefined) return undefined;
  if (items === null || items.length === 0) return null;
  if (items.length > SHEET_MAX_ITEMS) throw new BadRequestException(`A ficha técnica admite até ${SHEET_MAX_ITEMS} itens.`);
  const axes = new Set(variationAxes.map(normalizeCategoryName));
  const seen = new Set<string>();
  return items.map((item, index) => {
    const name = (item?.name ?? "").trim().replace(/\s+/g, " ");
    const value = (item?.value ?? "").trim().replace(/\s+/g, " ");
    const unit = (item?.unit ?? "").trim() || null;
    const where = `Ficha técnica, item ${index + 1}`;
    if (!name || name.length > 60) throw new BadRequestException(`${where}: nome de 1 a 60 caracteres.`);
    if (!value || value.length > 200) throw new BadRequestException(`${where}: valor de 1 a 200 caracteres.`);
    if (unit && unit.length > 20) throw new BadRequestException(`${where}: unidade de até 20 caracteres.`);
    if (/[|[\]:]/.test(name) || /[|[\]]/.test(value) || (unit && /[|[\]:]/.test(unit))) {
      throw new BadRequestException(`${where}: não use os caracteres | [ ] (e ":" no nome ou na unidade).`);
    }
    for (const text of [name, value, unit ?? ""]) {
      const reason = unsafeTextReason(text);
      if (reason) throw new BadRequestException(`${where} ${reason}.`);
    }
    const key = normalizeCategoryName(name);
    if (seen.has(key)) throw new BadRequestException(`${where}: "${name}" repetido na ficha técnica.`);
    if (axes.has(key)) throw new BadRequestException(`${where}: "${name}" já é atributo da variação; não repita na ficha técnica.`);
    seen.add(key);
    return unit ? { name, value, unit } : { name, value };
  });
}

/** CSV format: "Nome: valor [unidade] | Nome: valor". */
export function sheetToCsv(sheet: unknown) {
  if (!Array.isArray(sheet)) return "";
  return (sheet as SheetItem[]).map((i) => `${i.name}: ${i.value}${i.unit ? ` [${i.unit}]` : ""}`).join(" | ");
}

/** Parses the CSV cell; returns an error message instead of throwing so the import preview can list it. */
export function sheetFromCsv(cell: string): { items: SheetItem[] | null; error: string | null } {
  const text = cell.trim();
  if (!text) return { items: null, error: null };
  const items: SheetItem[] = [];
  for (const part of text.split("|")) {
    const match = /^\s*([^:|[\]]+?)\s*:\s*([^|[\]]+?)\s*(?:\[([^\]|]+)\])?\s*$/.exec(part);
    if (!match) return { items: null, error: `Ficha técnica inválida em "${part.trim().slice(0, 40)}" (use Nome: valor [unidade] | ...).` };
    items.push({ name: match[1], value: match[2], unit: match[3]?.trim() || null });
  }
  return { items, error: null };
}

/**
 * Canonical form for comparisons: PostgreSQL jsonb reorders object keys, so items are compared as
 * [name, value, unit] tuples. List order matters (it is part of the sheet).
 */
export const canonicalSheet = (sheet: unknown) =>
  Array.isArray(sheet) && sheet.length ? JSON.stringify((sheet as SheetItem[]).map((i) => [i.name, i.value, i.unit ?? null])) : "null";
export const sameSheet = (a: unknown, b: unknown) => canonicalSheet(a) === canonicalSheet(b);

export type SheetOrigin = "INHERITED" | "OVERRIDDEN" | "OWN";
export type EffectiveSheetItem = SheetItem & {
  key: string;
  origin: SheetOrigin;
  /** For OVERRIDDEN items: the parent's entry the variant replaces (to show and to restore). */
  inherited: { name: string; value: string; unit: string | null } | null;
};

/**
 * ECOM-02 — effective technical sheet of a variant, computed on read (nothing is copied into the database):
 * - the parent's sheet is the base, in the parent's order;
 * - a variant entry with the same canonical name (case/accent-insensitive) replaces it IN PLACE (OVERRIDDEN);
 * - variant-only entries follow, in the variant's order (OWN);
 * - parent entries whose name is one of the variant's variation attributes are left out (the variation attribute
 *   wins; the sheet never mixes with attributes) and reported in `hidden`.
 * For products without a parent, every entry is OWN.
 */
export function effectiveSheet(parentSheet: unknown, ownSheet: unknown, variationAxes: string[] = []) {
  const list = (sheet: unknown) =>
    (Array.isArray(sheet) ? (sheet as SheetItem[]) : []).filter((i) => i && typeof i.name === "string" && typeof i.value === "string");
  const own = list(ownSheet);
  const ownByKey = new Map(own.map((i) => [normalizeCategoryName(i.name), i]));
  const axes = new Set(variationAxes.map(normalizeCategoryName));
  const used = new Set<string>();
  const items: EffectiveSheetItem[] = [];
  const hidden: string[] = [];
  for (const parent of list(parentSheet)) {
    const key = normalizeCategoryName(parent.name);
    if (axes.has(key)) {
      hidden.push(parent.name);
      continue;
    }
    const mine = ownByKey.get(key);
    if (mine) {
      used.add(key);
      items.push({ key, name: mine.name, value: mine.value, unit: mine.unit ?? null, origin: "OVERRIDDEN", inherited: { name: parent.name, value: parent.value, unit: parent.unit ?? null } });
    } else {
      items.push({ key, name: parent.name, value: parent.value, unit: parent.unit ?? null, origin: "INHERITED", inherited: null });
    }
  }
  for (const mine of own) {
    const key = normalizeCategoryName(mine.name);
    if (!used.has(key)) items.push({ key, name: mine.name, value: mine.value, unit: mine.unit ?? null, origin: "OWN", inherited: null });
  }
  return { items, hidden };
}

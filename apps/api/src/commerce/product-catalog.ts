import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Org } from "../auth/decorators/org.decorator";
import { User } from "../auth/decorators/user.decorator";
import { recordCostRevision } from "./cost-history";
import { recordPriceRevision } from "./price-history";
import { normalizeCategoryName } from "./product-categories";
import { assertPhysical, validatePhysical } from "./product-physical";
import { CONTENT_FIELDS, ContentField, contentValue, normalizeSheet, sameSheet, sheetFromCsv, sheetToCsv } from "./product-content";

const INT_MAX = 2147483647;
const SKU = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 256 * 1024;
export const IMPORT_COLUMNS = ["sku", "nome", "tipo", "sku_pai", "variacao", "codigo_barras", "estoque_minimo", "custo", "preco", "endereco", "categoria", "marca", "peso_g", "comprimento_mm", "largura_mm", "altura_mm", "descricao_curta", "descricao", "informacoes_complementares", "seo_titulo", "seo_descricao", "ficha_tecnica"] as const;
/** ECOM-19: physical pick location, e.g. "A-03-02" (uppercase letters, digits, ".", "/", "-" and spaces; up to 32). */
export const BIN_LOCATION = /^[A-Z0-9][A-Z0-9./ -]{0,31}$/;
export const normalizeBinLocation = (value: string | null | undefined) => {
  const text = (value ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  return text || null;
};
/** Informational columns produced by the export; ignored on import (balances are never imported). */
const INFO_COLUMNS = ["saldo_vendavel", "reservado", "avariado"];

// ---------------------------------------------------------------- CSV helpers

/** RFC 4180 parser with BOM removal and `;`/`,` delimiter detection from the header. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const header = source.split("\n", 1)[0] ?? "";
  const delimiter = (header.match(/;/g)?.length ?? 0) > (header.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (quoted) throw new BadRequestException("CSV inválido: aspas sem fechamento.");
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((value) => value.trim() !== ""));
}

/** Neutralizes spreadsheet formula injection and quotes when needed. */
export function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  // The export uses ";" as delimiter: quote only when the cell contains it, quotes or line breaks.
  return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** "1.234,56", "1234.56", "12" → cents; null when invalid. */
export function parseMoneyCell(raw: string): number | null {
  const value = raw.trim().replace(/^R\$\s*/i, "");
  if (!value) return 0;
  let normalized: string;
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(value) || /^\d+(,\d{1,2})?$/.test(value)) normalized = value.replace(/\./g, "").replace(",", ".");
  else if (/^\d+(\.\d{1,2})?$/.test(value)) normalized = value;
  else return null;
  const [int, frac = ""] = normalized.split(".");
  const cents = Number(int) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= INT_MAX ? cents : null;
}

const KIND_LABELS: Record<string, "SIMPLE" | "PARENT" | "VARIANT"> = {
  simples: "SIMPLE", simple: "SIMPLE", pai: "PARENT", parent: "PARENT", variacao: "VARIANT", "variação": "VARIANT", variant: "VARIANT",
};

type Candidate = {
  line: number;
  sku: string;
  name: string;
  kind: "SIMPLE" | "PARENT" | "VARIANT";
  parentSku: string | null;
  variant: string | null;
  barcode: string | null;
  binLocation: string | null;
  categoryName: string | null;
  categoryId: string | null;
  content: Partial<Record<ContentField, string | null>>;
  technicalSheet: Array<{ name: string; value: string; unit?: string | null }> | null;
  brandName: string | null;
  brandId: string | null;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  minQuantity: number;
  costCents: number;
  saleCents: number;
};
export type PreviewRow = { line: number; sku: string; status: "NEW" | "UNCHANGED" | "ERROR"; errors: string[] };

// ---------------------------------------------------------------- DTOs

export class ImportPreviewDto {
  @IsString() @MinLength(1) @MaxLength(IMPORT_MAX_BYTES) csv!: string;
}
export class ImportApplyDto extends ImportPreviewDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  /** Hash returned by the preview: the file applied must be exactly the one reviewed. */
  @IsString() @Matches(/^[a-f0-9]{64}$/) previewHash!: string;
}
export class VariantAxisDto {
  @IsString() @MinLength(1) @MaxLength(40) name!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true }) values!: string[];
}
export class GenerateVariantsDto {
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => VariantAxisDto) axes!: VariantAxisDto[];
  @IsInt() @Min(0) @Max(INT_MAX) costCents!: number;
  @IsInt() @Min(0) @Max(INT_MAX) saleCents!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000000000) minQuantity?: number;
}

export class SheetItemDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(400) value!: string;
  @IsOptional() @IsString() @MaxLength(40) unit?: string | null;
}

export class UpdateProductDto {
  /** Version seen when the form was opened; a newer version means someone else edited the product. */
  @IsInt() @Min(0) @Max(INT_MAX) expectedVersion!: number;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(180) name?: string;
  @IsOptional() @IsString() @MaxLength(64) barcode?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000000000) minQuantity?: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) costCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(INT_MAX) saleCents?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  /** ECOM-19: empty string clears the location. */
  @IsOptional() @IsString() @MaxLength(48) @Matches(/^\s*$|^\s*[A-Za-z0-9][A-Za-z0-9./ -]*\s*$/) binLocation?: string;
  /** ECOM-01: category id; empty string removes the category. */
  @IsOptional() @IsString() @Matches(/^$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) categoryId?: string;
  /** ECOM-01: brand id; empty string removes the brand. */
  @IsOptional() @IsString() @Matches(/^$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) brandId?: string;
  /** ECOM-02: plain-text content; empty string clears. Size and safety validated by the service. */
  @IsOptional() @IsUrl({ protocols: ["https"], require_protocol: true, disallow_auth: true }) @MaxLength(2048) imageUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(6000) shortDescription?: string;
  @IsOptional() @IsString() @MaxLength(6000) description?: string;
  @IsOptional() @IsString() @MaxLength(6000) additionalInfo?: string;
  @IsOptional() @IsString() @MaxLength(6000) seoTitle?: string;
  @IsOptional() @IsString() @MaxLength(6000) seoDescription?: string;
  /** ECOM-02: ordered technical sheet; null or [] clears. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SheetItemDto) technicalSheet?: SheetItemDto[] | null;
  /** ECOM-01/11: packaged weight (g) and package dimensions (mm); null clears. */
  @IsOptional() @IsInt() @Min(1) @Max(1000000) weightGrams?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) lengthMm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) widthMm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) heightMm?: number | null;
}

const slug = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/gi, "").toUpperCase();

/** Cartesian product of the axes, in the order given. */
export function combinations(axes: Array<{ name: string; values: string[] }>) {
  return axes.reduce<Array<Array<[string, string]>>>(
    (acc, axis) => acc.flatMap((combo) => axis.values.map((value) => [...combo, [axis.name, value] as [string, string]])),
    [[]],
  );
}

@Injectable()
export class ProductCatalogService {
  constructor(private readonly db: PrismaService) {}

  private hash(csv: string) {
    return createHash("sha256").update(csv.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim()).digest("hex");
  }

  /** Validates the whole file against the same rules as manual creation. Never writes. */
  private async validate(db: Prisma.TransactionClient | PrismaService, orgId: string, csv: string) {
    if (Buffer.byteLength(csv, "utf8") > IMPORT_MAX_BYTES) throw new BadRequestException("Arquivo maior que 256 KB.");
    const rows = parseCsv(csv);
    if (rows.length < 2) throw new BadRequestException("Inclua o cabeçalho e pelo menos uma linha.");
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const unknown = header.filter((h) => !IMPORT_COLUMNS.includes(h as any) && !INFO_COLUMNS.includes(h));
    const missing = ["sku", "nome"].filter((h) => !header.includes(h));
    if (unknown.length || missing.length) {
      throw new BadRequestException(
        [unknown.length ? `Colunas desconhecidas: ${unknown.join(", ")}.` : "", missing.length ? `Colunas obrigatórias ausentes: ${missing.join(", ")}.` : ""]
          .join(" ").trim(),
      );
    }
    if (rows.length - 1 > IMPORT_MAX_ROWS) throw new BadRequestException(`Limite de ${IMPORT_MAX_ROWS} linhas por importação.`);
    const at = (r: string[], column: string) => (r[header.indexOf(column)] ?? "").trim();
    const errorsOf = new Map<number, string[]>();
    const candidates: Candidate[] = rows.slice(1).map((r, index) => {
      const line = index + 2;
      const errors: string[] = [];
      const sku = at(r, "sku").toUpperCase();
      const name = at(r, "nome");
      const kindRaw = at(r, "tipo").toLowerCase() || "simples";
      const kind = KIND_LABELS[kindRaw];
      const parentSku = at(r, "sku_pai").toUpperCase() || null;
      const variant = at(r, "variacao") || null;
      const barcode = at(r, "codigo_barras") || null;
      const binLocation = normalizeBinLocation(at(r, "endereco"));
      const minRaw = at(r, "estoque_minimo") || "0";
      const minQuantity = /^\d{1,10}$/.test(minRaw) ? Number(minRaw) : NaN;
      const costCents = parseMoneyCell(at(r, "custo"));
      const saleCents = parseMoneyCell(at(r, "preco"));
      const categoryName = at(r, "categoria") || null;
      // ECOM-02: optional content columns (older files without them keep working).
      const content: Partial<Record<ContentField, string | null>> = {};
      const csvContent: Record<string, ContentField> = {
        descricao_curta: "shortDescription", descricao: "description", informacoes_complementares: "additionalInfo",
        seo_titulo: "seoTitle", seo_descricao: "seoDescription",
      };
      for (const [column, field] of Object.entries(csvContent)) {
        try {
          content[field] = contentValue(field, at(r, column)) ?? null;
        } catch (e) {
          errors.push((e as Error).message);
          content[field] = null;
        }
      }
      const sheetCell = sheetFromCsv(at(r, "ficha_tecnica"));
      let technicalSheet: Candidate["technicalSheet"] = null;
      if (sheetCell.error) errors.push(sheetCell.error);
      else {
        try {
          technicalSheet = normalizeSheet(sheetCell.items) ?? null;
        } catch (e) {
          errors.push((e as Error).message);
        }
      }
      const brandName = at(r, "marca") || null;
      const intCell = (column: string) => {
        const raw = at(r, column);
        if (!raw) return null;
        return /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
      };
      const physical = { weightGrams: intCell("peso_g"), lengthMm: intCell("comprimento_mm"), widthMm: intCell("largura_mm"), heightMm: intCell("altura_mm") };
      if (Object.values(physical).some((v) => Number.isNaN(v))) errors.push("Peso e dimensões devem ser números inteiros (g e mm).");
      else errors.push(...validatePhysical(kind ?? "SIMPLE", physical as any));
      if (!SKU.test(sku)) errors.push("SKU inválido (letras, números, ponto, hífen ou sublinhado; até 64).");
      if (name.length < 2 || name.length > 180) errors.push("Nome deve ter de 2 a 180 caracteres.");
      if (!kind) errors.push("Tipo deve ser simples, pai ou variação. Kits e matérias-primas são cadastrados na tela.");
      if (barcode && barcode.length > 64) errors.push("Código de barras com mais de 64 caracteres.");
      if (binLocation && !BIN_LOCATION.test(binLocation)) errors.push("Endereço inválido (ex.: A-03-02; até 32 caracteres).");
      if (binLocation && kind === "PARENT") errors.push("Produto pai não tem endereço físico; informe-o nas variações.");
      if (variant && variant.length > 100) errors.push("Variação com mais de 100 caracteres.");
      if (!Number.isSafeInteger(minQuantity) || minQuantity > 1000000000) errors.push("Estoque mínimo deve ser inteiro de 0 a 1.000.000.000.");
      if (costCents === null) errors.push("Custo inválido (use 12,34).");
      if (saleCents === null) errors.push("Preço inválido (use 12,34).");
      if (kind === "VARIANT" && (!parentSku || !variant)) errors.push("Variação exige sku_pai e variacao.");
      if (kind !== "VARIANT" && parentSku) errors.push("Somente variações têm sku_pai.");
      if (kind === "PARENT" && (variant || barcode || minQuantity || costCents || saleCents)) {
        errors.push("Produto pai não tem código de barras, mínimo, custo ou preço; informe-os nas variações.");
      }
      errorsOf.set(line, errors);
      return {
        line, sku, name, kind: kind ?? "SIMPLE", parentSku, variant, barcode, binLocation, categoryName, categoryId: null, brandName, brandId: null, content, technicalSheet,
        weightGrams: Number.isNaN(physical.weightGrams) ? null : physical.weightGrams,
        lengthMm: Number.isNaN(physical.lengthMm) ? null : physical.lengthMm,
        widthMm: Number.isNaN(physical.widthMm) ? null : physical.widthMm,
        heightMm: Number.isNaN(physical.heightMm) ? null : physical.heightMm,
        minQuantity: Number.isSafeInteger(minQuantity) ? minQuantity : 0, costCents: costCents ?? 0, saleCents: saleCents ?? 0,
      };
    });
    const seen = new Map<string, number>();
    for (const c of candidates) {
      if (seen.has(c.sku)) errorsOf.get(c.line)!.push(`SKU repetido no arquivo (linha ${seen.get(c.sku)}).`);
      else seen.set(c.sku, c.line);
    }
    // ECOM-01: categories are referenced by name and must already exist and be active (never created by import).
    const categoryKeys = [...new Set(candidates.map((c) => c.categoryName && normalizeCategoryName(c.categoryName)).filter(Boolean) as string[])];
    const categories = categoryKeys.length
      ? await db.productCategory.findMany({ where: { orgId, normalizedName: { in: categoryKeys } }, select: { id: true, name: true, normalizedName: true, active: true } })
      : [];
    const categoryByKey = new Map(categories.map((c) => [c.normalizedName, c]));
    for (const c of candidates) {
      if (!c.categoryName) continue;
      const category = categoryByKey.get(normalizeCategoryName(c.categoryName));
      if (!category) errorsOf.get(c.line)!.push(`Categoria "${c.categoryName}" não cadastrada. Cadastre-a antes de importar.`);
      else if (!category.active) errorsOf.get(c.line)!.push(`Categoria "${category.name}" está inativa.`);
      else c.categoryId = category.id;
    }
    // ECOM-01: brands follow the same rule — referenced by name, must exist and be active.
    const brandKeys = [...new Set(candidates.map((c) => c.brandName && normalizeCategoryName(c.brandName)).filter(Boolean) as string[])];
    const brands = brandKeys.length
      ? await db.productBrand.findMany({ where: { orgId, normalizedName: { in: brandKeys } }, select: { id: true, name: true, normalizedName: true, active: true } })
      : [];
    const brandByKey = new Map(brands.map((b) => [b.normalizedName, b]));
    for (const c of candidates) {
      if (!c.brandName) continue;
      const brand = brandByKey.get(normalizeCategoryName(c.brandName));
      if (!brand) errorsOf.get(c.line)!.push(`Marca "${c.brandName}" não cadastrada. Cadastre-a antes de importar.`);
      else if (!brand.active) errorsOf.get(c.line)!.push(`Marca "${brand.name}" está inativa.`);
      else c.brandId = brand.id;
    }
    const skus = [...new Set(candidates.flatMap((c) => [c.sku, c.parentSku]).filter(Boolean) as string[])];
    const existing = await db.inventoryProduct.findMany({
      where: { orgId, sku: { in: skus } },
      select: {
        id: true, sku: true, name: true, kind: true, parentId: true, variant: true, barcode: true, binLocation: true, minQuantity: true, costCents: true, saleCents: true,
        categoryId: true, brandId: true, weightGrams: true, lengthMm: true, widthMm: true, heightMm: true, parent: { select: { sku: true } },
        shortDescription: true, description: true, additionalInfo: true, seoTitle: true, seoDescription: true, technicalSheet: true,
      },
    });
    const bySku = new Map(existing.map((p) => [p.sku, p]));
    const fileParents = new Set(candidates.filter((c) => c.kind === "PARENT").map((c) => c.sku));
    const preview: PreviewRow[] = candidates.map((c) => {
      const errors = errorsOf.get(c.line)!;
      if (c.kind === "VARIANT" && c.parentSku) {
        const parent = bySku.get(c.parentSku);
        if (!(fileParents.has(c.parentSku) || parent?.kind === "PARENT")) errors.push("Produto pai não encontrado nesta empresa nem no arquivo.");
      }
      const current = bySku.get(c.sku);
      let status: PreviewRow["status"] = "NEW";
      if (current && !errors.length) {
        const same =
          current.name === c.name && current.kind === c.kind && (current.parent?.sku ?? null) === c.parentSku &&
          current.variant === c.variant && current.barcode === c.barcode && current.binLocation === c.binLocation && current.minQuantity === c.minQuantity &&
          current.costCents === c.costCents && current.saleCents === c.saleCents && current.categoryId === c.categoryId && current.brandId === c.brandId &&
          current.weightGrams === c.weightGrams && current.lengthMm === c.lengthMm && current.widthMm === c.widthMm && current.heightMm === c.heightMm &&
          CONTENT_FIELDS.every((f) => (current as any)[f] === (c.content[f] ?? null)) && sameSheet(current.technicalSheet, c.technicalSheet);
        if (same) status = "UNCHANGED";
        else errors.push("SKU já existe com outros dados. A importação não altera produtos existentes.");
      }
      return { line: c.line, sku: c.sku, status: errors.length ? "ERROR" : status, errors };
    });
    return { candidates, preview, hash: this.hash(csv) };
  }

  async preview(orgId: string, csv: string) {
    const { preview, hash } = await this.validate(this.db, orgId, csv);
    return {
      previewHash: hash,
      rows: preview,
      summary: {
        total: preview.length,
        new: preview.filter((r) => r.status === "NEW").length,
        unchanged: preview.filter((r) => r.status === "UNCHANGED").length,
        errors: preview.filter((r) => r.status === "ERROR").length,
      },
      limits: { maxRows: IMPORT_MAX_ROWS, maxBytes: IMPORT_MAX_BYTES },
      balancesImported: false as const,
    };
  }

  /** All-or-nothing: any error rejects the whole file. Same entryKey + same file returns the stored result. */
  async apply(orgId: string, actorUserId: string, input: ImportApplyDto) {
    const hash = this.hash(input.csv);
    if (hash !== input.previewHash) throw new ConflictException("O arquivo mudou desde a prévia. Gere a prévia novamente.");
    const replay = async () => {
      const saved = await this.db.productImport.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
      if (saved && saved.requestHash !== hash) throw new ConflictException("A chave desta importação já foi usada com outro arquivo.");
      return saved;
    };
    const existing = await replay();
    if (existing) return existing;
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    if (org.currency !== input.expectedCurrency) throw new ConflictException("A moeda da empresa mudou. Atualize a página antes de importar.");
    try {
      return await this.db.$transaction(async (tx) => {
        // Serialize imports of the same organization; re-validate under the lock.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"product-import:" + orgId}))`;
        const committed = await tx.productImport.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } });
        if (committed) {
          if (committed.requestHash !== hash) throw new ConflictException("A chave desta importação já foi usada com outro arquivo.");
          return committed;
        }
        const { candidates, preview } = await this.validate(tx, orgId, input.csv);
        const failed = preview.filter((r) => r.status === "ERROR");
        if (failed.length) {
          throw new BadRequestException({ message: `${failed.length} linha(s) com erro. Nada foi importado.`, rows: failed });
        }
        const toCreate = candidates.filter((c) => preview.find((r) => r.line === c.line)!.status === "NEW");
        const created = new Map<string, string>();
        for (const c of [...toCreate.filter((c) => c.kind !== "VARIANT"), ...toCreate.filter((c) => c.kind === "VARIANT")]) {
          let parentId: string | null = null;
          if (c.kind === "VARIANT") {
            parentId = created.get(c.parentSku!) ?? (await tx.inventoryProduct.findFirst({ where: { orgId, sku: c.parentSku!, kind: "PARENT" }, select: { id: true } }))?.id ?? null;
            if (!parentId) throw new ConflictException(`Produto pai ${c.parentSku} não encontrado. Nada foi importado.`);
          }
          const product = await tx.inventoryProduct.create({
            data: {
              orgId, sku: c.sku, name: c.name, kind: c.kind, parentId, variant: c.variant, barcode: c.barcode,
              minQuantity: c.minQuantity, costCents: c.costCents, saleCents: c.saleCents, currency: org.currency, binLocation: c.binLocation,
              ...c.content, technicalSheet: c.technicalSheet ?? Prisma.DbNull,
              categoryId: c.categoryId, brandId: c.brandId, weightGrams: c.weightGrams, lengthMm: c.lengthMm, widthMm: c.widthMm, heightMm: c.heightMm,
            },
          });
          await recordCostRevision(tx, {
            orgId, productId: product.id, kind: product.kind, previousCostCents: null, costCents: product.costCents,
            source: "IMPORTED", actorUserId, reason: `Importação ${input.entryKey}`,
          });
          await recordPriceRevision(tx, {
            orgId, productId: product.id, kind: product.kind, previousPriceCents: null, priceCents: product.saleCents,
            source: "IMPORTED", actorUserId, reason: `Importação ${input.entryKey}`,
          });
          created.set(c.sku, product.id);
        }
        return tx.productImport.create({
          data: {
            orgId, entryKey: input.entryKey, requestHash: hash, rowCount: candidates.length,
            createdCount: toCreate.length, unchangedCount: candidates.length - toCreate.length, actorUserId,
          },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await replay();
        if (saved) return saved;
        throw new ConflictException("Um SKU do arquivo foi cadastrado por outra operação durante a importação. Nada foi importado.");
      }
      throw error;
    }
  }

  async exportCsv(orgId: string) {
    const products = await this.db.inventoryProduct.findMany({
      where: { orgId, kind: { in: ["SIMPLE", "PARENT", "VARIANT"] } },
      orderBy: [{ kind: "asc" }, { sku: "asc" }],
      select: {
        sku: true, name: true, kind: true, variant: true, barcode: true, binLocation: true, minQuantity: true, costCents: true, saleCents: true,
        onHand: true, reservedQuantity: true, damagedQuantity: true, parent: { select: { sku: true } }, category: { select: { name: true } }, brand: { select: { name: true } },
        weightGrams: true, lengthMm: true, widthMm: true, heightMm: true,
        shortDescription: true, description: true, additionalInfo: true, seoTitle: true, seoDescription: true, technicalSheet: true,
      },
    });
    const kind = { SIMPLE: "simples", PARENT: "pai", VARIANT: "variacao" } as Record<string, string>;
    const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const lines = [[...IMPORT_COLUMNS, ...INFO_COLUMNS].join(";")];
    // PARENT rows first so the file can be re-imported in order.
    for (const p of [...products.filter((p) => p.kind === "PARENT"), ...products.filter((p) => p.kind !== "PARENT")]) {
      lines.push(
        [p.sku, p.name, kind[p.kind], p.parent?.sku ?? "", p.variant ?? "", p.barcode ?? "", p.minQuantity, money(p.costCents), money(p.saleCents), p.binLocation ?? "", p.category?.name ?? "", p.brand?.name ?? "", p.weightGrams ?? "", p.lengthMm ?? "", p.widthMm ?? "", p.heightMm ?? "",
          p.shortDescription ?? "", p.description ?? "", p.additionalInfo ?? "", p.seoTitle ?? "", p.seoDescription ?? "", sheetToCsv(p.technicalSheet), p.onHand, p.reservedQuantity, p.damagedQuantity]
          .map((value) => csvCell(value))
          .join(";"),
      );
    }
    return "﻿" + lines.join("\r\n") + "\r\n";
  }

  /**
   * ECOM-01 — edits catalog data (never SKU, type, parent or balances) with optimistic concurrency and an
   * audit event (before/after) written in the same transaction. Deactivation is refused while the product
   * still has reserved units, units pending in open purchases or active variants.
   */
  async update(orgId: string, actorUserId: string, id: string, input: UpdateProductDto) {
    return this.db.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<Array<{
        id: string; sku: string; kind: string; name: string; barcode: string | null; minQuantity: number;
        costCents: number; saleCents: number; active: boolean; version: number; reservedQuantity: number; binLocation: string | null;
        categoryId: string | null; brandId: string | null; weightGrams: number | null; attributes: unknown; technicalSheet: unknown;
        imageUrl: string | null; shortDescription: string | null; description: string | null; additionalInfo: string | null; seoTitle: string | null; seoDescription: string | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null;
      }>>`
        SELECT id, sku, kind, name, barcode, "minQuantity", "costCents", "saleCents", active, version, "reservedQuantity", "binLocation",
               "categoryId", "brandId", attributes, "technicalSheet", "imageUrl", "shortDescription", description, "additionalInfo", "seoTitle", "seoDescription", "weightGrams", "lengthMm", "widthMm", "heightMm"
        FROM "InventoryProduct" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE
      `;
      if (!current) throw new NotFoundException("Produto não encontrado nesta empresa.");
      if (current.version !== input.expectedVersion) {
        throw new ConflictException("O produto foi alterado por outra pessoa. Recarregue antes de salvar. Nada foi gravado.");
      }
      const next = {
        name: input.name !== undefined ? input.name.trim() : current.name,
        barcode: input.barcode !== undefined ? input.barcode.trim() || null : current.barcode,
        minQuantity: input.minQuantity ?? current.minQuantity,
        costCents: input.costCents ?? current.costCents,
        saleCents: input.saleCents ?? current.saleCents,
        active: input.active ?? current.active,
        binLocation: input.binLocation !== undefined ? normalizeBinLocation(input.binLocation) : current.binLocation,
        categoryId: input.categoryId !== undefined ? input.categoryId.toLowerCase() || null : current.categoryId,
        brandId: input.brandId !== undefined ? input.brandId.toLowerCase() || null : current.brandId,
        weightGrams: input.weightGrams !== undefined ? input.weightGrams : current.weightGrams,
        lengthMm: input.lengthMm !== undefined ? input.lengthMm : current.lengthMm,
        widthMm: input.widthMm !== undefined ? input.widthMm : current.widthMm,
        heightMm: input.heightMm !== undefined ? input.heightMm : current.heightMm,
        // ECOM-02: plain-text content and technical sheet (variation attributes stay separate in `attributes`).
        ...Object.fromEntries(CONTENT_FIELDS.map((f) => {
          const value = contentValue(f, input[f]); // undefined = not sent: keep
          return [f, value === undefined ? (current as Record<string, unknown>)[f] : value];
        })),
        imageUrl: input.imageUrl === undefined ? current.imageUrl : input.imageUrl,
        technicalSheet: input.technicalSheet !== undefined
          ? normalizeSheet(input.technicalSheet, current.attributes && typeof current.attributes === "object" ? Object.keys(current.attributes as object) : []) ?? null
          : (current.technicalSheet ?? null),
      } as any;
      const physicalChanged = (["weightGrams", "lengthMm", "widthMm", "heightMm"] as const).some((k) => next[k] !== current[k]);
      if (physicalChanged) assertPhysical(current.kind, next);
      if (next.categoryId && next.categoryId !== current.categoryId) {
        const category = await tx.productCategory.findFirst({ where: { id: next.categoryId, orgId }, select: { active: true, name: true } });
        if (!category) throw new NotFoundException("Categoria não encontrada nesta empresa.");
        if (!category.active) throw new ConflictException(`A categoria "${category.name}" está inativa. Reative-a ou escolha outra.`);
      }
      if (next.brandId && next.brandId !== current.brandId) {
        const brand = await tx.productBrand.findFirst({ where: { id: next.brandId, orgId }, select: { active: true, name: true } });
        if (!brand) throw new NotFoundException("Marca não encontrada nesta empresa.");
        if (!brand.active) throw new ConflictException(`A marca "${brand.name}" está inativa. Reative-a ou escolha outra.`);
      }
      if (next.name.length < 2) throw new BadRequestException("Informe o nome do produto.");
      if (next.binLocation && !BIN_LOCATION.test(next.binLocation)) {
        throw new BadRequestException("Endereço inválido (ex.: A-03-02; até 32 caracteres).");
      }
      if (next.binLocation !== current.binLocation && next.binLocation && (current.kind === "PARENT" || current.kind === "KIT")) {
        throw new BadRequestException("Pai e kit não têm endereço físico; informe-o nas variações ou componentes.");
      }
      if (current.kind === "PARENT" && (next.barcode || next.minQuantity || next.costCents || next.saleCents)) {
        throw new BadRequestException("Produto pai não tem código de barras, mínimo, custo ou preço; edite as variações.");
      }
      if (current.kind === "KIT" && (next.barcode !== current.barcode || next.minQuantity || next.costCents)) {
        throw new BadRequestException("Em kits, edite somente nome, preço e situação; o custo vem dos componentes.");
      }
      if (current.kind === "RAW_MATERIAL" && next.saleCents) {
        throw new BadRequestException("Matéria-prima usa custo por unidade de medida e não tem preço de venda.");
      }
      const changed = (Object.keys(next) as Array<keyof typeof next>).filter((key) =>
        key === "technicalSheet" ? !sameSheet(next[key], current.technicalSheet) : next[key] !== (current as any)[key],
      );
      if (!changed.length) return tx.inventoryProduct.findUniqueOrThrow({ where: { id } });
      if (current.active && !next.active) {
        const [pendingPurchase, activeVariants] = await Promise.all([
          tx.purchaseOrderLine.findMany({
            where: { orgId, productId: id, purchaseOrder: { orgId, status: { in: ["OPEN", "PARTIALLY_RECEIVED"] } } },
            select: { quantityOrdered: true, quantityReceived: true },
          }),
          tx.inventoryProduct.count({ where: { orgId, parentId: id, active: true } }),
        ]);
        const blockers = [
          current.reservedQuantity > 0 ? `${current.reservedQuantity} unidade(s) reservada(s)` : null,
          pendingPurchase.some((l) => l.quantityReceived < l.quantityOrdered) ? "compra aberta a receber" : null,
          activeVariants ? `${activeVariants} variação(ões) ativa(s)` : null,
        ].filter(Boolean);
        if (blockers.length) {
          throw new ConflictException(`Não é possível inativar ${current.sku}: ${blockers.join(", ")}. Nada foi gravado.`);
        }
      }
      {
        const updated = await tx.inventoryProduct.update({
          where: { id_orgId: { id, orgId } },
          data: { ...next, technicalSheet: next.technicalSheet ?? Prisma.DbNull, version: { increment: 1 } },
        });
        await recordCostRevision(tx, {
          orgId, productId: id, kind: current.kind, previousCostCents: current.costCents, costCents: next.costCents,
          source: "MANUAL_EDIT", actorUserId, reason: "Edição de cadastro",
        });
        await recordPriceRevision(tx, {
          orgId, productId: id, kind: current.kind, previousPriceCents: current.saleCents, priceCents: next.saleCents,
          source: "MANUAL_EDIT", actorUserId, reason: "Edição de cadastro",
        });
        await tx.auditEvent.create({
          data: {
            orgId,
            actorUserId,
            action: "INVENTORY_PRODUCT_UPDATED",
            entityType: "InventoryProduct",
            entityId: id,
            context: current.sku,
            metadata: {
              version: updated.version,
              changes: Object.fromEntries(changed.map((key) => [key, { before: (current as any)[key], after: next[key] }])),
            },
          },
        });
        return updated;
      }
    });
  }

  /** Generates every combination of the axes as VARIANT products of a PARENT; idempotent by attributes. */
  async generateVariants(orgId: string, parentId: string, input: GenerateVariantsDto, actorUserId: string | null = null) {
    const axes = input.axes.map((a) => ({ name: a.name.trim(), values: [...new Set(a.values.map((v) => v.trim()).filter(Boolean))] }));
    if (axes.some((a) => !a.name || !a.values.length) || new Set(axes.map((a) => a.name.toLowerCase())).size !== axes.length) {
      throw new BadRequestException("Informe eixos com nomes distintos e ao menos um valor cada.");
    }
    const combos = combinations(axes);
    if (combos.length > 100) throw new BadRequestException("Até 100 combinações por geração.");
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    if (org.currency !== input.expectedCurrency) throw new ConflictException("A moeda da empresa mudou. Atualize a página antes de salvar.");
    return this.db.$transaction(async (tx) => {
      const [parent] = await tx.$queryRaw<Array<{ id: string; sku: string; name: string }>>`
        SELECT id, sku, name FROM "InventoryProduct" WHERE id = ${parentId} AND "orgId" = ${orgId} AND kind = 'PARENT' AND active FOR UPDATE
      `;
      if (!parent) throw new NotFoundException("Produto pai ativo não encontrado nesta empresa.");
      const variants = await tx.inventoryProduct.findMany({ where: { orgId, parentId }, select: { sku: true, attributes: true } });
      const key = (attrs: unknown) => JSON.stringify(Object.entries((attrs ?? {}) as Record<string, string>).sort());
      const existingKeys = new Set(variants.map((v) => key(v.attributes)));
      const planned = combos.map((combo) => {
        const attributes = Object.fromEntries(combo);
        const label = combo.map(([, value]) => value).join(" / ");
        const sku = [parent.sku, ...combo.map(([, value]) => slug(value))].join("-");
        return { attributes, label, sku, exists: existingKeys.has(key(attributes)) };
      });
      const fresh = planned.filter((p) => !p.exists);
      const bad = fresh.filter((p) => !SKU.test(p.sku));
      if (bad.length) throw new BadRequestException(`SKU gerado inválido ou longo demais: ${bad[0].sku}. Use valores mais curtos.`);
      if (new Set(fresh.map((p) => p.sku)).size !== fresh.length) throw new BadRequestException("Valores diferentes geram o mesmo SKU. Ajuste os valores.");
      const taken = await tx.inventoryProduct.findMany({ where: { orgId, sku: { in: fresh.map((p) => p.sku) } }, select: { sku: true } });
      if (taken.length) throw new ConflictException(`O SKU ${taken[0].sku} já existe com outro significado. Nenhuma variação foi criada.`);
      for (const p of fresh) {
        const variant = await tx.inventoryProduct.create({
          data: {
            orgId, sku: p.sku, name: `${parent.name} · ${p.label}`.slice(0, 180), kind: "VARIANT", parentId: parent.id,
            variant: p.label.slice(0, 100), attributes: p.attributes, currency: org.currency,
            costCents: input.costCents, saleCents: input.saleCents, minQuantity: input.minQuantity ?? 0,
          },
        });
        await recordCostRevision(tx, {
          orgId, productId: variant.id, kind: "VARIANT", previousCostCents: null, costCents: variant.costCents,
          source: "CREATED", actorUserId, reason: "Geração de variações",
        });
        await recordPriceRevision(tx, {
          orgId, productId: variant.id, kind: "VARIANT", previousPriceCents: null, priceCents: variant.saleCents,
          source: "VARIANTS", actorUserId, reason: "Geração de variações",
        });
      }
      return {
        parentId: parent.id,
        created: fresh.map((p) => p.sku),
        unchanged: planned.filter((p) => p.exists).map((p) => p.sku),
      };
    });
  }
}

@Controller("commerce/products")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class ProductCatalogController {
  constructor(private readonly service: ProductCatalogService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  @Post("import/preview") preview(@Org() org: string, @Body() body: ImportPreviewDto) {
    return this.service.preview(org, body.csv);
  }
  @Post("import") apply(@Org() org: string, @User() user: any, @Body() body: ImportApplyDto) {
    return this.service.apply(org, this.actor(user), body);
  }
  @Get("export") async exportCsv(@Org() org: string) {
    return { filename: "produtos.csv", csv: await this.service.exportCsv(org) };
  }
  @Post(":id/edit") update(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.service.update(org, this.actor(user), id, body);
  }
  @Post(":id/variants") variants(@Org() org: string, @User() user: any, @Param("id", ParseUUIDPipe) id: string, @Body() body: GenerateVariantsDto) {
    return this.service.generateVariants(org, id, body, this.actor(user));
  }
}

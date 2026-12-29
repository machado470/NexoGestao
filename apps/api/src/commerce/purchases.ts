import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsISO8601,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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
import { treasuryInstallments } from "../finance/treasury-rules";
import { treasuryWritesReleased } from "../finance/treasury-release";
import { isPlausiblePhone, isValidCpfCnpj, onlyDigits } from "../common/br-documents";

/** F2 · Lote 10: CPF/CNPJ do fornecedor com dígitos verificadores; telefone só com dígitos. */
function assertSupplierDocument(document: string | null | undefined) {
  if (document && !isValidCpfCnpj(document)) throw new BadRequestException({ code: "SUPPLIER_DOCUMENT_INVALID", message: "CPF/CNPJ inválido: confira os dígitos." });
}
function supplierPhone(phone: string | null | undefined): string | null {
  const digits = onlyDigits(phone);
  if (!digits) return null;
  if (!isPlausiblePhone(digits)) throw new BadRequestException({ code: "SUPPLIER_PHONE_INVALID", message: "Telefone inválido: informe DDD e número." });
  return digits;
}

/**
 * F2 · Lote 7.1 — condição de pagamento da compra.
 * - PREPAID: já paga; nenhum recebimento gera obrigação.
 * - ON_RECEIPT: cada recebimento gera contas a pagar pelo valor recebido, em `installmentCount` parcelas,
 *   a primeira `firstDueDays` dias após o recebimento e as demais a cada `intervalDays` dias.
 * O momento é o recebimento (auditado): a compra ainda pode ser cancelada enquanto nada foi recebido, e o
 * recebimento é idempotente (entryKey), único por NF-e e limitado ao pedido — por isso não duplica obrigação.
 */
export class PurchasePaymentTermsDto {
  @IsIn(["PREPAID", "ON_RECEIPT"]) condition!: "PREPAID" | "ON_RECEIPT";
  @IsOptional() @IsInt() @Min(1) @Max(60) installmentCount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(365) firstDueDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(180) intervalDays?: number;
}

type PaymentTerms = { paymentCondition: "PREPAID" | "ON_RECEIPT" | null; installmentCount: number | null; firstDueDays: number | null; intervalDays: number | null };

export function normalizePaymentTerms(input?: PurchasePaymentTermsDto | null): PaymentTerms {
  if (!input) return { paymentCondition: null, installmentCount: null, firstDueDays: null, intervalDays: null };
  if (input.condition === "PREPAID") return { paymentCondition: "PREPAID", installmentCount: null, firstDueDays: null, intervalDays: null };
  const installmentCount = input.installmentCount ?? 1;
  const firstDueDays = input.firstDueDays ?? 30;
  if (!Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 60) throw new BadRequestException("Parcelas: de 1 a 60.");
  if (!Number.isInteger(firstDueDays) || firstDueDays < 0 || firstDueDays > 365) throw new BadRequestException("Primeiro vencimento: de 0 a 365 dias após o recebimento.");
  if (installmentCount === 1) return { paymentCondition: "ON_RECEIPT", installmentCount, firstDueDays, intervalDays: null };
  const intervalDays = input.intervalDays ?? 30;
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 180) throw new BadRequestException("Intervalo entre parcelas: de 1 a 180 dias.");
  return { paymentCondition: "ON_RECEIPT", installmentCount, firstDueDays, intervalDays };
}

/** Vencimentos civis (AAAA-MM-DD) a partir do dia do recebimento no fuso da empresa. */
export function receiptDueDates(receivedAt: Date, timeZone: string, terms: { installmentCount: number; firstDueDays: number; intervalDays: number | null }): string[] {
  const civil = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(receivedAt);
  const base = new Date(`${civil}T00:00:00.000Z`).getTime();
  return Array.from({ length: terms.installmentCount }, (_, i) =>
    new Date(base + (terms.firstDueDays + i * (terms.intervalDays ?? 0)) * 86400000).toISOString().slice(0, 10));
}

const INT_MAX = 2147483647;
const PAGE_SIZE = 30;
const SUPPLIER_PRODUCTS_PAGE = 10;
const RECENT_ORDERS = 5;
const DAY = 86_400_000;
const ORDER_STATUS = ["OPEN", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELED"] as const;
const TO_RECEIVE = { in: ["OPEN", "PARTIALLY_RECEIVED"] } satisfies Prisma.EnumPurchaseOrderStatusFilter;
/** Entrega das compras a receber: atrasada, nos próximos 7 dias ou sem previsão. */
const DELIVERY = ["late", "next", "none"] as const;
const REGISTRATION = ["active", "inactive", "all"] as const;

export interface PurchaseFilter {
  status?: (typeof ORDER_STATUS)[number];
  q?: string;
  supplierId?: string;
  delivery?: (typeof DELIVERY)[number];
  /** Compras feitas nos últimos N dias. */
  days?: number;
}
export type SupplierRegistration = (typeof REGISTRATION)[number];

function oneOf<T extends string>(values: readonly T[], value: string | undefined, label: string): T | undefined {
  if (value === undefined || value === "") return undefined;
  const found = values.find((item) => item === value);
  if (!found) throw new BadRequestException(`${label} inválida`);
  return found;
}
function whole(value: string | undefined, label: string, max = 1_000_000): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = /^\d{1,7}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > max) throw new BadRequestException(`${label} inválido`);
  return n;
}
function searchTerm(value: string | undefined) {
  if (value !== undefined && typeof value !== "string") throw new BadRequestException("Busca inválida");
  const term = (value ?? "").trim();
  if (term.length > 120) throw new BadRequestException("Busca muito longa");
  return term;
}
/** Só dígitos e pontuação: documento ou chave da NF-e, digitados com ou sem máscara. */
const numericTerm = (term: string) => (/^[\d.\-/\s]+$/.test(term) ? onlyDigits(term) : "");
export const pagesOf = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

/** A página pedida pode ter deixado de existir (outro filtro, cadastro inativado): a resposta é a última válida. */
export async function existingPage<T extends { pages: number }>(page: number, read: (page: number) => Promise<T>) {
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) throw new BadRequestException("Página inválida");
  const result = await read(page);
  return page > result.pages ? read(result.pages) : result;
}

export class SupplierDto {
  @IsString() @MinLength(2) @MaxLength(180) name!: string;
  /** CPF (11) ou CNPJ (14), somente dígitos. Opcional; único por empresa quando informado. */
  @IsOptional() @Matches(/^(\d{11}|\d{14})$/) document?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

/** F2 · Lote 10: edição do fornecedor (antes não havia). Documento só pode ser informado se estiver vazio. */
export class UpdateSupplierDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(180) name?: string;
  @IsOptional() @Matches(/^(\d{11}|\d{14})$/) document?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsISO8601() expectedUpdatedAt!: string;
}

export class SupplierProductDto {
  @IsUUID() productId!: string;
  @IsOptional() @IsString() @MaxLength(64) supplierSku?: string;
  @IsOptional() @IsInt() @Min(0) @Max(3650) leadTimeDays?: number;
}

export class PurchaseLineDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
  @IsInt() @Min(0) @Max(INT_MAX) unitCostCents!: number;
}

export class CreatePurchaseOrderDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  @IsString() @Matches(/^[A-Z]{3}$/) expectedCurrency!: string;
  @IsUUID() supplierId!: string;
  @IsOptional() @IsDateString() expectedAt?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineDto)
  lines!: PurchaseLineDto[];
  /** F2 · Lote 7.1: opcional; sem ela, nenhuma conta a pagar é gerada (comportamento anterior). */
  @IsOptional() @ValidateNested() @Type(() => PurchasePaymentTermsDto) paymentTerms?: PurchasePaymentTermsDto;
}

export class ReceiptLineDto {
  @IsUUID() lineId!: string;
  @IsInt() @Min(1) @Max(1000000) quantity!: number;
}

export class ReceivePurchaseDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string;
  /** Chave de acesso da NF-e (44 dígitos). Única por empresa: o mesmo XML não gera duas entradas. */
  @IsOptional() @Matches(/^\d{44}$/) invoiceKey?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines!: ReceiptLineDto[];
}

export class CancelPurchaseDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

const orderInclude = {
  supplier: { select: { id: true, name: true, document: true } },
  lines: { orderBy: { sku: "asc" } },
  receipts: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      invoiceKey: true,
      valueCents: true,
      notes: true,
      createdAt: true,
      actorUserId: true,
      lines: { select: { lineId: true, quantity: true } },
      // F2 · Lote 7.1: contas a pagar geradas por este recebimento (rastreabilidade).
      payables: { orderBy: { installmentNumber: "asc" }, select: { id: true, installmentNumber: true, installmentCount: true, amountCents: true, dueDate: true } },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

const conflict = (message: string) => new ConflictException(message);

/** Weighted average cost in cents, computed with BigInt to avoid overflow. */
export function weightedAverageCost(onHand: number, costCents: number, quantity: number, unitCostCents: number) {
  const totalUnits = BigInt(onHand) + BigInt(quantity);
  if (totalUnits <= 0n) return unitCostCents;
  const value = BigInt(Math.max(0, onHand)) * BigInt(costCents) + BigInt(quantity) * BigInt(unitCostCents);
  // Round half up.
  return Number((value * 2n + totalUnits) / (totalUnits * 2n));
}

@Injectable()
export class PurchasesService {
  constructor(private readonly db: PrismaService) {}

  private async orgCurrency(orgId: string) {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { currency: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    return org.currency;
  }

  // ---------- Fornecedores ----------
  /** Lista leve: a contagem de vínculos no lugar dos produtos, que são lidos por página no detalhe. */
  async suppliers(orgId: string, page = 1, q = "", registration: SupplierRegistration = "all") {
    const term = searchTerm(q);
    const digits = numericTerm(term);
    const where: Prisma.SupplierWhereInput = {
      orgId,
      ...(registration === "all" ? {} : { active: registration === "active" }),
      ...(term
        ? { OR: [{ name: { contains: term, mode: "insensitive" } }, ...(digits ? [{ document: { contains: digits } }] : [])] }
        : {}),
    };
    return existingPage(page, async (current) => {
      const [rows, total] = await Promise.all([
        this.db.supplier.findMany({
          where,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip: (current - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          include: { _count: { select: { products: true, purchaseOrders: { where: { status: TO_RECEIVE } } } } },
        }),
        this.db.supplier.count({ where }),
      ]);
      return {
        items: rows.map(({ _count, ...supplier }) => ({ ...supplier, linkedProducts: _count.products, openPurchaseOrders: _count.purchaseOrders })),
        total,
        page: current,
        pages: pagesOf(total, PAGE_SIZE),
      };
    });
  }

  async createSupplier(orgId: string, input: SupplierDto) {
    const data = {
      orgId,
      name: input.name.trim(),
      document: input.document ?? null,
      email: input.email?.trim().toLowerCase() || null,
      phone: supplierPhone(input.phone),
      notes: input.notes?.trim() || null,
    };
    if (data.name.length < 2) throw new BadRequestException("Informe o nome do fornecedor.");
    assertSupplierDocument(data.document);
    try {
      return await this.db.supplier.create({ data });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || !data.document) throw error;
      const existing = await this.db.supplier.findUnique({
        where: { orgId_document: { orgId, document: data.document } },
      });
      if (existing && existing.name === data.name) return existing;
      throw conflict("Já existe um fornecedor com este CPF/CNPJ nesta empresa.");
    }
  }

  /** Fornecedor pelo identificador, com as compras recentes e as contagens. Os produtos vêm em `supplierProducts`. */
  async supplierDetail(orgId: string, id: string) {
    const [supplier, orders] = await Promise.all([
      this.db.supplier.findFirst({
        where: { id, orgId },
        include: { _count: { select: { products: true, purchaseOrders: true } } },
      }),
      this.db.purchaseOrder.findMany({
        where: { orgId, supplierId: id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECENT_ORDERS,
        select: { id: true, status: true, currency: true, totalCents: true, createdAt: true, expectedAt: true },
      }),
    ]);
    if (!supplier) throw new NotFoundException("Fornecedor não encontrado");
    const openPurchaseOrders = await this.db.purchaseOrder.count({ where: { orgId, supplierId: id, status: TO_RECEIVE } });
    const { _count, ...data } = supplier;
    return {
      supplier: { ...data, linkedProducts: _count.products },
      openPurchaseOrders,
      totalPurchaseOrders: _count.purchaseOrders,
      purchaseOrders: orders,
    };
  }

  /** Produtos vinculados, uma página por vez, com busca pelo produto ou pelo código do fornecedor. */
  async supplierProducts(orgId: string, supplierId: string, page = 1, q = "") {
    const term = searchTerm(q);
    if (!(await this.db.supplier.findFirst({ where: { id: supplierId, orgId }, select: { id: true } }))) {
      throw new NotFoundException("Fornecedor não encontrado");
    }
    const contains = { contains: term, mode: "insensitive" as const };
    const where: Prisma.SupplierProductWhereInput = {
      orgId,
      supplierId,
      ...(term ? { OR: [{ supplierSku: contains }, { product: { OR: [{ sku: contains }, { name: contains }] } }] } : {}),
    };
    return existingPage(page, async (current) => {
      const [items, total] = await Promise.all([
        this.db.supplierProduct.findMany({
          where,
          orderBy: [{ product: { name: "asc" } }, { productId: "asc" }],
          skip: (current - 1) * SUPPLIER_PRODUCTS_PAGE,
          take: SUPPLIER_PRODUCTS_PAGE,
          select: { productId: true, supplierSku: true, leadTimeDays: true, lastCostCents: true, product: { select: { sku: true, name: true, active: true } } },
        }),
        this.db.supplierProduct.count({ where }),
      ]);
      return { items, total, page: current, pages: pagesOf(total, SUPPLIER_PRODUCTS_PAGE) };
    });
  }

  /** F2 · Lote 10: edição com controle de concorrência; documento único e válido, preenchido uma vez. */
  async updateSupplier(orgId: string, id: string, input: UpdateSupplierDto) {
    const before = await this.db.supplier.findFirst({ where: { id, orgId } });
    if (!before) throw new NotFoundException("Fornecedor não encontrado");
    const data: Prisma.SupplierUpdateManyMutationInput = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (name.length < 2) throw new BadRequestException("Informe o nome do fornecedor.");
      data.name = name;
    }
    if (input.document !== undefined && input.document !== before.document) {
      if (before.document) throw new BadRequestException({ code: "SUPPLIER_DOCUMENT_LOCKED", message: "O CPF/CNPJ do fornecedor já foi informado e não pode ser trocado." });
      assertSupplierDocument(input.document);
      data.document = input.document;
    }
    if (input.email !== undefined) data.email = input.email?.trim().toLowerCase() || null;
    if (input.phone !== undefined) data.phone = supplierPhone(input.phone ?? undefined);
    if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
    if (input.active !== undefined) data.active = input.active;
    if (!Object.keys(data).length) throw new BadRequestException("Nenhum campo para atualizar.");
    try {
      const changed = await this.db.supplier.updateMany({ where: { id, orgId, updatedAt: new Date(input.expectedUpdatedAt) }, data });
      if (!changed.count) throw conflict("O fornecedor foi alterado por outra pessoa. Recarregue antes de salvar.");
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") throw conflict("Já existe um fornecedor com este CPF/CNPJ nesta empresa.");
      throw error;
    }
    return this.db.supplier.findFirstOrThrow({ where: { id, orgId } });
  }

  async linkProduct(orgId: string, supplierId: string, input: SupplierProductDto) {
    const [supplier, product] = await Promise.all([
      this.db.supplier.findFirst({ where: { id: supplierId, orgId }, select: { id: true, active: true } }),
      this.db.inventoryProduct.findFirst({
        where: { id: input.productId, orgId, kind: { in: ["SIMPLE", "VARIANT"] } },
        select: { id: true },
      }),
    ]);
    if (!supplier) throw new NotFoundException("Fornecedor não encontrado nesta empresa.");
    if (!supplier.active) throw conflict("Fornecedor inativo. Reative o cadastro antes de vincular produtos.");
    if (!product) throw new NotFoundException("Produto simples ou variação não encontrado nesta empresa.");
    const values = {
      supplierSku: input.supplierSku?.trim() || null,
      leadTimeDays: input.leadTimeDays ?? null,
    };
    return this.db.supplierProduct.upsert({
      where: { supplierId_productId: { supplierId, productId: input.productId } },
      create: { orgId, supplierId, productId: input.productId, ...values },
      update: values,
    });
  }

  // ---------- Ordens de compra ----------
  /** Recorte da lista sem a situação: ele também define as contagens que servem de filtro. */
  private async listWhere(orgId: string, filter: PurchaseFilter, now: Date): Promise<{ where: Prisma.PurchaseOrderWhereInput; late: Prisma.PurchaseOrderWhereInput }> {
    const org = await this.db.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
    if (!org) throw new NotFoundException("Empresa não encontrada");
    // A previsão é um dia civil gravado ao meio-dia UTC: compara o dia no fuso da empresa, nunca o horário.
    const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: org.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)}T00:00:00.000Z`);
    const late: Prisma.PurchaseOrderWhereInput = { status: TO_RECEIVE, expectedAt: { lt: today } };
    const delivery: Record<(typeof DELIVERY)[number], Prisma.PurchaseOrderWhereInput> = {
      late,
      next: { status: TO_RECEIVE, expectedAt: { gte: today, lt: new Date(today.getTime() + 8 * DAY) } },
      none: { status: TO_RECEIVE, expectedAt: null },
    };
    const and: Prisma.PurchaseOrderWhereInput[] = [];
    if (filter.supplierId) and.push({ supplierId: filter.supplierId });
    if (filter.days) and.push({ createdAt: { gte: new Date(now.getTime() - filter.days * DAY) } });
    if (filter.delivery) and.push(delivery[filter.delivery]);
    const term = searchTerm(filter.q);
    if (term) {
      const contains = { contains: term, mode: "insensitive" as const };
      const digits = numericTerm(term);
      const code = term.replace(/^#/, "").toLowerCase();
      and.push({
        OR: [
          { supplier: { name: contains } },
          { lines: { some: { OR: [{ sku: contains }, { name: contains }] } } },
          ...(digits ? [{ supplier: { document: { contains: digits } } }, { receipts: { some: { invoiceKey: { contains: digits } } } }] : []),
          // O código mostrado na tela é o começo do identificador da compra.
          ...(/^[0-9a-f-]{4,36}$/.test(code) ? [{ id: { startsWith: code } }] : []),
        ],
      });
    }
    return { where: { orgId, AND: and }, late };
  }

  async list(orgId: string, page = 1, filter: PurchaseFilter = {}, now = new Date()) {
    const { where: base, late } = await this.listWhere(orgId, filter, now);
    const where: Prisma.PurchaseOrderWhereInput = filter.status ? { AND: [base, { status: filter.status }] } : base;
    // Uma agregação serve à paginação e às contagens, sempre no recorte da busca e dos filtros.
    const [byStatus, lateOrders] = await Promise.all([
      this.db.purchaseOrder.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
      this.db.purchaseOrder.count({ where: { AND: [where, late] } }),
    ]);
    const totals = { OPEN: 0, PARTIALLY_RECEIVED: 0, RECEIVED: 0, CANCELED: 0 };
    for (const row of byStatus) totals[row.status] = row._count._all;
    const total = filter.status ? totals[filter.status] : Object.values(totals).reduce((sum, value) => sum + value, 0);
    const pages = pagesOf(total, PAGE_SIZE);
    return existingPage(page, async (current) => {
      const items = current > pages ? [] : await this.db.purchaseOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (current - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          supplier: { select: { id: true, name: true, document: true } },
          lines: { select: { quantityOrdered: true, quantityReceived: true } },
        },
      });
      return {
        items: items.map(({ lines, ...item }) => ({
          ...item,
          lineCount: lines.length,
          unitsOrdered: lines.reduce((sum, l) => sum + l.quantityOrdered, 0),
          unitsReceived: lines.reduce((sum, l) => sum + l.quantityReceived, 0),
        })),
        totals,
        late: lateOrders,
        total,
        page: current,
        pages,
      };
    });
  }

  async get(orgId: string, id: string) {
    const order = await this.db.purchaseOrder.findFirst({ where: { id, orgId }, include: orderInclude });
    if (!order) throw new NotFoundException("Ordem de compra não encontrada nesta empresa.");
    // O autor vem do cadastro da própria empresa: um identificador de outra empresa nunca vira nome.
    const people = order.receipts.length
      ? await this.db.person.findMany({
          where: { orgId, userId: { in: [...new Set(order.receipts.map((receipt) => receipt.actorUserId))] } },
          select: { userId: true, name: true },
        })
      : [];
    const names = new Map(people.map((person) => [person.userId, person.name]));
    return {
      ...order,
      receipts: order.receipts.map(({ actorUserId, ...receipt }) => ({ ...receipt, author: names.get(actorUserId) ?? null })),
    };
  }

  private orderFingerprint(o: {
    supplierId: string;
    notes: string | null;
    expectedAt: Date | string | null;
    lines: Array<{ productId: string; quantity?: number; quantityOrdered?: number; unitCostCents: number }>;
    paymentCondition?: string | null;
    installmentCount?: number | null;
    firstDueDays?: number | null;
    intervalDays?: number | null;
  }) {
    return JSON.stringify({
      supplierId: o.supplierId,
      notes: o.notes,
      expectedAt: o.expectedAt ? new Date(o.expectedAt).toISOString() : null,
      terms: [o.paymentCondition ?? null, o.installmentCount ?? null, o.firstDueDays ?? null, o.intervalDays ?? null],
      lines: o.lines
        .map((l) => [l.productId, l.quantity ?? l.quantityOrdered, l.unitCostCents])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    });
  }

  async create(orgId: string, actorUserId: string, input: CreatePurchaseOrderDto) {
    const notes = input.notes?.trim() || null;
    const expectedAt = input.expectedAt ? new Date(input.expectedAt) : null;
    const terms = normalizePaymentTerms(input.paymentTerms);
    const requested = this.orderFingerprint({ supplierId: input.supplierId, notes, expectedAt, lines: input.lines, ...terms });
    const replay = async () => {
      const existing = await this.db.purchaseOrder.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
        include: orderInclude,
      });
      if (!existing) return null;
      if (this.orderFingerprint(existing) !== requested) {
        throw conflict("A chave desta tentativa já foi usada com outros dados. Confira a ordem antes de tentar novamente.");
      }
      return existing;
    };
    const existing = await replay();
    if (existing) return existing;

    const currency = await this.orgCurrency(orgId);
    if (currency !== input.expectedCurrency) {
      throw conflict("A moeda da empresa mudou. Atualize a página antes de salvar.");
    }
    const ids = input.lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException("Agrupe as quantidades do mesmo produto em uma única linha.");
    }
    if (expectedAt && Number.isNaN(expectedAt.getTime())) throw new BadRequestException("Previsão inválida.");
    const [supplier, products] = await Promise.all([
      this.db.supplier.findFirst({ where: { id: input.supplierId, orgId }, select: { id: true, active: true } }),
      this.db.inventoryProduct.findMany({
        where: { orgId, id: { in: ids }, kind: { in: ["SIMPLE", "VARIANT"] }, active: true },
        select: { id: true, sku: true, name: true, currency: true },
      }),
    ]);
    if (!supplier) throw new NotFoundException("Fornecedor não encontrado nesta empresa.");
    if (!supplier.active) throw conflict("Fornecedor inativo.");
    if (products.length !== ids.length) {
      throw new BadRequestException("Compre apenas produtos simples ou variações ativos desta empresa.");
    }
    if (products.some((p) => p.currency !== currency)) {
      throw conflict("Há produtos registrados em outra moeda. Revise o cadastro.");
    }
    const byId = new Map(products.map((p) => [p.id, p]));
    const lines = input.lines.map((l) => {
      const product = byId.get(l.productId)!;
      const totalCents = l.quantity * l.unitCostCents;
      if (!Number.isSafeInteger(totalCents) || totalCents > INT_MAX) {
        throw new BadRequestException(`O total da linha ${product.sku} excede o limite permitido.`);
      }
      return {
        orgId,
        productId: product.id,
        sku: product.sku,
        name: product.name,
        quantityOrdered: l.quantity,
        unitCostCents: l.unitCostCents,
        totalCents,
      };
    });
    const totalCents = lines.reduce((sum, l) => sum + l.totalCents, 0);
    if (totalCents > INT_MAX) throw new BadRequestException("O total da ordem excede o limite permitido.");
    try {
      return await this.db.$transaction(async (tx) => {
        const order = await tx.purchaseOrder.create({
          data: {
            orgId,
            supplierId: supplier.id,
            entryKey: input.entryKey,
            currency,
            totalCents,
            expectedAt,
            notes,
            actorUserId,
            ...terms,
          },
        });
        await tx.purchaseOrderLine.createMany({
          data: lines.map((l) => ({ ...l, purchaseOrderId: order.id })),
        });
        return tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        const saved = await replay();
        if (saved) return saved;
      }
      throw error;
    }
  }

  private async lock(tx: Prisma.TransactionClient, orgId: string, id: string) {
    const [order] = await tx.$queryRaw<Array<{ status: string; supplierId: string; currency: string; paymentCondition: string | null; installmentCount: number | null; firstDueDays: number | null; intervalDays: number | null }>>`
      SELECT status, "supplierId", currency, "paymentCondition"::text AS "paymentCondition", "installmentCount", "firstDueDays", "intervalDays"
      FROM "PurchaseOrder" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE
    `;
    if (!order) throw new NotFoundException("Ordem de compra não encontrada nesta empresa.");
    return order;
  }

  /**
   * Recebimento parcial ou total. Cada unidade entra no estoque uma única vez:
   * - `entryKey` repete o mesmo recebimento (conteúdo diferente → 409);
   * - `invoiceKey` (NF-e) já usada em outro recebimento → 409;
   * - incremento condicional da linha impede receber além do pedido, inclusive em concorrência.
   * O custo do produto passa a ser a média ponderada (o custo das vendas anteriores não muda).
   */
  async receive(orgId: string, actorUserId: string, id: string, input: ReceivePurchaseDto) {
    const invoiceKey = input.invoiceKey ?? null;
    const notes = input.notes?.trim() || null;
    const ids = input.lines.map((l) => l.lineId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Informe cada item uma única vez.");
    const fingerprint = (r: { purchaseOrderId: string; invoiceKey: string | null; lines: Array<{ lineId: string; quantity: number }> }) =>
      JSON.stringify([
        r.purchaseOrderId,
        r.invoiceKey,
        [...r.lines].map((l) => [l.lineId, l.quantity]).sort(([a], [b]) => String(a).localeCompare(String(b))),
      ]);
    const requested = fingerprint({ purchaseOrderId: id, invoiceKey, lines: input.lines });
    const replay = async () => {
      const saved = await this.db.purchaseReceipt.findUnique({
        where: { orgId_entryKey: { orgId, entryKey: input.entryKey } },
        include: { lines: { select: { lineId: true, quantity: true } } },
      });
      if (!saved) return false;
      if (fingerprint(saved) !== requested) {
        throw conflict("A chave deste recebimento já foi usada com outros dados. Confira antes de tentar novamente.");
      }
      return true;
    };
    if (await replay()) return this.get(orgId, id);

    try {
      await this.db.$transaction(async (tx) => {
        const order = await this.lock(tx, orgId, id);
        if (await tx.purchaseReceipt.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } })) {
          return; // committed by a concurrent identical request; verified after the transaction
        }
        if (order.status !== "OPEN" && order.status !== "PARTIALLY_RECEIVED") {
          throw conflict(order.status === "CANCELED" ? "A ordem de compra foi cancelada." : "A ordem já foi totalmente recebida.");
        }
        if (invoiceKey) {
          const used = await tx.purchaseReceipt.findUnique({
            where: { orgId_invoiceKey: { orgId, invoiceKey } },
            select: { id: true },
          });
          if (used) throw conflict("Esta NF-e já foi registrada em outro recebimento. Nenhuma entrada foi feita.");
        }
        const orderLines = await tx.purchaseOrderLine.findMany({
          where: { orgId, purchaseOrderId: id, id: { in: ids } },
          orderBy: { productId: "asc" },
        });
        if (orderLines.length !== ids.length) throw new BadRequestException("Há itens que não pertencem a esta ordem.");
        const quantityOf = new Map(input.lines.map((l) => [l.lineId, l.quantity]));
        let valueCents = 0;
        for (const line of orderLines) {
          valueCents += quantityOf.get(line.id)! * line.unitCostCents;
        }
        if (!Number.isSafeInteger(valueCents) || valueCents > INT_MAX) {
          throw new BadRequestException("O valor do recebimento excede o limite permitido.");
        }
        const receipt = await tx.purchaseReceipt.create({
          data: { orgId, purchaseOrderId: id, entryKey: input.entryKey, invoiceKey, valueCents, notes, actorUserId },
        });
        const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: order.supplierId }, select: { name: true } });
        for (const line of orderLines) {
          const quantity = quantityOf.get(line.id)!;
          const changed = await tx.$executeRaw`
            UPDATE "PurchaseOrderLine" SET "quantityReceived" = "quantityReceived" + ${quantity}::integer
            WHERE id = ${line.id} AND "orgId" = ${orgId}
              AND "quantityReceived" + ${quantity}::integer <= "quantityOrdered"
          `;
          if (!changed) throw conflict(`A quantidade de ${line.sku} excede o saldo a receber. Nenhuma entrada foi feita.`);
          const [product] = await tx.$queryRaw<Array<{ onHand: number; costCents: number; kind: string }>>`
            SELECT "onHand", "costCents", kind FROM "InventoryProduct"
            WHERE id = ${line.productId} AND "orgId" = ${orgId} FOR UPDATE
          `;
          if (!product) throw new NotFoundException("Produto não encontrado nesta empresa.");
          if (product.onHand > INT_MAX - quantity) throw conflict(`Limite de estoque excedido para ${line.sku}.`);
          const averageCost = weightedAverageCost(product.onHand, product.costCents, quantity, line.unitCostCents);
          await tx.inventoryProduct.update({
            where: { id_orgId: { id: line.productId, orgId } },
            data: { onHand: { increment: quantity }, costCents: averageCost },
          });
          // ECOM-06: the new average cost is effective from this receipt on; past sales keep their own cost.
          await recordCostRevision(tx, {
            orgId, productId: line.productId, kind: product.kind, previousCostCents: product.costCents, costCents: averageCost,
            source: "RECEIPT", actorUserId, purchaseReceiptId: receipt.id,
            reason: `${quantity} un. a ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: order.currency }).format(line.unitCostCents / 100)}`,
          });
          await tx.purchaseReceiptLine.create({ data: { orgId, receiptId: receipt.id, lineId: line.id, quantity } });
          await tx.stockMovement.create({
            data: {
              orgId,
              productId: line.productId,
              purchaseReceiptId: receipt.id,
              direction: "IN",
              quantity,
              actorUserId,
              entryKey: randomUUID(),
              reason: `Recebimento de compra · ${supplier.name}`.slice(0, 500),
            },
          });
          await tx.supplierProduct.upsert({
            where: { supplierId_productId: { supplierId: order.supplierId, productId: line.productId } },
            create: { orgId, supplierId: order.supplierId, productId: line.productId, lastCostCents: line.unitCostCents },
            update: { lastCostCents: line.unitCostCents },
          });
        }
        // F2 · Lote 7.1: obrigação deste recebimento, na mesma transação da entrada no estoque.
        // Chave única por recebimento (batchKey + parcela): repetir ou concorrer não duplica a conta a pagar.
        // Só com a escrita da tesouraria liberada; fechada, nada é criado e a compra mostra a pendência.
        if (order.paymentCondition === "ON_RECEIPT" && order.installmentCount && treasuryWritesReleased()) {
          await this.createReceiptPayables(tx, { orgId, actorUserId, receiptId: receipt.id, receivedAt: receipt.createdAt, valueCents, currency: order.currency, supplierName: supplier.name, terms: { installmentCount: order.installmentCount, firstDueDays: order.firstDueDays ?? 0, intervalDays: order.intervalDays } });
        }
        const pending = await tx.purchaseOrderLine.count({
          where: { orgId, purchaseOrderId: id, quantityReceived: { lt: tx.purchaseOrderLine.fields.quantityOrdered } },
        });
        await tx.purchaseOrder.update({
          where: { id_orgId: { id, orgId } },
          data: pending ? { status: "PARTIALLY_RECEIVED" } : { status: "RECEIVED", receivedAt: new Date() },
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        if (await replay()) return this.get(orgId, id);
        throw conflict("Esta NF-e já foi registrada em outro recebimento. Nenhuma entrada foi feita.");
      }
      throw error;
    }
    if (!(await replay())) throw conflict("O recebimento não foi confirmado. Confira a ordem antes de tentar novamente.");
    return this.get(orgId, id);
  }

  private async createReceiptPayables(tx: Prisma.TransactionClient, input: {
    orgId: string; actorUserId: string; receiptId: string; receivedAt: Date; valueCents: number; currency: string; supplierName: string;
    terms: { installmentCount: number; firstDueDays: number; intervalDays: number | null };
  }) {
    if (input.valueCents <= 0) return []; // recebimento sem valor (custo zero) não gera obrigação
    const batchKey = `purchase-receipt:${input.receiptId}`;
    const existing = await tx.treasuryPayable.count({ where: { orgId: input.orgId, batchKey } });
    if (existing) return [];
    const org = await tx.organization.findUniqueOrThrow({ where: { id: input.orgId }, select: { timezone: true } });
    const count = Math.min(input.terms.installmentCount, input.valueCents); // nunca parcela de 0 centavo
    const dueDates = receiptDueDates(input.receivedAt, org.timezone, { ...input.terms, installmentCount: count });
    const installments = treasuryInstallments(input.valueCents, dueDates);
    const title = `Compra · ${input.supplierName}`.slice(0, 200);
    const requestHash = createHash("sha256").update(JSON.stringify([title, input.currency, input.valueCents, dueDates, input.receiptId])).digest("hex");
    const rows = [];
    for (const installment of installments) {
      rows.push(await tx.treasuryPayable.create({ data: { ...installment, orgId: input.orgId, currency: input.currency, title, batchKey, requestHash, actorUserId: input.actorUserId, purchaseReceiptId: input.receiptId } }));
    }
    await tx.auditEvent.create({ data: { orgId: input.orgId, actorUserId: input.actorUserId, action: "TREASURY_PAYABLES_CREATED", entityType: "TreasuryPayable", entityId: rows[0].id, metadata: { batchKey, source: "PURCHASE_RECEIPT", purchaseReceiptId: input.receiptId, title, currency: input.currency, totalCents: input.valueCents, installmentIds: rows.map((r) => r.id) } } });
    return rows;
  }

  /**
   * F2 · Lote 8 — regularização das contas a pagar de recebimentos feitos com a tesouraria fechada.
   * Prévia: recebimentos de compras "a pagar no recebimento" ainda sem obrigação, com as parcelas que seriam
   * lançadas (vencimentos contados da data original do recebimento). Aplicar só com a escrita da tesouraria
   * liberada; repetir é seguro (mesma chave por recebimento e parcela, conferida sob trava).
   */
  async payablesRegularization(orgId: string, actorUserId: string, input: { apply: boolean }) {
    if (input.apply && !treasuryWritesReleased()) {
      throw new ForbiddenException({ code: "TREASURY_RELEASE_CLOSED", message: "A tesouraria está em conferência: a regularização só pode ser aplicada depois da liberação aprovada." });
    }
    const pending = await this.db.purchaseReceipt.findMany({
      where: { orgId, payables: { none: {} }, valueCents: { gt: 0 }, purchaseOrder: { paymentCondition: "ON_RECEIPT", installmentCount: { not: null } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      select: {
        id: true, createdAt: true, valueCents: true, purchaseOrderId: true,
        purchaseOrder: { select: { currency: true, installmentCount: true, firstDueDays: true, intervalDays: true, supplier: { select: { name: true } } } },
      },
    });
    const org = await this.db.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } });
    const items = pending.map((r) => {
      const terms = { installmentCount: Math.min(r.purchaseOrder.installmentCount!, r.valueCents), firstDueDays: r.purchaseOrder.firstDueDays ?? 0, intervalDays: r.purchaseOrder.intervalDays };
      const dueDates = receiptDueDates(r.createdAt, org.timezone, terms);
      return {
        receiptId: r.id, purchaseOrderId: r.purchaseOrderId, supplierName: r.purchaseOrder.supplier.name, receivedAt: r.createdAt.toISOString(),
        currency: r.purchaseOrder.currency, valueCents: r.valueCents,
        installments: treasuryInstallments(r.valueCents, dueDates).map((i) => ({ installmentNumber: i.installmentNumber, amountCents: i.amountCents, dueDate: dueDates[i.installmentNumber - 1] })),
      };
    });
    const summary = { receipts: items.length, totalCents: items.reduce((sum, i) => sum + i.valueCents, 0), releasedTreasury: treasuryWritesReleased() };
    if (!input.apply) return { mode: "preview" as const, ...summary, items };
    let created = 0;
    for (const item of pending) {
      created += await this.db.$transaction(async (tx) => {
        // Trava o pedido (mesma ordem do recebimento) para não competir com um recebimento em andamento.
        const [order] = await tx.$queryRaw<Array<{ currency: string; installmentCount: number | null; firstDueDays: number | null; intervalDays: number | null }>>`
          SELECT currency, "installmentCount", "firstDueDays", "intervalDays" FROM "PurchaseOrder" WHERE id = ${item.purchaseOrderId} AND "orgId" = ${orgId} FOR UPDATE
        `;
        if (!order?.installmentCount) return 0;
        const rows = await this.createReceiptPayables(tx, {
          orgId, actorUserId, receiptId: item.id, receivedAt: item.createdAt, valueCents: item.valueCents, currency: order.currency,
          supplierName: item.purchaseOrder.supplier.name,
          terms: { installmentCount: order.installmentCount, firstDueDays: order.firstDueDays ?? 0, intervalDays: order.intervalDays },
        });
        return rows.length ? 1 : 0;
      });
    }
    return { mode: "applied" as const, ...summary, created, items };
  }

  /** Cancela somente ordens sem recebimento; entradas já feitas nunca são desfeitas por cancelamento. */
  async cancel(orgId: string, actorUserId: string, id: string, input: CancelPurchaseDto) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException("Informe o motivo do cancelamento.");
    await this.db.$transaction(async (tx) => {
      const order = await this.lock(tx, orgId, id);
      if (order.status === "CANCELED") return;
      if (order.status !== "OPEN") {
        throw conflict("A ordem já teve recebimento e não pode ser cancelada. Ajustes de estoque exigem movimentação com motivo.");
      }
      await tx.purchaseOrder.update({
        where: { id_orgId: { id, orgId } },
        data: { status: "CANCELED", canceledAt: new Date(), canceledByUserId: actorUserId, cancelReason: reason },
      });
    });
    return this.get(orgId, id);
  }
}

@Controller("commerce")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
export class PurchasesController {
  constructor(private readonly service: PurchasesService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub;
    if (!id) throw new UnauthorizedException();
    return String(id);
  }
  /** Lista da tela atual. `GET /commerce/suppliers`, com os produtos, é o contrato anterior: legacy-suppliers.ts. */
  @Get("suppliers/directory") suppliers(@Org() org: string, @Query("page") page?: string, @Query("q") q?: string, @Query("active") active?: string) {
    return this.service.suppliers(org, page ? Number(page) : 1, q, oneOf(REGISTRATION, active, "Situação do cadastro") ?? "all");
  }
  @Post("suppliers") createSupplier(@Org() org: string, @Body() body: SupplierDto) {
    return this.service.createSupplier(org, body);
  }
  @Get("suppliers/:id") supplierDetail(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.supplierDetail(org, id);
  }
  @Get("suppliers/:id/products") supplierProducts(
    @Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Query("page") page?: string, @Query("q") q?: string,
  ) {
    return this.service.supplierProducts(org, id, page ? Number(page) : 1, q);
  }
  @Patch("suppliers/:id") updateSupplier(@Org() org: string, @Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateSupplierDto) {
    return this.service.updateSupplier(org, id, body);
  }
  @Post("suppliers/:id/products") linkProduct(
    @Org() org: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: SupplierProductDto,
  ) {
    return this.service.linkProduct(org, id, body);
  }
  @Get("purchase-orders") list(
    @Org() org: string, @Query("page") page?: string, @Query("status") status?: string, @Query("q") q?: string,
    @Query("supplierId") supplierId?: string, @Query("delivery") delivery?: string, @Query("days") days?: string,
  ) {
    if (supplierId && !/^[0-9a-f-]{36}$/i.test(supplierId)) throw new BadRequestException("Fornecedor inválido");
    return this.service.list(org, page ? Number(page) : 1, {
      status: oneOf(ORDER_STATUS, status, "Situação"),
      q,
      supplierId: supplierId || undefined,
      delivery: oneOf(DELIVERY, delivery, "Entrega"),
      days: whole(days, "Período", 3650),
    });
  }
  @Get("purchase-orders/:id") get(@Org() org: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.get(org, id);
  }
  @Post("purchase-orders") create(@Org() org: string, @User() user: any, @Body() body: CreatePurchaseOrderDto) {
    return this.service.create(org, this.actor(user), body);
  }
  @Post("purchase-orders/:id/receipts") receive(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ReceivePurchaseDto,
  ) {
    return this.service.receive(org, this.actor(user), id, body);
  }
  /** F2 · Lote 8: prévia da regularização das contas a pagar de recebimentos feitos com a tesouraria fechada. */
  @Get("purchase-payables/regularization") regularizationPreview(@Org() org: string, @User() user: any) {
    return this.service.payablesRegularization(org, this.actor(user), { apply: false });
  }
  /** Aplica a regularização; recusada enquanto a escrita da tesouraria estiver fechada (portão versionado). */
  @Post("purchase-payables/regularization") regularizationApply(@Org() org: string, @User() user: any) {
    return this.service.payablesRegularization(org, this.actor(user), { apply: true });
  }
  @Post("purchase-orders/:id/cancel") cancel(
    @Org() org: string,
    @User() user: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: CancelPurchaseDto,
  ) {
    return this.service.cancel(org, this.actor(user), id, body);
  }
}

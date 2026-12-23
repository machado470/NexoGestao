import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";

let released = true;
jest.mock("../finance/treasury-release", () => ({ treasuryWritesReleased: () => released }));
import { PurchasesService, normalizePaymentTerms, receiptDueDates } from "./purchases";

describe("purchase payment terms (F2 · Lote 7.1)", () => {
  it("normalizes conditions and civil due dates", () => {
    expect(normalizePaymentTerms(undefined)).toEqual({ paymentCondition: null, installmentCount: null, firstDueDays: null, intervalDays: null });
    expect(normalizePaymentTerms({ condition: "PREPAID", installmentCount: 3 })).toMatchObject({ paymentCondition: "PREPAID", installmentCount: null });
    expect(normalizePaymentTerms({ condition: "ON_RECEIPT" })).toEqual({ paymentCondition: "ON_RECEIPT", installmentCount: 1, firstDueDays: 30, intervalDays: null });
    expect(normalizePaymentTerms({ condition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 0, intervalDays: 15 })).toMatchObject({ intervalDays: 15 });
    // 23:30 em São Paulo ainda é o dia 10 (02:30 UTC do dia 11).
    expect(receiptDueDates(new Date("2027-01-11T02:30:00Z"), "America/Sao_Paulo", { installmentCount: 3, firstDueDays: 30, intervalDays: 30 }))
      .toEqual(["2027-02-09", "2027-03-11", "2027-04-10"]);
  });
});

/**
 * F2 · Lote 7.1 — compras → contas a pagar com PostgreSQL isolado. A obrigação nasce no recebimento, pelo valor
 * recebido; compra já paga não gera; recebimento repetido ou concorrente não duplica; empresas isoladas; com o
 * portão da tesouraria fechado (padrão versionado), nada é lançado.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PURCHASE_PAYABLES_TEST_DATABASE_URL === url ? describe : describe.skip)("Purchase payables with isolated PostgreSQL (F2 · Lote 7.1)", () => {
  jest.setTimeout(60000);
  const db = new PrismaClient({ datasources: { db: { url } } });
  const service = new PurchasesService(db as any);
  const org = uuid(), foreign = uuid(), actor = uuid();
  let supplier: any, product: any, foreignSupplier: any, foreignProduct: any;
  const order = (terms?: any, quantity = 10, s = supplier, p = product, orgId = org) =>
    service.create(orgId, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: s.id, lines: [{ productId: p.id, quantity, unitCostCents: 1000 }], paymentTerms: terms } as any);
  const receive = (o: any, quantity: number, entryKey = "rc-" + uuid(), orgId = org) =>
    service.receive(orgId, actor, o.id, { entryKey, lines: [{ lineId: o.lines[0].id, quantity }] } as any);
  const payablesOf = (orderId: string) =>
    db.treasuryPayable.findMany({ where: { orgId: org, purchaseReceipt: { purchaseOrderId: orderId } }, orderBy: [{ createdAt: "asc" }, { installmentNumber: "asc" }] });

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: "Compras", slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor A" } });
    foreignSupplier = await db.supplier.create({ data: { orgId: foreign, name: "Fornecedor B" } });
    product = await db.inventoryProduct.create({ data: { orgId: org, sku: "P1", name: "P1", currency: "BRL", kind: "SIMPLE" } });
    foreignProduct = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "P1", name: "P1", currency: "BRL", kind: "SIMPLE" } });
  });

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    for (const model of ["auditEvent", "treasuryPayable", "stockMovement", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "inventoryProduct"])
      await (db as any)[model].deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("creates payables per receipt for the received value, in installments", async () => {
    const o: any = await order({ condition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 30, intervalDays: 30 });
    expect(o).toMatchObject({ paymentCondition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 30, intervalDays: 30 });
    await receive(o, 4); // R$ 40,00
    let rows = await payablesOf(o.id);
    expect(rows.map((r) => r.amountCents)).toEqual([1334, 1333, 1333]);
    expect(new Set(rows.map((r) => r.batchKey)).size).toBe(1);
    await receive(o, 6); // R$ 60,00, outro recebimento → outra obrigação
    rows = await payablesOf(o.id);
    expect(rows).toHaveLength(6);
    expect(rows.reduce((sum, r) => sum + r.amountCents, 0)).toBe(10000);
    const detail: any = await service.get(org, o.id);
    expect(detail.receipts.flatMap((r: any) => r.payables)).toHaveLength(6);
    expect(await db.auditEvent.count({ where: { orgId: org, action: "TREASURY_PAYABLES_CREATED" } })).toBe(2);
  });

  it("never duplicates on repeated or concurrent receipts", async () => {
    const o: any = await order({ condition: "ON_RECEIPT" });
    const key = "rc-" + uuid();
    await receive(o, 5, key);
    await receive(o, 5, key); // mesma chave: repetição
    await Promise.allSettled([receive(o, 5), receive(o, 5)]); // concorrência: só cabe um
    const rows = await payablesOf(o.id);
    expect(rows.reduce((sum, r) => sum + r.amountCents, 0)).toBe(10000);
    expect(rows).toHaveLength(2);
  });

  it("does not create obligations for prepaid, unspecified or gated purchases", async () => {
    const prepaid: any = await order({ condition: "PREPAID" });
    await receive(prepaid, 10);
    const none: any = await order(undefined);
    await receive(none, 10);
    released = false;
    const gated: any = await order({ condition: "ON_RECEIPT" });
    await receive(gated, 10);
    released = true;
    for (const o of [prepaid, none, gated]) expect(await payablesOf(o.id)).toHaveLength(0);
    expect((await service.get(org, gated.id)).status).toBe("RECEIVED");
  });

  it("keeps companies apart and rejects invalid terms", async () => {
    const o: any = await order({ condition: "ON_RECEIPT" }, 2, foreignSupplier, foreignProduct, foreign);
    await expect(receive(o, 2)).rejects.toThrow(/não encontrada/);
    await receive(o, 2, "rc-" + uuid(), foreign);
    expect(await db.treasuryPayable.count({ where: { orgId: foreign } })).toBe(1);
    expect(await db.treasuryPayable.count({ where: { orgId: org, purchaseReceipt: { purchaseOrderId: o.id } } })).toBe(0);
    await expect(order({ condition: "ON_RECEIPT", installmentCount: 2, intervalDays: 0 })).rejects.toThrow(/Intervalo/);
  });
});

/** F2 · Lote 8 — regularização de recebimentos feitos com a tesouraria fechada. */
(process.env.PURCHASE_PAYABLES_TEST_DATABASE_URL === url ? describe : describe.skip)("Purchase payables regularization with isolated PostgreSQL (F2 · Lote 8)", () => {
  jest.setTimeout(60000);
  const db = new PrismaClient({ datasources: { db: { url } } });
  const service = new PurchasesService(db as any);
  const org = uuid(), other = uuid(), actor = uuid();
  let supplier: any, product: any, otherSupplier: any, otherProduct: any;
  const order = (orgId: string, s: any, p: any, terms?: any) =>
    service.create(orgId, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: s.id, lines: [{ productId: p.id, quantity: 10, unitCostCents: 1000 }], paymentTerms: terms } as any);
  const receive = (orgId: string, o: any, quantity: number) =>
    service.receive(orgId, actor, o.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: o.lines[0].id, quantity }] } as any);

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, other].map((id) => ({ id, name: "Regularização", slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor R" } });
    otherSupplier = await db.supplier.create({ data: { orgId: other, name: "Fornecedor S" } });
    product = await db.inventoryProduct.create({ data: { orgId: org, sku: "R1", name: "R1", currency: "BRL", kind: "SIMPLE" } });
    otherProduct = await db.inventoryProduct.create({ data: { orgId: other, sku: "R1", name: "R1", currency: "BRL", kind: "SIMPLE" } });
  });

  afterAll(async () => {
    released = true;
    const where = { orgId: { in: [org, other] } };
    for (const model of ["auditEvent", "treasuryPayable", "stockMovement", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "inventoryProduct"])
      await (db as any)[model].deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, other] } } });
    await db.$disconnect();
  });

  it("previews, refuses while closed, applies once released and never duplicates", async () => {
    released = false;
    const gated: any = await order(org, supplier, product, { condition: "ON_RECEIPT", installmentCount: 2, firstDueDays: 10, intervalDays: 20 });
    await receive(org, gated, 4);
    await receive(org, gated, 6);
    const prepaid: any = await order(org, supplier, product, { condition: "PREPAID" });
    await receive(org, prepaid, 10);
    const foreign: any = await order(other, otherSupplier, otherProduct, { condition: "ON_RECEIPT" });
    await receive(other, foreign, 10);

    const preview: any = await service.payablesRegularization(org, actor, { apply: false });
    expect(preview).toMatchObject({ mode: "preview", receipts: 2, totalCents: 10000, releasedTreasury: false });
    expect(preview.items.map((i: any) => i.installments.map((x: any) => x.amountCents))).toEqual([[2000, 2000], [3000, 3000]]);
    await expect(service.payablesRegularization(org, actor, { apply: true })).rejects.toMatchObject({ response: expect.objectContaining({ code: "TREASURY_RELEASE_CLOSED" }) });
    expect(await db.treasuryPayable.count({ where: { orgId: org } })).toBe(0);

    released = true;
    const applied: any = await service.payablesRegularization(org, actor, { apply: true });
    expect(applied).toMatchObject({ mode: "applied", created: 2 });
    const rows = await db.treasuryPayable.findMany({ where: { orgId: org } });
    expect(rows).toHaveLength(4);
    expect(rows.reduce((sum, r) => sum + r.amountCents, 0)).toBe(10000);
    const [again]: any[] = await Promise.all([service.payablesRegularization(org, actor, { apply: true }), service.payablesRegularization(org, actor, { apply: true })]);
    expect(again.created).toBe(0);
    expect(await db.treasuryPayable.count({ where: { orgId: org } })).toBe(4);
    expect(await db.treasuryPayable.count({ where: { orgId: other } })).toBe(0); // outra empresa intocada
    expect((await service.payablesRegularization(org, actor, { apply: false }) as any).receipts).toBe(0);
  });
});
